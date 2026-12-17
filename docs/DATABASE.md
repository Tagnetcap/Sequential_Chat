# DATABASE.md: Multi-Agent Sequential Workflow Studio

**Sources:** `PRD.md`, `ARCHITECTURE.md`

## 1. Technology

SQLite in one file, `data/studio.db`, accessed with Python's `sqlite3`. Set `foreign_keys=ON` and `busy_timeout=5000` on every connection, and `journal_mode=WAL` at setup. Times are UTC ISO 8601 text. IDs are UUID text.

## 2. Tables

### workflow_runs

| Column | Type | Rules |
|---|---|---|
| `id` | TEXT | Primary key |
| `title` | TEXT | Not null, e.g. "NVDA, TSLA (30 days)" |
| `inputs_json` | TEXT | Not null, valid JSON |
| `hitl_enabled` | INTEGER | Not null, 0 or 1 |
| `status` | TEXT | Not null: `running`, `waiting_input`, `completed`, `failed` |
| `revisions_used` | INTEGER | Not null, default 0, between 0 and 3 |
| `final_report_md` | TEXT | Null until Stage 3 drafts. It is a draft unless status is `completed` |
| `error_code` | TEXT | Null unless failed |
| `created_at` | TEXT | Not null |
| `completed_at` | TEXT | Set when completed or failed |

`inputs_json` shape:

```json
{"tickers": ["NVDA", "TSLA"], "timeframe_days": 30, "instructions": "",
 "prompts": {"stage1": "...", "stage2": "...", "stage3": "..."}}
```

### stage_executions

| Column | Type | Rules |
|---|---|---|
| `id` | TEXT | Primary key |
| `run_id` | TEXT | Not null, foreign key to `workflow_runs.id`, cascade on delete |
| `stage_number` | INTEGER | Not null, 1 to 3 |
| `stage_name` | TEXT | Not null |
| `sender_agent` | TEXT | Not null |
| `recipient_agent` | TEXT | Not null |
| `status` | TEXT | Not null, default `pending`: `pending`, `running`, `waiting_input`, `completed`, `failed` |
| `messages_json` | TEXT | Not null, default `[]`, valid JSON array |
| `carryover_summary` | TEXT | Null until done. Never empty text. Stays null for Stage 3 |
| `error_code` | TEXT | Null unless failed |
| `error_message` | TEXT | Readable message, no secrets |
| `started_at` | TEXT | Null until started |
| `ended_at` | TEXT | Null until ended |

Unique: (`run_id`, `stage_number`).

Message shape:

```json
{"seq": 1, "sender": "Financial_Assistant", "content": "...", "created_at": "..."}
```

Code blocks and execution output stay inside `content`.

## 3. Relationships

```mermaid
erDiagram
    workflow_runs ||--|{ stage_executions : has
    workflow_runs {
        text id PK
        text status
        text final_report_md
    }
    stage_executions {
        text id PK
        text run_id FK
        int stage_number
        text carryover_summary
    }
```

Each run has exactly 3 stage rows, created in the same transaction as the run.

## 4. Indexes

| Index | Query it serves |
|---|---|
| `workflow_runs(created_at DESC)` | History list |
| Unique (`run_id`, `stage_number`) | Loading a run's stages |
| Unique partial index on the constant `(1)` where status is `running` or `waiting_input` | Allows only one active run |

## 5. Rules

* A completed run must have `final_report_md`.
* Allowed changes: `running` ↔ `waiting_input`; either one → `completed` or `failed`. Finished runs never change.
* On startup, set active runs and their unfinished active stages to `failed` with code `interrupted`. Pending stages stay `pending`.
* Only the worker thread writes to an active run. The feedback route passes text through the queue.

## 6. Ownership, security and sensitive data

There is one local user, so there is no owner column and no row-level security. No API keys or `.env` values are stored. Transcripts may contain local file paths from error output, so do not commit `data/`.

## 7. Migration, seed and backup

* `schema.sql` creates tables if missing. Track the version with `PRAGMA user_version = 1`.
* Later changes are numbered SQL scripts.
* No seed data. Example presets live in the frontend.
* Backup: stop the app and copy `data/studio.db`. To recover, copy it back.
