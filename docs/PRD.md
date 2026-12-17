# Product Requirements Document (PRD): Multi-Agent Sequential Workflow Studio

**Version:** 1.1

## 1. Problem, value proposition and target users

### Problem
Running AutoGen's `initiate_chats` sequential pipeline inside a Jupyter Notebook is hard to demonstrate, reuse or monitor. Users edit code to change inputs, cannot easily inspect the carryover summaries passed between agents, and lose run history when the kernel restarts.

### Value proposition
A local web application that wraps a sequential pipeline (Data Analyst → Market Researcher → Content Writer). Users enter stock tickers, watch each agent pair work, optionally review the draft, and export the final report.

### Target users
* **Students and evaluators:** demonstrating multi-agent orchestration, code execution and carryover in a university project or viva.
* **Analysts and technical writers:** repeating a research-to-report pipeline for stock comparisons.

## 2. Core user journeys and user stories

### Journey 1: run a workflow
1. User opens the workspace and enters tickers (e.g. `NVDA, TSLA`), a timeframe (default 30 days) and optional instructions.
2. User clicks **Run workflow**.
3. **Stage 1 (data extraction):** `User_Proxy_Auto` → `Financial_Assistant` generates and runs Python to fetch live metrics. The script, output and summary are shown.
4. **Stage 2 (research):** `User_Proxy_Auto` → `Researcher` receives Stage 1's summary as `carryover` and investigates news explaining the performance.
5. **Stage 3 (writing):** `User_Proxy` → `Writer` receives both summaries and drafts a Markdown article with a data table. With human-in-the-loop on, the user reviews it and may request changes.
6. User views the report and downloads it as Markdown.

### Journey 2: inspect past runs
1. User picks a run from the history sidebar.
2. User inspects each stage's transcript, carryover summary and final output without new API calls.

### User stories
* I want to enter custom tickers so I can run the pipeline without editing code.
* I want live progress for each stage so I know which agent is active.
* I want to turn on human review for the writing stage so I can request revisions.
* I want to copy or download the final report as a `.md` file.

## 3. Features and functional requirements

### F1. Workflow input and configuration
* Inputs: stock tickers (1 to 5), timeframe (default 30 days), optional carryover instructions (up to 500 characters).
* Human-in-the-loop toggle for Stage 3, on by default.
* View, edit and reset the three task prompts before launching.

### F2. Sequential agent orchestration
* Three sequential chats run with `initiate_chats`:
  * **Stage 1:** `User_Proxy_Auto` + `Financial_Assistant`, code execution on, `summary_method="last_msg"`. The final reply must restate the results so the summary is never empty or only "TERMINATE".
  * **Stage 2:** `User_Proxy_Auto` + `Researcher`, `max_turns` capped, `summary_method="reflection_with_llm"`. Headlines come from Google News RSS by running code. If none are found, the output says so.
  * **Stage 3:** `User_Proxy` + `Writer`, receiving prior summaries and optional instructions.
* An empty summary fails the stage and is never passed forward.
* Stage status and agent messages stream to the browser.

### F3. Stage viewer
* Three-step view with statuses `Pending`, `Running`, `Waiting for human input`, `Completed`, `Failed`.
* Expandable transcript per stage with agent messages, highlighted code blocks, execution output and the exact carryover summary passed on.

### F4. Human-in-the-loop
* When Stage 3 pauses, an inline reply box offers **Send feedback** and **Approve & finish**.
* Up to 3 revision rounds.

### F5. Report viewer and export
* Renders the final Markdown, including tables.
* **Copy Markdown** and **Download .md**.
* Every report ends with "AI-generated for educational use. Not financial advice."

### F6. Run history
* Saves completed and failed runs (inputs, transcripts, summaries, report, timestamps) locally.

## 4. Non-functional requirements

* **Responsiveness:** the UI stays usable while agents run; updates stream as they happen.
* **Code execution safety:** generated code runs in a separate working directory with a 30-second timeout and an optional Docker toggle. Local execution is not a security sandbox.
* **Cost and loop control:** `max_turns` and `max_consecutive_auto_reply` caps on every stage.
* **Security:** LLM keys stay in server-side environment variables. The app accepts connections from the local machine only.
* **Reliability:** a failed stage halts the run, saves partial progress and shows the error.
* **Concurrency:** one active run at a time.

## 5. Pages and screens

1. **Workspace (`/`)**
   * Left sidebar: New run and saved run history.
   * Top bar: inputs, human-in-the-loop toggle, **Run workflow**.
   * Center: three-stage vertical stepper with transcripts, carryover and reply box.
   * Right or bottom panel: report with copy and download.
2. **Settings modal:** active model name and connection status, read-only. No key is shown.

## 6. Roles and permissions

A single local user. No authentication or roles.

## 7. Data requirements

* **WorkflowRun:** `id`, `title`, `inputs_json` (tickers, timeframe, instructions, stage prompts), `hitl_enabled`, `status` (`running | waiting_input | completed | failed`), `final_report_md`, `created_at`, `completed_at`.
* **StageExecution:** `id`, `run_id`, `stage_number`, `stage_name`, `sender_agent`, `recipient_agent`, `status`, `messages_json`, `carryover_summary`, `error_message`.
* **30-day change:** measured over 30 calendar days (or the chosen timeframe), using the nearest trading-day close, with the as-of date shown.

## 8. Integrations

* **LLM:** Gemini API free tier through its OpenAI-compatible endpoint; Groq as a manually selected fallback.
* **Market data:** `yfinance`, called by Stage 1's generated code.
* **News:** Google News RSS, called by Stage 2's code.

## 9. Loading, empty and error states

* **Empty:** welcome card with 2 to 3 one-click presets.
* **Running:** status badge and streamed messages.
* **Waiting:** highlighted banner on Stage 3.
* **Error:** inline card on the failed stage with the reason and **Retry run**, which restarts all stages.

## 10. MVP scope and success criteria

### In scope
* Fixed three-stage pipeline, live streaming, optional human review on Stage 3, SQLite history, `.md` export.

### Out of scope
* Custom agent graph builder, authentication, cloud hosting, PDF/DOCX export, billing, collaboration, run cancellation and history deletion.

### Success criteria
* Two valid tickers produce a data-backed report in 60 to 90 seconds, excluding human review and rate-limit waits.
* All stages show transcripts and the exact carryover.
* Past runs reload after a page refresh.

## 11. Approved decisions

1. **Framework:** `autogen-agentchat~=0.2` on Python 3.11.
2. **LLM:** Gemini API free tier, Groq fallback.
3. **Domain:** Stock analysis → news research → blog post.
4. **Code execution:** local subprocess (`use_docker=False`) on Windows.