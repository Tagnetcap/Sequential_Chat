"""Offline unit and integration tests for Phase 6 human-in-the-loop review."""

from __future__ import annotations

import ast
import json
import queue
import threading
import time
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient

from app.agents.hitl import DEFAULT_REVIEW_TIMEOUT_SECONDS
from app.agents.pipeline import PipelineResult, WorkflowInput, run_workflow
from app.agents.prompts import REPORT_DISCLAIMER, STAGE2_REFLECTION_PROMPT
from app.config import Settings
from app.main import create_app
from app.services import RunRecorder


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


def _make_fake_model_client() -> type[Any]:
    class _HitlFakeModelClient:
        def __init__(self, config: dict[str, Any], **_kwargs: Any) -> None:
            self.model = str(config.get("model", "fake-gemini"))

        def create(self, params: dict[str, Any]) -> _FakeResponse:
            messages = list(params.get("messages", []))
            sys_prompt = str(messages[0].get("content", "")) if messages else ""
            joined = "\n".join(str(m.get("content", "")) for m in messages)
            last_content = str(messages[-1].get("content", "")) if messages else ""

            if STAGE2_REFLECTION_PROMPT in last_content:
                reply = "NVDA gained +8.0% on AI demand."
            elif "Financial_Assistant" in sys_prompt:
                if "exitcode: 0" not in joined:
                    reply = "```python\nprint('NVDA: $140.00 USD (+8.0%) as of 2026-12-16')\n```"
                else:
                    reply = "NVDA: $140.00 USD (+8.0%) as of 2026-12-16. TERMINATE"
            elif "Researcher" in sys_prompt:
                if "exitcode: 0" not in joined:
                    reply = "```python\nprint('HITL_NEWS_OK')\n```"
                else:
                    reply = "News confirmed AI demand for NVDA. TERMINATE"
            elif "Writer" in sys_prompt:
                user_turns = [m for m in messages if m.get("role") == "user"]
                rev_num = max(0, len(user_turns) - 1)
                if rev_num == 0:
                    reply = "# Initial Draft\n\nNVDA gained +8.0%."
                else:
                    reply = f"# Draft Rev {rev_num}\n\nApplied feedback: {last_content}"
            else:
                raise AssertionError(f"Unexpected prompt: {sys_prompt}")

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

    return _HitlFakeModelClient


def _make_hitl_runner(workspace_root: Path) -> Any:
    client_cls = _make_fake_model_client()

    def _runner(
        *,
        run_id: str,
        workflow_input: WorkflowInput,
        settings: Settings,
        recorder: RunRecorder,
        workspace_root: Path | None = workspace_root,
        reply_queue: queue.Queue[str] | None = None,
        on_waiting_input: Callable[[int, str, bool], None] | None = None,
        on_resumed: Callable[[], None] | None = None,
        review_timeout_seconds: float = DEFAULT_REVIEW_TIMEOUT_SECONDS,
    ) -> PipelineResult:
        return run_workflow(
            run_id=run_id,
            workflow_input=workflow_input,
            settings=settings,
            recorder=recorder,
            workspace_root=workspace_root,
            model_client_cls=client_cls,
            reply_queue=reply_queue,
            on_waiting_input=on_waiting_input,
            on_resumed=on_resumed,
            review_timeout_seconds=review_timeout_seconds,
        )

    return _runner


def _make_settings() -> Settings:
    return Settings(
        llm_api_key="AIzaHitlTestKey",
        llm_base_url="https://generativelanguage.googleapis.com/v1beta/openai/",
        llm_model="gemini-3.8-flash",
        app_port=8000,
        code_timeout_seconds=10,
        use_docker=False,
    )


def _create_hitl_app(tmp_path: Path, *, review_timeout_seconds: float = 10.0) -> Any:
    return create_app(
        settings=_make_settings(),
        db_path=tmp_path / "hitl.db",
        workspace_root=tmp_path / "workspace",
        pipeline_runner=_make_hitl_runner(tmp_path / "workspace"),
        review_timeout_seconds=review_timeout_seconds,
    )


def _wait_until_waiting(
    client: TestClient,
    run_id: str,
    expected_revision: int,
    timeout: float = 5.0,
) -> dict[str, Any]:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        resp = client.get(f"/api/runs/{run_id}")
        assert resp.status_code == 200
        data = resp.json()
        if data["status"] == "waiting_input" and data["revisions_used"] == expected_revision:
            return dict(data)
        time.sleep(0.02)
    raise AssertionError(
        f"Run {run_id} did not reach waiting_input revision {expected_revision} within {timeout}s"
    )


def _parse_sse_frames(body: str) -> list[dict[str, Any]]:
    frames: list[dict[str, Any]] = []
    for block in body.split("\n\n"):
        if not block.strip() or block.startswith(":"):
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


def test_hitl_approve_initial_draft(tmp_path: Path) -> None:
    app = _create_hitl_app(tmp_path)
    with TestClient(app, base_url="http://127.0.0.1:8000") as client:
        run_id = client.post("/api/runs", json={"tickers": ["NVDA"], "hitl_enabled": True}).json()[
            "id"
        ]
        waiting = _wait_until_waiting(client, run_id, expected_revision=0)
        assert waiting["final_report_md"].startswith("# Initial Draft")
        assert waiting["stages"][2]["status"] == "waiting_input"

        approve_resp = client.post(
            f"/api/runs/{run_id}/feedback",
            json={"action": "approve", "text": "", "revision": 0},
        )
        assert approve_resp.status_code == 202
        assert approve_resp.json() == {"status": "accepted"}
        assert app.state.run_manager.wait_for_run(run_id, timeout=5.0)

        done = client.get(f"/api/runs/{run_id}").json()
        assert done["status"] == "completed"
        assert done["revisions_used"] == 0
        assert done["stages"][2]["status"] == "completed"
        assert done["final_report_md"].startswith("# Initial Draft")
        assert done["final_report_md"].endswith(REPORT_DISCLAIMER)


def test_hitl_revise_then_approve(tmp_path: Path) -> None:
    app = _create_hitl_app(tmp_path)
    with TestClient(app, base_url="http://127.0.0.1:8000") as client:
        run_id = client.post("/api/runs", json={"tickers": ["NVDA"], "hitl_enabled": True}).json()[
            "id"
        ]
        _wait_until_waiting(client, run_id, expected_revision=0)

        revise_resp = client.post(
            f"/api/runs/{run_id}/feedback",
            json={"action": "revise", "text": "Add risks section", "revision": 0},
        )
        assert revise_resp.status_code == 202

        rev1 = _wait_until_waiting(client, run_id, expected_revision=1)
        assert "Add risks section" in rev1["final_report_md"]

        approve_resp = client.post(
            f"/api/runs/{run_id}/feedback",
            json={"action": "approve", "revision": 1},
        )
        assert approve_resp.status_code == 202
        assert app.state.run_manager.wait_for_run(run_id, timeout=5.0)

        done = client.get(f"/api/runs/{run_id}").json()
        assert done["status"] == "completed"
        assert done["revisions_used"] == 1
        assert "Add risks section" in done["final_report_md"]
        assert done["final_report_md"].endswith(REPORT_DISCLAIMER)


def test_hitl_three_revision_limit_and_max_turns_5(tmp_path: Path) -> None:
    app = _create_hitl_app(tmp_path)
    with TestClient(app, base_url="http://127.0.0.1:8000") as client:
        run_id = client.post("/api/runs", json={"tickers": ["NVDA"], "hitl_enabled": True}).json()[
            "id"
        ]

        for rev in (0, 1, 2):
            _wait_until_waiting(client, run_id, expected_revision=rev)
            resp = client.post(
                f"/api/runs/{run_id}/feedback",
                json={"action": "revise", "text": f"Feedback round {rev + 1}", "revision": rev},
            )
            assert resp.status_code == 202

        # After 3 revisions, Stage 3 (max_turns=5) still prompts for final approval!
        rev3 = _wait_until_waiting(client, run_id, expected_revision=3)
        assert "Feedback round 3" in rev3["final_report_md"]

        # Revising at revision 3 must be refused.
        blocked_revise = client.post(
            f"/api/runs/{run_id}/feedback",
            json={"action": "revise", "text": "One more", "revision": 3},
        )
        assert blocked_revise.status_code == 422
        assert blocked_revise.json()["error"]["code"] == "validation_error"

        approve_resp = client.post(
            f"/api/runs/{run_id}/feedback",
            json={"action": "approve", "revision": 3},
        )
        assert approve_resp.status_code == 202
        assert app.state.run_manager.wait_for_run(run_id, timeout=5.0)

        done = client.get(f"/api/runs/{run_id}").json()
        assert done["status"] == "completed"
        assert done["revisions_used"] == 3
        assert "Feedback round 3" in done["final_report_md"]
        assert done["final_report_md"].endswith(REPORT_DISCLAIMER)


def test_hitl_stale_double_feedback_validation_and_security(tmp_path: Path) -> None:
    app = _create_hitl_app(tmp_path)
    with TestClient(app, base_url="http://127.0.0.1:8000") as client:
        missing = client.post(
            "/api/runs/missing-id/feedback",
            json={"action": "approve", "revision": 0},
        )
        assert missing.status_code == 404
        assert missing.json()["error"]["code"] == "not_found"

        run_id = client.post("/api/runs", json={"tickers": ["NVDA"], "hitl_enabled": True}).json()[
            "id"
        ]
        _wait_until_waiting(client, run_id, expected_revision=0)

        # Validation checks
        for bad_body in (
            {"action": "revise", "text": "   ", "revision": 0},
            {"action": "revise", "text": "x" * 1001, "revision": 0},
            {"action": "revise", "text": "ok", "revision": True},
            {"action": "invalid", "text": "ok", "revision": 0},
        ):
            r = client.post(f"/api/runs/{run_id}/feedback", json=bad_body)
            assert r.status_code == 422
            assert r.json()["error"]["code"] == "validation_error"

        # Non-local host/origin and non-JSON checks
        assert (
            client.post(
                f"/api/runs/{run_id}/feedback",
                json={"action": "approve", "revision": 0},
                headers={"Host": "evil.example"},
            ).status_code
            == 403
        )
        assert (
            client.post(
                f"/api/runs/{run_id}/feedback",
                content="approve",
                headers={"Content-Type": "text/plain"},
            ).status_code
            == 415
        )

        # Stale revision rejected with 409 not_waiting
        stale = client.post(
            f"/api/runs/{run_id}/feedback",
            json={"action": "approve", "revision": 1},
        )
        assert stale.status_code == 409
        assert stale.json()["error"]["code"] == "not_waiting"

        # Valid approval clears waiting_revision atomically; immediate double submit returns 409
        first = client.post(
            f"/api/runs/{run_id}/feedback",
            json={"action": "approve", "revision": 0},
        )
        assert first.status_code == 202

        second = client.post(
            f"/api/runs/{run_id}/feedback",
            json={"action": "approve", "revision": 0},
        )
        assert second.status_code == 409
        assert second.json()["error"]["code"] == "not_waiting"
        assert app.state.run_manager.wait_for_run(run_id, timeout=5.0)

        # Finished run also refuses feedback with 409 not_waiting
        after_finish = client.post(
            f"/api/runs/{run_id}/feedback",
            json={"action": "approve", "revision": 0},
        )
        assert after_finish.status_code == 409
        assert after_finish.json()["error"]["code"] == "not_waiting"


def test_hitl_review_timeout_preserves_draft(tmp_path: Path) -> None:
    app = _create_hitl_app(tmp_path, review_timeout_seconds=0.15)
    with TestClient(app, base_url="http://127.0.0.1:8000") as client:
        run_id = client.post("/api/runs", json={"tickers": ["NVDA"], "hitl_enabled": True}).json()[
            "id"
        ]
        assert app.state.run_manager.wait_for_run(run_id, timeout=5.0)

        failed = client.get(f"/api/runs/{run_id}").json()
        assert failed["status"] == "failed"
        assert failed["error_code"] == "review_timeout"
        assert failed["final_report_md"].startswith("# Initial Draft")
        assert failed["stages"][0]["status"] == "completed"
        assert failed["stages"][1]["status"] == "completed"
        assert failed["stages"][2]["status"] == "failed"
        assert failed["stages"][2]["error_code"] == "review_timeout"


def test_hitl_refresh_while_waiting_resumes_and_completes(tmp_path: Path) -> None:
    app = _create_hitl_app(tmp_path)
    with TestClient(app, base_url="http://127.0.0.1:8000") as client:
        run_id = client.post("/api/runs", json={"tickers": ["NVDA"], "hitl_enabled": True}).json()[
            "id"
        ]
        waiting = _wait_until_waiting(client, run_id, expected_revision=0)
        cursor = waiting["last_event_id"]
        assert cursor > 0
        assert waiting["final_report_md"].startswith("# Initial Draft")

        def _approve_soon() -> None:
            client.post(
                f"/api/runs/{run_id}/feedback",
                json={"action": "approve", "revision": 0},
            )

        threading.Timer(0.1, _approve_soon).start()
        with client.stream("GET", f"/api/runs/{run_id}/events?after={cursor}") as stream_resp:
            assert stream_resp.status_code == 200
            body = "".join(stream_resp.iter_text())

        frames = _parse_sse_frames(body)
        assert all(f["id"] > cursor for f in frames)
        event_types = [f["event"] for f in frames]
        assert "stage_status" in event_types
        assert event_types[-1] == "run_completed"
        assert frames[-1]["data"]["final_report_md"].endswith(REPORT_DISCLAIMER)


def test_hitl_module_has_no_web_imports() -> None:
    forbidden = {"app.api", "fastapi", "starlette", "uvicorn"}
    hitl_path = Path(__file__).resolve().parent.parent / "app" / "agents" / "hitl.py"
    tree = ast.parse(hitl_path.read_text(encoding="utf-8"))
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                assert alias.name.split(".")[0] not in forbidden
                assert not alias.name.startswith("app.api")
        elif isinstance(node, ast.ImportFrom) and node.module:
            assert node.module.split(".")[0] not in forbidden
            assert not node.module.startswith("app.api")
