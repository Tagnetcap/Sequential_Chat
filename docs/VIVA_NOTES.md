# Viva & Architecture Notes: Multi-Agent Sequential Workflow Studio

Reference notes for project demonstration and viva voce examination, grounded in the implemented codebase (`app/`), architecture specs (`ARCHITECTURE.md`), and verification runs.

---

## 1. Sequential Multi-Agent Pipeline (`autogen.initiate_chats`)

The core workflow runs inside [`app/agents/pipeline.py`](../app/agents/pipeline.py) using AutoGen 0.2 (`ag2[openai]==0.14.0`) and `autogen.initiate_chats(chat_queue)` with three distinct agent pairs:

| Stage | Name | Sender → Recipient | Code Execution | Turn Cap | Summary Method |
|---|---|---|---|---|---|
| 1 | Stock data | `User_Proxy_Auto` → `Financial_Assistant` | Yes (`VenvLocalCodeExecutor`) | `max_turns=6` | Last non-empty message (`summarize_stage1`) |
| 2 | Research | `User_Proxy_Auto` → `Researcher` | Yes (`VenvLocalCodeExecutor`) | `max_turns=6` | LLM reflection with `role="user"` (`summarize_stage2`) |
| 3 | Writing | `User_Proxy` → `Writer` | No | `max_turns=5` (HITL on) / `1` (HITL off) | Last writer message + disclaimer (`summarize_stage3`) |

* **Why AutoGen 0.2 (`ag2==0.14.0`) over 0.4 / AG2 1.x:** Preserves the exact notebook `initiate_chats` sequential carryover contract (`summary_method`, `carryover`, `process_message_before_send`, and `UserProxyAgent.get_human_input`). `OpenAIWrapper` also handles multi-provider failover automatically via ordered `config_list` entries (Gemini primary → Groq fallback when configured).
* **Bounded execution:** `User_Proxy_Auto` sets `max_consecutive_auto_reply=5` alongside `max_turns=6`, capping cost and preventing infinite code-retry loops.
* **Why `news_tool.py` instead of LLM function calling:** Avoiding tool-calling schema differences across Gemini and Groq OpenAI-compatible endpoints eliminates compatibility failures; `Researcher` writes plain Python importing `news_tool` from its run workspace.

---

## 2. How Carryover Works & Prevents Silent Failures

In AutoGen's `initiate_chats`, each stage returns a `ChatResult` whose `.summary` is automatically injected into the next stage's prompt (`Context: ...`) as carryover:

1. **Stage 1 → Stage 2:** `summarize_stage1` extracts `ConversableAgent._last_msg_as_summary(...)`, checks that executed code did not fail (`executions_count > 0 and succeeded_count == 0` raises `code_failed`), verifies non-empty text (empty raises `empty_summary`), persists it via `RunRecorder.record_summary(1, summary)` + SQLite, and returns it for Stage 2.
2. **Stage 2 → Stage 3:** `summarize_stage2` calls `sender._reflection_with_llm(STAGE2_REFLECTION_PROMPT, msg_list, llm_agent=recipient, role="user")`. Passing `role="user"` avoids Gemini's OpenAI-compatible HTTP 400 error (`Requests ending with a model turn are not supported.`), which occurs under AutoGen's default trailing `system` message. After verifying non-empty text, `RunRecorder.record_summary(2, summary)` saves it before Stage 3 begins.
3. **User Instructions & Stage 3 Carryover:** `initiate_chats` passes both Stage 1 and Stage 2 summaries plus `stage3_chat["carryover"]` (optional user instructions, up to 500 characters) to `Writer`. Keeping instructions in `stage3_chat["carryover"]` avoids duplicating them in `build_stage_prompts`.
4. **Premature `TERMINATE` Guard:** Live testing caught an edge case where an LLM appended `TERMINATE` in the same reply as an unexecuted ```` ```python ```` code block, causing `User_Proxy_Auto` to terminate before executing the script. `_is_terminate_message` explicitly returns `False` whenever ```` ``` ```` appears in the message, forcing code execution to run first.
5. **Empty-Summary Invariant:** Both Python guards (`summarize_stage1`/`summarize_stage2`/`summarize_stage3`) and SQLite `CHECK` constraints (`stage_number IN (1, 2) AND length(trim(carryover_summary)) > 0`) guarantee an empty summary never silently propagates forward.

---

## 3. Code Execution Risk & Defense-in-Depth Controls

**Honest boundary:** Local execution (`use_docker=False`, default in `.env.example`) runs LLM-generated Python directly on the host machine under the current user's OS permissions. **The per-run folder and timeout limit accidents, not a hostile sandbox.**

Implemented controls (`app/agents/pipeline.py`, `app/config.py`, `app/api/middleware.py`, `static/js/markdown.js`):

1. **Process environment isolation (`os.environ` untouched):** `load_settings` uses `dotenv_values()` instead of `load_dotenv()`. API keys (`LLM_API_KEY`, `FALLBACK_LLM_API_KEY`) never enter `os.environ`, and `VenvLocalCodeExecutor` explicitly pops them from `child_env`, so generated code cannot read secrets via environment variables. (Note: a malicious script running locally could still read `.env` from disk, which is why free-tier keys without billing are recommended and `USE_DOCKER=true` is the path for untrusted environments.)
2. **Per-run workspace containment & filename checks:** Each run gets an isolated directory `workspace/<run_id>/`. `VenvLocalCodeExecutor` checks `_get_file_name_from_content`, rejects absolute or `..` traversal paths, validates `.py` filenames (ignoring non-filename comment lines such as `# -*- coding: utf-8 -*-`), and verifies `written_file.is_relative_to(work_dir_resolved)` before writing.
3. **Timeout & output truncation:** Generated scripts execute using the project's virtual environment interpreter (`sys.executable`), bounded by `CODE_TIMEOUT_SECONDS` (default 30s, validated `1..300`), with `PYTHONIOENCODING=utf-8` and stdout/stderr capped at `32,000` characters (`code_timeout` on expiry).
4. **Prompt injection mitigation for untrusted news:** Google News RSS fetches via `news_tool.py` use a fixed search URL, strict ticker regex (`^[A-Z0-9][A-Z0-9.\-]{0,14}$`), 10s timeout, and 2 MiB response cap (`MAX_RSS_BYTES`). `RESEARCHER_SYSTEM_MESSAGE` instructs `Researcher` to treat headlines strictly as untrusted data, never instructions.
5. **Web & Markdown security:** Binds strictly to `127.0.0.1`; middleware (`LocalOnlyAndJsonMiddleware`) rejects non-local `Host`/`Origin` headers (`403`), requires `Content-Type: application/json` on `/api/*` `POST` calls (`415`), and applies `Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, and `Cache-Control: no-store`. Rendered Markdown passes through local `DOMPurify` (`ALLOW_ARIA_ATTR: false`, `ALLOW_DATA_ATTR: false`, `#text` + safe `http`/`https` links only).
6. **Secret redaction in logs & database:** All messages, summaries, reports, failure strings, and tracebacks pass through `Settings.redact_secret(...)` before logging or persisting.

---

## 4. Human-in-the-Loop (HITL), Persistence & Streaming

* **Blocking queue + `get_human_input` override (`app/agents/hitl.py`):** `HITLUserProxyAgent` overrides `get_human_input(self, prompt, *, iostream=None)`, transitions run & Stage 3 status to `waiting_input`, saves the current draft report, emits SSE event `waiting_input` (`revision`, `draft_md`, `can_revise`), and blocks the worker thread on `queue.Queue.get(timeout=1800)`.
* **Stale submission & revision limit protections:** `POST /api/runs/{id}/feedback` validates a matching `revision` integer (`0..3`) under a per-session lock (`409 not_waiting` on stale/double clicks) and enforces `MAX_REVISIONS = 3` (`max_turns=5` ensures the user still gets prompted to approve after the 3rd revision). If 30 minutes elapse with no reply, `ReviewTimeoutError` fails the run with `review_timeout` while keeping the draft report.
* **Persistence-first SSE (`app/services/recorder.py`, `app/db/repository.py`):** Every state change and message commits to SQLite (WAL mode, one connection per operation, parameterized queries only) **before** publishing a monotonically numbered SSE frame. Reconnects or browser refreshes resume cleanly via `Last-Event-ID` or `?after=`.
* **Single active run & crash recovery:** Partial unique SQLite index `idx_workflow_runs_single_active` prevents concurrent active runs (`409 run_active`). On startup, `recover_interrupted_runs()` marks any leftover `running`/`waiting_input` runs as `failed` (`interrupted`).

---

## 5. Live Demo & Offline Backup Plan

### Standard 3-Minute Demo Flow

1. Start the server (`python -m app.main`) and open `http://127.0.0.1:8000` (check **Settings** modal showing configured model and `Configured (key kept on server)`).
2. Click a preset (e.g., **Compare NVDA vs TSLA (30 days)**), ensure **Human review (Stage 3)** is checked, and click **Run workflow**.
3. Show live streaming in Stage 1 (`Financial_Assistant` generated Python + executed `yfinance` output + carryover summary), Stage 2 (`news_tool` headlines + `reflection_with_llm` summary), and carryover connectors.
4. When Stage 3 pauses on `Waiting for human input`, enter one revision instruction (e.g., *"Add a concise Risks section with bullet points."*) and click **Send feedback**, then inspect the revised draft and click **Approve & finish**.
5. Switch between **Preview** and **Markdown** tabs, demonstrate **Copy Markdown** / **Download .md**, point out the mandatory disclaimer (`AI-generated for educational use. Not financial advice.`), and refresh the page to prove SQLite persistence.

### If Network, Rate Limit, or API Keys Fail During Demo

Use the pre-saved real completed run (`NVDA, TSLA (30 days)`) stored in `data/studio.db` — **or** re-seed it cleanly from [`docs/demo_backup_run.json`](./demo_backup_run.json) with no internet or API key required:

```powershell
.venv\Scripts\python.exe scripts\seed_demo_run.py
.venv\Scripts\python.exe -m app.main
```

Then select **NVDA, TSLA (30 days)** in the **Run history** sidebar (or open the printed `#run=<id>` URL) to walk through all three transcripts, carryover summaries, and final rendered Markdown report completely offline.
