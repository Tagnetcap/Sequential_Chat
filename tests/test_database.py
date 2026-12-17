"""Tests for Phase 2 SQLite schema, repository rules, and startup recovery."""

from __future__ import annotations

import sqlite3
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.config import load_settings
from app.db import (
    ActiveRunExistsError,
    DatabaseError,
    InvalidTransitionError,
    RunNotFoundError,
    WorkflowRepository,
)
from app.main import create_app

SAMPLE_INPUTS = {
    "tickers": ["NVDA", "TSLA"],
    "timeframe_days": 30,
    "instructions": "Include a data table",
    "prompts": {
        "stage1": "Fetch stock data",
        "stage2": "Research news",
        "stage3": "Write report",
    },
}


@pytest.fixture()
def repo(tmp_path: Path) -> WorkflowRepository:
    repository = WorkflowRepository(db_path=tmp_path / "studio.db")
    repository.init_db()
    return repository


def test_schema_pragmas_and_idempotent_init(repo: WorkflowRepository) -> None:
    repo.init_db()

    with repo._connect() as conn:
        user_version = conn.execute("PRAGMA user_version;").fetchone()[0]
        journal_mode = conn.execute("PRAGMA journal_mode;").fetchone()[0]
        foreign_keys = conn.execute("PRAGMA foreign_keys;").fetchone()[0]
        busy_timeout = conn.execute("PRAGMA busy_timeout;").fetchone()[0]

    assert user_version == 1
    assert str(journal_mode).lower() == "wal"
    assert foreign_keys == 1
    assert busy_timeout == 5000


def test_create_run_creates_three_stages_atomically(repo: WorkflowRepository) -> None:
    run = repo.create_run(
        title="NVDA, TSLA (30 days)",
        inputs=SAMPLE_INPUTS,
        hitl_enabled=True,
    )

    assert run.status == "running"
    assert run.hitl_enabled is True
    assert run.revisions_used == 0
    assert run.final_report_md is None
    assert run.completed_at is None
    assert run.inputs == SAMPLE_INPUTS
    assert len(run.stages) == 3

    expected_stages = [
        (1, "Stock data", "User_Proxy_Auto", "Financial_Assistant"),
        (2, "Research", "User_Proxy_Auto", "Researcher"),
        (3, "Writing", "User_Proxy", "Writer"),
    ]
    for stage, (num, name, sender, recipient) in zip(run.stages, expected_stages, strict=True):
        assert stage.run_id == run.id
        assert stage.stage_number == num
        assert stage.stage_name == name
        assert stage.sender_agent == sender
        assert stage.recipient_agent == recipient
        assert stage.status == "pending"
        assert stage.messages == []
        assert stage.carryover_summary is None

    loaded = repo.get_run(run.id)
    assert loaded == run
    assert repo.get_run("missing-id") is None


def test_only_one_active_run_allowed(repo: WorkflowRepository) -> None:
    first = repo.create_run(title="Run 1", inputs=SAMPLE_INPUTS, hitl_enabled=True)
    assert repo.get_active_run() is not None

    with pytest.raises(ActiveRunExistsError):
        repo.create_run(title="Run 2 while running", inputs=SAMPLE_INPUTS, hitl_enabled=False)

    repo.update_run_status(first.id, "waiting_input")
    with pytest.raises(ActiveRunExistsError):
        repo.create_run(title="Run 2 while waiting", inputs=SAMPLE_INPUTS, hitl_enabled=False)

    repo.update_run_status(first.id, "completed", final_report_md="# Final report")
    assert repo.get_active_run() is None

    second = repo.create_run(title="Run 2 after complete", inputs=SAMPLE_INPUTS, hitl_enabled=False)
    repo.update_run_status(second.id, "failed", error_code="unknown")

    third = repo.create_run(title="Run 3 after fail", inputs=SAMPLE_INPUTS, hitl_enabled=False)
    assert third.status == "running"


def test_run_status_transitions_and_finished_immutability(repo: WorkflowRepository) -> None:
    run = repo.create_run(title="Transitions", inputs=SAMPLE_INPUTS, hitl_enabled=True)

    with pytest.raises(DatabaseError):
        repo.update_run_status(run.id, "completed", final_report_md="   ")

    with pytest.raises(DatabaseError):
        repo.update_run_status(run.id, "failed", error_code="")

    waiting = repo.update_run_status(run.id, "waiting_input")
    assert waiting.status == "waiting_input"
    assert waiting.completed_at is None

    drafted = repo.set_draft_report(run.id, "# Draft v1", revisions_used=1)
    assert drafted.final_report_md == "# Draft v1"
    assert drafted.revisions_used == 1

    with pytest.raises(DatabaseError):
        repo.set_draft_report(run.id, "# Draft invalid rev", revisions_used=4)

    resumed = repo.update_run_status(run.id, "running")
    assert resumed.status == "running"

    waiting_again = repo.update_run_status(run.id, "waiting_input")
    assert waiting_again.status == "waiting_input"

    failed = repo.update_run_status(run.id, "failed", error_code="review_timeout")
    assert failed.status == "failed"
    assert failed.error_code == "review_timeout"
    assert failed.completed_at is not None
    assert failed.final_report_md == "# Draft v1"

    with pytest.raises(InvalidTransitionError):
        repo.update_run_status(run.id, "completed", final_report_md="# Should fail")
    with pytest.raises(InvalidTransitionError):
        repo.update_run_status(run.id, "running")
    with pytest.raises(InvalidTransitionError):
        repo.set_draft_report(run.id, "# Cannot edit finished")

    run2 = repo.create_run(title="Completed run", inputs=SAMPLE_INPUTS, hitl_enabled=False)
    completed = repo.update_run_status(run2.id, "completed", final_report_md="# Done")
    assert completed.completed_at is not None
    with pytest.raises(InvalidTransitionError):
        repo.update_run_status(run2.id, "failed", error_code="unknown")


def test_stage_transitions_messages_and_summaries(repo: WorkflowRepository) -> None:
    run = repo.create_run(title="Stage rules", inputs=SAMPLE_INPUTS, hitl_enabled=True)

    with pytest.raises(InvalidTransitionError):
        repo.update_stage_status(run.id, 1, "completed")
    with pytest.raises(InvalidTransitionError):
        repo.append_stage_message(run.id, 1, sender="User_Proxy_Auto", content="Too early")

    s1 = repo.update_stage_status(run.id, 1, "running")
    assert s1.started_at is not None
    assert s1.ended_at is None

    msg1 = repo.append_stage_message(run.id, 1, sender="User_Proxy_Auto", content="Start")
    msg2 = repo.append_stage_message(run.id, 1, sender="Financial_Assistant", content="Done")
    assert msg1["seq"] == 1
    assert msg2["seq"] == 2

    with pytest.raises(DatabaseError):
        repo.save_stage_summary(run.id, 1, "   ")

    s1_done = repo.update_stage_status(
        run.id, 1, "completed", carryover_summary="NVDA +10%, TSLA -2%"
    )
    assert s1_done.carryover_summary == "NVDA +10%, TSLA -2%"
    assert s1_done.ended_at is not None
    assert len(s1_done.messages) == 2

    with pytest.raises(InvalidTransitionError):
        repo.update_stage_status(run.id, 1, "failed", error_code="unknown")

    repo.update_stage_status(run.id, 3, "running")
    repo.update_stage_status(run.id, 3, "waiting_input")
    with pytest.raises(DatabaseError):
        repo.save_stage_summary(run.id, 3, "Stage 3 cannot have carryover")
    with pytest.raises(DatabaseError):
        repo.update_stage_status(run.id, 3, "completed", carryover_summary="Not allowed")

    s3_resumed = repo.update_stage_status(run.id, 3, "running")
    assert s3_resumed.status == "running"
    s3_done = repo.update_stage_status(run.id, 3, "completed")
    assert s3_done.carryover_summary is None
    assert s3_done.ended_at is not None


def test_list_runs_pagination_newest_first(repo: WorkflowRepository) -> None:
    created_ids: list[str] = []
    for idx in range(3):
        run = repo.create_run(title=f"Run {idx}", inputs=SAMPLE_INPUTS, hitl_enabled=False)
        repo.update_run_status(run.id, "completed", final_report_md=f"# Report {idx}")
        created_ids.append(run.id)

    page1, total1 = repo.list_runs(limit=2, offset=0)
    page2, total2 = repo.list_runs(limit=2, offset=2)

    assert total1 == 3
    assert total2 == 3
    assert [item.id for item in page1] == [created_ids[2], created_ids[1]]
    assert [item.id for item in page2] == [created_ids[0]]

    with pytest.raises(ValueError):
        repo.list_runs(limit=0)
    with pytest.raises(ValueError):
        repo.list_runs(limit=101)
    with pytest.raises(ValueError):
        repo.list_runs(offset=-1)


def test_sqlite_cascade_delete_and_check_constraints(repo: WorkflowRepository) -> None:
    run = repo.create_run(title="Cascade check", inputs=SAMPLE_INPUTS, hitl_enabled=True)

    with repo._connect() as conn:
        with pytest.raises(sqlite3.IntegrityError):
            conn.execute(
                "UPDATE stage_executions SET messages_json = '{}' WHERE run_id = ?",
                (run.id,),
            )

    with repo._connect() as conn:
        conn.execute("DELETE FROM workflow_runs WHERE id = ?", (run.id,))

    with repo._connect() as conn:
        remaining = conn.execute(
            "SELECT COUNT(*) FROM stage_executions WHERE run_id = ?",
            (run.id,),
        ).fetchone()[0]
    assert remaining == 0


def test_startup_recovery_for_running_and_waiting_runs(tmp_path: Path) -> None:
    db_path = tmp_path / "recovery.db"
    repo = WorkflowRepository(db_path=db_path)
    repo.init_db()

    # Completed run should remain untouched.
    completed = repo.create_run(title="Finished", inputs=SAMPLE_INPUTS, hitl_enabled=False)
    repo.update_stage_status(completed.id, 1, "running")
    repo.update_stage_status(completed.id, 1, "completed", carryover_summary="S1 summary")
    repo.update_run_status(completed.id, "completed", final_report_md="# Done")

    # Active running run: stage 1 completed, stage 2 running, stage 3 pending.
    interrupted_running = repo.create_run(
        title="Interrupted mid-run", inputs=SAMPLE_INPUTS, hitl_enabled=True
    )
    repo.update_stage_status(interrupted_running.id, 1, "running")
    repo.update_stage_status(interrupted_running.id, 1, "completed", carryover_summary="S1 ok")
    repo.update_stage_status(interrupted_running.id, 2, "running")

    recovered = repo.recover_interrupted_runs()
    assert recovered == [interrupted_running.id]

    reloaded = repo.get_run(interrupted_running.id)
    assert reloaded is not None
    assert reloaded.status == "failed"
    assert reloaded.error_code == "interrupted"
    assert reloaded.completed_at is not None
    assert reloaded.stages[0].status == "completed"
    assert reloaded.stages[1].status == "failed"
    assert reloaded.stages[1].error_code == "interrupted"
    assert reloaded.stages[1].ended_at is not None
    assert reloaded.stages[2].status == "pending"

    untouched = repo.get_run(completed.id)
    assert untouched is not None
    assert untouched.status == "completed"

    # Active waiting_input run preserves its draft report and marks stage 3 interrupted.
    waiting_run = repo.create_run(
        title="Interrupted waiting", inputs=SAMPLE_INPUTS, hitl_enabled=True
    )
    repo.update_stage_status(waiting_run.id, 3, "running")
    repo.update_stage_status(waiting_run.id, 3, "waiting_input")
    repo.set_draft_report(waiting_run.id, "# Draft before crash", revisions_used=2)
    repo.update_run_status(waiting_run.id, "waiting_input")

    # Trigger recovery automatically through FastAPI lifespan startup.
    app = create_app(settings=load_settings(Path("nonexistent.env")), db_path=db_path)
    with TestClient(app, base_url="http://127.0.0.1:8000") as client:
        resp = client.get("/api/settings")
        assert resp.status_code == 200

    recovered_waiting = repo.get_run(waiting_run.id)
    assert recovered_waiting is not None
    assert recovered_waiting.status == "failed"
    assert recovered_waiting.error_code == "interrupted"
    assert recovered_waiting.final_report_md == "# Draft before crash"
    assert recovered_waiting.stages[2].status == "failed"
    assert recovered_waiting.stages[2].error_code == "interrupted"
    assert repo.get_active_run() is None


def test_missing_run_raises_not_found(repo: WorkflowRepository) -> None:
    with pytest.raises(RunNotFoundError):
        repo.update_run_status("does-not-exist", "failed", error_code="unknown")
    with pytest.raises(RunNotFoundError):
        repo.update_stage_status("does-not-exist", 1, "running")
    with pytest.raises(RunNotFoundError):
        repo.rename_run("does-not-exist", "Updated")
    with pytest.raises(RunNotFoundError):
        repo.delete_run("does-not-exist")


def test_run_history_search_rename_delete_and_clear(repo: WorkflowRepository) -> None:
    r1 = repo.create_run(title="NVDA, TSLA (30 days)", inputs=SAMPLE_INPUTS, hitl_enabled=False)
    repo.update_run_status(r1.id, "completed", final_report_md="# Done 1")

    r2 = repo.create_run(title="AAPL, MSFT (100% test)", inputs=SAMPLE_INPUTS, hitl_enabled=False)
    repo.update_run_status(r2.id, "failed", error_code="unknown")

    active = repo.create_run(title="GOOGL active", inputs=SAMPLE_INPUTS, hitl_enabled=True)

    # Filter by query (including literal % wildcard escaping) and status.
    pct_items, pct_total = repo.list_runs(query="100%")
    assert pct_total == 1
    assert [item.id for item in pct_items] == [r2.id]

    done_items, done_total = repo.list_runs(status_filter="completed")
    assert done_total == 1
    assert [item.id for item in done_items] == [r1.id]

    # Rename completed run.
    renamed = repo.rename_run(r1.id, "Nvidia vs Tesla Q4")
    assert renamed.title == "Nvidia vs Tesla Q4"
    loaded_r1 = repo.get_run(r1.id)
    assert loaded_r1 is not None
    assert loaded_r1.title == "Nvidia vs Tesla Q4"

    with pytest.raises(DatabaseError):
        repo.rename_run(r1.id, "   ")

    # Active run cannot be deleted.
    with pytest.raises(ActiveRunExistsError):
        repo.delete_run(active.id)

    # Delete finished run cascades stages.
    repo.delete_run(r1.id)
    assert repo.get_run(r1.id) is None

    # Clear finished deletes remaining finished runs while keeping active.
    cleared_ids = repo.clear_finished_runs()
    assert cleared_ids == [r2.id]
    remaining, total_remaining = repo.list_runs()
    assert total_remaining == 1
    assert [item.id for item in remaining] == [active.id]
