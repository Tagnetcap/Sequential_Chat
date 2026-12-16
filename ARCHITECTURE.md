# ARCHITECTURE.md: Multi-Agent Sequential Workflow Studio

**Status:** Draft, awaiting approval
**Sources:** `PRD.md` v1.1, `DESIGN.md`

## 1. Tech stack

| Layer | Choice | Reason |
|---|---|---|
| Language | Python 3.11 | Works with AutoGen 0.2 |
| Agents | `autogen-agentchat~=0.2` | Matches the reference notebook |
| Web server | FastAPI + Uvicorn, one worker | Small, serves both API and UI |
| Live updates | Server-Sent Events (SSE) | Updates flow one way; replies use `POST` |
| Database | SQLite through `sqlite3` | No server, no ORM needed |
| Frontend | HTML, CSS, JavaScript modules | No Node or build step |
| Markdown | `marked` + `DOMPurify`, stored locally | Safe rendering |
| Data and news | `yfinance`, `feedparser` | Prices and Google News RSS |
| Tests | `pytest` | Standard |

Streamlit was considered. It is quicker to start, but streaming a blocking agent run and pausing it for review is awkward there. React was not chosen because one screen does not justify a build step.

## 2. Overview

```
Browser (one page)
   |  POST /runs, POST /feedback        ^  SSE events
   v                                    |
FastAPI  -->  Run manager  -->  Worker thread: initiate_chats
   |                               |          |          |
   |                               |          |          +--> LLM API
   v                               v          v
SQLite  <---------------------- Recorder   Code subprocess (yfinance, RSS)
```

* **Routes** validate requests and contain no agent logic.
* **Run manager** allows one active run and owns its event list and reply queue.
* **Pipeline** builds agents and calls `initiate_chats`. It knows nothing about HTTP.
* **Recorder** saves each event to SQLite, then publishes it.

## 3. AI architecture

| Stage | Pair | Code | Summary | Limits |
|---|---|---|---|---|
| 1 | `User_Proxy_Auto` → `Financial_Assistant` | Yes | last message | `max_turns=6` |
| 2 | `User_Proxy_Auto` → `Researcher` | Yes | LLM reflection | `max_turns=6` |
| 3 | `User_Proxy` → `Writer` | No | last writer message is the report | 1 draft + 3 revisions |

`max_consecutive_auto_reply=5` applies to the automatic proxy.

### Integration points in AutoGen 0.2
| Need | Approach |
|---|---|
| Stream messages | `process_message_before_send` hook on every agent |
| Detect stage completion, block empty summaries | Pass a callable as `summary_method`: run the built-in behaviour, check the text, save it, return it |
| Human review | Subclass `UserProxyAgent` and override `get_human_input` to wait on a queue |
| News | A small `news_tool.py` copied into the work folder and imported by the Researcher's code |

* The `summary_method` wrapper keeps the `last_msg` and reflection behaviour of the PRD. It may rely on private AutoGen helpers, so the exact version is locked.
* News uses a helper module, not LLM function calling, to avoid compatibility problems between AutoGen 0.2 and Gemini.
* Task prompts live in `prompts.py`. Edited prompts are stored with the run.
* The first setup task is a smoke test of Gemini with code execution and reflection. If it fails, switch to Groq before building further.

### Human review
1. The override sets the run to `waiting_input` and publishes the draft.
2. The worker thread waits on the queue.
3. **Send feedback** puts the text on the queue and the Writer revises.
4. **Approve & finish** returns `exit`, which ends the chat.
5. After 3 revisions only approval is offered.
6. After 30 minutes without a reply, the run is marked failed and the draft is kept.

With review off, Stage 3 uses `human_input_mode="NEVER"` and `max_turns=1`.

## 4. Data flow

1. `POST /api/runs` validates inputs, creates the run and 3 stage rows, starts the worker and returns the run ID.
2. The browser opens the run's SSE stream.
3. Each message, status and summary is saved, then sent with an increasing event number.
4. On reconnect or refresh, the browser loads the saved run and resumes the stream.
5. The final report is saved and the run is marked `completed`.

On any error, the current stage and run are marked `failed` and earlier work is kept. On startup, runs left `running` or `waiting_input` are marked `failed`.

## 5. Folder structure

```
workflow-studio/
  app/
    main.py            # app start, static files
    config.py          # reads .env
    api/               # routes
    agents/            # pipeline.py, prompts.py, hitl.py, news_tool.py
    services/          # run_manager.py, recorder.py
    db/                # schema.sql, repository.py
  static/              # index.html, css/, js/, vendor/
  tests/
  docs/                # these .md files
  data/                # SQLite file (ignored by git)
  workspace/           # one folder per run (ignored by git)
  .env.example
  requirements.txt
```

## 6. Database interaction

Only `repository.py` runs SQL, always with parameters. Each operation opens its own connection, so threads never share one. WAL mode lets the UI read during a run. Tables are defined in `DATABASE.md`.

## 7. API architecture

| Method and path | Purpose |
|---|---|
| `GET /api/settings` | Model name and whether a key is set |
| `GET /api/prompts` | Default stage prompts |
| `GET /api/runs` | History |
| `POST /api/runs` | Start a run |
| `GET /api/runs/{id}` | Saved run with stages |
| `GET /api/runs/{id}/events` | SSE stream |
| `POST /api/runs/{id}/feedback` | Send feedback or approve |

Details belong in `API.md`.

## 8. Authentication and authorization

None, as the PRD specifies one local user. Access is limited instead:

* Bind to `127.0.0.1` only.
* Accept only local `Host` and `Origin` values.
* Require `application/json` on `POST`, so another website cannot start a run.

## 9. External services

| Service | Failure handling |
|---|---|
| Gemini or Groq | Limited retries with backoff on rate limits, then fail with a clear message |
| Yahoo Finance (`yfinance`) | Unofficial source; report the ticker and error |
| Google News RSS | If empty or unreachable, state that no news was found |

Switching provider means editing `.env` and restarting.

## 10. Environment configuration

```
LLM_API_KEY=
LLM_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai/
LLM_MODEL=gemini-3.8-flash
APP_PORT=8000
CODE_TIMEOUT_SECONDS=30
USE_DOCKER=false
```

For Groq, change the key, the base URL to `https://api.groq.com/openai/v1` and the model.

## 11. Security boundaries

**Generated code runs on your computer with your user permissions.** The work folder and timeout limit mistakes, but they are not a sandbox.

* News headlines are untrusted text read by an agent that can run code, so a malicious headline could try to inject instructions. Prompts tell agents to treat headlines as data only, which lowers but does not remove the risk.
* Read `.env` with `dotenv_values` and do not put the key in process environment variables, so child processes do not inherit it. Code could still read the file from disk.
* Use a free-tier key with no billing attached.
* Validate tickers against a strict pattern before using them in prompts.
* Sanitize all rendered Markdown.
* Never log keys.
* `USE_DOCKER=true` is for later: it needs an image with the required libraries.

## 12. Error handling

Errors are converted at the pipeline boundary into a code and a readable message: `missing_key`, `rate_limit`, `code_timeout`, `code_failed`, `empty_summary`, `review_timeout`, `unknown`. Full tracebacks go to the local log only.

## 13. Testing and deployment

* **Unit:** validation, repository, summary guard, review queue.
* **Integration:** full pipeline with a fake LLM, so tests are free and repeatable.
* **Manual:** one live run with 2 tickers, one with review and revision, one with a wrong key.
* **Deployment:** local only. Create a virtual environment, install requirements, copy `.env.example` to `.env`, run `python -m app.main`.

## 14. MVP and future

| MVP | Possible later |
|---|---|
| Local subprocess | Docker sandbox |
| One run at a time | Job queue |
| Fixed pipeline | Configurable stages |
| Manual provider switch | Automatic fallback |
