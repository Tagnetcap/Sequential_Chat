"""Background run manager, worker thread orchestration, and SSE pub/sub."""

from __future__ import annotations

import asyncio
import json
import logging
import queue
import threading
from collections.abc import AsyncIterator, Awaitable, Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Protocol

from app.agents.pipeline import PipelineResult, WorkflowInput, run_workflow
from app.agents.prompts import build_stage_prompts, get_default_prompts
from app.config import Settings
from app.db import (
    ActiveRunExistsError,
    RunNotFoundError,
    RunRecord,
    RunSummaryRecord,
    WorkflowRepository,
)
from app.services.recorder import RecordedEvent, RunRecorder

logger = logging.getLogger(__name__)

MAX_RETAINED_SESSIONS = 5
TERMINAL_EVENT_TYPES = frozenset({"run_completed", "run_failed"})


class MissingKeyError(Exception):
    """Raised when starting a run without a configured LLM API key."""


class PipelineRunner(Protocol):
    """Callable contract for executing the 3-stage workflow."""

    def __call__(
        self,
        *,
        run_id: str,
        workflow_input: WorkflowInput,
        settings: Settings,
        recorder: RunRecorder,
        workspace_root: Path | None = None,
    ) -> PipelineResult: ...


Subscriber = tuple[asyncio.AbstractEventLoop, asyncio.Queue[RecordedEvent | None]]


@dataclass
class _RunSession:
    """In-memory live state for a single workflow run."""

    run_id: str
    lock: threading.Lock = field(default_factory=threading.Lock)
    events: list[RecordedEvent] = field(default_factory=list)
    finished: bool = False
    reply_queue: queue.Queue[str] = field(default_factory=queue.Queue)
    subscribers: set[Subscriber] = field(default_factory=set)
    thread: threading.Thread | None = None

    @property
    def last_event_id(self) -> int:
        with self.lock:
            return self.events[-1].event_id if self.events else 0

    def publish(self, event: RecordedEvent) -> None:
        with self.lock:
            self.events.append(event)
            if event.event_type in TERMINAL_EVENT_TYPES:
                self.finished = True
            targets = list(self.subscribers)

        for loop, sub_queue in targets:
            _notify_subscriber(loop, sub_queue, event)

    def mark_finished(self) -> None:
        with self.lock:
            self.finished = True
            targets = list(self.subscribers)

        for loop, sub_queue in targets:
            _notify_subscriber(loop, sub_queue, None)


def _notify_subscriber(
    loop: asyncio.AbstractEventLoop,
    sub_queue: asyncio.Queue[RecordedEvent | None],
    item: RecordedEvent | None,
) -> None:
    try:
        if not loop.is_closed():
            loop.call_soon_threadsafe(sub_queue.put_nowait, item)
    except RuntimeError:
        # Loop already closed during client disconnect or shutdown.
        pass


def _format_sse_frame(event: RecordedEvent) -> str:
    payload = json.dumps(event.data)
    return f"id: {event.event_id}\nevent: {event.event_type}\ndata: {payload}\n\n"


class RunManager:
    """Owns the active run worker thread, event history, and SSE streams."""

    def __init__(
        self,
        *,
        repository: WorkflowRepository,
        settings: Settings,
        workspace_root: Path | None = None,
        pipeline_runner: PipelineRunner | None = None,
        keepalive_seconds: float = 15.0,
    ) -> None:
        self._repository = repository
        self._settings = settings
        self._workspace_root = workspace_root
        self._pipeline_runner: PipelineRunner = (
            pipeline_runner if pipeline_runner is not None else run_workflow
        )
        self._keepalive_seconds = keepalive_seconds
        self._lock = threading.Lock()
        self._sessions: dict[str, _RunSession] = {}

    def get_default_prompts(self) -> dict[str, str]:
        """Return the default prompts for Stages 1 through 3."""
        return get_default_prompts()

    def list_runs(
        self,
        *,
        limit: int = 20,
        offset: int = 0,
    ) -> tuple[list[RunSummaryRecord], int]:
        """Return paginated run summaries newest first."""
        return self._repository.list_runs(limit=limit, offset=offset)

    def get_run_with_last_event_id(self, run_id: str) -> tuple[RunRecord, int] | None:
        """Return a persisted run along with its latest live event ID (0 if none)."""
        run = self._repository.get_run(run_id)
        if run is None:
            return None
        with self._lock:
            session = self._sessions.get(run_id)
        last_event_id = session.last_event_id if session is not None else 0
        return run, last_event_id

    def start_run(
        self,
        *,
        tickers: list[str],
        timeframe_days: int,
        instructions: str,
        hitl_enabled: bool,
        prompts: dict[str, str] | None,
    ) -> RunRecord:
        """Validate key, create run + 3 stages, and launch background worker thread."""
        if not self._settings.key_configured:
            raise MissingKeyError("No model API key found. Add it to your .env file and restart.")

        rendered_prompts = build_stage_prompts(
            tickers,
            timeframe_days,
            instructions=instructions,
            custom_prompts=prompts,
        )
        title = f"{', '.join(tickers)} ({timeframe_days} days)"
        inputs: dict[str, Any] = {
            "tickers": list(tickers),
            "timeframe_days": timeframe_days,
            "instructions": instructions,
            "prompts": rendered_prompts,
        }
        workflow_input = WorkflowInput(
            tickers=tuple(tickers),
            timeframe_days=timeframe_days,
            instructions=instructions,
            hitl_enabled=hitl_enabled,
            prompts=rendered_prompts,
        )

        with self._lock:
            run = self._repository.create_run(
                title=title,
                inputs=inputs,
                hitl_enabled=hitl_enabled,
            )
            session = _RunSession(run_id=run.id)
            self._sessions[run.id] = session
            self._prune_finished_sessions_locked(keep_id=run.id)

            recorder = RunRecorder(
                self._repository,
                run.id,
                redact_fn=self._settings.redact_secret,
                on_event=session.publish,
            )
            thread = threading.Thread(
                target=self._run_worker,
                args=(run.id, workflow_input, recorder, session),
                name=f"workflow-{run.id[:8]}",
                daemon=True,
            )
            session.thread = thread
            thread.start()
            return run

    def _prune_finished_sessions_locked(self, *, keep_id: str) -> None:
        if len(self._sessions) <= MAX_RETAINED_SESSIONS:
            return
        finished_ids = [
            sid for sid, sess in self._sessions.items() if sid != keep_id and sess.finished
        ]
        while len(self._sessions) > MAX_RETAINED_SESSIONS and finished_ids:
            oldest_id = finished_ids.pop(0)
            self._sessions.pop(oldest_id, None)

    def _run_worker(
        self,
        run_id: str,
        workflow_input: WorkflowInput,
        recorder: RunRecorder,
        session: _RunSession,
    ) -> None:
        try:
            self._pipeline_runner(
                run_id=run_id,
                workflow_input=workflow_input,
                settings=self._settings,
                recorder=recorder,
                workspace_root=self._workspace_root,
            )
        except Exception as exc:
            logger.exception(
                "Unhandled error in workflow worker for run %s: %s",
                run_id,
                self._settings.redact_secret(str(exc)),
            )
            current = self._repository.get_run(run_id)
            if current is not None and current.status in {"running", "waiting_input"}:
                active_stage = next(
                    (
                        s.stage_number
                        for s in current.stages
                        if s.status in {"running", "waiting_input"}
                    ),
                    1,
                )
                recorder.fail_run(
                    active_stage,
                    "unknown",
                    "An unexpected error occurred.",
                )
        finally:
            session.mark_finished()

    def should_stream_events(
        self,
        run_id: str,
        after_event_id: int,
    ) -> tuple[bool, _RunSession | None]:
        """Determine whether to open an SSE stream or return 204 for finished runs."""
        run = self._repository.get_run(run_id)
        if run is None:
            raise RunNotFoundError(f"Run {run_id!r} was not found.")

        with self._lock:
            session = self._sessions.get(run_id)

        if run.status in {"completed", "failed"}:
            if (
                session is not None
                and after_event_id > 0
                and session.last_event_id > after_event_id
            ):
                return True, session
            return False, None

        if session is None:
            return False, None
        return True, session

    async def stream_events(
        self,
        session: _RunSession,
        *,
        after_event_id: int,
        is_disconnected: Callable[[], Awaitable[bool]] | None = None,
    ) -> AsyncIterator[str]:
        """Yield SSE frames from `after_event_id`, sending keepalive comments as needed."""
        loop = asyncio.get_running_loop()
        sub_queue: asyncio.Queue[RecordedEvent | None] = asyncio.Queue()
        subscriber: Subscriber = (loop, sub_queue)

        with session.lock:
            missed = [ev for ev in session.events if ev.event_id > after_event_id]
            already_finished = session.finished
            if not already_finished:
                session.subscribers.add(subscriber)

        last_sent_id = after_event_id
        try:
            for event in missed:
                if event.event_id <= last_sent_id:
                    continue
                last_sent_id = event.event_id
                yield _format_sse_frame(event)
                if event.event_type in TERMINAL_EVENT_TYPES:
                    return

            if already_finished:
                return

            while True:
                if is_disconnected is not None and await is_disconnected():
                    return
                try:
                    item = await asyncio.wait_for(
                        sub_queue.get(),
                        timeout=self._keepalive_seconds,
                    )
                except asyncio.TimeoutError:
                    yield ": keepalive\n\n"
                    continue

                if item is None:
                    return
                if item.event_id <= last_sent_id:
                    continue
                last_sent_id = item.event_id
                yield _format_sse_frame(item)
                if item.event_type in TERMINAL_EVENT_TYPES:
                    return
        finally:
            with session.lock:
                session.subscribers.discard(subscriber)

    def wait_for_run(self, run_id: str, timeout: float = 10.0) -> bool:
        """Wait for a run's worker thread to finish (helper for tests/diagnostics)."""
        with self._lock:
            session = self._sessions.get(run_id)
        if session is None or session.thread is None:
            return True
        session.thread.join(timeout=timeout)
        return not session.thread.is_alive()


__all__ = [
    "ActiveRunExistsError",
    "MissingKeyError",
    "PipelineRunner",
    "RunManager",
    "RunNotFoundError",
]
