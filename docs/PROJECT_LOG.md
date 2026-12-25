# Multi-Agent Sequential Workflow Studio — Project Engineering Log

Chronological engineering history of **Multi-Agent Sequential Workflow Studio** (`Sequential_Chat`) from initial scaffold through final audit hardening and documentation.

## Logging Rules
- Maintain chronological order; append new entries rather than rewriting or erasing past history.
- Distinguish **verified fixes** (observed command/test pass) from **open/documented MVP boundaries**.
- Record actual commit hashes, file paths, component names, and verified command/test outputs — never assumptions.
- Explicitly capture meaningful failed attempts, root causes, fixes, countermeasures, and regression checks without fabricating unrecorded historical timings.
- **Never** record passwords, API keys, tokens, `.env` values, or other secrets.

---

## Baseline & Chronological Entries

### [Phase 1 / Scaffold] Initial Project Setup, Config Isolation & Security Middleware (`eb88a6c`)
- **Date:** 2026-12-16
- **Status:** Completed
- **Changes & Files Created:**
  - Established project rules and baseline specifications ([AGENTS.md](../AGENTS.md), [PRD.md](PRD.md), [DESIGN.md](DESIGN.md), [ARCHITECTURE.md](ARCHITECTURE.md), [DATABASE.md](DATABASE.md), [API.md](API.md), [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md), [pyproject.toml](../pyproject.toml), [requirements.txt](../requirements.txt), [.env.example](../.env.example), [.gitignore](../.gitignore)).
  - Implemented `.env`-only configuration loading via `dotenv_values()` and secret redaction in [app/config.py](../app/config.py) (preventing API keys from entering `os.environ` or child subprocesses).
  - Implemented `LocalOnlyAndJsonMiddleware` (`127.0.0.1` binding, strict local `Host`/`Origin` validation `403`, `Content-Type: application/json` enforcement `415`, CSP `script-src 'self'`, `X-Frame-Options: DENY`, `no-referrer`) in [app/api/middleware.py](../app/api/middleware.py) and standardized JSON error envelopes in [app/api/errors.py](../app/api/errors.py).
  - Added FastAPI entrypoint [app/main.py](../app/main.py), initial static frontend files under `static/`, [scripts/check.ps1](../scripts/check.ps1), and initial setup tests in [tests/test_setup.py](../tests/test_setup.py).

---

### [Phases 0–2] AutoGen 0.2 Smoke Test, Hardening & SQLite WAL Persistence (`db13339`)
- **Date:** 2026-12-16
- **Status:** Completed
- **Files Created / Modified:**
  - [spikes/smoke_test.py](../spikes/smoke_test.py): Phase 0 live verification of AutoGen 0.2 (`ag2[openai]==0.14.0`, `openai==2.54.0`) with `gemini-3.8-flash`.
  - [app/db/schema.sql](../app/db/schema.sql) and [app/db/repository.py](../app/db/repository.py): SQLite WAL-mode schema and parameterized repository (`WorkflowRepository`) with per-operation connections, transition state validation, partial unique index `idx_workflow_runs_single_active` (one active run at a time), empty-summary `CHECK` constraints, and startup crash recovery (`recover_interrupted_runs()`).
  - [tests/test_database.py](../tests/test_database.py) and extended [tests/test_setup.py](../tests/test_setup.py).
- **Phase 0 Findings & Verified Fixes:**
  - **Gemini HTTP 400 on `reflection_with_llm`:** Gemini's OpenAI-compatible endpoint rejected trailing `system` summary prompts (`Requests ending with a model turn are not supported.`). Countermeasure: pass `summary_role="user"` into `reflection_with_llm` / `_reflection_with_llm`.
  - **Windows Python Interpreter Resolution:** AutoGen's default `LocalCommandLineCodeExecutor` resolved global `python` from `PATH` instead of `.venv`, missing `yfinance` and `feedparser`. Countermeasure: execute generated scripts directly via `sys.executable` in a custom executor subclass.
  - **HITL `max_turns` Off-by-One:** `max_turns=4` exited before prompting for final approval after 3 revisions; locked `max_turns=5` when HITL is enabled (1 initial draft + 3 revision rounds + final approval).

---

### [Phases 3–4] Three-Stage Pipeline, Persistence-First Recorder & SSE Streaming API (`2f4d69e`)
- **Date:** 2026-12-16
- **Status:** Completed
- **Files Created / Modified:**
  - [app/agents/prompts.py](../app/agents/prompts.py): System messages and prompt templates for Stage 1 (`Financial_Assistant`), Stage 2 (`Researcher`), and Stage 3 (`Writer`), plus strict ticker regex validation and mandatory `ensure_report_disclaimer()` (`AI-generated for educational use. Not financial advice.`).
  - [app/agents/news_tool.py](../app/agents/news_tool.py): Safe Google News RSS helper (`news_tool.get_news(ticker, limit=5)`) avoiding LLM function-calling compatibility differences across Gemini and Groq, bounded by 10 s timeout and `MAX_RSS_BYTES` (2 MiB).
  - [app/agents/pipeline.py](../app/agents/pipeline.py): `VenvLocalCodeExecutor` (per-run `workspace/<run_id>/`, timeout, `child_env` key scrubbing) and `run_workflow(...)` using `autogen.initiate_chats` with `process_message_before_send`, non-empty summary enforcement, and automatic Gemini → Groq failover via `config_list` when `FALLBACK_LLM_API_KEY` is configured.
  - [app/services/recorder.py](../app/services/recorder.py) and [app/services/run_manager.py](../app/services/run_manager.py): Persistence-first `RunRecorder` (writes to SQLite before emitting numbered SSE events) and background worker/subscriber orchestration (`MAX_RETAINED_SESSIONS = 5`, 15 s SSE keepalives).
  - [app/api/routes.py](../app/api/routes.py) and [app/api/schemas.py](../app/api/schemas.py): `/api/settings`, `/api/prompts`, `/api/runs`, `/api/runs/{id}`, `/api/runs/{id}/events` (`Last-Event-ID` resume, `204` when finished).
  - [tests/test_pipeline.py](../tests/test_pipeline.py) and [tests/test_api.py](../tests/test_api.py): Offline pipeline and API suites using isolated fake AutoGen `ModelClient` adapters and temporary SQLite DBs.

---

### [Phases 5–8] Financial Broadsheet UI, HITL Review, Hardening & Demo Backup (`8413477`–`c6f838b`)
- **Date:** 2026-12-16
- **Status:** Completed
- **Files Created / Modified:**
  - [app/agents/hitl.py](../app/agents/hitl.py): `HITLUserProxyAgent` overriding `get_human_input(...)` to block Stage 3 on a `queue.Queue`, emit `waiting_input` SSE frames, enforce `MAX_REVISIONS = 3` + atomic revision matching (`409 not_waiting` on stale/double clicks), and preserve drafts on `review_timeout` (`1800s`).
  - `VenvLocalCodeExecutor` hardening in [app/agents/pipeline.py](../app/agents/pipeline.py): Path traversal containment (`is_relative_to(work_dir_resolved)`), filtering non-filename header comments (`# -*- coding: utf-8 -*-`), `MAX_CODE_OUTPUT_CHARS` (`32,000`) truncation, and `_is_terminate_message` guard returning `False` when ```` ``` ```` code fences appear so code executes before termination.
  - Documentation & offline demo artifacts: [README.md](../README.md), [docs/VIVA_NOTES.md](VIVA_NOTES.md), [docs/demo_backup_run.json](demo_backup_run.json), [scripts/seed_demo_run.py](../scripts/seed_demo_run.py), and initial screenshots (`docs/screenshots/`).
  - Tests added: [tests/test_hitl.py](../tests/test_hitl.py), [tests/test_hardening.py](../tests/test_hardening.py), and [tests/test_ui.py](../tests/test_ui.py).
  - Post-Phase 8 commits (`52c2330`, `c6f838b`): Polished GitHub `README.md`, added `theme-init.js` and `color-scheme: light dark` / `light-dark()` theme switching, and responsive layout fixes.

---

### [UI Overhaul & Repo Organization] React 19 + Vite Obsidian & Warm Brass Workbench, Run History CRUD & `docs/` Cleanup (`756d1b6`)
- **Date:** 2026-12-16 to 2026-12-17
- **Status:** Completed
- **Key Architectural & UI Changes:**
  - **Frontend Migration (`frontend/` → `static/`):** Replaced the legacy `static/js/` / `static/css/` files with a modular **React 19 + Vite 6** app compiling cleanly into offline assets under `static/` (`@fontsource/newsreader`, `@fontsource/ibm-plex-sans`, `@fontsource/ibm-plex-mono`, `marked`, `dompurify`, `motion`; zero CDN requests, `script-src 'self'` preserved).
  - **Obsidian & Warm Brass Palette:** Locked light (`#F3F1EA` bg, `#A16207` accent) and dark (`#09090B` bg, `#E5A93C` accent) tokens in [frontend/src/styles/tokens.css](../frontend/src/styles/tokens.css) and removed interim palette presets so visuals stay cohesive across every view.
  - **Tabbed Run Workbench & Interactive React Bits Suite (`frontend/src/components/reactbits/`):**
    - Landing desk with `TechText` interactive hero, WebGL2 `DotGrid` background, `Crosshair` cursor reticle, `SpotlightCard` presets, and `ClickSpark` primary actions ([WelcomeDesk.jsx](../frontend/src/components/WelcomeDesk.jsx), [RunComposer.jsx](../frontend/src/components/RunComposer.jsx)).
    - `RunWorkbench` ([RunWorkbench.jsx](../frontend/src/components/RunWorkbench.jsx)) with enlarged 3-stage clickable stepper strip, segmented `Report` / `Pipeline & Traces` tabs, sticky `On this page` TOC rail, `StatusStamp` pills, `HoldButton` press-and-hold Stage 3 approval, and `LatticeLoader` carryover thread ([StagePipeline.jsx](../frontend/src/components/StagePipeline.jsx)).
    - Stage 1 `ActivityRibbon` interactive period price trajectory scrubber ([ActivityRibbon.jsx](../frontend/src/components/reactbits/ActivityRibbon.jsx), [stockMetrics.js](../frontend/src/lib/stockMetrics.js)) and single bottom-anchored `SourceStack` news card deck ([SourceStack.jsx](../frontend/src/components/reactbits/SourceStack.jsx), [newsSources.js](../frontend/src/lib/newsSources.js)).
  - **Run History CRUD & Vertical-Slide `AnimatedList`:**
    - Added `GET /api/runs?q=&status=`, `PATCH /api/runs/{id}`, `DELETE /api/runs/{id}`, and `DELETE /api/runs` in [app/api/routes.py](../app/api/routes.py) and [app/db/repository.py](../app/db/repository.py).
    - Replaced `BranchedMenu` in [Sidebar.jsx](../frontend/src/components/Sidebar.jsx) with [AnimatedList.jsx](../frontend/src/components/reactbits/AnimatedList.jsx) configured for smooth vertical slide-up/down reveals, damped sliding active indicator, top/bottom scroll masks, search filtering, status pills, inline rename/delete, and `Clear finished`.
  - **Repository Cleanup:** Moved all 6 specification documents (`PRD.md`, `DESIGN.md`, `ARCHITECTURE.md`, `DATABASE.md`, `API.md`, `IMPLEMENTATION_PLAN.md`) from the repo root into `docs/`, removed unused legacy components (`BlurText.jsx`, `BranchedMenu.jsx`), and synced [README.md](../README.md), [DESIGN.md](DESIGN.md), and [ARCHITECTURE.md](ARCHITECTURE.md).
- **Problems Encountered & Verified Fixes:**
  1. **Blank Page Expanding Transcripts (`StagePipeline.jsx`):** `ReferenceError: formatShortTimestamp is not defined` occurred after refactoring helpers -> restored `formatShortTimestamp` import from `../lib/format` and verified bundle.
  2. **Dark-Mode `TechText` Contrast Bug:** Passing a compound theme key caused `resolveThemeTokenColor` to miss `=== "dark"` and draw dark ink (`#141413`) on `#09090B` obsidian -> switched to `effectiveTheme` + `startsWith("dark")` in [theme.js](../frontend/src/lib/theme.js) and raised glyph minimum alpha in [TechText.jsx](../frontend/src/components/reactbits/TechText.jsx).
  3. **Run History CRUD Returning `405 Method Not Allowed`:** Diagnosed a pre-existing `app.main` process running stale routes on port `8000` -> added surfaced `historyError` banner guidance in `App.jsx`/`Sidebar.jsx` and restarted the backend daemon with updated routes.
  4. **`SourceStack` Control Overlap & PopLayout Sizing:** `.source-stack__navigation` overlapped `.source-stack__collapse` at `right: 10px`, `.source-stack__toggle` (`z-index: 4`) intercepted avatar clicks, and capsule height differed by `2px` from JSX border radius -> moved arrows to `right: 42px`, lowered toggle to `z-index: 0`, matched bar height `calc(var(--ss-size) + 20px)`, added `overflow: hidden` / `width: 100%` slide containment, and synced `radius={22}` in [SourceStack.css](../frontend/src/components/reactbits/SourceStack.css) and [ReportPane.jsx](../frontend/src/components/ReportPane.jsx).
  5. **Trajectory Graph Missing on Bold / Trailing-Currency Summaries (`stockMetrics.js`):** Rigid regexes (`STAGE1_LINE_RE`, `TABLE_ROW_RE`) failed when LLM outputs used Markdown bold (`**326.57 USD**`), trailing currency codes, or `as of` after `% change` -> rewrote `extractStockSeriesFromRun` in [stockMetrics.js](../frontend/src/lib/stockMetrics.js) to strip code fences & Markdown emphasis wrappers and parse currency before or after numbers across flexible Stage 1 lines and Markdown tables (verified across all 5 completed runs in `data/studio.db`).
- **Checks & Actual Output:**
  - `npm run build` (`frontend/`): clean Vite production build (`static/assets/index-DZXvb6LY.js`, `static/assets/index-DQ2CbzLa.css`).
  - `.\scripts\check.ps1`: `ruff check .` passed, `ruff format --check .` (`36 files already formatted`), `mypy app` (`18 source files`, 0 issues), `pytest` (`62 passed in 16.80s`).

---

### [GitHub Refresh] Fresh Obsidian & Warm Brass Screenshots (`ee90766`)
- **Date:** 2026-12-17
- **Status:** Completed & Pushed to `origin/master`
- **Summary:**
  - Captured and visually inspected 4 live browser screenshots in dark mode (Obsidian & Warm Brass) saved to `docs/screenshots/`:
    - [workspace-empty.png](screenshots/workspace-empty.png) (`1440×900` New workflow landing desk)
    - [workspace-completed-run.png](screenshots/workspace-completed-run.png) (`1440×900` Report tab on `GOOGL, NVDA, TSLA (90 days)`)
    - [workspace-pipeline.png](screenshots/workspace-pipeline.png) (`1440×900` Pipeline & Traces tab with Stage 1 `ActivityRibbon` and `LatticeLoader`)
    - [workspace-narrow.png](screenshots/workspace-narrow.png) (`430×900` responsive narrow stacked layout)
  - Updated [README.md](../README.md) hero caption and featured `workspace-pipeline.png` directly under `## Screenshots` (with Landing Desk & Mobile views in `<details>`).
- **Checks & Actual Output:**
  - `.\scripts\check.ps1`: `ruff`, `mypy`, and `pytest` (`62 passed in 17.19s`).

---

### [Audit Remediation] 6-Issue Code/Data Audit & Regression Suite (`67ba861`)
- **Date:** 2026-12-17
- **Status:** Completed & Pushed to `origin/master`
- **Verified Fixes (Issues #1, #2, #3, #4, #6, #7):**
  1. **Prompt Template Preservation on Run Load (Issue #1):** Added `resolveEditablePrompts()` in [frontend/src/App.jsx](../frontend/src/App.jsx) so loading or retrying a run with unmodified rendered prompts restores `{tickers}` / `{timeframe_days}` templates in the setup boxes while keeping genuine custom user edits.
  2. **Mandatory Python Execution Guard in Stage 1 & 2 (Issue #2):** Updated `summarize_stage1` and `summarize_stage2` in [app/agents/pipeline.py](../app/agents/pipeline.py) to raise `PipelineError("code_failed", ...)` when `executor.executions_count == 0`, preventing models from passing Stage 1/2 with unexecuted claims; updated fake-LLM test responders in [tests/test_pipeline.py](../tests/test_pipeline.py) and [tests/test_hitl.py](../tests/test_hitl.py) and added `test_stage1_without_code_execution_fails_with_code_failed`.
  3. **Grounded Headlines & Clean Demo Report (Issue #3):** Strengthened `RESEARCHER_SYSTEM_MESSAGE` and `WRITER_SYSTEM_MESSAGE` in [app/agents/prompts.py](../app/agents/prompts.py) to preserve exact publisher names and forbid inferred ratings/valuation direction; corrected `"Barr’s"` → `"Barron’s"` and removed unsupported CNBC/Motley Fool claims across all stages and `final_report_md` in [docs/demo_backup_run.json](demo_backup_run.json).
  4. **Intraday Price Labeling Accuracy (Issue #4):** Updated `FINANCIAL_ASSISTANT_SYSTEM_MESSAGE` and `DEFAULT_STAGE_PROMPTS["stage1"]` in [app/agents/prompts.py](../app/agents/prompts.py) from `"latest close"` / `"nearest trading-day closes"` to `"latest available price (official close or intraday latest if markets are open)"` / `"nearest trading-day prices"`.
  5. **Lossless Pre-Read SSE Resume Cursor (Issue #6):** Updated `RunManager.get_run_with_last_event_id()` in [app/services/run_manager.py](../app/services/run_manager.py) to snapshot `session.last_event_id` **before** calling `repository.get_run(run_id)`, preventing a concurrent write from skipping an event on refresh; added `test_get_run_with_last_event_id_snapshots_cursor_before_db_read` in [tests/test_hardening.py](../tests/test_hardening.py).
  6. **CLI Safety Against Active Web Runs (Issue #7):** Updated `_cli_main()` in [app/agents/pipeline.py](../app/agents/pipeline.py) so `repo.recover_interrupted_runs()` only executes with explicit `--recover-interrupted`, catches `ActiveRunExistsError` cleanly with exit code `1`, and never kills a live web run; added `test_cli_main_does_not_fail_active_web_run_without_flag` in [tests/test_pipeline.py](../tests/test_pipeline.py).
- **Documented Open / Boundary Items (Preserved Truthfully):**
  - **Issue #5 (Historical Demo Run Duration):** `docs/demo_backup_run.json` preserves real recorded timestamps spanning `14:29:25Z`–`14:34:37Z` (`5m 12s`), reflecting upstream LLM latency during capture rather than the `60–90s` PRD target.
  - **Issue #8 (Local Non-Sandboxed Execution):** `USE_DOCKER=false` remains a reserved flag; `VenvLocalCodeExecutor` isolates per-run files and strips `.env` keys from `child_env`, but runs host Python subprocesses under user OS permissions.
- **Checks & Actual Output:**
  - `npm run build` (`frontend/`): emitted `static/assets/index-BIJXZVJa.js` and `static/assets/index-DQ2CbzLa.css`.
  - `.\scripts\check.ps1`: `ruff check .` clean, `ruff format --check .` (`36 files already formatted`), `mypy app` (`18 source files`, 0 issues), `pytest` (**65 passed** in `17.55s`).

---

### [Documentation] Project Engineering Log Creation (`PROJECT_LOG.md`)
- **Date:** 2026-12-17
- **Status:** Completed
- **Changes Made:**
  - Added [docs/PROJECT_LOG.md](PROJECT_LOG.md) recording the complete verified chronological engineering history, commit hashes, architectural decisions, root-cause bug fixes, and test results.
  - Linked `docs/PROJECT_LOG.md` under `Further Reading` in [README.md](../README.md).
