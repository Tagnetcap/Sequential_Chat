CREATE TABLE IF NOT EXISTS workflow_runs (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    inputs_json TEXT NOT NULL CHECK (json_valid(inputs_json)),
    hitl_enabled INTEGER NOT NULL CHECK (hitl_enabled IN (0, 1)),
    status TEXT NOT NULL CHECK (status IN ('running', 'waiting_input', 'completed', 'failed')),
    revisions_used INTEGER NOT NULL DEFAULT 0 CHECK (revisions_used BETWEEN 0 AND 3),
    final_report_md TEXT,
    error_code TEXT,
    created_at TEXT NOT NULL,
    completed_at TEXT,
    CHECK (
        status != 'completed'
        OR (final_report_md IS NOT NULL AND length(trim(final_report_md)) > 0)
    ),
    CHECK (status = 'failed' OR error_code IS NULL),
    CHECK (
        (status IN ('completed', 'failed') AND completed_at IS NOT NULL)
        OR (status IN ('running', 'waiting_input') AND completed_at IS NULL)
    )
);

CREATE TABLE IF NOT EXISTS stage_executions (
    id TEXT PRIMARY KEY,
    run_id TEXT NOT NULL REFERENCES workflow_runs(id) ON DELETE CASCADE,
    stage_number INTEGER NOT NULL CHECK (stage_number BETWEEN 1 AND 3),
    stage_name TEXT NOT NULL,
    sender_agent TEXT NOT NULL,
    recipient_agent TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (
        status IN ('pending', 'running', 'waiting_input', 'completed', 'failed')
    ),
    messages_json TEXT NOT NULL DEFAULT '[]' CHECK (
        json_valid(messages_json) AND json_type(messages_json) = 'array'
    ),
    carryover_summary TEXT CHECK (
        carryover_summary IS NULL
        OR (stage_number IN (1, 2) AND length(trim(carryover_summary)) > 0)
    ),
    error_code TEXT,
    error_message TEXT,
    started_at TEXT,
    ended_at TEXT,
    CHECK (status = 'failed' OR (error_code IS NULL AND error_message IS NULL)),
    UNIQUE (run_id, stage_number)
);

CREATE INDEX IF NOT EXISTS idx_workflow_runs_created_at
    ON workflow_runs (created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_workflow_runs_single_active
    ON workflow_runs ((1))
    WHERE status IN ('running', 'waiting_input');

PRAGMA user_version = 1;
