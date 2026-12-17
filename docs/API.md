# API.md: Multi-Agent Sequential Workflow Studio

**Sources:** `PRD.md`, `ARCHITECTURE.md`, `DATABASE.md`

## 1. Conventions

* Base URL: `http://127.0.0.1:8000/api`
* JSON with `snake_case` fields. `POST` and `PATCH` require `Content-Type: application/json`.
* No authentication. Requests with a non-local `Host` or `Origin` get `403`.
* Errors always use this shape:

```json
{"error": {"code": "validation_error", "message": "Enter 1 to 5 tickers.", "fields": {"tickers": "Required"}}}
```

| Status | Code | Meaning |
|---|---|---|
| 403 | `forbidden` | Non-local request |
| 404 | `not_found` | Unknown run |
| 409 | `run_active` | Another run is active |
| 409 | `not_waiting` | Run is not waiting for input, or stale feedback |
| 415 | `unsupported_media_type` | Body is not JSON |
| 422 | `validation_error` | Invalid input |
| 503 | `missing_key` | No model key configured |
| 500 | `unknown` | Unexpected error, details in the local log only |

## 2. Endpoints

### GET /settings
```json
{"model": "gemini-3.8-flash", "key_configured": true}
```

### GET /prompts
```json
{"stage1": "...", "stage2": "...", "stage3": "..."}
```

### GET /runs?limit=20&offset=0&q=&status=
Newest first. `limit` is 1 to 100. Optional `q` searches run titles (case-insensitive substring) and `status` filters by `running`, `waiting_input`, `completed`, or `failed`.
```json
{"items": [{"id": "...", "title": "NVDA, TSLA (30 days)", "status": "completed", "created_at": "..."}], "total": 1}
```

### PATCH /runs/{id}
Rename a saved run (`title`, 1 to 120 characters). Returns updated `RunSummaryItem`.

### DELETE /runs/{id}
Delete a finished run and its workspace folder (`409 run_active` if active). Returns `{"deleted": 1}`.

### DELETE /runs
Clear all finished (`completed` / `failed`) runs while preserving any active run. Returns `{"deleted": N}`.

### POST /runs
```json
{"tickers": ["NVDA", "TSLA"], "timeframe_days": 30, "instructions": "Include a data table",
 "hitl_enabled": true, "prompts": null}
```

| Field | Validation |
|---|---|
| `tickers` | 1 to 5, uppercased, unique, match `^[A-Z0-9][A-Z0-9.\-]{0,14}$` |
| `timeframe_days` | Integer 1 to 365, default 30 (range is an assumption) |
| `instructions` | Optional, up to 500 characters |
| `hitl_enabled` | Boolean, default true |
| `prompts` | Null for defaults, or `stage1` to `stage3`, each 1 to 4000 characters |

Returns `201` with `{"id": "..."}`.

### GET /runs/{id}
Returns the run, its three stages in order with `messages`, and `last_event_id` (0 if no live events).

### GET /runs/{id}/events?after=0
SSE stream. Each event has an increasing `id`. The browser's `Last-Event-ID` header takes priority over `after`.

| Event | Data |
|---|---|
| `stage_status` | `stage_number`, `status` |
| `message` | `stage_number`, `seq`, `sender`, `content`, `created_at` |
| `summary` | `stage_number`, `carryover_summary` |
| `waiting_input` | `revision`, `draft_md`, `can_revise` |
| `run_completed` | `final_report_md` |
| `run_failed` | `stage_number`, `code`, `message` |

The server sends a comment line every 15 seconds to keep the connection open. The stream closes after `run_completed` or `run_failed`; the client must then close its `EventSource`. For a finished run the endpoint returns `204`, which also stops reconnection.

### POST /runs/{id}/feedback
```json
{"action": "revise", "text": "Add a comparison table", "revision": 0}
```
`action` is `revise` (text 1 to 1000 characters) or `approve`. `revision` must match the latest `waiting_input` event, which prevents double submission. `revise` is refused after 3 revisions. Returns `202`.

**Retry run** is a new `POST /runs` with the saved inputs. Copy and download happen in the browser.

## 3. External services

| Service | Use | Timeout and failure |
|---|---|---|
| LLM (OpenAI-compatible) | Agent replies and reflection | 60 s per request, up to 2 retries with backoff, then `rate_limit` or `unknown` |
| Yahoo Finance via `yfinance` | Stage 1 code | Bounded by the code timeout; error shown in the transcript |
| Google News RSS `https://news.google.com/rss/search?q=...` | `news_tool.py` | 10 s; returns an empty list on failure |

`news_tool.get_news(ticker, limit=5)` returns items with `title`, `source`, `published` and `link`. It builds the URL from the fixed host and an encoded ticker only.

There are no webhooks.

## 4. Rate limiting

No HTTP rate limit is needed for one local user. One active run and the agent turn caps limit model usage.

## 5. Environment variables

| Name | Required | Default |
|---|---|---|
| `LLM_API_KEY` | Yes (or `FALLBACK_LLM_API_KEY`) | none |
| `LLM_BASE_URL` | No | Gemini compatible endpoint |
| `LLM_MODEL` | No | `gemini-3.8-flash` |
| `FALLBACK_LLM_API_KEY` | No | none |
| `FALLBACK_LLM_BASE_URL` | No | `https://api.groq.com/openai/v1` |
| `FALLBACK_LLM_MODEL` | No | `llama-3.3-70b-versatile` |
| `APP_PORT` | No | 8000 |
| `CODE_TIMEOUT_SECONDS` | No | 30 |
| `USE_DOCKER` | No | false |

## 6. Privacy and failure handling

* Keys never appear in responses, events, logs or the database.
* Error text is scrubbed of the key before saving.
* Tickers, instructions and transcripts are sent to the LLM provider. Do not enter private data.
* A dropped SSE connection does not stop a run.
