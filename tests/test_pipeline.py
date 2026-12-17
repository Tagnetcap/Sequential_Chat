"""Offline unit and integration tests for Phase 3 agent pipeline."""

from __future__ import annotations

import ast
import io
import os
import urllib.error
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import httpx
import openai
import pytest

from app.agents import news_tool
from app.agents.pipeline import (
    PipelineResult,
    WorkflowInput,
    _build_llm_config,
    _cli_main,
    run_workflow,
)
from app.agents.prompts import (
    REPORT_DISCLAIMER,
    STAGE2_REFLECTION_PROMPT,
    build_stage_prompts,
    ensure_report_disclaimer,
    validate_tickers,
)
from app.config import Settings
from app.db import WorkflowRepository
from app.services.recorder import RunRecorder


@dataclass
class _FakeMessage:
    content: str
    function_call: None = None
    tool_calls: None = None


@dataclass
class _FakeChoice:
    message: _FakeMessage


@dataclass
class _FakeUsage:
    prompt_tokens: int = 10
    completion_tokens: int = 10
    total_tokens: int = 20


@dataclass
class _FakeResponse:
    choices: list[_FakeChoice]
    model: str = "fake-gemini"
    usage: _FakeUsage | None = None
    cost: float = 0.0


def _make_fake_model_client(
    responder: Callable[[list[dict[str, Any]]], str],
    *,
    class_name: str = "_FakeModelClient",
) -> type[Any]:
    """Build an isolated AutoGen ModelClient class backed by `responder`."""

    class _FakeModelClient:
        def __init__(self, config: dict[str, Any], **_kwargs: Any) -> None:
            self.model = str(config.get("model", "fake-gemini"))

        def create(self, params: dict[str, Any]) -> _FakeResponse:
            messages = list(params.get("messages", []))
            reply = responder(messages)
            return _FakeResponse(
                choices=[_FakeChoice(message=_FakeMessage(content=reply))],
                model=self.model,
                usage=_FakeUsage(),
            )

        def message_retrieval(self, response: _FakeResponse) -> list[str]:
            return [choice.message.content for choice in response.choices]

        def cost(self, response: _FakeResponse) -> float:
            del response
            return 0.0

        @staticmethod
        def get_usage(response: _FakeResponse) -> dict[str, Any]:
            return {
                "prompt_tokens": 10,
                "completion_tokens": 10,
                "total_tokens": 20,
                "cost": 0.0,
                "model": response.model,
            }

    _FakeModelClient.__name__ = class_name
    _FakeModelClient.__qualname__ = class_name
    return _FakeModelClient


def _make_settings(
    *,
    api_key: str = "AIzaFakeSecretKeyForTestingOnly",
    code_timeout_seconds: int = 10,
) -> Settings:
    return Settings(
        llm_api_key=api_key,
        llm_base_url="https://generativelanguage.googleapis.com/v1beta/openai/",
        llm_model="gemini-3.8-flash",
        app_port=8000,
        code_timeout_seconds=code_timeout_seconds,
        use_docker=False,
    )


def _setup_run(
    tmp_path: Path,
    *,
    tickers: list[str] | None = None,
    instructions: str = "Highlight revenue growth.",
    settings: Settings | None = None,
) -> tuple[WorkflowRepository, str, RunRecorder, WorkflowInput, Settings]:
    resolved_settings = settings or _make_settings()
    repo = WorkflowRepository(db_path=tmp_path / "studio.db")
    repo.init_db()
    resolved_tickers = tickers or ["NVDA", "TSLA"]
    prompts = build_stage_prompts(resolved_tickers, 30, instructions=instructions)
    run = repo.create_run(
        title=f"{', '.join(resolved_tickers)} (30 days)",
        inputs={
            "tickers": resolved_tickers,
            "timeframe_days": 30,
            "instructions": instructions,
            "prompts": prompts,
        },
        hitl_enabled=False,
    )
    recorder = RunRecorder(repo, run.id, redact_fn=resolved_settings.redact_secret)
    workflow_input = WorkflowInput(
        tickers=tuple(resolved_tickers),
        timeframe_days=30,
        instructions=instructions,
        hitl_enabled=False,
        prompts=prompts,
    )
    return repo, run.id, recorder, workflow_input, resolved_settings


def _run_offline_pipeline(
    tmp_path: Path,
    responder: Callable[[list[dict[str, Any]]], str],
    *,
    tickers: list[str] | None = None,
    instructions: str = "Highlight revenue growth.",
    settings: Settings | None = None,
) -> tuple[PipelineResult, WorkflowRepository, RunRecorder]:
    repo, run_id, recorder, workflow_input, resolved_settings = _setup_run(
        tmp_path,
        tickers=tickers,
        instructions=instructions,
        settings=settings,
    )
    client_cls = _make_fake_model_client(responder)
    result = run_workflow(
        run_id=run_id,
        workflow_input=workflow_input,
        settings=resolved_settings,
        recorder=recorder,
        workspace_root=tmp_path / "workspace",
        model_client_cls=client_cls,
    )
    return result, repo, recorder


def _message_role_system(messages: list[dict[str, Any]]) -> str:
    return str(messages[0].get("content", "")) if messages else ""


def _all_text(messages: list[dict[str, Any]]) -> str:
    return "\n".join(str(m.get("content", "")) for m in messages)


def test_fake_llm_full_three_stage_run(tmp_path: Path) -> None:
    def responder(messages: list[dict[str, Any]]) -> str:
        sys_prompt = _message_role_system(messages)
        joined = _all_text(messages)
        last_content = str(messages[-1].get("content", ""))

        if STAGE2_REFLECTION_PROMPT in last_content:
            return (
                "NVDA gained +12.50% and TSLA fell -3.20% as of 2026-12-15. "
                "Headlines attributed NVDA's strength to AI server demand."
            )

        if "Financial_Assistant" in sys_prompt:
            if "exitcode: 0" not in joined:
                return (
                    "```python\n"
                    "print('NVDA: $142.50 USD (+12.50%) as of 2026-12-15')\n"
                    "print('TSLA: $310.10 USD (-3.20%) as of 2026-12-15')\n"
                    "```"
                )
            return (
                "Verified metrics (as of 2026-12-15): NVDA $142.50 USD (+12.50%), "
                "TSLA $310.10 USD (-3.20%). TERMINATE"
            )

        if "Researcher" in sys_prompt:
            if "exitcode: 0" not in joined:
                return (
                    "```python\n"
                    "import news_tool\n"
                    "assert hasattr(news_tool, 'get_news')\n"
                    "print('NEWS_READY NVDA: AI demand surges')\n"
                    "```"
                )
            return (
                "News findings: NVDA rose on AI demand surges (TechWire); "
                "TSLA dipped on margin caution (MarketDesk). TERMINATE"
            )

        if "Writer" in sys_prompt:
            assert "NVDA $142.50 USD (+12.50%)" in joined
            assert "AI server demand" in joined
            assert "Highlight revenue growth." in joined
            return (
                "# NVDA vs TSLA (30 Days)\n\n"
                "| Ticker | Price | 30-Day Change | As-Of Date |\n"
                "|---|---:|---:|---|\n"
                "| NVDA | $142.50 USD | +12.50% | 2026-12-15 |\n"
                "| TSLA | $310.10 USD | -3.20% | 2026-12-15 |\n\n"
                "NVDA saw strong revenue growth driven by AI demand surges (TechWire)."
            )

        raise AssertionError(f"Unexpected prompt: {sys_prompt}")

    result, repo, recorder = _run_offline_pipeline(tmp_path, responder)

    assert result.status == "completed"
    assert result.models_used == {
        1: ("gemini-3.8-flash",),
        2: ("gemini-3.8-flash",),
        3: ("gemini-3.8-flash",),
    }
    assert result.work_dir is not None
    assert (result.work_dir / "news_tool.py").exists()
    assert result.final_report_md is not None
    assert result.final_report_md.endswith(REPORT_DISCLAIMER)

    saved = repo.get_run(result.run_id)
    assert saved is not None
    assert saved.status == "completed"
    assert saved.final_report_md == result.final_report_md

    s1, s2, s3 = saved.stages
    assert s1.status == "completed"
    assert s1.carryover_summary is not None and "NVDA $142.50" in s1.carryover_summary
    assert [m["seq"] for m in s1.messages] == list(range(1, len(s1.messages) + 1))

    assert s2.status == "completed"
    assert s2.carryover_summary is not None and "AI server demand" in s2.carryover_summary
    assert [m["seq"] for m in s2.messages] == list(range(1, len(s2.messages) + 1))

    assert s3.status == "completed"
    assert s3.carryover_summary is None
    assert len(s3.messages) == 2

    event_types = [ev.event_type for ev in recorder.events]
    assert event_types[0] == "stage_status"
    assert "summary" in event_types
    assert event_types[-1] == "run_completed"
    assert [ev.event_id for ev in recorder.events] == list(range(1, len(recorder.events) + 1))


def test_empty_stage1_summary_fails_run_and_keeps_later_stages_pending(tmp_path: Path) -> None:
    def responder(messages: list[dict[str, Any]]) -> str:
        sys_prompt = _message_role_system(messages)
        if "Financial_Assistant" in sys_prompt:
            return "TERMINATE"
        raise AssertionError("Later stages must not run after Stage 1 empty summary")

    result, repo, recorder = _run_offline_pipeline(tmp_path, responder)

    assert result.status == "failed"
    assert result.error_code == "empty_summary"

    saved = repo.get_run(result.run_id)
    assert saved is not None
    assert saved.status == "failed"
    assert saved.error_code == "empty_summary"
    assert saved.stages[0].status == "failed"
    assert saved.stages[0].error_code == "empty_summary"
    assert saved.stages[1].status == "pending"
    assert saved.stages[2].status == "pending"
    assert recorder.events[-1].event_type == "run_failed"
    assert recorder.events[-1].data["code"] == "empty_summary"


def test_empty_stage2_reflection_summary_fails_stage2_preserving_stage1(tmp_path: Path) -> None:
    def responder(messages: list[dict[str, Any]]) -> str:
        sys_prompt = _message_role_system(messages)
        joined = _all_text(messages)
        last_content = str(messages[-1].get("content", ""))

        if STAGE2_REFLECTION_PROMPT in last_content:
            return "   "
        if "Financial_Assistant" in sys_prompt:
            if "exitcode: 0" not in joined:
                return "```python\nprint('NVDA: $142.50 USD (+12.50%) as of 2026-12-15')\n```"
            return "NVDA: $142.50 USD (+12.50%) as of 2026-12-15. TERMINATE"
        if "Researcher" in sys_prompt:
            if "exitcode: 0" not in joined:
                return "```python\nprint('RESEARCH_OK')\n```"
            return "Some raw research output. TERMINATE"
        raise AssertionError("Stage 3 must not run after Stage 2 empty summary")

    result, repo, _recorder = _run_offline_pipeline(tmp_path, responder)

    assert result.status == "failed"
    assert result.error_code == "empty_summary"
    saved = repo.get_run(result.run_id)
    assert saved is not None
    assert saved.stages[0].status == "completed"
    assert saved.stages[1].status == "failed"
    assert saved.stages[1].error_code == "empty_summary"
    assert saved.stages[2].status == "pending"


def test_code_timeout_fails_stage_and_records_timeout_output(tmp_path: Path) -> None:
    def responder(messages: list[dict[str, Any]]) -> str:
        sys_prompt = _message_role_system(messages)
        if "Financial_Assistant" in sys_prompt:
            return "```python\nimport time\ntime.sleep(5)\n```"
        raise AssertionError("Stage 2 must not run after Stage 1 timeout")

    result, repo, recorder = _run_offline_pipeline(
        tmp_path,
        responder,
        settings=_make_settings(code_timeout_seconds=1),
    )

    assert result.status == "failed"
    assert result.error_code == "code_timeout"

    saved = repo.get_run(result.run_id)
    assert saved is not None
    assert saved.status == "failed"
    assert saved.error_code == "code_timeout"
    assert saved.stages[0].status == "failed"
    assert saved.stages[0].error_code == "code_timeout"
    assert any("timed out" in m["content"].lower() for m in saved.stages[0].messages)
    assert saved.stages[1].status == "pending"
    assert saved.stages[2].status == "pending"
    assert recorder.events[-1].event_type == "run_failed"


def test_news_tool_parses_rss_and_handles_empty_or_failed_feeds(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    sample_rss = b"""<?xml version="1.0" encoding="UTF-8"?>
    <rss version="2.0">
      <channel>
        <title>Google News</title>
        <item>
          <title>NVDA beats estimates - MarketWatch</title>
          <link>https://example.com/nvda-1</link>
          <pubDate>Tue, 15 Dec 2026 12:00:00 GMT</pubDate>
          <source url="https://marketwatch.com">MarketWatch</source>
        </item>
      </channel>
    </rss>"""

    requested_urls: list[str] = []

    def fake_urlopen(req: Any, timeout: float = 10.0) -> io.BytesIO:
        del timeout
        requested_urls.append(req.full_url)
        return io.BytesIO(sample_rss)

    monkeypatch.setattr(news_tool.urllib.request, "urlopen", fake_urlopen)
    items = news_tool.get_news("nvda", limit=5)
    assert len(items) == 1
    assert items[0] == {
        "title": "NVDA beats estimates - MarketWatch",
        "source": "MarketWatch",
        "published": "Tue, 15 Dec 2026 12:00:00 GMT",
        "link": "https://example.com/nvda-1",
    }
    assert requested_urls[0].startswith("https://news.google.com/rss/search?q=NVDA+stock")

    def failing_urlopen(req: Any, timeout: float = 10.0) -> Any:
        del req, timeout
        raise urllib.error.URLError("offline")

    monkeypatch.setattr(news_tool.urllib.request, "urlopen", failing_urlopen)
    assert news_tool.get_news("NVDA") == []
    assert news_tool.get_news("BAD TICKER!!") == []


def test_pipeline_handles_no_news_gracefully(tmp_path: Path) -> None:
    def responder(messages: list[dict[str, Any]]) -> str:
        sys_prompt = _message_role_system(messages)
        joined = _all_text(messages)
        last_content = str(messages[-1].get("content", ""))

        if STAGE2_REFLECTION_PROMPT in last_content:
            return "No recent news found for NVDA."

        if "Financial_Assistant" in sys_prompt:
            if "exitcode: 0" not in joined:
                return "```python\nprint('NVDA: $142.50 USD (+2.00%) as of 2026-12-15')\n```"
            return "NVDA: $142.50 USD (+2.00%) as of 2026-12-15. TERMINATE"

        if "Researcher" in sys_prompt:
            if "exitcode: 0" not in joined:
                return (
                    "```python\n"
                    "import news_tool\n"
                    "def _boom(*_a, **_kw):\n"
                    "    raise OSError('offline')\n"
                    "news_tool.urllib.request.urlopen = _boom\n"
                    "items = news_tool.get_news('NVDA', limit=5)\n"
                    "print('ITEMS:', items)\n"
                    "```"
                )
            return "No recent news found for NVDA. TERMINATE"

        if "Writer" in sys_prompt:
            assert "No recent news found for NVDA." in joined
            return "# NVDA (30 Days)\n\nNo recent news found for NVDA."

        raise AssertionError(f"Unexpected prompt: {sys_prompt}")

    result, repo, _recorder = _run_offline_pipeline(
        tmp_path,
        responder,
        tickers=["NVDA"],
        instructions="",
    )

    assert result.status == "completed"
    saved = repo.get_run(result.run_id)
    assert saved is not None
    assert saved.stages[1].carryover_summary == "No recent news found for NVDA."
    assert saved.final_report_md is not None
    assert "No recent news found for NVDA." in saved.final_report_md
    assert saved.final_report_md.endswith(REPORT_DISCLAIMER)


def test_missing_key_and_rate_limit_classification_and_redaction(tmp_path: Path) -> None:
    repo, run_id, recorder, workflow_input, _ = _setup_run(
        tmp_path,
        settings=_make_settings(api_key=""),
    )
    missing_result = run_workflow(
        run_id=run_id,
        workflow_input=workflow_input,
        settings=_make_settings(api_key=""),
        recorder=recorder,
        workspace_root=tmp_path / "workspace",
        model_client_cls=None,
    )
    assert missing_result.status == "failed"
    assert missing_result.error_code == "missing_key"
    saved_missing = repo.get_run(run_id)
    assert saved_missing is not None
    assert saved_missing.error_code == "missing_key"

    secret = "AIzaVerySecretKeyValue999"

    def rate_limit_responder(_messages: list[dict[str, Any]]) -> str:
        req = httpx.Request("POST", "https://example.com")
        resp = httpx.Response(429, request=req)
        raise openai.RateLimitError(
            f"429 rate limit with key {secret}",
            response=resp,
            body=None,
        )

    rate_result, rate_repo, _ = _run_offline_pipeline(
        tmp_path / "rate_case",
        rate_limit_responder,
        settings=_make_settings(api_key=secret),
    )
    assert rate_result.status == "failed"
    assert rate_result.error_code == "rate_limit"
    assert rate_result.error_message is not None
    assert secret not in rate_result.error_message
    assert "LLM_API_KEY" not in os.environ
    saved_rate = rate_repo.get_run(rate_result.run_id)
    assert saved_rate is not None
    assert saved_rate.stages[0].error_code == "rate_limit"


def test_prompts_disclaimer_idempotency_and_layer_isolation() -> None:
    with_disclaimer = ensure_report_disclaimer("Report body")
    assert with_disclaimer == f"Report body\n\n{REPORT_DISCLAIMER}"
    assert ensure_report_disclaimer(with_disclaimer) == with_disclaimer

    assert validate_tickers([" nvda ", "BRK.B", "nvda"]) == ["NVDA", "BRK.B"]
    with pytest.raises(ValueError):
        validate_tickers(["INVALID TICKER"])

    forbidden = {"app.api", "fastapi", "starlette", "uvicorn"}
    agents_dir = Path(__file__).resolve().parent.parent / "app" / "agents"
    for py_file in agents_dir.glob("*.py"):
        tree = ast.parse(py_file.read_text(encoding="utf-8"))
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                for alias in node.names:
                    assert alias.name.split(".")[0] not in forbidden, py_file.name
                    assert not alias.name.startswith("app.api"), py_file.name
            elif isinstance(node, ast.ImportFrom) and node.module:
                assert node.module.split(".")[0] not in forbidden, py_file.name
                assert not node.module.startswith("app.api"), py_file.name


def test_build_llm_config_and_automatic_fallback_on_rate_limit(
    tmp_path: Path, caplog: pytest.LogCaptureFixture
) -> None:
    single_settings = _make_settings(api_key="primary-only")
    single_cfg = _build_llm_config(single_settings)
    assert len(single_cfg["config_list"]) == 1
    assert single_cfg["config_list"][0]["model"] == "gemini-3.8-flash"

    dual_settings = Settings(
        llm_api_key="primary-key",
        llm_base_url="https://generativelanguage.googleapis.com/v1beta/openai/",
        llm_model="gemini-3.8-flash",
        fallback_llm_api_key="fallback-key",
        fallback_llm_base_url="https://api.groq.com/openai/v1",
        fallback_llm_model="llama-3.3-70b-versatile",
        app_port=8000,
        code_timeout_seconds=10,
        use_docker=False,
    )
    dual_cfg = _build_llm_config(dual_settings)
    assert len(dual_cfg["config_list"]) == 2
    assert dual_cfg["config_list"][0]["model"] == "gemini-3.8-flash"
    assert dual_cfg["config_list"][1]["model"] == "llama-3.3-70b-versatile"

    primary_attempts = {"count": 0}

    def primary_rate_limited(_messages: list[dict[str, Any]]) -> str:
        primary_attempts["count"] += 1
        req = httpx.Request("POST", "https://generativelanguage.googleapis.com")
        resp = httpx.Response(429, request=req)
        raise openai.RateLimitError("Primary 429", response=resp, body=None)

    def fallback_responder(messages: list[dict[str, Any]]) -> str:
        sys_prompt = _message_role_system(messages)
        joined = _all_text(messages)
        last_content = str(messages[-1].get("content", ""))
        if STAGE2_REFLECTION_PROMPT in last_content:
            return "NVDA rose +5.0% on Groq fallback."
        if "Financial_Assistant" in sys_prompt:
            if "exitcode: 0" not in joined:
                return "```python\nprint('NVDA: $140.00 USD (+5.0%) as of 2026-12-15')\n```"
            return "NVDA: $140.00 USD (+5.0%) as of 2026-12-15. TERMINATE"
        if "Researcher" in sys_prompt:
            if "exitcode: 0" not in joined:
                return "```python\nprint('GROQ_NEWS_OK')\n```"
            return "Groq fallback verified news for NVDA. TERMINATE"
        if "Writer" in sys_prompt:
            return "# Fallback Report\n\nNVDA gained +5.0%."
        raise AssertionError(f"Unexpected prompt: {sys_prompt}")

    repo, run_id, recorder, workflow_input, _ = _setup_run(
        tmp_path,
        tickers=["NVDA"],
        settings=dual_settings,
    )
    with caplog.at_level("INFO", logger="app.agents.pipeline"):
        result = run_workflow(
            run_id=run_id,
            workflow_input=workflow_input,
            settings=dual_settings,
            recorder=recorder,
            workspace_root=tmp_path / "workspace",
            model_client_cls=_make_fake_model_client(
                primary_rate_limited,
                class_name="_PrimaryFakeClient",
            ),
            fallback_model_client_cls=_make_fake_model_client(
                fallback_responder,
                class_name="_FallbackFakeClient",
            ),
        )

    assert primary_attempts["count"] > 0
    assert result.status == "completed"
    assert result.models_used == {
        1: ("llama-3.3-70b-versatile",),
        2: ("llama-3.3-70b-versatile",),
        3: ("llama-3.3-70b-versatile",),
    }
    for stage_num in (1, 2, 3):
        assert (
            f"Run {run_id} stage {stage_num} served by model(s): llama-3.3-70b-versatile"
            in caplog.text
        )
    assert result.final_report_md is not None
    assert result.final_report_md.endswith(REPORT_DISCLAIMER)
    saved = repo.get_run(run_id)
    assert saved is not None
    assert saved.status == "completed"
    assert all(stage.status == "completed" for stage in saved.stages)


def test_stage1_without_code_execution_fails_with_code_failed(tmp_path: Path) -> None:
    def responder(messages: list[dict[str, Any]]) -> str:
        sys_prompt = _message_role_system(messages)
        if "Financial_Assistant" in sys_prompt:
            return "NVDA: $142.50 USD (+12.50%) as of 2026-12-15. TERMINATE"
        raise AssertionError("Stage 2 must not run when Stage 1 skips Python execution")

    result, repo, recorder = _run_offline_pipeline(tmp_path, responder)

    assert result.status == "failed"
    assert result.error_code == "code_failed"
    saved = repo.get_run(result.run_id)
    assert saved is not None
    assert saved.status == "failed"
    assert saved.stages[0].status == "failed"
    assert saved.stages[0].error_code == "code_failed"
    assert saved.stages[1].status == "pending"
    assert saved.stages[2].status == "pending"
    assert recorder.events[-1].event_type == "run_failed"
    assert recorder.events[-1].data["code"] == "code_failed"


def test_cli_main_does_not_fail_active_web_run_without_flag(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    db_path = tmp_path / "live.db"
    repo = WorkflowRepository(db_path=db_path)
    repo.init_db()
    active_run = repo.create_run(
        title="NVDA (30 days)",
        inputs={"tickers": ["NVDA"], "timeframe_days": 30, "instructions": "", "prompts": {}},
        hitl_enabled=False,
    )

    monkeypatch.setattr("sys.argv", ["pipeline.py", "--tickers", "AAPL", "--db-path", str(db_path)])
    exit_code = _cli_main()

    assert exit_code == 1
    reloaded = repo.get_run(active_run.id)
    assert reloaded is not None
    assert reloaded.status == "running"
