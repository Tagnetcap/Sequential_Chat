"""Seed the completed offline backup run into SQLite using WorkflowRepository."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any

BASE_DIR = Path(__file__).resolve().parent.parent
if str(BASE_DIR) not in sys.path:
    sys.path.insert(0, str(BASE_DIR))

from app.agents.prompts import ensure_report_disclaimer  # noqa: E402
from app.db import WorkflowRepository  # noqa: E402

DEFAULT_SOURCE_PATH = BASE_DIR / "docs" / "demo_backup_run.json"


def seed_demo_run(
    *,
    source_path: Path = DEFAULT_SOURCE_PATH,
    db_path: Path | None = None,
    force: bool = False,
) -> tuple[str, bool]:
    """Seed the sanitized backup run if not already present; return `(run_id, created)`."""
    data: dict[str, Any] = json.loads(source_path.read_text(encoding="utf-8"))
    title = str(data["title"])
    inputs = dict(data["inputs"])
    hitl_enabled = bool(data.get("hitl_enabled", False))
    final_report_md = ensure_report_disclaimer(str(data["final_report_md"]))
    stages_data: list[dict[str, Any]] = list(data["stages"])

    repo = WorkflowRepository(db_path=db_path)
    repo.init_db()

    if not force:
        existing_items, _ = repo.list_runs(limit=100, offset=0)
        for item in existing_items:
            if item.title == title and item.status == "completed":
                return item.id, False

    run = repo.create_run(
        title=title,
        inputs=inputs,
        hitl_enabled=hitl_enabled,
    )

    for stage_entry in sorted(stages_data, key=lambda item: int(item["stage_number"])):
        stage_number = int(stage_entry["stage_number"])
        repo.update_stage_status(run.id, stage_number, "running")
        for msg in stage_entry.get("messages", []):
            repo.append_stage_message(
                run.id,
                stage_number,
                sender=str(msg["sender"]),
                content=str(msg["content"]),
                created_at=str(msg.get("created_at") or "") or None,
            )
        carryover_summary = stage_entry.get("carryover_summary")
        if stage_number in {1, 2} and isinstance(carryover_summary, str) and carryover_summary:
            repo.save_stage_summary(run.id, stage_number, carryover_summary)
        repo.update_stage_status(run.id, stage_number, "completed")

    repo.update_run_status(run.id, "completed", final_report_md=final_report_md)
    return run.id, True


def main() -> int:
    """CLI entrypoint for seeding the offline demo backup run."""
    parser = argparse.ArgumentParser(description="Seed the offline demo backup run.")
    parser.add_argument(
        "--source",
        type=Path,
        default=DEFAULT_SOURCE_PATH,
        help="Path to the exported backup JSON file.",
    )
    parser.add_argument(
        "--db-path",
        type=Path,
        default=None,
        help="Optional SQLite DB path override (defaults to data/studio.db).",
    )
    parser.add_argument(
        "--force",
        action="store_true",
        help="Insert another copy even if a completed run with the same title already exists.",
    )
    args = parser.parse_args()

    run_id, created = seed_demo_run(
        source_path=args.source,
        db_path=args.db_path,
        force=args.force,
    )
    verb = "Seeded" if created else "Already present"
    print(f"{verb}: {run_id}")
    print(f"Open: http://127.0.0.1:8000/#run={run_id}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
