"""Phase 7 offline security, resilience, and edge-case hardening tests."""

from __future__ import annotations

import io
import logging
import re
from pathlib import Path
from typing import Any

import httpx
import openai
import pytest
from autogen.coding import CodeBlock
from fastapi.testclient import TestClient

from app.agents import news_tool
from app.agents.pipeline import (
    MAX_CODE_OUTPUT_CHARS,
    VenvLocalCodeExecutor,
    WorkflowInput,
    _build_llm_config,
    _classify_exception,
    _is_terminate_message,
    run_workflow,
)
from app.agents.prompts import REPORT_DISCLAIMER, build_stage_prompts
from app.config import Settings, load_settings
from app.db import WorkflowRepository
from app.main import create_app
from app.services.recorder import RecordedEvent, RunRecorder
from app.services.run_manager import RunManager, _RunSession
from scripts.seed_demo_run import seed_demo_run


def _assert_security_headers(headers: Any) -> None:
    assert headers.get("x-content-type-options") == "nosniff"
    assert headers.get("x-frame-options") == "DENY"
    assert headers.get("referrer-policy") == "no-referrer"
    csp = headers.get("content-security-policy", "")
    assert "default-src 'self'" in csp
    assert "script-src 'self'" in csp
    assert "frame-ancestors 'none'" in csp


def test_security_headers_and_cache_control_across_routes(tmp_path: Path) -> None:
    settings = Settings(
        llm_api_key="test-key",
        app_port=8000,
        code_timeout_seconds=10,
        use_docker=False,
    )
    app = create_app(settings=settings, db_path=tmp_path / "headers.db")

    with TestClient(app, base_url="http://127.0.0.1:8000") as client:
        index_resp = client.get("/")
        assert index_resp.status_code == 200
        _assert_security_headers(index_resp.headers)
        assert "/static/theme-init.js" in index_resp.text

        js_paths = re.findall(r'src="(/static/assets/[^"]+\.js)"', index_resp.text)
        assert js_paths
        static_resp = client.get(js_paths[0])
        assert static_resp.status_code == 200
        _assert_security_headers(static_resp.headers)
        assert "settings-dialog-title" in static_resp.text

        api_resp = client.get("/api/settings")
        assert api_resp.status_code == 200
        _assert_security_headers(api_resp.headers)
        assert api_resp.headers.get("cache-control") == "no-store"

        forbidden_resp = client.get("/api/settings", headers={"Host": "evil.example"})
        assert forbidden_resp.status_code == 403
        _assert_security_headers(forbidden_resp.headers)


def test_malformed_json_returns_validation_error_envelope(tmp_path: Path) -> None:
    settings = Settings(
        llm_api_key="test-key",
        app_port=8000,
        code_timeout_seconds=10,
        use_docker=False,
    )
    app = create_app(settings=settings, db_path=tmp_path / "malformed.db")

    with TestClient(app, base_url="http://127.0.0.1:8000") as client:
        bad_run = client.post(
            "/api/runs",
            content="{not-valid-json",
            headers={"Content-Type": "application/json"},
        )
        assert bad_run.status_code == 422
        assert bad_run.json()["error"]["code"] == "validation_error"

        bad_feedback = client.post(
            "/api/runs/00000000-0000-0000-0000-000000000000/feedback",
            content="{also-bad",
            headers={"Content-Type": "application/json"},
        )
        assert bad_feedback.status_code == 422
        assert bad_feedback.json()["error"]["code"] == "validation_error"


def test_traceback_redaction_for_primary_and_fallback_keys(
    tmp_path: Path,
    caplog: pytest.LogCaptureFixture,
) -> None:
    primary_secret = "AIzaSecretPrimaryTrace999"
    fallback_secret = "gsk_SecretFallbackTrace888"
    settings = Settings(
        llm_api_key=primary_secret,
        fallback_llm_api_key=fallback_secret,
        app_port=8000,
        code_timeout_seconds=10,
        use_docker=False,
    )

    repo = WorkflowRepository(db_path=tmp_path / "trace.db")
    repo.init_db()
    prompts = build_stage_prompts(["NVDA"], 30)
    run = repo.create_run(
        title="NVDA (30 days)",
        inputs={"tickers": ["NVDA"], "timeframe_days": 30, "instructions": "", "prompts": prompts},
        hitl_enabled=False,
    )
    recorder = RunRecorder(repo, run.id, redact_fn=settings.redact_secret)

    class _ExplodingClient:
        def __init__(self, config: dict[str, Any], **_kwargs: Any) -> None:
            self.model = str(config.get("model", "gemini-3.8-flash"))

        def create(self, _params: dict[str, Any]) -> Any:
            raise RuntimeError(f"leaked primary={primary_secret} fallback={fallback_secret}")

        def message_retrieval(self, response: Any) -> list[str]:
            del response
            return []

        def cost(self, response: Any) -> float:
            del response
            return 0.0

        @staticmethod
        def get_usage(response: Any) -> dict[str, Any]:
            del response
            return {"prompt_tokens": 0, "completion_tokens": 0, "total_tokens": 0, "cost": 0.0}

    with caplog.at_level(logging.ERROR, logger="app.agents.pipeline"):
        result = run_workflow(
            run_id=run.id,
            workflow_input=WorkflowInput(tickers=("NVDA",), timeframe_days=30, prompts=prompts),
            settings=settings,
            recorder=recorder,
            workspace_root=tmp_path / "ws1",
            model_client_cls=_ExplodingClient,
        )

    assert result.status == "failed"
    assert primary_secret not in (result.error_message or "")
    assert fallback_secret not in (result.error_message or "")
    assert "[REDACTED]" in caplog.text
    assert primary_secret not in caplog.text
    assert fallback_secret not in caplog.text

    caplog.clear()

    def exploding_worker(**_kwargs: Any) -> Any:
        raise ValueError(f"worker explosion with {primary_secret} and {fallback_secret}")

    app = create_app(
        settings=settings,
        db_path=tmp_path / "worker.db",
        pipeline_runner=exploding_worker,
    )
    with caplog.at_level(logging.ERROR, logger="app.services.run_manager"):
        with TestClient(app, base_url="http://127.0.0.1:8000") as client:
            created = client.post(
                "/api/runs",
                json={"tickers": ["NVDA"], "timeframe_days": 30, "hitl_enabled": False},
            )
            assert created.status_code == 201
            run_id = created.json()["id"]
            assert app.state.run_manager.wait_for_run(run_id, timeout=5.0)
            detail = client.get(f"/api/runs/{run_id}").json()

    assert detail["status"] == "failed"
    assert primary_secret not in caplog.text
    assert fallback_secret not in caplog.text
    assert "[REDACTED]" in caplog.text


def test_classify_exception_covers_auth_timeout_and_connection_errors() -> None:
    secret = "AIzaClassifySecret777"
    settings = Settings(llm_api_key=secret, fallback_llm_api_key="gsk_Fallback777")
    req = httpx.Request("POST", "https://example.com")

    auth_err = openai.AuthenticationError(
        f"Incorrect API key {secret}",
        response=httpx.Response(401, request=req),
        body=None,
    )
    code, msg = _classify_exception(auth_err, settings)
    assert code == "unknown"
    assert "Model authentication failed." in msg
    assert secret not in msg

    gemini_bad_key = openai.BadRequestError(
        f"API key not valid for {secret}",
        response=httpx.Response(400, request=req),
        body=None,
    )
    code, msg = _classify_exception(gemini_bad_key, settings)
    assert code == "unknown"
    assert "Model authentication failed." in msg
    assert secret not in msg

    gemini_pass_valid_key = openai.BadRequestError(
        "Please pass a valid API key",
        response=httpx.Response(400, request=req),
        body=None,
    )
    code, msg = _classify_exception(gemini_pass_valid_key, settings)
    assert code == "unknown"
    assert "Model authentication failed." in msg

    code, msg = _classify_exception(TimeoutError("timed out"), settings)
    assert code == "unknown"
    assert "timed out" in msg.lower()

    conn_err = openai.APIConnectionError(request=req)
    code, msg = _classify_exception(conn_err, settings)
    assert code == "unknown"
    assert "internet connection" in msg.lower()


def test_build_llm_config_retry_and_timeout_for_single_vs_dual_provider() -> None:
    single = Settings(llm_api_key="only-primary")
    single_cfg = _build_llm_config(single)
    assert single_cfg["timeout"] == 60
    assert single_cfg["config_list"][0]["max_retries"] == 2
    assert single_cfg["config_list"][0]["timeout"] == 60.0

    dual = Settings(llm_api_key="primary", fallback_llm_api_key="fallback")
    dual_cfg = _build_llm_config(dual)
    assert dual_cfg["timeout"] == 45
    assert dual_cfg["config_list"][0]["max_retries"] == 0
    assert dual_cfg["config_list"][0]["timeout"] == 25.0
    assert dual_cfg["config_list"][1]["max_retries"] == 2
    assert dual_cfg["config_list"][1]["timeout"] == 45.0


def test_is_terminate_message_ignores_code_blocks_containing_terminate() -> None:
    code_with_terminate = (
        "```python\nprint('hello')\n```\nThen restate verified metrics and end with TERMINATE."
    )
    assert _is_terminate_message(code_with_terminate) is False
    assert _is_terminate_message({"content": "Verified output: NVDA $120 USD.\nTERMINATE"}) is True


def test_code_executor_path_containment_truncation_and_unicode(tmp_path: Path) -> None:
    work_dir = tmp_path / "work"
    work_dir.mkdir()
    executor = VenvLocalCodeExecutor(timeout=10, work_dir=work_dir)

    traversal = executor.execute_code_blocks(
        [CodeBlock(code="# filename: ../escaped.py\nprint('oops')\n", language="python")]
    )
    assert traversal.exit_code == 1
    assert "not in the workspace" in traversal.output
    assert not (tmp_path / "escaped.py").exists()

    unicode_res = executor.execute_code_blocks(
        [CodeBlock(code="print('Dash \u2014 Euro \u20ac Rupee \u20b9')\n", language="python")]
    )
    assert unicode_res.exit_code == 0
    assert "Euro" in unicode_res.output

    coding_header_res = executor.execute_code_blocks(
        [CodeBlock(code="# -*- coding: utf-8 -*-\nprint('coding ok')\n", language="python")]
    )
    assert coding_header_res.exit_code == 0
    assert "coding ok" in coding_header_res.output

    big_res = executor.execute_code_blocks(
        [CodeBlock(code=f"print('A' * {MAX_CODE_OUTPUT_CHARS + 500})\n", language="python")]
    )
    assert big_res.exit_code == 0
    assert big_res.output.endswith("...[output truncated]")
    assert len(big_res.output) < MAX_CODE_OUTPUT_CHARS + 100


def test_news_tool_bounds_rss_read_size(monkeypatch: pytest.MonkeyPatch) -> None:
    read_limits: list[int | None] = []

    class _FakeResponse:
        def __init__(self, data: bytes) -> None:
            self._buf = io.BytesIO(data)

        def __enter__(self) -> _FakeResponse:
            return self

        def __exit__(self, *_args: object) -> None:
            return None

        def read(self, amt: int | None = None) -> bytes:
            read_limits.append(amt)
            return self._buf.read(amt)

    monkeypatch.setattr(
        news_tool.urllib.request,
        "urlopen",
        lambda _req, timeout=10.0: _FakeResponse(b"<rss><channel></channel></rss>"),
    )
    items = news_tool.get_news("NVDA", limit=5)
    assert items == []
    assert read_limits == [news_tool.MAX_RSS_BYTES]


def test_load_settings_validates_port_and_timeout_bounds(tmp_path: Path) -> None:
    bad_port = tmp_path / "port.env"
    bad_port.write_text("APP_PORT=70000\n", encoding="utf-8")
    with pytest.raises(ValueError, match="APP_PORT"):
        load_settings(bad_port)

    bad_timeout = tmp_path / "timeout.env"
    bad_timeout.write_text("CODE_TIMEOUT_SECONDS=999\n", encoding="utf-8")
    with pytest.raises(ValueError, match="CODE_TIMEOUT_SECONDS"):
        load_settings(bad_timeout)


def test_seed_demo_run_persists_backup_and_is_idempotent(tmp_path: Path) -> None:
    db_path = tmp_path / "demo_seed.db"
    run_id, created = seed_demo_run(db_path=db_path)
    assert created is True

    second_id, second_created = seed_demo_run(db_path=db_path)
    assert second_created is False
    assert second_id == run_id

    repo = WorkflowRepository(db_path=db_path)
    saved = repo.get_run(run_id)
    assert saved is not None
    assert saved.status == "completed"
    assert saved.final_report_md is not None
    assert saved.final_report_md.endswith(REPORT_DISCLAIMER)
    assert [stage.status for stage in saved.stages] == ["completed", "completed", "completed"]
    assert saved.stages[0].carryover_summary
    assert saved.stages[1].carryover_summary
    assert saved.stages[2].carryover_summary is None


def test_get_run_with_last_event_id_snapshots_cursor_before_db_read(tmp_path: Path) -> None:
    db_path = tmp_path / "cursor.db"
    repo = WorkflowRepository(db_path=db_path)
    repo.init_db()
    run = repo.create_run(
        title="NVDA (30 days)",
        inputs={"tickers": ["NVDA"], "timeframe_days": 30, "instructions": "", "prompts": {}},
        hitl_enabled=False,
    )
    settings = Settings(llm_api_key="test-key", app_port=8000, code_timeout_seconds=10)
    manager = RunManager(repository=repo, settings=settings, workspace_root=tmp_path / "ws")

    session = _RunSession(run_id=run.id)
    session.publish(RecordedEvent(event_id=1, event_type="stage_status", data={"stage_number": 1}))
    manager._sessions[run.id] = session

    original_get_run = repo.get_run

    def concurrent_get_run(run_id: str) -> Any:
        snapshot = original_get_run(run_id)
        session.publish(RecordedEvent(event_id=2, event_type="message", data={"seq": 1}))
        return snapshot

    repo.get_run = concurrent_get_run  # type: ignore[method-assign]
    result = manager.get_run_with_last_event_id(run.id)

    assert result is not None
    loaded_run, cursor = result
    assert loaded_run.id == run.id
    assert cursor == 1
