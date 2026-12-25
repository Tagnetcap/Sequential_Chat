<div align="center">

# Multi-Agent Sequential Workflow Studio

**A local AutoGen 0.2 + FastAPI + SQLite + React 19 workspace for three-stage stock analysis, news research, carryover inspection, and Markdown report writing with human-in-the-loop review.**

![Python](https://img.shields.io/badge/Python-3.10%20%7C%203.11-3776AB?logo=python&logoColor=white)
![AutoGen](https://img.shields.io/badge/AutoGen%200.2-ag2%200.14.0-0F766E)
![FastAPI](https://img.shields.io/badge/FastAPI-0.162.5-009688?logo=fastapi&logoColor=white)
![React](https://img.shields.io/badge/React%2019-Vite%206-61DAFB?logo=react&logoColor=111113)
![SQLite](https://img.shields.io/badge/SQLite-WAL%20Mode-003B57?logo=sqlite&logoColor=white)
![Tests](https://img.shields.io/badge/Tests-65%20passed-2E7D32)
![Lint](https://img.shields.io/badge/Checks-Ruff%20%2B%20Mypy-4B5563)

[Highlights](#highlights) • [Architecture](#architecture) • [Quickstart](#quickstart-windows) • [Configuration](#configuration) • [API](#api-overview) • [Project Structure](#project-structure) • [Security](#security--disclaimer)

</div>

---

![Obsidian & Warm Brass workbench showing the 3-stage summary strip, rendered Markdown report, TOC rail, and Run History sidebar](docs/screenshots/workspace-completed-run.png)

*Obsidian & Warm Brass tabbed workbench (`Report` view) showing the 3-stage summary strip, sanitized Markdown comparison table, `On this page` outline rail, and vertical-slide `AnimatedList` Run History with search, filtering, rename, and delete.*

## Highlights

* **Transparent Sequential Carryover:** Inspect every stage's live transcript, generated Python code blocks, execution output, and exact carryover summary passed from one agent pair to the next.
* **Obsidian & Warm Brass Workbench:** Clean tabbed UI (`Report` + `Pipeline & Traces`) built with React 19, Vite, locally bundled `@fontsource` fonts, and interactive React Bits components (`DotGrid`, `Crosshair`, `TechText`, `SpotlightCard`, `ClickSpark`, `DecryptedText`, `LatticeLoader`, `HoldButton`).
* **Interactive Trajectory & Citations:** Stage 1 extracts period price metrics into an interactive `ActivityRibbon` scrubber (`start` → `end` delta with rolling digits), while Stage 2 news citations render as an expandable `SourceStack` at the bottom of the report.
* **Run History CRUD (`AnimatedList`):** Smooth vertical-slide Run History sidebar supporting instant search (`q`), status filtering (`All` / `Done` / `Failed`), inline rename (`PATCH`), single delete (`DELETE`), and bulk clear finished.
* **Human-in-the-Loop Review (Stage 3):** Pause before finalizing using a press-and-hold `HoldButton` to approve or request up to **3 revisions** (`queue.Queue` + stale-revision lock + 30-minute timeout), or toggle review off for autonomous completion.
* **Lossless SSE Streaming & Failover:** Refreshing or reconnecting snapshots the live `Last-Event-ID` cursor before reading SQLite so no concurrent events are skipped on resume, with automatic Gemini → Groq failover (`OPEN_AI` `config_list`) when `FALLBACK_LLM_API_KEY` is configured.
* **Verified Execution & Guardrails:** Stage 1 & 2 require actual Python execution before completing, prompt templates preserve `{tickers}` placeholders cleanly on load, headline rules forbid inferred sentiment, a partial unique SQLite index permits one active run at a time (with CLI `--recover-interrupted` opt-in), and API keys never enter `os.environ` or logs.

## Architecture

```mermaid
flowchart LR
    Browser["Browser UI (React 19 / Vite / React Bits)"] -->|POST /api/runs & /feedback| API["FastAPI Routes (127.0.0.1)"]
    API -->|SSE Last-Event-ID| Browser
    API --> RM["RunManager (Worker Thread & Queue)"]
    RM --> Pipe["AutoGen 0.2 initiate_chats"]
    Pipe --> S1["Stage 1: Financial_Assistant (yfinance)"]
    S1 -->|"last_msg carryover"| S2["Stage 2: Researcher (news_tool RSS)"]
    S2 -->|"reflection_with_llm carryover"| S3["Stage 3: Writer + HITL Review"]
    S1 & S2 --> Work["workspace/&lt;run_id&gt;/ (30s timeout)"]
    Pipe --> Rec["RunRecorder (Persistence-First)"]
    Rec --> DB[("SQLite WAL (data/studio.db)")]
```

| Stage | Name | Agent Pair (`sender` → `recipient`) | Code Execution | Turn Cap | Carryover Summary Method |
|---|---|---|---|---|---|
| **1** | Stock data | `User_Proxy_Auto` → `Financial_Assistant` | Yes (`yfinance` in `workspace/<run_id>`) | `max_turns=6` | Last non-empty message (`summarize_stage1`) |
| **2** | Research | `User_Proxy_Auto` → `Researcher` | Yes (`news_tool.get_news` RSS helper) | `max_turns=6` | LLM reflection with `summary_role="user"` (`summarize_stage2`) |
| **3** | Writing | `User_Proxy` → `Writer` | No | `5` (HITL on) / `1` (off) | Final Markdown report + mandatory disclaimer |

## Screenshots

### Stage Pipeline, Interactive Trajectory & Carryover
![Pipeline & Traces tab showing Stage 1 stock metrics, interactive ActivityRibbon trajectory scrubber, and LatticeLoader carryover thread](docs/screenshots/workspace-pipeline.png)

*`Pipeline & Traces` view showcasing Stage 1 `yfinance` output, the interactive `ActivityRibbon` period trajectory scrubber (`GOOGL`, `NVDA`, `TSLA`), and the `LatticeLoader` carryover connector to Stage 2.*

<details>
<summary><strong>Landing Desk & Responsive Narrow Layout</strong></summary>

#### Initial Workspace & Presets
![Workspace empty state with TechText hero, run composer, and Research Templates](docs/screenshots/workspace-empty.png)

#### Responsive Narrow Viewport
![Responsive narrow viewport layout](docs/screenshots/workspace-narrow.png)

</details>

## Quickstart (Windows)

**Prerequisites:** Python **3.10 or 3.11** and an API key for Gemini and/or Groq.

```powershell
# 1. Clone the repository
git clone https://github.com/Tagnetcap/Sequential_Chat.git
cd Sequential_Chat

# 2. Create and activate a virtual environment
python -m venv .venv
.\.venv\Scripts\Activate.ps1

# 3. Install pinned dependencies
pip install -r requirements.txt

# 4. Configure your local .env (never committed)
Copy-Item .env.example .env
# Edit .env and add LLM_API_KEY (and optionally FALLBACK_LLM_API_KEY)

# 5. Start the studio on localhost
python -m app.main
```

Open **`http://127.0.0.1:8000`** in your browser.

> To rebuild or develop the frontend (`frontend/` → `static/`):
> ```powershell
> cd frontend
> npm install
> npm run build
> ```
> If PowerShell restricts script execution policies, invoke Python directly without activating: `.\.venv\Scripts\python.exe -m app.main`.

## Configuration

Settings are read exclusively from `.env` via `dotenv_values()` so API keys never leak into `os.environ` or child subprocesses.

| Variable | Required | Default | Description |
|---|---|---|---|
| `LLM_API_KEY` | Yes (or fallback key) | `""` | Primary LLM API key |
| `LLM_BASE_URL` | No | `https://generativelanguage.googleapis.com/v1beta/openai/` | Primary OpenAI-compatible base URL |
| `LLM_MODEL` | No | `gemini-3.8-flash` | Primary model name |
| `FALLBACK_LLM_API_KEY` | No | `""` | Secondary key enabling automatic failover on API or rate-limit errors |
| `FALLBACK_LLM_BASE_URL` | No | `https://api.groq.com/openai/v1` | Fallback OpenAI-compatible base URL |
| `FALLBACK_LLM_MODEL` | No | `llama-3.3-70b-versatile` | Fallback model name |
| `APP_PORT` | No | `8000` | Local HTTP port (`1..65535`, bound strictly to `127.0.0.1`) |
| `CODE_TIMEOUT_SECONDS` | No | `30` | Subprocess timeout per generated script (`1..300`) |
| `USE_DOCKER` | No | `false` | Reserved flag for future containerized execution |

## Offline Demo Backup

No internet or API quota during a live presentation? Seed the included sanitized real run (`NVDA, TSLA (30 days)`) from [`docs/demo_backup_run.json`](docs/demo_backup_run.json):

```powershell
.\.venv\Scripts\python.exe scripts\seed_demo_run.py
.\.venv\Scripts\python.exe -m app.main
```

Select **NVDA, TSLA (30 days)** from **Run history** (or visit the `#run=<id>` URL printed by the script) to walk through all transcripts, carryover summaries, trajectory scrubbing, sources, and rendered report output offline.

## API Overview

| Method & Path | Purpose |
|---|---|
| `GET /api/settings` | Active model name and server-side key status (key never returned) |
| `GET /api/prompts` | Default Stage 1–3 task prompt templates |
| `GET /api/runs` | Paginated run history newest first (`limit`, `offset`, `q`, `status`) |
| `POST /api/runs` | Validate tickers/timeframe/prompts, start background worker (`201`, `409` if run active) |
| `GET /api/runs/{id}` | Full run state, ordered stage transcripts, carryover summaries, and `last_event_id` |
| `PATCH /api/runs/{id}` | Rename a saved run (`title`, 1–120 chars) |
| `DELETE /api/runs/{id}` | Delete a finished run and its workspace folder (`409` if active) |
| `DELETE /api/runs` | Clear all finished runs while keeping any active run |
| `GET /api/runs/{id}/events` | SSE stream resuming after `?after=` or `Last-Event-ID` (`204` when finished) |
| `POST /api/runs/{id}/feedback` | Submit Stage 3 `revise` feedback or `approve` (`202`, up to 3 revisions) |

## Project Structure

```text
.
├── app/                     # FastAPI backend, AutoGen 0.2 pipeline, SQLite WAL repository
│   ├── agents/              # pipeline.py, prompts.py, hitl.py, news_tool.py
│   ├── api/                 # middleware.py (Host/Origin/CSP), routes.py, schemas.py, errors.py
│   ├── db/                  # schema.sql, repository.py
│   ├── services/            # run_manager.py, recorder.py
│   ├── config.py            # .env loader via dotenv_values() + secret redaction
│   └── main.py              # Localhost entrypoint and static asset serving
├── frontend/                # React 19 + Vite + React Bits workspace source
│   └── src/
│       ├── components/      # AppHeader, Sidebar, RunComposer, RunWorkbench, ReportPane, StagePipeline
│       ├── components/reactbits/  # ActivityRibbon, AnimatedList, DotGrid, SourceStack, TechText, etc.
│       ├── lib/             # API client, Markdown sanitizer, stock metrics & news extractors, theme
│       └── styles/          # Obsidian & Warm Brass light/dark tokens and component CSS
├── static/                  # Compiled offline Vite output served by FastAPI (no runtime Node needed)
├── docs/                    # Specifications (PRD, DESIGN, ARCHITECTURE, DATABASE, API, VIVA_NOTES) & demo run
├── scripts/                 # check.ps1, dev.ps1, seed_demo_run.py
├── spikes/                  # Phase 0 AutoGen + Gemini smoke tests
├── tests/                   # 65 offline unit & integration tests (fake LLM clients, temp SQLite DBs)
├── AGENTS.md                # Repository coding and workflow rules
├── pyproject.toml           # Ruff and Mypy configuration
└── requirements.txt         # Exact pinned Python dependencies
```

## Testing & Code Quality

All automated checks run offline without calling a real LLM or the internet:

```powershell
.\scripts\check.ps1
```

Or run individually:

```powershell
.\.venv\Scripts\ruff.exe check .
.\.venv\Scripts\ruff.exe format --check .
.\.venv\Scripts\mypy.exe app
.\.venv\Scripts\pytest.exe
```

## Security & Disclaimer

> [!WARNING]
> **Local Code Execution Boundary:** Stage 1 and Stage 2 execute AI-generated Python locally inside `workspace/<run_id>/` using the virtual environment interpreter under your OS user permissions. Workspace path containment, `32,000`-char output truncation, `30s` timeouts, redacted tracebacks, and non-inherited `.env` keys mitigate mistakes, **but this is not a container/VM sandbox**. Use a free-tier API key with no billing attached.

> [!NOTE]
> **Educational Use Only:** The server binds exclusively to `127.0.0.1`, enforces local `Host`/`Origin` checks, sanitizes Markdown with DOMPurify, and appends *"AI-generated for educational use. Not financial advice."* to every final report. Outputs are for demonstration and educational use only.

## Further Reading

* [`docs/PRD.md`](docs/PRD.md) — Product requirements and core user journeys
* [`docs/DESIGN.md`](docs/DESIGN.md) — UI layout, typography, Obsidian & Warm Brass tokens, and interactions
* [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — System design, AutoGen 0.2 hooks, and security boundaries
* [`docs/DATABASE.md`](docs/DATABASE.md) — SQLite schema, valid state transitions, and crash recovery
* [`docs/API.md`](docs/API.md) — HTTP contracts, SSE event schema, and error codes
* [`docs/IMPLEMENTATION_PLAN.md`](docs/IMPLEMENTATION_PLAN.md) — Phased implementation roadmap
* [`docs/VIVA_NOTES.md`](docs/VIVA_NOTES.md) — Architecture walkthrough, carryover & risk Q&A, demo script
* [`docs/PROJECT_LOG.md`](docs/PROJECT_LOG.md) — Chronological engineering log, problems & verified fixes, and test history
