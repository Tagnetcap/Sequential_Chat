"""Persistence-first event recorder for workflow runs."""

from __future__ import annotations

import threading
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from app.db import InvalidTransitionError, WorkflowRepository


@dataclass(frozen=True)
class RecordedEvent:
    """Monotonically numbered event emitted after persistence."""

    event_id: int
    event_type: str
    data: dict[str, Any]


EventSink = Callable[[RecordedEvent], None]


class RunRecorder:
    """Saves run/stage updates to SQLite first, then publishes numbered events."""

    def __init__(
        self,
        repository: WorkflowRepository,
        run_id: str,
        *,
        redact_fn: Callable[[str], str] | None = None,
        on_event: EventSink | None = None,
    ) -> None:
        self._repository = repository
        self._run_id = run_id
        self._redact_fn = redact_fn
        self._on_event = on_event
        self._lock = threading.Lock()
        self._event_id = 0
        self._events: list[RecordedEvent] = []

    @property
    def run_id(self) -> str:
        """Return the associated workflow run ID."""
        return self._run_id

    @property
    def events(self) -> list[RecordedEvent]:
        """Return a snapshot of all published events in order."""
        with self._lock:
            return list(self._events)

    def _scrub(self, text: str) -> str:
        if self._redact_fn is None:
            return text
        return self._redact_fn(text)

    def _publish(self, event_type: str, data: dict[str, Any]) -> RecordedEvent:
        with self._lock:
            self._event_id += 1
            event = RecordedEvent(event_id=self._event_id, event_type=event_type, data=data)
            self._events.append(event)
            sink = self._on_event
        if sink is not None:
            sink(event)
        return event

    def start_stage(self, stage_number: int) -> RecordedEvent:
        """Mark a pending stage as running and publish `stage_status`."""
        self._repository.update_stage_status(self._run_id, stage_number, "running")
        return self._publish(
            "stage_status",
            {"stage_number": stage_number, "status": "running"},
        )

    def record_message(self, stage_number: int, sender: str, content: str) -> dict[str, Any]:
        """Persist a scrubbed transcript message and publish `message`."""
        clean_content = self._scrub(content)
        entry = self._repository.append_stage_message(
            self._run_id,
            stage_number,
            sender=sender,
            content=clean_content,
        )
        self._publish(
            "message",
            {
                "stage_number": stage_number,
                "seq": entry["seq"],
                "sender": entry["sender"],
                "content": entry["content"],
                "created_at": entry["created_at"],
            },
        )
        return entry

    def record_summary(self, stage_number: int, summary: str) -> RecordedEvent:
        """Persist a non-empty stage carryover summary and publish `summary`."""
        clean_summary = self._scrub(summary)
        self._repository.save_stage_summary(self._run_id, stage_number, clean_summary)
        return self._publish(
            "summary",
            {"stage_number": stage_number, "carryover_summary": clean_summary},
        )

    def complete_stage(self, stage_number: int) -> RecordedEvent:
        """Mark a stage completed and publish `stage_status`."""
        self._repository.update_stage_status(self._run_id, stage_number, "completed")
        return self._publish(
            "stage_status",
            {"stage_number": stage_number, "status": "completed"},
        )

    def record_waiting_input(
        self,
        revision: int,
        draft_md: str,
        can_revise: bool,
    ) -> RecordedEvent:
        """Persist draft report and transition Stage 3 + run to `waiting_input`."""
        clean_draft = self._scrub(draft_md)
        self._repository.set_draft_report(self._run_id, clean_draft, revisions_used=revision)
        self._repository.update_stage_status(self._run_id, 3, "waiting_input")
        self._repository.update_run_status(self._run_id, "waiting_input")
        self._publish("stage_status", {"stage_number": 3, "status": "waiting_input"})
        return self._publish(
            "waiting_input",
            {"revision": revision, "draft_md": clean_draft, "can_revise": can_revise},
        )

    def resume_from_waiting(self) -> RecordedEvent:
        """Transition Stage 3 and run from `waiting_input` back to `running`."""
        self._repository.update_stage_status(self._run_id, 3, "running")
        self._repository.update_run_status(self._run_id, "running")
        return self._publish("stage_status", {"stage_number": 3, "status": "running"})

    def complete_run(self, final_report_md: str) -> RecordedEvent:
        """Mark the workflow run completed with its final report and publish `run_completed`."""
        clean_report = self._scrub(final_report_md)
        self._repository.update_run_status(
            self._run_id,
            "completed",
            final_report_md=clean_report,
        )
        return self._publish("run_completed", {"final_report_md": clean_report})

    def fail_run(self, stage_number: int, code: str, message: str) -> RecordedEvent:
        """Mark the failing stage and run as failed while preserving prior completed work."""
        clean_message = self._scrub(message)
        run = self._repository.get_run(self._run_id)
        if run is not None:
            target_stage = next(
                (stage for stage in run.stages if stage.stage_number == stage_number),
                None,
            )
            if target_stage is not None:
                if target_stage.status == "pending":
                    self._repository.update_stage_status(self._run_id, stage_number, "running")
                if target_stage.status in {"pending", "running", "waiting_input"}:
                    self._repository.update_stage_status(
                        self._run_id,
                        stage_number,
                        "failed",
                        error_code=code,
                        error_message=clean_message,
                    )
                    self._publish(
                        "stage_status",
                        {"stage_number": stage_number, "status": "failed"},
                    )
            if run.status in {"running", "waiting_input"}:
                try:
                    self._repository.update_run_status(self._run_id, "failed", error_code=code)
                except InvalidTransitionError:
                    pass
        return self._publish(
            "run_failed",
            {"stage_number": stage_number, "code": code, "message": clean_message},
        )
