"""Three-stage sequential AutoGen 0.2 pipeline (no web layer imports)."""

from __future__ import annotations

import argparse
import logging
import os
import queue
import re
import shutil
import subprocess
import sys
import traceback
from collections.abc import Callable
from dataclasses import dataclass, field
from hashlib import md5
from pathlib import Path
from typing import Any

import autogen
import openai
from autogen import Agent, AssistantAgent, ConversableAgent, UserProxyAgent
from autogen.coding.local_commandline_code_executor import (
    PYTHON_VARIANTS,
    CodeBlock,
    CommandLineCodeResult,
    LocalCommandLineCodeExecutor,
    _get_file_name_from_content,
    silence_pip,
)

from app.agents.hitl import (
    DEFAULT_REVIEW_TIMEOUT_SECONDS,
    MAX_REVISIONS,
    HITLUserProxyAgent,
    ReviewTimeoutError,
)
from app.agents.prompts import (
    FINANCIAL_ASSISTANT_SYSTEM_MESSAGE,
    RESEARCHER_SYSTEM_MESSAGE,
    STAGE2_REFLECTION_PROMPT,
    WRITER_SYSTEM_MESSAGE,
    build_stage_prompts,
    ensure_report_disclaimer,
)
from app.config import BASE_DIR, Settings, load_settings
from app.db import ActiveRunExistsError, WorkflowRepository
from app.services.recorder import RunRecorder

logger = logging.getLogger(__name__)

NEWS_TOOL_SOURCE = Path(__file__).resolve().parent / "news_tool.py"
MAX_CODE_OUTPUT_CHARS = 32_000
SAFE_CODE_FILENAME_RE = re.compile(r"^[A-Za-z0-9_.\-/\\]+\.py$")


class PipelineError(Exception):
    """Domain error raised at stage or pipeline boundaries with an API error code."""

    def __init__(self, code: str, message: str, stage_number: int | None = None) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.stage_number = stage_number


@dataclass(frozen=True)
class WorkflowInput:
    """Validated inputs required to execute the 3-stage pipeline."""

    tickers: tuple[str, ...]
    timeframe_days: int = 30
    instructions: str = ""
    hitl_enabled: bool = False
    prompts: dict[str, str] | None = None


@dataclass(frozen=True)
class PipelineResult:
    """Outcome of a pipeline execution."""

    run_id: str
    status: str
    final_report_md: str | None = None
    error_code: str | None = None
    error_message: str | None = None
    work_dir: Path | None = None
    models_used: dict[int, tuple[str, ...]] = field(default_factory=dict)


def _extract_used_models(agent: ConversableAgent) -> tuple[str, ...]:
    usage = agent.get_actual_usage()
    if not isinstance(usage, dict):
        return ()
    return tuple(str(key) for key in usage if key != "total_cost")


class VenvLocalCodeExecutor(LocalCommandLineCodeExecutor):
    """Local Python executor pinned to the current interpreter inside a per-run folder."""

    def __init__(self, *, timeout: int, work_dir: Path) -> None:
        super().__init__(
            timeout=timeout,
            work_dir=work_dir,
            execution_policies={"python": True},
        )
        self.timed_out = False
        self.executions_count = 0
        self.succeeded_count = 0
        self.last_exit_code: int | None = None
        self.last_output = ""

    def reset_stage_tracking(self) -> None:
        """Reset per-stage execution telemetry before starting the next stage."""
        self.timed_out = False
        self.executions_count = 0
        self.succeeded_count = 0
        self.last_exit_code = None
        self.last_output = ""

    def _execute_code_dont_check_setup(self, code_blocks: list[CodeBlock]) -> CommandLineCodeResult:
        logs_all = ""
        file_names: list[Path] = []
        exitcode = 0

        child_env = os.environ.copy()
        child_env.pop("LLM_API_KEY", None)
        child_env.pop("FALLBACK_LLM_API_KEY", None)
        child_env["PYTHONIOENCODING"] = "utf-8"

        work_dir_resolved = Path(self._work_dir).resolve()

        for code_block in code_blocks:
            lang = code_block.language.lower()
            code = code_block.code

            LocalCommandLineCodeExecutor.sanitize_command(lang, code)
            code = silence_pip(code, lang)

            if lang in PYTHON_VARIANTS:
                lang = "python"

            if lang != "python":
                exitcode = 1
                logs_all += f"\nUnsupported language {lang!r}; only Python is enabled."
                break

            try:
                filename = _get_file_name_from_content(code, self._work_dir)
            except ValueError:
                return CommandLineCodeResult(
                    exit_code=1,
                    output="Filename is not in the workspace",
                )

            if filename is not None:
                candidate_path = Path(filename)
                if candidate_path.is_absolute() or ".." in candidate_path.parts:
                    return CommandLineCodeResult(
                        exit_code=1,
                        output="Filename is not in the workspace",
                    )
                if not SAFE_CODE_FILENAME_RE.fullmatch(filename):
                    # Ignore false-positive header comments like `# -*- coding: utf-8 -*-`.
                    filename = None

            if filename is None:
                code_hash = md5(code.encode("utf-8")).hexdigest()
                filename = f"tmp_code_{code_hash}.py"

            written_file = (work_dir_resolved / filename).resolve()
            if not written_file.is_relative_to(work_dir_resolved):
                return CommandLineCodeResult(
                    exit_code=1,
                    output="Filename is not in the workspace",
                )
            written_file.parent.mkdir(parents=True, exist_ok=True)
            written_file.write_text(code, encoding="utf-8")
            file_names.append(written_file)

            self.executions_count += 1
            cmd = [sys.executable, str(written_file)]
            try:
                result = subprocess.run(
                    cmd,
                    cwd=self._work_dir,
                    capture_output=True,
                    text=True,
                    timeout=float(self._timeout),
                    env=child_env,
                    encoding="utf-8",
                    errors="replace",
                )
            except subprocess.TimeoutExpired:
                self.timed_out = True
                exitcode = 124
                logs_all += f"\nCode execution timed out after {self._timeout} seconds."
                break

            logs_all += result.stderr
            logs_all += result.stdout
            if len(logs_all) > MAX_CODE_OUTPUT_CHARS:
                logs_all = logs_all[:MAX_CODE_OUTPUT_CHARS] + "\n...[output truncated]"
            exitcode = result.returncode
            if exitcode == 0:
                self.succeeded_count += 1
            else:
                break

        self.last_exit_code = exitcode
        self.last_output = logs_all
        code_file = str(file_names[0]) if file_names else None
        return CommandLineCodeResult(exit_code=exitcode, output=logs_all, code_file=code_file)


def _extract_message_text(message: dict[str, Any] | str) -> str:
    if isinstance(message, str):
        return message
    content = message.get("content")
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        parts = [
            item.get("text", "")
            for item in content
            if isinstance(item, dict) and isinstance(item.get("text"), str)
        ]
        return "\n".join(part for part in parts if part)
    if isinstance(content, dict):
        return str(content.get("content", ""))
    return ""


def _is_terminate_message(message: dict[str, Any] | str) -> bool:
    text = _extract_message_text(message)
    if "```" in text:
        return False
    return "TERMINATE" in text


def _prepare_work_dir(run_id: str, workspace_root: Path | None) -> Path:
    root = workspace_root if workspace_root is not None else BASE_DIR / "workspace"
    work_dir = (root / run_id).resolve()
    work_dir.mkdir(parents=True, exist_ok=True)
    shutil.copy2(NEWS_TOOL_SOURCE, work_dir / "news_tool.py")
    return work_dir


def _build_llm_config(
    settings: Settings,
    model_client_cls: Any = None,
    fallback_model_client_cls: Any = None,
) -> dict[str, Any]:
    config_list: list[dict[str, Any]] = []
    if model_client_cls is not None:
        config_list.append(
            {
                "model": settings.llm_model,
                "api_key": settings.llm_api_key or "test-key",
                "base_url": settings.llm_base_url,
                "model_client_cls": model_client_cls.__name__,
                "price": [0.0, 0.0],
            }
        )
        if fallback_model_client_cls is not None:
            config_list.append(
                {
                    "model": settings.fallback_llm_model,
                    "api_key": settings.fallback_llm_api_key or "test-fallback-key",
                    "base_url": settings.fallback_llm_base_url,
                    "model_client_cls": fallback_model_client_cls.__name__,
                    "price": [0.0, 0.0],
                }
            )
    else:
        has_primary = bool(settings.llm_api_key.strip())
        has_fallback = bool(settings.fallback_llm_api_key.strip())
        has_both = has_primary and has_fallback
        if has_primary:
            config_list.append(
                {
                    "model": settings.llm_model,
                    "api_key": settings.llm_api_key.strip(),
                    "base_url": settings.llm_base_url,
                    "max_retries": 0 if has_both else 2,
                    "timeout": 25.0 if has_both else 60.0,
                    "price": [0.0, 0.0],
                }
            )
        if has_fallback:
            config_list.append(
                {
                    "model": settings.fallback_llm_model,
                    "api_key": settings.fallback_llm_api_key.strip(),
                    "base_url": settings.fallback_llm_base_url,
                    "max_retries": 2,
                    "timeout": 45.0 if has_both else 60.0,
                    "price": [0.0, 0.0],
                }
            )

    has_dual_providers = bool(
        settings.llm_api_key.strip() and settings.fallback_llm_api_key.strip()
    )
    return {
        "config_list": config_list,
        "timeout": 45 if has_dual_providers else 60,
        "cache_seed": None,
    }


def _classify_exception(exc: Exception, settings: Settings) -> tuple[str, str]:
    if isinstance(exc, PipelineError):
        return exc.code, settings.redact_secret(exc.message)

    if isinstance(exc, ReviewTimeoutError):
        return "review_timeout", str(exc)

    if isinstance(exc, openai.RateLimitError):
        return "rate_limit", "The model's request limit was reached. Wait, then retry."

    if isinstance(exc, (openai.AuthenticationError, openai.PermissionDeniedError)):
        return (
            "unknown",
            "Model authentication failed. Check LLM_API_KEY (and FALLBACK_LLM_API_KEY if set) "
            "in .env and restart.",
        )

    if isinstance(exc, (TimeoutError, openai.APITimeoutError)):
        return "unknown", "The model request timed out. Please try again."

    if isinstance(exc, openai.APIConnectionError):
        return (
            "unknown",
            "Could not reach the model API. Check your internet connection and .env settings.",
        )

    raw_message = settings.redact_secret(str(exc))
    lowered = raw_message.lower()
    if (
        "api key not valid" in lowered
        or "invalid api key" in lowered
        or "incorrect api key" in lowered
        or "invalid_api_key" in lowered
        or "valid api key" in lowered
    ):
        return (
            "unknown",
            "Model authentication failed. Check LLM_API_KEY (and FALLBACK_LLM_API_KEY if set) "
            "in .env and restart.",
        )
    if "429" in lowered or "rate limit" in lowered or "rate_limit" in lowered:
        return "rate_limit", "The model's request limit was reached. Wait, then retry."

    return "unknown", raw_message or "An unexpected pipeline error occurred."


def _create_agents(
    *,
    llm_config: dict[str, Any],
    executor: VenvLocalCodeExecutor,
    hitl_enabled: bool,
    reply_queue: queue.Queue[str] | None,
    on_waiting_input: Callable[[int, str, bool], Any],
    on_resumed: Callable[[], Any],
    review_timeout_seconds: float,
    model_client_cls: Any = None,
    fallback_model_client_cls: Any = None,
    stage3_proxy_factory: Callable[..., UserProxyAgent] | None,
) -> tuple[UserProxyAgent, AssistantAgent, AssistantAgent, UserProxyAgent, AssistantAgent]:
    user_proxy_auto = UserProxyAgent(
        name="User_Proxy_Auto",
        human_input_mode="NEVER",
        max_consecutive_auto_reply=5,
        is_termination_msg=_is_terminate_message,
        code_execution_config={"executor": executor},
    )
    financial_assistant = AssistantAgent(
        name="Financial_Assistant",
        llm_config=llm_config,
        system_message=FINANCIAL_ASSISTANT_SYSTEM_MESSAGE,
    )
    researcher = AssistantAgent(
        name="Researcher",
        llm_config=llm_config,
        system_message=RESEARCHER_SYSTEM_MESSAGE,
    )
    if stage3_proxy_factory is not None:
        user_proxy = stage3_proxy_factory()
    elif hitl_enabled:
        resolved_queue = reply_queue if reply_queue is not None else queue.Queue()
        user_proxy = HITLUserProxyAgent(
            name="User_Proxy",
            reply_queue=resolved_queue,
            on_waiting_input=on_waiting_input,
            on_resumed=on_resumed,
            max_revisions=MAX_REVISIONS,
            review_timeout_seconds=review_timeout_seconds,
        )
    else:
        user_proxy = UserProxyAgent(
            name="User_Proxy",
            human_input_mode="NEVER",
            max_consecutive_auto_reply=5,
            code_execution_config=False,
        )
    writer = AssistantAgent(
        name="Writer",
        llm_config=llm_config,
        system_message=WRITER_SYSTEM_MESSAGE,
    )

    if model_client_cls is not None:
        for assistant in (financial_assistant, researcher, writer):
            assistant.register_model_client(model_client_cls=model_client_cls)
            if fallback_model_client_cls is not None:
                assistant.register_model_client(model_client_cls=fallback_model_client_cls)

    return user_proxy_auto, financial_assistant, researcher, user_proxy, writer


def run_workflow(
    *,
    run_id: str,
    workflow_input: WorkflowInput,
    settings: Settings,
    recorder: RunRecorder,
    workspace_root: Path | None = None,
    model_client_cls: Any = None,
    fallback_model_client_cls: Any = None,
    stage3_proxy_factory: Callable[..., UserProxyAgent] | None = None,
    reply_queue: queue.Queue[str] | None = None,
    on_waiting_input: Callable[[int, str, bool], Any] | None = None,
    on_resumed: Callable[[], Any] | None = None,
    review_timeout_seconds: float = DEFAULT_REVIEW_TIMEOUT_SECONDS,
) -> PipelineResult:
    """Execute the 3-stage sequential AutoGen pipeline and persist all outputs."""
    state: dict[str, int] = {"stage": 1}
    models_used: dict[int, tuple[str, ...]] = {}
    work_dir: Path | None = None

    try:
        if model_client_cls is None and not settings.key_configured:
            raise PipelineError(
                "missing_key",
                "No model API key found. Add it to your .env file and restart.",
                stage_number=1,
            )

        prompts = build_stage_prompts(
            workflow_input.tickers,
            workflow_input.timeframe_days,
            instructions=workflow_input.instructions,
            custom_prompts=workflow_input.prompts,
        )
        work_dir = _prepare_work_dir(run_id, workspace_root)
        executor = VenvLocalCodeExecutor(
            timeout=settings.code_timeout_seconds,
            work_dir=work_dir,
        )
        llm_config = _build_llm_config(settings, model_client_cls, fallback_model_client_cls)
        user_proxy_auto, financial_assistant, researcher, user_proxy, writer = _create_agents(
            llm_config=llm_config,
            executor=executor,
            hitl_enabled=workflow_input.hitl_enabled,
            reply_queue=reply_queue,
            on_waiting_input=on_waiting_input or recorder.record_waiting_input,
            on_resumed=on_resumed or recorder.resume_from_waiting,
            review_timeout_seconds=review_timeout_seconds,
            model_client_cls=model_client_cls,
            fallback_model_client_cls=fallback_model_client_cls,
            stage3_proxy_factory=stage3_proxy_factory,
        )

        def message_hook(
            sender: ConversableAgent,
            message: dict[str, Any] | str,
            recipient: Agent,
            silent: bool,
        ) -> dict[str, Any] | str:
            del recipient, silent
            stage_number = state["stage"]
            recorder.record_message(stage_number, sender.name, _extract_message_text(message))
            if sender is user_proxy_auto and executor.timed_out:
                raise PipelineError(
                    "code_timeout",
                    (
                        f"Stage {stage_number} code execution timed out after "
                        f"{settings.code_timeout_seconds} seconds."
                    ),
                    stage_number=stage_number,
                )
            return message

        for agent in (user_proxy_auto, financial_assistant, researcher, user_proxy, writer):
            agent.register_hook("process_message_before_send", message_hook)

        def _record_stage_models(stage_number: int, agent: ConversableAgent) -> None:
            models = _extract_used_models(agent)
            models_used[stage_number] = models
            logger.info(
                "Run %s stage %s served by model(s): %s",
                run_id,
                stage_number,
                ", ".join(models) or "unknown",
            )

        def summarize_stage1(
            sender: ConversableAgent,
            recipient: ConversableAgent,
            summary_args: dict[str, Any],
        ) -> str:
            if executor.executions_count > 0 and executor.succeeded_count == 0:
                raise PipelineError(
                    "code_failed",
                    "Stage 1 code execution failed. Inspect the transcript for details.",
                    stage_number=1,
                )
            summary = ConversableAgent._last_msg_as_summary(sender, recipient, summary_args).strip()
            if not summary:
                raise PipelineError(
                    "empty_summary",
                    "Stage 1 produced an empty summary.",
                    stage_number=1,
                )
            if executor.executions_count == 0:
                raise PipelineError(
                    "code_failed",
                    (
                        "Stage 1 did not execute Python code to fetch market data. "
                        "Inspect the transcript for details."
                    ),
                    stage_number=1,
                )
            _record_stage_models(1, recipient)
            recorder.record_summary(1, summary)
            recorder.complete_stage(1)
            executor.reset_stage_tracking()
            state["stage"] = 2
            recorder.start_stage(2)
            return summary

        def summarize_stage2(
            sender: ConversableAgent,
            recipient: ConversableAgent,
            summary_args: dict[str, Any],
        ) -> str:
            if executor.executions_count > 0 and executor.succeeded_count == 0:
                raise PipelineError(
                    "code_failed",
                    "Stage 2 code execution failed. Inspect the transcript for details.",
                    stage_number=2,
                )
            if executor.executions_count == 0:
                raise PipelineError(
                    "code_failed",
                    (
                        "Stage 2 did not execute Python code to fetch news. "
                        "Inspect the transcript for details."
                    ),
                    stage_number=2,
                )
            msg_list = recipient.chat_messages_for_summary(sender)
            prompt = str(summary_args.get("summary_prompt") or STAGE2_REFLECTION_PROMPT)
            role = str(summary_args.get("summary_role") or "user")
            raw_summary = sender._reflection_with_llm(
                prompt,
                msg_list,
                llm_agent=recipient,
                cache=summary_args.get("cache"),
                role=role,
            )
            summary = str(raw_summary or "").strip()
            if not summary:
                raise PipelineError(
                    "empty_summary",
                    "Stage 2 produced an empty summary.",
                    stage_number=2,
                )
            _record_stage_models(2, recipient)
            recorder.record_summary(2, summary)
            recorder.complete_stage(2)
            executor.reset_stage_tracking()
            state["stage"] = 3
            recorder.start_stage(3)
            return summary

        def summarize_stage3(
            sender: ConversableAgent,
            recipient: ConversableAgent,
            summary_args: dict[str, Any],
        ) -> str:
            draft = ConversableAgent._last_msg_as_summary(sender, recipient, summary_args).strip()
            if not draft:
                raise PipelineError(
                    "empty_summary",
                    "Stage 3 produced an empty report.",
                    stage_number=3,
                )
            final_report = ensure_report_disclaimer(draft)
            _record_stage_models(3, recipient)
            recorder.complete_stage(3)
            return final_report

        stage3_chat: dict[str, Any] = {
            "sender": user_proxy,
            "recipient": writer,
            "message": prompts["stage3"],
            "max_turns": 5 if workflow_input.hitl_enabled else 1,
            "summary_method": summarize_stage3,
        }
        if workflow_input.instructions.strip():
            stage3_chat["carryover"] = workflow_input.instructions.strip()

        chat_queue: list[dict[str, Any]] = [
            {
                "sender": user_proxy_auto,
                "recipient": financial_assistant,
                "message": prompts["stage1"],
                "max_turns": 6,
                "summary_method": summarize_stage1,
            },
            {
                "sender": user_proxy_auto,
                "recipient": researcher,
                "message": prompts["stage2"],
                "max_turns": 6,
                "summary_method": summarize_stage2,
                "summary_args": {
                    "summary_prompt": STAGE2_REFLECTION_PROMPT,
                    "summary_role": "user",
                },
            },
            stage3_chat,
        ]

        recorder.start_stage(1)
        results = autogen.initiate_chats(chat_queue)
        final_report_md = ensure_report_disclaimer(str(results[-1].summary))
        recorder.complete_run(final_report_md)
        return PipelineResult(
            run_id=run_id,
            status="completed",
            final_report_md=final_report_md,
            work_dir=work_dir,
            models_used=models_used,
        )
    except Exception as exc:
        if isinstance(exc, ReviewTimeoutError):
            failing_stage = 3
        elif isinstance(exc, PipelineError) and exc.stage_number:
            failing_stage = exc.stage_number
        else:
            failing_stage = state["stage"]
        code, message = _classify_exception(exc, settings)
        redacted_tb = settings.redact_secret(traceback.format_exc())
        logger.error("Pipeline failed at stage %s (%s):\n%s", failing_stage, code, redacted_tb)
        recorder.fail_run(failing_stage, code, message)
        return PipelineResult(
            run_id=run_id,
            status="failed",
            error_code=code,
            error_message=message,
            work_dir=work_dir,
            models_used=models_used,
        )


def _cli_main() -> int:
    parser = argparse.ArgumentParser(description="Run the 3-stage agent pipeline from CLI.")
    parser.add_argument("--tickers", required=True, help="Comma-separated tickers, e.g. NVDA,TSLA")
    parser.add_argument("--timeframe", type=int, default=30, help="Lookback window in days")
    parser.add_argument("--instructions", default="", help="Optional writer instructions")
    parser.add_argument("--db-path", default=None, help="Optional SQLite DB path override")
    parser.add_argument(
        "--recover-interrupted",
        action="store_true",
        help="Mark any stale running/waiting_input runs in the DB as failed before starting.",
    )
    args = parser.parse_args()

    settings = load_settings()
    db_path = Path(args.db_path) if args.db_path else None
    repo = WorkflowRepository(db_path=db_path)
    repo.init_db()
    if args.recover_interrupted:
        repo.recover_interrupted_runs()

    tickers = [part.strip() for part in args.tickers.split(",") if part.strip()]
    prompts = build_stage_prompts(tickers, args.timeframe, instructions=args.instructions)
    try:
        run = repo.create_run(
            title=f"{', '.join(t.upper() for t in tickers)} ({args.timeframe} days)",
            inputs={
                "tickers": [t.upper() for t in tickers],
                "timeframe_days": args.timeframe,
                "instructions": args.instructions,
                "prompts": prompts,
            },
            hitl_enabled=False,
        )
    except ActiveRunExistsError:
        print(
            "Error: Another workflow run is currently active in the database. "
            "Wait for it to finish, pass --db-path for an isolated database, or "
            "pass --recover-interrupted if a previous process crashed."
        )
        return 1
    recorder = RunRecorder(repo, run.id, redact_fn=settings.redact_secret)
    result = run_workflow(
        run_id=run.id,
        workflow_input=WorkflowInput(
            tickers=tuple(t.upper() for t in tickers),
            timeframe_days=args.timeframe,
            instructions=args.instructions,
            hitl_enabled=False,
            prompts=prompts,
        ),
        settings=settings,
        recorder=recorder,
    )
    print(f"Run ID: {result.run_id}")
    print(f"Status: {result.status}")
    if result.models_used:
        summary_parts = [
            f"Stage {stage}={', '.join(models) or 'unknown'}"
            for stage, models in sorted(result.models_used.items())
        ]
        print(f"Models used: {', '.join(summary_parts)}")
    if result.status == "completed" and result.final_report_md:
        print("\n--- FINAL REPORT ---\n")
        print(result.final_report_md)
        return 0
    print(f"Error: {result.error_code}: {result.error_message}")
    return 1


if __name__ == "__main__":
    raise SystemExit(_cli_main())
