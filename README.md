# Multi-Agent Sequential Workflow Studio

A local FastAPI + AutoGen 0.2 (`ag2==0.14.0`) + SQLite web application that orchestrates a three-stage sequential financial analysis pipeline with live SSE streaming, carryover summary inspection, and optional Stage 3 human-in-the-loop review.

## Pipeline Overview

1. **Stage 1 — Stock Data (`User_Proxy_Auto` → `Financial_Assistant`):** Generates and executes Python using `yfinance` inside an isolated per-run working directory (`workspace/<run_id>/`) to fetch latest closing prices, currency, signed percentage change, and as-of dates. Passes verified metrics forward via `last_msg`.
2. **Stage 2 — Research (`User_Proxy_Auto` → `Researcher`):** Imports `news_tool.py` to fetch recent Google News RSS headlines for each ticker and produces a 3–5 sentence carryover synthesis via LLM reflection (`summary_role="user"`).
3. **Stage 3 — Writing (`User_Proxy` → `Writer`):** Combines Stage 1 metrics, Stage 2 research, and optional carryover instructions into a comparative Markdown report ending with `AI-generated for educational use. Not financial advice.` Supports up to 3 interactive revision rounds when human review is enabled.

## Screenshots

### Empty Workspace & Presets
![Workspace empty state with presets and run form](docs/screenshots/workspace-empty.png)

### Completed Run, Carryover & Rendered Report
![Completed three-stage run with carryover summaries and Markdown report table](docs/screenshots/workspace-completed-run.png)

### Responsive Narrow Layout
![Responsive narrow viewport layout](docs/screenshots/workspace-narrow.png)

## Features

* **Sequential Carryover Visibility:** Inspect every stage's status, transcript, generated Python code blocks, execution output, and exact carryover summary passed between agents.
* **Human-in-the-Loop (Stage 3):** Pause before finalizing to request up to 3 revisions (30-minute review timeout, stale-revision protection) or run end-to-end with review disabled.
* **Real-Time SSE Streaming & Crash Recovery:** Reconnecting or refreshing the browser reloads saved state from SQLite (WAL mode) and resumes live events via `Last-Event-ID`.
* **Automatic Provider Failover:** Configured for Gemini OpenAI-compatible primary with optional automatic Groq fallback when `FALLBACK_LLM_API_KEY` is set.
* **Editable Stage Prompts & Presets:** Customize Stage 1–3 prompts per run or start from built-in presets, then copy or download the finished `.md` report.

## Quick Setup (Windows PowerShell)

Prerequisites: **Python 3.10 or 3.11** (`py -3.11`, `python`, etc.) and an API key for Gemini and/or Groq.

```powershell
# 1. Create and activate a virtual environment
python -m venv .venv
.\.venv\Scripts\Activate.ps1

# 2. Install locked dependencies
pip install -r requirements.txt

# 3. Create your local environment config
Copy-Item .env.example .env
# Open .env and set LLM_API_KEY (and optionally FALLBACK_LLM_API_KEY)

# 4. Run the local server
python -m app.main
```

Open `http://127.0.0.1:8000` in your browser.

> If PowerShell blocks script activation, run with `.\.venv\Scripts\python.exe -m app.main` directly without activating, or check `Get-ExecutionPolicy`.

## Environment Configuration (`.env`)

Settings are loaded directly from `.env` via `python-dotenv` (`dotenv_values`) without injecting API keys into `os.environ`. Never commit `.env`.

| Variable | Required | Default | Description |
|---|---|---|---|
| `LLM_API_KEY` | Yes (or `FALLBACK_LLM_API_KEY`) | `""` | Primary LLM API key |
| `LLM_BASE_URL` | No | `https://generativelanguage.googleapis.com/v1beta/openai/` | Primary OpenAI-compatible endpoint |
| `LLM_MODEL` | No | `gemini-3.8-flash` | Primary model identifier |
| `FALLBACK_LLM_API_KEY` | No | `""` | Optional secondary key for automatic failover on API/rate-limit errors |
| `FALLBACK_LLM_BASE_URL` | No | `https://api.groq.com/openai/v1` | Fallback OpenAI-compatible endpoint |
| `FALLBACK_LLM_MODEL` | No | `llama-3.3-70b-versatile` | Fallback model identifier |
| `APP_PORT` | No | `8000` | Local HTTP port (`1..65535`, always bound to `127.0.0.1`) |
| `CODE_TIMEOUT_SECONDS` | No | `30` | Subprocess timeout per code execution (`1..300`) |
| `USE_DOCKER` | No | `false` | Reserved flag for containerized execution |

## Offline Demo Backup (No Network Required)

If internet access or LLM API quotas are unavailable during a presentation, seed the included sanitized backup run (`docs/demo_backup_run.json`) into your local SQLite database:

```powershell
.\.venv\Scripts\python.exe scripts\seed_demo_run.py
.\.venv\Scripts\python.exe -m app.main
```

Then select **NVDA, TSLA (30 days)** in the **Run history** sidebar (or open the printed `http://127.0.0.1:8000/#run=<id>` URL) to demonstrate all three transcripts, carryover summaries, and the final report offline.

## Tests & Quality Checks

Automated tests run 100% offline using fake LLM clients and temporary databases:

```powershell
# Or run all checks together via .\scripts\check.ps1
.\.venv\Scripts\ruff.exe check .
.\.venv\Scripts\ruff.exe format --check .
.\.venv\Scripts\mypy.exe app
.\.venv\Scripts\pytest.exe
```

## Security & Educational Notice

* **Local code execution:** Stage 1 and Stage 2 execute AI-generated Python scripts locally inside `workspace/<run_id>/` using your virtual environment interpreter with your OS user permissions. It enforces path containment, output size limits, and execution timeouts, but is **not** a container/VM sandbox — use a free-tier key with no billing attached and review `docs/VIVA_NOTES.md` before running in untrusted contexts.
* **Localhost only:** The server binds to `127.0.0.1`, enforces local `Host`/`Origin` headers, requires `Content-Type: application/json` on API `POST` endpoints, sets strict CSP/security headers, sanitizes rendered Markdown via local DOMPurify, and redacts API keys from logs and SQLite records.
* **Disclaimer:** Generated reports are for educational demonstration only and do not constitute financial advice.

## Documentation

* [`PRD.md`](PRD.md) — Product requirements and user journeys
* [`DESIGN.md`](DESIGN.md) — UI layout, typography, tokens, and states
* [`ARCHITECTURE.md`](ARCHITECTURE.md) — System design, AutoGen 0.2 hooks, and security boundaries
* [`DATABASE.md`](DATABASE.md) — SQLite schema, transitions, and crash recovery
* [`API.md`](API.md) — HTTP endpoints, SSE events, and error envelopes
* [`IMPLEMENTATION_PLAN.md`](IMPLEMENTATION_PLAN.md) — Phased delivery roadmap
* [`docs/VIVA_NOTES.md`](docs/VIVA_NOTES.md) — Architecture, carryover, risk analysis, and demo script
