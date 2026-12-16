"""Phase 0 compatibility smoke test for AutoGen 0.2 (ag2) on Gemini.

Manual run:
    .venv\\Scripts\\python.exe spikes\\smoke_test.py
"""

from __future__ import annotations

import importlib.metadata
import queue
import shutil
import sys
import warnings
from collections.abc import Callable
from pathlib import Path
from typing import Any, Literal

from autogen import Agent, AssistantAgent, ConversableAgent, UserProxyAgent
from autogen.coding import LocalCommandLineCodeExecutor
from autogen.io.base import InputStream

ROOT_DIR = Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from app.config import BASE_DIR, Settings, load_settings  # noqa: E402

SummaryMode = Literal["last_msg", "reflection_with_llm"]

TRACKED_PACKAGES = (
    "ag2",
    "openai",
    "fastapi",
    "uvicorn",
    "pydantic",
    "python-dotenv",
    "yfinance",
    "feedparser",
    "httpx",
    "pytest",
    "ruff",
    "mypy",
)


def _extract_content_text(message: dict[str, Any] | str) -> str:
    """Normalize an AutoGen message payload into displayable text."""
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
    return str(message)


def make_message_hook(
    recorded: list[dict[str, str]],
) -> Callable[..., dict[str, Any] | str]:
    """Build a `process_message_before_send` hook that records outgoing messages."""

    def _hook(
        sender: ConversableAgent,
        message: dict[str, Any] | str,
        recipient: Agent,
        silent: bool,
    ) -> dict[str, Any] | str:
        recorded.append(
            {
                "sender": sender.name,
                "recipient": recipient.name,
                "silent": str(silent),
                "content": _extract_content_text(message),
            }
        )
        return message

    return _hook


def make_checked_summary_method(
    mode: SummaryMode,
    captured: list[dict[str, str]],
) -> Callable[[ConversableAgent, ConversableAgent, dict[str, Any]], str]:
    """Build a callable `summary_method` wrapping AutoGen's built-in summary helpers."""

    def _summarize(
        sender: ConversableAgent,
        recipient: ConversableAgent,
        summary_args: dict[str, Any],
    ) -> str:
        with warnings.catch_warnings(record=True) as caught:
            warnings.simplefilter("always")
            if mode == "last_msg":
                raw = ConversableAgent._last_msg_as_summary(sender, recipient, summary_args)
            else:
                raw = ConversableAgent._reflection_with_llm_as_summary(
                    sender, recipient, summary_args
                )
        summary = (raw or "").strip()
        warning_msgs = "; ".join(str(w.message) for w in caught)
        captured.append(
            {
                "mode": mode,
                "role": str(summary_args.get("summary_role", "default")),
                "summary": summary,
                "warnings": warning_msgs,
            }
        )
        return summary

    return _summarize


class QueueUserProxyAgent(UserProxyAgent):
    """UserProxyAgent that reads human replies from an in-memory queue."""

    def __init__(self, reply_queue: queue.Queue[str], **kwargs: Any) -> None:
        super().__init__(**kwargs)
        self.reply_queue = reply_queue
        self.prompt_calls = 0
        self.seen_prompts: list[str] = []

    def get_human_input(
        self,
        prompt: str,
        *,
        iostream: InputStream | None = None,
    ) -> str:
        """Pull the next queued human reply instead of reading stdin."""
        self.prompt_calls += 1
        self.seen_prompts.append(prompt)
        try:
            reply = self.reply_queue.get(timeout=5.0)
        except queue.Empty as exc:
            raise RuntimeError("QueueUserProxyAgent ran out of queued replies.") from exc

        processed = self._process_human_input(reply)
        if processed is None:
            raise ValueError("safeguard_human_inputs hook returned None")
        self._human_input.append(processed)
        return processed


def _is_terminate(msg: dict[str, Any] | str) -> bool:
    return "TERMINATE" in _extract_content_text(msg)


def _build_llm_config(settings: Settings) -> dict[str, Any]:
    return {
        "config_list": [
            {
                "model": settings.llm_model,
                "api_key": settings.llm_api_key,
                "base_url": settings.llm_base_url,
                "price": [0.0, 0.0],
            }
        ],
        "timeout": 60,
        "cache_seed": None,
    }


def run_live_pipeline_checks(
    settings: Settings,
    llm_config: dict[str, Any],
    work_dir: Path,
) -> dict[str, Any]:
    """Run Checks 1 & 2: two-stage initiate_chats with code exec, hooks, and reflection."""
    hook_messages: list[dict[str, str]] = []
    summaries: list[dict[str, str]] = []

    executor = LocalCommandLineCodeExecutor(
        timeout=settings.code_timeout_seconds,
        work_dir=work_dir,
    )
    user_proxy_auto = UserProxyAgent(
        name="User_Proxy_Auto",
        human_input_mode="NEVER",
        max_consecutive_auto_reply=5,
        is_termination_msg=_is_terminate,
        code_execution_config={"executor": executor},
    )
    financial_assistant = AssistantAgent(
        name="Financial_Assistant",
        llm_config=llm_config,
        system_message=(
            "You write Python code blocks to verify calculations. "
            "Wait for execution output, then restate the exact printed results in plain text "
            "and end with TERMINATE."
        ),
    )
    researcher = AssistantAgent(
        name="Researcher",
        llm_config=llm_config,
        system_message=(
            "You review carried-over numerical findings and summarize them concisely. "
            "Do not write code. End your final message with TERMINATE."
        ),
    )

    hook = make_message_hook(hook_messages)
    for agent in (user_proxy_auto, financial_assistant, researcher):
        agent.register_hook("process_message_before_send", hook)

    stage1_task = (
        "Write a single ```python code block that prints exactly two lines:\n"
        "RESULT=<17 * 23>\n"
        "PYTHON=<sys.executable>\n"
        "Use `import sys`. After observing the execution output, restate RESULT and PYTHON "
        "in your final message and end with TERMINATE."
    )
    stage2_task = (
        "Based on the carried-over context, write a 2-sentence explanation confirming "
        "the computed RESULT value, then end with TERMINATE."
    )

    chat_results = user_proxy_auto.initiate_chats(
        [
            {
                "recipient": financial_assistant,
                "message": stage1_task,
                "max_turns": 4,
                "summary_method": make_checked_summary_method("last_msg", summaries),
            },
            {
                "recipient": researcher,
                "message": stage2_task,
                "max_turns": 2,
                "summary_method": make_checked_summary_method("reflection_with_llm", summaries),
                "summary_args": {
                    "summary_prompt": "Summarize the key finding in 1 to 2 sentences."
                },
            },
        ]
    )

    stage1_res, stage2_res = chat_results
    stage1_text = "\n".join(_extract_content_text(m) for m in stage1_res.chat_history)
    stage2_text = "\n".join(_extract_content_text(m) for m in stage2_res.chat_history)

    code_executed_ok = "exitcode: 0" in stage1_text and "RESULT=391" in stage1_text
    if not code_executed_ok:
        raise AssertionError(
            "Stage 1 code execution did not succeed with RESULT=391.\n"
            f"Transcript:\n{settings.redact_secret(stage1_text)}"
        )

    stage1_summary = stage1_res.summary.strip()
    if not stage1_summary or stage1_summary == "TERMINATE":
        raise AssertionError(f"Stage 1 summary invalid: {stage1_summary!r}")

    if "391" not in stage2_text:
        raise AssertionError(
            "Stage 2 transcript did not reference carried-over result 391.\n"
            f"Transcript:\n{settings.redact_secret(stage2_text)}"
        )

    reflection_role_used = "default(system)"
    stage2_summary = stage2_res.summary.strip()
    if not stage2_summary:
        # Retry reflection explicitly with summary_role="user" to test Gemini compatibility.
        reflection_role_used = "user"
        retry_fn = make_checked_summary_method("reflection_with_llm", summaries)
        stage2_summary = retry_fn(
            user_proxy_auto,
            researcher,
            {
                "summary_prompt": "Summarize the key finding in 1 to 2 sentences.",
                "summary_role": "user",
            },
        )
        if not stage2_summary:
            raise AssertionError(
                "Stage 2 reflection_with_llm returned empty for both default and user roles. "
                f"Captured summary attempts: {summaries}"
            )

    seen_senders = {item["sender"] for item in hook_messages}
    expected_senders = {"User_Proxy_Auto", "Financial_Assistant", "Researcher"}
    if not expected_senders.issubset(seen_senders):
        raise AssertionError(
            f"Hook missed expected senders. Expected {expected_senders}, got {seen_senders}"
        )

    python_line = next(
        (line.strip() for line in stage1_text.splitlines() if line.strip().startswith("PYTHON=")),
        "PYTHON=<not found>",
    )
    return {
        "code_executed_ok": code_executed_ok,
        "code_exec_python": python_line,
        "hook_count": len(hook_messages),
        "seen_senders": sorted(seen_senders),
        "stage1_summary": stage1_summary,
        "stage2_summary": stage2_summary,
        "reflection_role_used": reflection_role_used,
        "summary_attempts": summaries,
    }


def run_live_hitl_check(
    settings: Settings,
    llm_config: dict[str, Any],
) -> dict[str, Any]:
    """Run Check 3: live Gemini HITL queue override with max_turns=5 and 3 revisions."""
    hook_messages: list[dict[str, str]] = []
    summaries: list[dict[str, str]] = []
    reply_queue: queue.Queue[str] = queue.Queue()
    reply_queue.put("Revision 1: include the tag REV1 in the text.")
    reply_queue.put("Revision 2: include the tag REV2 in the text.")
    reply_queue.put("Revision 3: include the tag REV3 in the text.")
    reply_queue.put("exit")

    proxy = QueueUserProxyAgent(
        name="User_Proxy",
        reply_queue=reply_queue,
        human_input_mode="ALWAYS",
        max_consecutive_auto_reply=10,
        code_execution_config=False,
    )
    writer = AssistantAgent(
        name="Writer",
        llm_config=llm_config,
        system_message=(
            "You draft very short 1-sentence stock notes and revise them concisely when asked. "
            "Always keep replies under 30 words."
        ),
    )

    hook = make_message_hook(hook_messages)
    proxy.register_hook("process_message_before_send", hook)
    writer.register_hook("process_message_before_send", hook)

    result = proxy.initiate_chat(
        writer,
        message="Write a 1-sentence draft note about NVDA.",
        max_turns=5,
        summary_method=make_checked_summary_method("last_msg", summaries),
    )

    writer_msgs = [m for m in result.chat_history if m.get("name") == "Writer"]
    if proxy.prompt_calls != 4:
        raise AssertionError(
            f"Expected 4 human input prompts (draft + 3 revisions), got {proxy.prompt_calls}"
        )
    if len(writer_msgs) != 4:
        raise AssertionError(f"Expected 4 Writer replies, got {len(writer_msgs)}")
    final_summary = result.summary.strip()
    if not final_summary or final_summary.lower() == "exit":
        raise AssertionError(f"Invalid Stage 3 final summary: {final_summary!r}")

    return {
        "prompt_calls": proxy.prompt_calls,
        "writer_replies": len(writer_msgs),
        "human_inputs": list(result.human_input),
        "hook_count": len(hook_messages),
        "final_summary": settings.redact_secret(final_summary),
    }


def run_deterministic_max_turns_check() -> dict[str, Any]:
    """Run Check 4: verify exact max_turns=4 vs max_turns=5 and HITL-off max_turns=1."""

    def _make_dummy_writer() -> ConversableAgent:
        writer = ConversableAgent(
            name="Dummy_Writer",
            llm_config=False,
            human_input_mode="NEVER",
        )
        counter = {"n": 0}

        def _reply(
            recipient: ConversableAgent,
            messages: list[dict[str, Any]] | None = None,
            sender: Agent | None = None,
            config: Any | None = None,
        ) -> tuple[bool, str]:
            counter["n"] += 1
            return True, f"Draft #{counter['n']}"

        writer.register_reply([Agent, None], _reply)
        return writer

    # Case A: max_turns=4 cuts off approval after the 3rd revision.
    q4: queue.Queue[str] = queue.Queue()
    for item in ("rev1", "rev2", "rev3", "exit"):
        q4.put(item)
    p4 = QueueUserProxyAgent(
        name="Proxy_4",
        reply_queue=q4,
        human_input_mode="ALWAYS",
        max_consecutive_auto_reply=10,
        code_execution_config=False,
    )
    res4 = p4.initiate_chat(
        _make_dummy_writer(),
        message="Write draft",
        max_turns=4,
        summary_method="last_msg",
    )
    if p4.prompt_calls != 3:
        raise AssertionError(f"Expected max_turns=4 to prompt 3 times, got {p4.prompt_calls}")

    # Case B: max_turns=5 allows draft + 3 revisions + final approval ("exit").
    q5: queue.Queue[str] = queue.Queue()
    for item in ("rev1", "rev2", "rev3", "exit"):
        q5.put(item)
    p5 = QueueUserProxyAgent(
        name="Proxy_5",
        reply_queue=q5,
        human_input_mode="ALWAYS",
        max_consecutive_auto_reply=10,
        code_execution_config=False,
    )
    res5 = p5.initiate_chat(
        _make_dummy_writer(),
        message="Write draft",
        max_turns=5,
        summary_method="last_msg",
    )
    if p5.prompt_calls != 4 or res5.summary != "Draft #4":
        raise AssertionError(
            f"Expected max_turns=5 to prompt 4 times and keep Draft #4, "
            f"got prompts={p5.prompt_calls}, summary={res5.summary!r}"
        )

    # Case C: HITL off (NEVER, max_turns=1) produces 1 draft and 0 prompts.
    q_off: queue.Queue[str] = queue.Queue()
    p_off = QueueUserProxyAgent(
        name="Proxy_Off",
        reply_queue=q_off,
        human_input_mode="NEVER",
        max_consecutive_auto_reply=5,
        code_execution_config=False,
    )
    res_off = p_off.initiate_chat(
        _make_dummy_writer(),
        message="Write draft",
        max_turns=1,
        summary_method="last_msg",
    )
    if p_off.prompt_calls != 0 or res_off.summary != "Draft #1":
        raise AssertionError(
            f"Expected HITL-off to prompt 0 times and keep Draft #1, "
            f"got prompts={p_off.prompt_calls}, summary={res_off.summary!r}"
        )

    return {
        "max_turns_4_prompts": p4.prompt_calls,
        "max_turns_4_summary": res4.summary,
        "max_turns_5_prompts": p5.prompt_calls,
        "max_turns_5_summary": res5.summary,
        "hitl_off_prompts": p_off.prompt_calls,
        "hitl_off_summary": res_off.summary,
    }


def collect_versions() -> dict[str, str]:
    """Collect Python and locked package versions."""
    versions: dict[str, str] = {"python": sys.version.split()[0]}
    for pkg in TRACKED_PACKAGES:
        try:
            versions[pkg] = importlib.metadata.version(pkg)
        except importlib.metadata.PackageNotFoundError:
            versions[pkg] = "NOT INSTALLED"
    return versions


def main() -> int:
    """Run all Phase 0 compatibility checks and print a structured report."""
    settings = load_settings()
    if not settings.key_configured:
        print("FAIL: LLM_API_KEY is not configured in .env.")
        return 1

    work_dir = BASE_DIR / "workspace" / "smoke_test"
    if work_dir.exists():
        shutil.rmtree(work_dir)
    work_dir.mkdir(parents=True, exist_ok=True)

    llm_config = _build_llm_config(settings)

    print("=== Phase 0 Compatibility Smoke Test ===")
    print(f"Model: {settings.llm_model}")
    print(f"Base URL: {settings.llm_base_url}")
    print(f"Work dir: {work_dir}")

    try:
        pipeline_info = run_live_pipeline_checks(settings, llm_config, work_dir)
        print("\n[PASS] Checks 1 & 2: Live Gemini initiate_chats + code exec + hooks + reflection")
        print(f"  Code executor Python: {pipeline_info['code_exec_python']}")
        print(f"  Hook captured messages: {pipeline_info['hook_count']}")
        print(f"  Hook senders: {pipeline_info['seen_senders']}")
        print(f"  Reflection role used: {pipeline_info['reflection_role_used']}")
        print(f"  Stage 1 summary: {pipeline_info['stage1_summary']}")
        print(f"  Stage 2 summary: {pipeline_info['stage2_summary']}")
        for attempt in pipeline_info["summary_attempts"]:
            if attempt["warnings"]:
                print(
                    f"  Summary warning ({attempt['mode']}/{attempt['role']}): "
                    f"{attempt['warnings']}"
                )

        hitl_info = run_live_hitl_check(settings, llm_config)
        print("\n[PASS] Check 3: Live Gemini get_human_input override + max_turns=5")
        print(f"  Prompt calls: {hitl_info['prompt_calls']}")
        print(f"  Writer replies: {hitl_info['writer_replies']}")
        print(f"  Human inputs recorded: {hitl_info['human_inputs']}")
        print(f"  Hook captured messages: {hitl_info['hook_count']}")
        print(f"  Final summary: {hitl_info['final_summary']}")

        det_info = run_deterministic_max_turns_check()
        print("\n[PASS] Check 4: Deterministic max_turns boundary verification")
        print(
            f"  max_turns=4 -> prompts={det_info['max_turns_4_prompts']}, "
            f"summary={det_info['max_turns_4_summary']}"
        )
        print(
            f"  max_turns=5 -> prompts={det_info['max_turns_5_prompts']}, "
            f"summary={det_info['max_turns_5_summary']}"
        )
        print(
            f"  HITL off (max_turns=1) -> prompts={det_info['hitl_off_prompts']}, "
            f"summary={det_info['hitl_off_summary']}"
        )

        versions = collect_versions()
        print("\n[INFO] Check 5: Recorded Versions")
        for name, ver in versions.items():
            print(f"  {name}: {ver}")

        print("\nALL PHASE 0 CHECKS PASSED.")
        return 0
    except Exception as exc:
        print(f"\n[FAIL] {settings.redact_secret(str(exc))}")
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
