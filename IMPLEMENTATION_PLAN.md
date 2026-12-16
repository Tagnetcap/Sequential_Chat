# IMPLEMENTATION_PLAN.md: Multi-Agent Sequential Workflow Studio

Follow the phases in order. Commit after each one. Do not start a phase until the previous completion criteria pass.

## Phase 0: compatibility smoke test
* **Goal:** prove the riskiest assumptions.
* **Tasks:** install AutoGen 0.2; run a throwaway two-agent chat on Gemini with code execution and reflection; check the message hook, a callable `summary_method`, the `get_human_input` override, and how `max_turns` interacts with human input.
* **Files:** `spikes/smoke_test.py`
* **Prerequisites:** Python 3.11, API key.
* **Database/API changes:** none.
* **Tests:** manual run.
* **Done when:** all checks work and the exact package versions are recorded. If Gemini fails, repeat with Groq. If a hook or override differs, update `ARCHITECTURE.md` first.

## Phase 1: project setup
* **Goal:** a runnable empty app.
* **Tasks:** folders, `requirements.txt`, `.env.example`, `.gitignore`, config loading, FastAPI on `127.0.0.1` serving a blank page, `ruff`, `pytest`.
* **Files:** `app/main.py`, `app/config.py`, `static/index.html`
* **Prerequisites:** Phase 0.
* **Database/API changes:** `GET /settings`.
* **Tests:** app starts; missing key is reported; key is not in the response or environment.
* **Done when:** the page loads and tests pass.

## Phase 2: database
* **Goal:** reliable persistence.
* **Tasks:** schema, indexes, repository, startup recovery.
* **Files:** `app/db/schema.sql`, `app/db/repository.py`
* **Prerequisites:** Phase 1.
* **Database/API changes:** both tables.
* **Tests:** create run with 3 stages, one active run, status changes, interrupted recovery.
* **Done when:** all `DATABASE.md` rules are covered by tests.

## Phase 3: agent pipeline
* **Goal:** the three stages run from Python, without a UI.
* **Tasks:** prompts, agents, `initiate_chats`, message hook, summary guard, news tool, recorder, per-run work folder, error codes, report disclaimer.
* **Files:** `app/agents/*`, `app/services/recorder.py`
* **Prerequisites:** Phase 2.
* **Database/API changes:** writes transcripts and summaries.
* **Tests:** fake LLM full run; empty summary fails; code timeout; no news.
* **Done when:** fake tests pass and one live run with 2 tickers saves a report with review off.

## Phase 4: API and live events
* **Goal:** start and watch runs over HTTP.
* **Tasks:** run manager, worker thread, run routes, SSE with resume, request checks.
* **Files:** `app/api/*`, `app/services/run_manager.py`
* **Prerequisites:** Phase 3.
* **Database/API changes:** all endpoints except feedback.
* **Tests:** validation, `409` on second run, non-local request refused, event order and resume.
* **Done when:** a run can be started and followed without the UI.

## Phase 5: user interface
* **Goal:** the workspace in `DESIGN.md`.
* **Tasks:** design tokens, run form and presets, prompt editor, stepper, transcripts, carryover thread, report viewer with copy and download, history, settings modal, loading, empty and error states, responsive layout.
* **Files:** `static/`
* **Prerequisites:** Phase 4.
* **Database/API changes:** none.
* **Tests:** manual checklist at wide and narrow widths, keyboard only, refresh during a run, script injection in Markdown.
* **Done when:** both PRD journeys work with review off.

## Phase 6: human-in-the-loop
* **Goal:** review and revise the draft.
* **Tasks:** input override, reply queue, feedback endpoint, reply box, 3-revision limit, 30-minute timeout. Use `max_turns=5` for Stage 3 so approval is still asked after the third revision (confirm in Phase 0).
* **Files:** `app/agents/hitl.py`, `app/api/*`, `static/js/`
* **Prerequisites:** Phase 5.
* **Database/API changes:** `POST /runs/{id}/feedback`, `revisions_used`.
* **Tests:** approve, revise, stale or double feedback, limit, timeout, refresh while waiting.
* **Done when:** every path ends in the correct status.

## Phase 7: hardening and QA
* **Goal:** safe and demo-ready.
* **Tasks:** run PDF prompts 14, 16, 17 and 20; fix findings.
* **Files:** as findings require.
* **Prerequisites:** Phase 6.
* **Database/API changes:** none expected.
* **Tests:** full suite plus live runs with a valid ticker, an invalid ticker and a wrong key.
* **Done when:** no high-severity findings and a normal 2-ticker run meets 60 to 90 seconds, excluding waits.

## Phase 8: documentation and demo
* **Goal:** ready to submit.
* **Tasks:** `README.md`, screenshots, viva notes on carryover and code execution risk, one saved run as a backup if the network fails.
* **Files:** `README.md`, `docs/`
* **Prerequisites:** Phase 7.
* **Database/API changes:** none.
* **Tests:** fresh install following the README.
* **Done when:** a clean setup works.

## Recommended first task

Write and run the Phase 0 smoke test.
