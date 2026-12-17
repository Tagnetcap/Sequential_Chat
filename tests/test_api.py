"""Offline unit and integration tests for Phase 4 API routes and SSE streaming."""

from __future__ import annotations

import ast
import json
import threading
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.agents.pipeline import PipelineResult, WorkflowInput
from app.config import Settings
from app.main import create_app
from app.services import RunRecorder


def _make_settings(*, api_key: str = "AIzaTestKeyForApiTests") -> Settings:
    return Settings(
        llm_api_key=api_key,
        llm_base_url="https://generativelanguage.googleapis.com/v1beta/openai/",
        llm_model="gemini-3.8-flash",
        app_port=8000,
        code_timeout_seconds=10,
        use_docker=False,
    )


def _parse_sse_frames(body: str) -> list[dict[str, Any]]:
    frames: list[dict[str, Any]] = []
    for block in body.split("\n\n"):
        if not block.strip():
            continue
        if block.startswith(":"):
            frames.append({"comment": block})
            continue
        event_id: int | None = None
        event_type = ""
        data_lines: list[str] = []
        for line in block.splitlines():
            if line.startswith("id:"):
                event_id = int(line.split(":", 1)[1].strip())
            elif line.startswith("event:"):
                event_type = line.split(":", 1)[1].strip()
            elif line.startswith("data:"):
                data_lines.append(line.split(":", 1)[1].strip())
        frames.append(
            {
                "id": event_id,
                "event": event_type,
                "data": json.loads("\n".join(data_lines)),
            }
        )
    return frames


def _build_happy_runner(
    *,
    gate: threading.Event | None = None,
    stage1_done: threading.Event | None = None,
) -> Any:
    def _runner(
        *,
        run_id: str,
        workflow_input: WorkflowInput,
        settings: Settings,
        recorder: RunRecorder,
        workspace_root: Path | None = None,
    ) -> PipelineResult:
        del settings, workspace_root
        recorder.start_stage(1)
        recorder.record_message(
            1, "User_Proxy_Auto", f"Analyze {', '.join(workflow_input.tickers)}"
        )
        recorder.record_summary(1, "NVDA +10%, TSLA -2% as of 2026-12-16.")
        recorder.complete_stage(1)
        if stage1_done is not None:
            stage1_done.set()
        if gate is not None:
            gate.wait(timeout=5.0)

        recorder.start_stage(2)
        recorder.record_message(2, "Researcher", "Headline check complete.")
        recorder.record_summary(2, "AI demand drove NVDA higher.")
        recorder.complete_stage(2)

        recorder.start_stage(3)
        recorder.record_message(3, "Writer", "Drafted report.")
        recorder.complete_stage(3)
        report = "# Report\n\nAI-generated for educational use. Not financial advice."
        recorder.complete_run(report)
        return PipelineResult(run_id=run_id, status="completed", final_report_md=report)

    return _runner


def test_prompts_and_validation_and_missing_key(tmp_path: Path) -> None:
    app_no_key = create_app(
        settings=_make_settings(api_key=""),
        db_path=tmp_path / "nokey.db",
        pipeline_runner=_build_happy_runner(),
    )
    with TestClient(app_no_key, base_url="http://127.0.0.1:8000") as client:
        prompts_resp = client.get("/api/prompts")
        assert prompts_resp.status_code == 200
        prompts_data = prompts_resp.json()
        assert set(prompts_data.keys()) == {"stage1", "stage2", "stage3"}
        assert "{tickers}" in prompts_data["stage1"]

        missing_resp = client.post("/api/runs", json={"tickers": ["NVDA"]})
        assert missing_resp.status_code == 503
        assert missing_resp.json()["error"]["code"] == "missing_key"

    app = create_app(
        settings=_make_settings(),
        db_path=tmp_path / "validation.db",
        pipeline_runner=_build_happy_runner(),
    )
    with TestClient(app, base_url="http://127.0.0.1:8000") as client:
        bad_payloads: list[dict[str, Any]] = [
            {"tickers": []},
            {"tickers": ["A", "B", "C", "D", "E", "F"]},
            {"tickers": ["BAD TICKER"]},
            {"tickers": ["NVDA"], "timeframe_days": 0},
            {"tickers": ["NVDA"], "timeframe_days": 366},
            {"tickers": ["NVDA"], "timeframe_days": True},
            {"tickers": ["NVDA"], "instructions": "x" * 501},
            {
                "tickers": ["NVDA"],
                "prompts": {"stage1": "   ", "stage2": "ok", "stage3": "ok"},
            },
            {
                "tickers": ["NVDA"],
                "prompts": {"stage1": "x" * 4001, "stage2": "ok", "stage3": "ok"},
            },
        ]
        for payload in bad_payloads:
            resp = client.post("/api/runs", json=payload)
            assert resp.status_code == 422, payload
            assert resp.json()["error"]["code"] == "validation_error"

        bad_ct = client.post(
            "/api/runs",
            content='{"tickers": ["NVDA"]}',
            headers={"Content-Type": "text/plain"},
        )
        assert bad_ct.status_code == 415
        assert bad_ct.json()["error"]["code"] == "unsupported_media_type"


def test_non_local_host_and_origin_refused_on_all_run_routes(tmp_path: Path) -> None:
    app = create_app(
        settings=_make_settings(),
        db_path=tmp_path / "sec.db",
        pipeline_runner=_build_happy_runner(),
    )
    with TestClient(app, base_url="http://127.0.0.1:8000") as client:
        for method, path in (
            ("GET", "/api/prompts"),
            ("GET", "/api/runs"),
            ("POST", "/api/runs"),
            ("GET", "/api/runs/some-id/events"),
        ):
            r_host = client.request(method, path, headers={"Host": "evil.example"})
            assert r_host.status_code == 403
            assert r_host.json()["error"]["code"] == "forbidden"

            r_origin = client.request(method, path, headers={"Origin": "https://evil.example"})
            assert r_origin.status_code == 403
            assert r_origin.json()["error"]["code"] == "forbidden"


def test_conflict_409_on_second_active_run(tmp_path: Path) -> None:
    started = threading.Event()
    release = threading.Event()
    app = create_app(
        settings=_make_settings(),
        db_path=tmp_path / "conflict.db",
        pipeline_runner=_build_happy_runner(gate=release, stage1_done=started),
    )
    with TestClient(app, base_url="http://127.0.0.1:8000") as client:
        first = client.post("/api/runs", json={"tickers": ["nvda", "tsla"], "hitl_enabled": False})
        assert first.status_code == 201
        run_id = first.json()["id"]
        assert started.wait(timeout=3.0)

        second = client.post("/api/runs", json={"tickers": ["MSFT"]})
        assert second.status_code == 409
        assert second.json()["error"]["code"] == "run_active"

        release.set()
        assert app.state.run_manager.wait_for_run(run_id, timeout=5.0)

        third = client.post("/api/runs", json={"tickers": ["MSFT"]})
        assert third.status_code == 201
        assert app.state.run_manager.wait_for_run(third.json()["id"], timeout=5.0)


def test_start_stream_inspect_history_and_not_found(tmp_path: Path) -> None:
    app = create_app(
        settings=_make_settings(),
        db_path=tmp_path / "flow.db",
        pipeline_runner=_build_happy_runner(),
    )
    with TestClient(app, base_url="http://127.0.0.1:8000") as client:
        create_resp = client.post(
            "/api/runs",
            json={
                "tickers": [" nvda ", "TSLA", "NVDA"],
                "timeframe_days": 30,
                "instructions": "Include a table",
                "hitl_enabled": False,
            },
        )
        assert create_resp.status_code == 201
        run_id = create_resp.json()["id"]
        assert app.state.run_manager.wait_for_run(run_id, timeout=5.0)

        # Replay full event stream from after=0 when resuming? Wait: completed run returns 204
        # when after=0; mid-run streaming delivers all events from 1..N. Let's verify 204 here.
        finished_sse = client.get(f"/api/runs/{run_id}/events")
        assert finished_sse.status_code == 204

        detail_resp = client.get(f"/api/runs/{run_id}")
        assert detail_resp.status_code == 200
        detail = detail_resp.json()
        assert detail["status"] == "completed"
        assert detail["inputs"]["tickers"] == ["NVDA", "TSLA"]
        assert detail["last_event_id"] > 0
        assert len(detail["stages"]) == 3
        assert detail["stages"][0]["carryover_summary"] == "NVDA +10%, TSLA -2% as of 2026-12-16."
        assert detail["stages"][2]["carryover_summary"] is None
        assert detail["final_report_md"].endswith(
            "AI-generated for educational use. Not financial advice."
        )

        # Create a second run and watch its live SSE stream to completion.
        gate = threading.Event()
        stage1_done = threading.Event()
        app.state.run_manager._pipeline_runner = _build_happy_runner(
            gate=gate, stage1_done=stage1_done
        )
        run2_resp = client.post("/api/runs", json={"tickers": ["AAPL"], "hitl_enabled": False})
        assert run2_resp.status_code == 201
        run2_id = run2_resp.json()["id"]
        assert stage1_done.wait(timeout=3.0)

        def _release_soon() -> None:
            threading.Timer(0.05, gate.set).start()

        _release_soon()
        with client.stream("GET", f"/api/runs/{run2_id}/events") as stream_resp:
            assert stream_resp.status_code == 200
            assert "text/event-stream" in stream_resp.headers["content-type"]
            body = "".join(stream_resp.iter_text())

        frames = _parse_sse_frames(body)
        event_frames = [f for f in frames if "event" in f]
        assert [f["id"] for f in event_frames] == list(range(1, len(event_frames) + 1))
        assert event_frames[0]["event"] == "stage_status"
        assert event_frames[0]["data"] == {"stage_number": 1, "status": "running"}
        assert event_frames[-1]["event"] == "run_completed"

        # History endpoint returns newest first.
        history = client.get("/api/runs?limit=10&offset=0")
        assert history.status_code == 200
        history_data = history.json()
        assert history_data["total"] == 2
        assert [item["id"] for item in history_data["items"]] == [run2_id, run_id]

        assert client.get("/api/runs/missing-id").status_code == 404
        assert client.get("/api/runs/missing-id/events").status_code == 404


def test_sse_resume_last_event_id_priority_keepalive_and_failure(tmp_path: Path) -> None:
    stage1_done = threading.Event()
    gate = threading.Event()
    app = create_app(
        settings=_make_settings(),
        db_path=tmp_path / "resume.db",
        pipeline_runner=_build_happy_runner(gate=gate, stage1_done=stage1_done),
        keepalive_seconds=0.05,
    )
    with TestClient(app, base_url="http://127.0.0.1:8000") as client:
        resp = client.post("/api/runs", json={"tickers": ["NVDA"], "hitl_enabled": False})
        run_id = resp.json()["id"]
        assert stage1_done.wait(timeout=3.0)

        detail = client.get(f"/api/runs/{run_id}").json()
        assert detail["last_event_id"] == 4

        bad_header = client.get(
            f"/api/runs/{run_id}/events",
            headers={"Last-Event-ID": "not-an-int"},
        )
        assert bad_header.status_code == 422

        # Release slightly after stream connects so at least one keepalive fires,
        # and confirm Last-Event-ID=4 takes priority over ?after=1.
        threading.Timer(0.15, gate.set).start()
        with client.stream(
            "GET",
            f"/api/runs/{run_id}/events?after=1",
            headers={"Last-Event-ID": "4"},
        ) as stream_resp:
            assert stream_resp.status_code == 200
            body = "".join(stream_resp.iter_text())

        frames = _parse_sse_frames(body)
        comments = [f for f in frames if "comment" in f]
        event_frames = [f for f in frames if "event" in f]
        assert len(comments) >= 1
        assert event_frames[0]["id"] == 5
        assert [f["id"] for f in event_frames] == list(range(5, 5 + len(event_frames)))
        assert event_frames[-1]["event"] == "run_completed"

        # Now finished: both plain and Last-Event-ID at latest return 204.
        assert client.get(f"/api/runs/{run_id}/events").status_code == 204
        latest_id = event_frames[-1]["id"]
        assert (
            client.get(
                f"/api/runs/{run_id}/events",
                headers={"Last-Event-ID": str(latest_id)},
            ).status_code
            == 204
        )

        # Failed run emits run_failed and closes.
        def _failing_runner(
            *,
            run_id: str,
            workflow_input: WorkflowInput,
            settings: Settings,
            recorder: RunRecorder,
            workspace_root: Path | None = None,
        ) -> PipelineResult:
            del workflow_input, settings, workspace_root
            recorder.start_stage(1)
            recorder.fail_run(1, "code_timeout", "Stage 1 timed out.")
            return PipelineResult(run_id=run_id, status="failed", error_code="code_timeout")

        app.state.run_manager._pipeline_runner = _failing_runner
        fail_run_resp = client.post("/api/runs", json={"tickers": ["TSLA"]})
        fail_id = fail_run_resp.json()["id"]
        assert app.state.run_manager.wait_for_run(fail_id, timeout=5.0)
        with client.stream("GET", f"/api/runs/{fail_id}/events?after=1") as fail_stream:
            fail_body = "".join(fail_stream.iter_text())
        fail_events = [f for f in _parse_sse_frames(fail_body) if "event" in f]
        assert fail_events[-1]["event"] == "run_failed"
        assert fail_events[-1]["data"]["code"] == "code_timeout"


def test_routes_contain_no_agent_imports() -> None:
    routes_path = Path(__file__).resolve().parent.parent / "app" / "api" / "routes.py"
    tree = ast.parse(routes_path.read_text(encoding="utf-8"))
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                assert not alias.name.startswith("autogen")
                assert not alias.name.startswith("app.agents")
        elif isinstance(node, ast.ImportFrom) and node.module:
            assert not node.module.startswith("autogen")
            assert not node.module.startswith("app.agents")


@pytest.mark.parametrize("bad_limit", [0, 101])
def test_list_runs_query_bounds(tmp_path: Path, bad_limit: int) -> None:
    app = create_app(
        settings=_make_settings(),
        db_path=tmp_path / "bounds.db",
        pipeline_runner=_build_happy_runner(),
    )
    with TestClient(app, base_url="http://127.0.0.1:8000") as client:
        resp = client.get(f"/api/runs?limit={bad_limit}")
        assert resp.status_code == 422


def test_run_history_crud_and_filters_api(tmp_path: Path) -> None:
    ws_root = tmp_path / "ws"
    app = create_app(
        settings=_make_settings(),
        db_path=tmp_path / "history_crud.db",
        workspace_root=ws_root,
        pipeline_runner=_build_happy_runner(),
    )
    with TestClient(app, base_url="http://127.0.0.1:8000") as client:
        run1_id = client.post(
            "/api/runs",
            json={"tickers": ["NVDA", "TSLA"], "timeframe_days": 30, "hitl_enabled": False},
        ).json()["id"]
        assert app.state.run_manager.wait_for_run(run1_id, timeout=5.0)
        (ws_root / run1_id).mkdir(parents=True, exist_ok=True)

        run2_id = client.post(
            "/api/runs",
            json={"tickers": ["AAPL"], "timeframe_days": 14, "hitl_enabled": False},
        ).json()["id"]
        assert app.state.run_manager.wait_for_run(run2_id, timeout=5.0)

        # Search query + status filter.
        filtered = client.get("/api/runs?q=AAPL&status=completed").json()
        assert filtered["total"] == 1
        assert [item["id"] for item in filtered["items"]] == [run2_id]

        # Rename run via PATCH.
        bad_ct = client.patch(
            f"/api/runs/{run1_id}",
            content='{"title":"x"}',
            headers={"Content-Type": "text/plain"},
        )
        assert bad_ct.status_code == 415

        bad_title = client.patch(f"/api/runs/{run1_id}", json={"title": "   "})
        assert bad_title.status_code == 422

        missing_patch = client.patch("/api/runs/missing-id", json={"title": "Renamed"})
        assert missing_patch.status_code == 404

        renamed = client.patch(f"/api/runs/{run1_id}", json={"title": "Semiconductor Note"})
        assert renamed.status_code == 200
        assert renamed.json()["title"] == "Semiconductor Note"

        # Delete single finished run also removes its workspace folder.
        assert client.delete("/api/runs/missing-id").status_code == 404
        deleted = client.delete(f"/api/runs/{run1_id}")
        assert deleted.status_code == 200
        assert deleted.json() == {"deleted": 1}
        assert not (ws_root / run1_id).exists()
        assert client.get(f"/api/runs/{run1_id}").status_code == 404

        # Start an active run and confirm active delete is 409 while clear finished preserves it.
        gate = threading.Event()
        stage1_done = threading.Event()
        app.state.run_manager._pipeline_runner = _build_happy_runner(
            gate=gate, stage1_done=stage1_done
        )
        active_id = client.post(
            "/api/runs",
            json={"tickers": ["GOOGL"], "hitl_enabled": False},
        ).json()["id"]
        assert stage1_done.wait(timeout=3.0)

        active_del = client.delete(f"/api/runs/{active_id}")
        assert active_del.status_code == 409
        assert active_del.json()["error"]["code"] == "run_active"

        cleared = client.delete("/api/runs")
        assert cleared.status_code == 200
        assert cleared.json() == {"deleted": 1}

        gate.set()
        assert app.state.run_manager.wait_for_run(active_id, timeout=5.0)
        remaining = client.get("/api/runs").json()
        assert remaining["total"] == 1
        assert [item["id"] for item in remaining["items"]] == [active_id]
