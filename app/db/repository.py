"""SQLite persistence layer. Only this module executes SQL."""

from __future__ import annotations

import json
import sqlite3
import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from app.config import BASE_DIR

DEFAULT_DB_PATH = BASE_DIR / "data" / "studio.db"
SCHEMA_PATH = Path(__file__).resolve().parent / "schema.sql"

STAGE_DEFINITIONS: tuple[tuple[int, str, str, str], ...] = (
    (1, "Stock data", "User_Proxy_Auto", "Financial_Assistant"),
    (2, "Research", "User_Proxy_Auto", "Researcher"),
    (3, "Writing", "User_Proxy", "Writer"),
)

ALLOWED_RUN_TRANSITIONS: dict[str, frozenset[str]] = {
    "running": frozenset({"waiting_input", "completed", "failed"}),
    "waiting_input": frozenset({"running", "completed", "failed"}),
    "completed": frozenset(),
    "failed": frozenset(),
}

ALLOWED_STAGE_TRANSITIONS: dict[str, frozenset[str]] = {
    "pending": frozenset({"running"}),
    "running": frozenset({"waiting_input", "completed", "failed"}),
    "waiting_input": frozenset({"running", "completed", "failed"}),
    "completed": frozenset(),
    "failed": frozenset(),
}


class DatabaseError(Exception):
    """Base error for persistence rule violations."""


class ActiveRunExistsError(DatabaseError):
    """Raised when attempting to create a run while another run is active."""


class InvalidTransitionError(DatabaseError):
    """Raised when a run or stage transition violates DATABASE.md rules."""


class RunNotFoundError(DatabaseError):
    """Raised when a requested run or stage row does not exist."""


@dataclass(frozen=True)
class StageRecord:
    """Persisted stage execution row."""

    id: str
    run_id: str
    stage_number: int
    stage_name: str
    sender_agent: str
    recipient_agent: str
    status: str
    messages: list[dict[str, Any]]
    carryover_summary: str | None
    error_code: str | None
    error_message: str | None
    started_at: str | None
    ended_at: str | None


@dataclass(frozen=True)
class RunSummaryRecord:
    """Compact run row for history listings."""

    id: str
    title: str
    status: str
    created_at: str


@dataclass(frozen=True)
class RunRecord:
    """Persisted workflow run with its ordered stage executions."""

    id: str
    title: str
    inputs: dict[str, Any]
    hitl_enabled: bool
    status: str
    revisions_used: int
    final_report_md: str | None
    error_code: str | None
    created_at: str
    completed_at: str | None
    stages: tuple[StageRecord, ...]


def _utc_now() -> str:
    """Return current UTC timestamp formatted as ISO 8601."""
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%fZ")


def _escape_like(value: str) -> str:
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def _row_to_stage(row: sqlite3.Row) -> StageRecord:
    return StageRecord(
        id=str(row["id"]),
        run_id=str(row["run_id"]),
        stage_number=int(row["stage_number"]),
        stage_name=str(row["stage_name"]),
        sender_agent=str(row["sender_agent"]),
        recipient_agent=str(row["recipient_agent"]),
        status=str(row["status"]),
        messages=list(json.loads(str(row["messages_json"]))),
        carryover_summary=(
            str(row["carryover_summary"]) if row["carryover_summary"] is not None else None
        ),
        error_code=str(row["error_code"]) if row["error_code"] is not None else None,
        error_message=str(row["error_message"]) if row["error_message"] is not None else None,
        started_at=str(row["started_at"]) if row["started_at"] is not None else None,
        ended_at=str(row["ended_at"]) if row["ended_at"] is not None else None,
    )


def _row_to_run(row: sqlite3.Row, stages: tuple[StageRecord, ...]) -> RunRecord:
    return RunRecord(
        id=str(row["id"]),
        title=str(row["title"]),
        inputs=dict(json.loads(str(row["inputs_json"]))),
        hitl_enabled=bool(row["hitl_enabled"]),
        status=str(row["status"]),
        revisions_used=int(row["revisions_used"]),
        final_report_md=(
            str(row["final_report_md"]) if row["final_report_md"] is not None else None
        ),
        error_code=str(row["error_code"]) if row["error_code"] is not None else None,
        created_at=str(row["created_at"]),
        completed_at=str(row["completed_at"]) if row["completed_at"] is not None else None,
        stages=stages,
    )


class WorkflowRepository:
    """Thread-safe SQLite repository opening one connection per operation."""

    def __init__(self, db_path: Path | None = None) -> None:
        self.db_path = db_path if db_path is not None else DEFAULT_DB_PATH

    @contextmanager
    def _connect(self) -> Iterator[sqlite3.Connection]:
        conn = sqlite3.connect(self.db_path)
        conn.row_factory = sqlite3.Row
        try:
            conn.execute("PRAGMA foreign_keys = ON;")
            conn.execute("PRAGMA busy_timeout = 5000;")
            yield conn
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()

    def _fetch_stages(self, conn: sqlite3.Connection, run_id: str) -> tuple[StageRecord, ...]:
        rows = conn.execute(
            """
            SELECT id, run_id, stage_number, stage_name, sender_agent, recipient_agent,
                   status, messages_json, carryover_summary, error_code, error_message,
                   started_at, ended_at
            FROM stage_executions
            WHERE run_id = ?
            ORDER BY stage_number ASC
            """,
            (run_id,),
        ).fetchall()
        return tuple(_row_to_stage(row) for row in rows)

    def _fetch_run_row(self, conn: sqlite3.Connection, run_id: str) -> sqlite3.Row:
        row = conn.execute(
            """
            SELECT id, title, inputs_json, hitl_enabled, status, revisions_used,
                   final_report_md, error_code, created_at, completed_at
            FROM workflow_runs
            WHERE id = ?
            """,
            (run_id,),
        ).fetchone()
        if not isinstance(row, sqlite3.Row):
            raise RunNotFoundError(f"Run {run_id!r} was not found.")
        return row

    def _fetch_stage_row(
        self, conn: sqlite3.Connection, run_id: str, stage_number: int
    ) -> sqlite3.Row:
        row = conn.execute(
            """
            SELECT id, run_id, stage_number, stage_name, sender_agent, recipient_agent,
                   status, messages_json, carryover_summary, error_code, error_message,
                   started_at, ended_at
            FROM stage_executions
            WHERE run_id = ? AND stage_number = ?
            """,
            (run_id, stage_number),
        ).fetchone()
        if not isinstance(row, sqlite3.Row):
            raise RunNotFoundError(f"Stage {stage_number} for run {run_id!r} was not found.")
        return row

    def init_db(self) -> None:
        """Create database file, enable WAL mode, and apply schema.sql."""
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        schema_sql = SCHEMA_PATH.read_text(encoding="utf-8")
        with self._connect() as conn:
            conn.execute("PRAGMA journal_mode = WAL;")
            conn.executescript(schema_sql)

    def recover_interrupted_runs(self) -> list[str]:
        """Mark active runs and their unfinished active stages as failed (`interrupted`)."""
        now = _utc_now()
        with self._connect() as conn:
            active_rows = conn.execute(
                """
                SELECT id FROM workflow_runs
                WHERE status IN ('running', 'waiting_input')
                """
            ).fetchall()
            recovered_ids = [str(row["id"]) for row in active_rows]
            if not recovered_ids:
                return []

            placeholders = ", ".join("?" for _ in recovered_ids)
            conn.execute(
                f"""
                UPDATE stage_executions
                SET status = 'failed',
                    error_code = 'interrupted',
                    error_message = 'Run was interrupted when the app stopped.',
                    ended_at = ?
                WHERE run_id IN ({placeholders})
                  AND status IN ('running', 'waiting_input')
                """,
                (now, *recovered_ids),
            )
            conn.execute(
                f"""
                UPDATE workflow_runs
                SET status = 'failed',
                    error_code = 'interrupted',
                    completed_at = ?
                WHERE id IN ({placeholders})
                """,
                (now, *recovered_ids),
            )
            return recovered_ids

    def create_run(
        self,
        *,
        title: str,
        inputs: dict[str, Any],
        hitl_enabled: bool,
    ) -> RunRecord:
        """Create a workflow run and its 3 pending stage rows in one transaction."""
        run_id = str(uuid.uuid4())
        created_at = _utc_now()
        inputs_json = json.dumps(inputs)
        hitl_int = 1 if hitl_enabled else 0

        try:
            with self._connect() as conn:
                conn.execute(
                    """
                    INSERT INTO workflow_runs (
                        id, title, inputs_json, hitl_enabled, status,
                        revisions_used, final_report_md, error_code, created_at, completed_at
                    )
                    VALUES (?, ?, ?, ?, 'running', 0, NULL, NULL, ?, NULL)
                    """,
                    (run_id, title, inputs_json, hitl_int, created_at),
                )
                for stage_number, stage_name, sender_agent, recipient_agent in STAGE_DEFINITIONS:
                    conn.execute(
                        """
                        INSERT INTO stage_executions (
                            id, run_id, stage_number, stage_name, sender_agent, recipient_agent,
                            status, messages_json, carryover_summary, error_code, error_message,
                            started_at, ended_at
                        )
                        VALUES (?, ?, ?, ?, ?, ?, 'pending', '[]', NULL, NULL, NULL, NULL, NULL)
                        """,
                        (
                            str(uuid.uuid4()),
                            run_id,
                            stage_number,
                            stage_name,
                            sender_agent,
                            recipient_agent,
                        ),
                    )
                run_row = self._fetch_run_row(conn, run_id)
                stages = self._fetch_stages(conn, run_id)
                return _row_to_run(run_row, stages)
        except sqlite3.IntegrityError as exc:
            if "idx_workflow_runs_single_active" in str(exc) or "UNIQUE constraint failed" in str(
                exc
            ):
                raise ActiveRunExistsError("Another workflow run is already active.") from exc
            raise DatabaseError(f"Failed to create workflow run: {exc}") from exc

    def get_run(self, run_id: str) -> RunRecord | None:
        """Return a run with its 3 ordered stages, or None if not found."""
        with self._connect() as conn:
            row = conn.execute(
                """
                SELECT id, title, inputs_json, hitl_enabled, status, revisions_used,
                       final_report_md, error_code, created_at, completed_at
                FROM workflow_runs
                WHERE id = ?
                """,
                (run_id,),
            ).fetchone()
            if row is None:
                return None
            stages = self._fetch_stages(conn, run_id)
            return _row_to_run(row, stages)

    def get_active_run(self) -> RunRecord | None:
        """Return the currently active (`running` or `waiting_input`) run, if any."""
        with self._connect() as conn:
            row = conn.execute(
                """
                SELECT id, title, inputs_json, hitl_enabled, status, revisions_used,
                       final_report_md, error_code, created_at, completed_at
                FROM workflow_runs
                WHERE status IN ('running', 'waiting_input')
                LIMIT 1
                """
            ).fetchone()
            if row is None:
                return None
            stages = self._fetch_stages(conn, str(row["id"]))
            return _row_to_run(row, stages)

    def list_runs(
        self,
        *,
        limit: int = 20,
        offset: int = 0,
        query: str | None = None,
        status_filter: str | None = None,
    ) -> tuple[list[RunSummaryRecord], int]:
        """Return paginated run summaries newest first and total matching count."""
        if not 1 <= limit <= 100:
            raise ValueError("limit must be between 1 and 100.")
        if offset < 0:
            raise ValueError("offset must be non-negative.")

        clauses: list[str] = []
        params: list[Any] = []
        cleaned_query = (query or "").strip()
        if cleaned_query:
            clauses.append("LOWER(title) LIKE LOWER(?) ESCAPE '\\'")
            params.append(f"%{_escape_like(cleaned_query)}%")
        if status_filter is not None:
            clauses.append("status = ?")
            params.append(status_filter)

        where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""

        with self._connect() as conn:
            total_row = conn.execute(
                f"SELECT COUNT(*) AS total FROM workflow_runs {where_sql}",
                params,
            ).fetchone()
            total = int(total_row["total"]) if total_row is not None else 0
            rows = conn.execute(
                f"""
                SELECT id, title, status, created_at
                FROM workflow_runs
                {where_sql}
                ORDER BY created_at DESC, rowid DESC
                LIMIT ? OFFSET ?
                """,
                (*params, limit, offset),
            ).fetchall()
            items = [
                RunSummaryRecord(
                    id=str(row["id"]),
                    title=str(row["title"]),
                    status=str(row["status"]),
                    created_at=str(row["created_at"]),
                )
                for row in rows
            ]
            return items, total

    def rename_run(self, run_id: str, new_title: str) -> RunSummaryRecord:
        """Update the title of an existing run and return its compact summary."""
        cleaned = new_title.strip()
        if not 1 <= len(cleaned) <= 120:
            raise DatabaseError("Run title must be between 1 and 120 characters.")

        with self._connect() as conn:
            self._fetch_run_row(conn, run_id)
            conn.execute(
                """
                UPDATE workflow_runs
                SET title = ?
                WHERE id = ?
                """,
                (cleaned, run_id),
            )
            updated = self._fetch_run_row(conn, run_id)
            return RunSummaryRecord(
                id=str(updated["id"]),
                title=str(updated["title"]),
                status=str(updated["status"]),
                created_at=str(updated["created_at"]),
            )

    def delete_run(self, run_id: str) -> None:
        """Delete a finished run (and its cascaded stages); refuse active runs."""
        with self._connect() as conn:
            row = self._fetch_run_row(conn, run_id)
            if str(row["status"]) in {"running", "waiting_input"}:
                raise ActiveRunExistsError("Cannot delete an active workflow run.")
            conn.execute("DELETE FROM workflow_runs WHERE id = ?", (run_id,))

    def clear_finished_runs(self) -> list[str]:
        """Delete all completed or failed runs and return their IDs."""
        with self._connect() as conn:
            rows = conn.execute(
                """
                SELECT id FROM workflow_runs
                WHERE status IN ('completed', 'failed')
                """
            ).fetchall()
            deleted_ids = [str(row["id"]) for row in rows]
            if not deleted_ids:
                return []
            placeholders = ", ".join("?" for _ in deleted_ids)
            conn.execute(
                f"DELETE FROM workflow_runs WHERE id IN ({placeholders})",
                deleted_ids,
            )
            return deleted_ids

    def update_run_status(
        self,
        run_id: str,
        new_status: str,
        *,
        final_report_md: str | None = None,
        error_code: str | None = None,
    ) -> RunRecord:
        """Transition a run's status according to DATABASE.md rules."""
        with self._connect() as conn:
            row = self._fetch_run_row(conn, run_id)
            current_status = str(row["status"])
            allowed = ALLOWED_RUN_TRANSITIONS.get(current_status, frozenset())
            if new_status not in allowed:
                raise InvalidTransitionError(
                    f"Cannot transition run from {current_status!r} to {new_status!r}."
                )

            resolved_report = (
                final_report_md if final_report_md is not None else row["final_report_md"]
            )
            if new_status == "completed":
                if resolved_report is None or not str(resolved_report).strip():
                    raise DatabaseError("Completed runs must have a non-empty final_report_md.")
                resolved_error = None
                completed_at: str | None = _utc_now()
            elif new_status == "failed":
                if error_code is None or not error_code.strip():
                    raise DatabaseError("Failed runs must specify an error_code.")
                resolved_error = error_code.strip()
                completed_at = _utc_now()
            else:
                if error_code is not None:
                    raise DatabaseError("Only failed runs may set error_code.")
                resolved_error = None
                completed_at = None

            conn.execute(
                """
                UPDATE workflow_runs
                SET status = ?,
                    final_report_md = ?,
                    error_code = ?,
                    completed_at = ?
                WHERE id = ?
                """,
                (new_status, resolved_report, resolved_error, completed_at, run_id),
            )
            updated_row = self._fetch_run_row(conn, run_id)
            stages = self._fetch_stages(conn, run_id)
            return _row_to_run(updated_row, stages)

    def set_draft_report(
        self,
        run_id: str,
        draft_md: str,
        *,
        revisions_used: int | None = None,
    ) -> RunRecord:
        """Store or update the Stage 3 draft report on an active run."""
        if not draft_md.strip():
            raise DatabaseError("Draft report cannot be empty.")
        if revisions_used is not None and not 0 <= revisions_used <= 3:
            raise DatabaseError("revisions_used must be between 0 and 3.")

        with self._connect() as conn:
            row = self._fetch_run_row(conn, run_id)
            current_status = str(row["status"])
            if current_status not in {"running", "waiting_input"}:
                raise InvalidTransitionError(
                    f"Cannot update draft report on finished run in status {current_status!r}."
                )

            next_revisions = (
                int(row["revisions_used"]) if revisions_used is None else revisions_used
            )
            conn.execute(
                """
                UPDATE workflow_runs
                SET final_report_md = ?,
                    revisions_used = ?
                WHERE id = ?
                """,
                (draft_md, next_revisions, run_id),
            )
            updated_row = self._fetch_run_row(conn, run_id)
            stages = self._fetch_stages(conn, run_id)
            return _row_to_run(updated_row, stages)

    def update_stage_status(
        self,
        run_id: str,
        stage_number: int,
        new_status: str,
        *,
        carryover_summary: str | None = None,
        error_code: str | None = None,
        error_message: str | None = None,
    ) -> StageRecord:
        """Transition a stage's status and persist optional summary or failure info."""
        with self._connect() as conn:
            row = self._fetch_stage_row(conn, run_id, stage_number)
            current_status = str(row["status"])
            allowed = ALLOWED_STAGE_TRANSITIONS.get(current_status, frozenset())
            if new_status not in allowed:
                raise InvalidTransitionError(
                    f"Cannot transition stage {stage_number} from {current_status!r} "
                    f"to {new_status!r}."
                )

            started_at = row["started_at"]
            ended_at = row["ended_at"]
            now = _utc_now()
            if new_status == "running" and started_at is None:
                started_at = now
            if new_status in {"completed", "failed"}:
                ended_at = now

            resolved_summary = row["carryover_summary"]
            if carryover_summary is not None:
                if stage_number == 3:
                    raise DatabaseError("Stage 3 carryover_summary must remain null.")
                if not carryover_summary.strip():
                    raise DatabaseError("carryover_summary cannot be empty.")
                resolved_summary = carryover_summary

            if new_status == "failed":
                if error_code is None or not error_code.strip():
                    raise DatabaseError("Failed stages must specify an error_code.")
                resolved_code: str | None = error_code.strip()
                resolved_msg: str | None = error_message or ""
            else:
                if error_code is not None or error_message is not None:
                    raise DatabaseError("Only failed stages may set error_code or error_message.")
                resolved_code = None
                resolved_msg = None

            conn.execute(
                """
                UPDATE stage_executions
                SET status = ?,
                    carryover_summary = ?,
                    error_code = ?,
                    error_message = ?,
                    started_at = ?,
                    ended_at = ?
                WHERE run_id = ? AND stage_number = ?
                """,
                (
                    new_status,
                    resolved_summary,
                    resolved_code,
                    resolved_msg,
                    started_at,
                    ended_at,
                    run_id,
                    stage_number,
                ),
            )
            return _row_to_stage(self._fetch_stage_row(conn, run_id, stage_number))

    def append_stage_message(
        self,
        run_id: str,
        stage_number: int,
        *,
        sender: str,
        content: str,
        created_at: str | None = None,
    ) -> dict[str, Any]:
        """Append a transcript message to an active stage and return the saved entry."""
        with self._connect() as conn:
            row = self._fetch_stage_row(conn, run_id, stage_number)
            status = str(row["status"])
            if status not in {"running", "waiting_input"}:
                raise InvalidTransitionError(
                    f"Cannot append message to stage {stage_number} in status {status!r}."
                )

            messages: list[dict[str, Any]] = list(json.loads(str(row["messages_json"])))
            entry: dict[str, Any] = {
                "seq": len(messages) + 1,
                "sender": sender,
                "content": content,
                "created_at": created_at or _utc_now(),
            }
            messages.append(entry)
            conn.execute(
                """
                UPDATE stage_executions
                SET messages_json = ?
                WHERE run_id = ? AND stage_number = ?
                """,
                (json.dumps(messages), run_id, stage_number),
            )
            return entry

    def save_stage_summary(
        self,
        run_id: str,
        stage_number: int,
        carryover_summary: str,
    ) -> StageRecord:
        """Persist a non-empty carryover summary on Stage 1 or Stage 2."""
        if stage_number not in {1, 2}:
            raise DatabaseError("carryover_summary is only valid for stages 1 and 2.")
        if not carryover_summary.strip():
            raise DatabaseError("carryover_summary cannot be empty.")

        with self._connect() as conn:
            row = self._fetch_stage_row(conn, run_id, stage_number)
            status = str(row["status"])
            if status in {"pending", "failed"}:
                raise InvalidTransitionError(
                    f"Cannot save summary on stage {stage_number} in status {status!r}."
                )
            conn.execute(
                """
                UPDATE stage_executions
                SET carryover_summary = ?
                WHERE run_id = ? AND stage_number = ?
                """,
                (carryover_summary, run_id, stage_number),
            )
            return _row_to_stage(self._fetch_stage_row(conn, run_id, stage_number))
