# DESIGN.md: Multi-Agent Sequential Workflow Studio

**Status:** Draft, awaiting approval
**Source:** `PRD.md`

Items marked **[A]** are assumptions. Section 14 lists the decisions that need approval.

## 1. Visual direction and principles

The Studio is a quiet Financial Broadsheet workbench for watching three agent chats hand work to one another. Its one distinctive element is the **carryover thread**: a burnished-copper vertical line joining the stages, showing exactly what text passes to the next one.

1. **Show the handoff.** Every summary passed forward is visible and labelled.
2. **Answer first, logs on demand.** Summaries are open; transcripts and code are collapsed.
3. **Never hide cost or risk.** Code execution, failures and waiting states are stated plainly.
4. **One primary action at a time.** Run, then approve.
5. **Restrained, purposeful motion.** Subtle React Bits animations (`TechText`, `ActivityRibbon`, `AnimatedList`, `HoldButton`, `LatticeLoader`, `SourceStack`, `Crosshair`, `DotGrid`, `SpotlightCard`, `ClickSpark`, `DecryptedText`) provide tactile broadsheet feedback without visual noise, and all motion stops under `prefers-reduced-motion`.

## 2. Colors

Light and dark themes (**Obsidian & Warm Brass**: Warm Ivory light mode and Deep Obsidian dark mode with high-contrast stepped surfaces) via `color-scheme: light dark` and CSS `light-dark()` tokens (defaulting to the user's system preference, with a header quick toggle and System / Light / Dark override inside Settings).

| Token | Light | Dark | Use |
|---|---|---|---|
| `bg` | `#F3F1EA` | `#09090B` | Page background canvas |
| `surface` | `#FFFFFF` | `#14151B` | Primary panels |
| `surface-elevated` | `#EDEAE0` | `#1E202A` | Inputs, stage cards, summary boxes |
| `sidebar-bg` | `#E8E4D8` | `#0E0F13` | Left navigation & run history panel |
| `ink` | `#141413` | `#F3F2ED` | Primary text |
| `muted` | `#59564D` | `#A0A2B0` | Secondary text |
| `line` | `#D2CCB9` | `#2E3140` | Dividers and architectural hairline borders |
| `control-line` | `#9A927E` | `#4B5066` | Input and secondary borders |
| `action` | `#A16207` | `#E5A93C` | Links, focus, active indicators, agent accent |
| `action-bg` | `#B45309` | `#E5A93C` | Primary action button fill |
| `carry` | `#57534E` | `#A8A29E` | Carryover thread and labels |
| `success` | `#15803D` | `#4ADE80` | Completed, approved |
| `warning` | `#B45309` | `#FBBF24` | Needs review, fallback warning |
| `danger` | `#B91C1C` | `#F87171` | Failed, destructive actions |

Status is always rendered as an architectural stamp with an icon and a word, never color alone. Forced Colors Mode preserves explicit borders and disables decorative spotlight overlays.

## 3. Typography

| Role | Family | Size / line height |
|---|---|---|
| Page title & headings | Newsreader, 600 | 24 / 32 px |
| Stage heading | IBM Plex Sans, 600 | 16 / 22.4 px |
| Body and controls | IBM Plex Sans, 400 | 15 / 23.2 px |
| Helper text | IBM Plex Sans, 400 | 13 / 19.2 px |
| Report body | Newsreader, 400 | 18 / 28.5 px |
| Code, logs, tickers, stamps | IBM Plex Mono, 400 | 13 / 20.5 px |

Fonts are bundled locally via `@fontsource` (zero CDN requests) with fallbacks `Georgia`, `system-ui`, and `monospace`. Sentence case for prose, uppercase mono for status stamps and section labels. Numbers in tables use tabular figures and align right.

## 4. Spacing and layout

- Spacing scale: 4, 8, 12, 16, 24, 32, 48 px.
- Radius: 4 px for controls and stamps, 6 px for panels.
- Tabbed Workbench Shell on desktop (`>= 900px`): a 56 px full-width sticky top utility bar (`AppHeader` with brand breadcrumb, model connection status, Light/Dark toggle, and Settings trigger) above a 268 px sticky left Run History sidebar (`AnimatedList` smooth vertical slide-up/down reveal and sliding indicator + search/status filter/rename/delete/clear) and a centered main workbench (`max-width: 1120px`). When no run is selected, the New Run screen presents the centered `TechText` hero, `RunComposer` card (`max-width: 840px`), and 3-column Quick Start presets. When a run is active, `RunWorkbench` presents a clean run header strip (`Configure` drawer + status badge), a horizontal 3-stage clickable stepper strip, an inline Stage 3 HITL review banner when paused, and primary `Report` / `Pipeline & Traces` workspace tabs (with `SourceStack` anchored once at the bottom of the report document).
- Report line length: 68 characters (`68ch`).

## 5. Reusable components

| Component | Rules |
|---|---|
| Button | Primary (filled), secondary (outlined), danger. Minimum height 40 px. |
| Field | Visible label, optional helper text, inline error below. |
| Ticker input | Chips with remove buttons; accepts comma or Enter. |
| Stage panel | Number, name, agent pair, status, elapsed time, summary, disclosure. |
| Status label | Pending, Running, Waiting for human input, Completed, Failed. |
| Carryover connector | "Passes summary to stage N"; expands to the exact text passed. |
| Transcript | Messages in order, each with the sender's name. |
| Code block | Monospace, horizontal scroll, copy button, exit result shown. |
| Data table | Ticker, price with currency, 30-day change with sign, as-of date. |
| Report viewer | Preview and Markdown tabs; copy and download `.md`. |
| Notice | Info, warning or error, with a next step. |
| Settings modal | Read-only model name, key status, and System/Light/Dark appearance picker. Never shows the key. |
| Preset button | Fills the run form with an example comparison. |

## 6. Navigation and forms

**Navigation:** one workspace at `/`. A left sidebar holds **New run**, search/status filters, **Clear finished**, and the **Run history** list (`AnimatedList`) with inline rename and delete for finished runs. A **Settings** button opens the read-only modal. There is no login.

**Run setup (top config bar)**

| Field | Rules |
|---|---|
| Tickers | Required, 1 to 5 symbols **[A]**. Examples: `NVDA`, `TSLA`. |
| Timeframe | Required, default 30 days. |
| Carryover instructions | Optional, up to 500 characters **[A]**, for example "Include a data table". |
| Human-in-the-loop | Toggle for stage 3, on by default **[A]**. |
| Stage prompts | Collapsed section showing the 3 task prompts, editable before launch, with **Reset to default**. |

- Validate on leaving a field and again on Run.
- Keep entered values after any error.
- Disable **Run workflow** while a run is active and say why **[A]**.
- State beside it: "This runs AI-generated code on your computer."

## 7. Human-in-the-loop

With the toggle on, stage 3 shows **Waiting for human input**, the draft and an inline reply box under a highlighted banner.

- **Send feedback** asks the writer for a revision.
- **Approve & finish** ends the run and marks the report final.

Up to 3 revision rounds **[A]**. A report is labelled "Draft" until approved.

## 8. Loading, empty and error states

**Loading:** show the active stage, elapsed time and the latest real event ("Running code", "Waiting for the model"). No invented percentages.

| Situation | Message and action |
|---|---|
| No run yet | Welcome card with presets such as "Compare NVDA vs TSLA (30 days)". |
| Empty history | "No runs yet." |
| Unknown ticker | "No price data for XYZ. Check the symbol and run again." |
| Missing API key | "No model API key found. Add it to your .env file and restart." |
| Rate limit | "The model's request limit was reached. Wait, then retry." |
| Code failed or timed out | Name the stage, show the output. Button: **Retry run** |
| No news found | "No recent news found for XYZ." The report must say so, not guess. |
| Empty stage summary | Fail the stage; never pass empty text forward. |
| Lost connection | "Connection to the local app was lost." Button: **Reconnect** |

A failed stage keeps earlier results visible. Later stages show **Pending**. Partial progress is saved. MVP retry restarts the whole run **[A]**.

## 9. Interactions and animations

- Powered by React Bits (`motion` + canvas/WebGL primitives) inside the React + Vite frontend (`frontend/`):
  - `DotGrid` renders a subtle interactive WebGL2 architectural dot matrix behind the workspace.
  - `Crosshair` provides a restrained precision cursor reticle across the workspace.
  - `TechText` powers the interactive landing hero title on the New Run screen.
  - `DecryptedText` gives run titles a brief ticker-tape decode effect when loaded.
  - `SpotlightCard` adds subtle pointer-following surface illumination to preset and stage cards.
  - `ClickSpark` triggers crisp micro-sparks on primary `Run workflow` and preset clicks.
  - `AnimatedList` animates run history entries with smooth vertical slide-up/down reveals and a sliding active indicator.
  - `ActivityRibbon` provides an interactive Stage 1 price trajectory scrubber with rolling-digit readout.
  - `LatticeLoader` renders the carryover status indicator between stages.
  - `HoldButton` requires a deliberate press-and-hold interaction for Stage 3 approval.
  - `SourceStack` displays expandable news source cards once at the bottom of the report document.
- A small pulse runs on the active stage status icon; the carryover thread turns solid over 200 ms when a summary is passed.
- Do not scroll the page automatically while the user is reading.
- With `prefers-reduced-motion: reduce` enabled, all motion loops, sparks, blur reveals, and transitions are disabled or reduced to instant frames.

## 10. Responsive behavior

| Width | Layout |
|---|---|
| 1200 px and above | History sidebar, run area, report panel on the right |
| 900 to 1199 px | History sidebar and run area; report below the stages |
| Below 900 px | One column; history opens from a button, setup collapses after Run |

Tables and code scroll inside their own container. Touch targets are at least 44 px on narrow screens.

## 11. Accessibility

- Target WCAG 2.1 AA.
- Everything works by keyboard, with a visible 2 px `action` focus ring.
- Announce stage changes through a polite live region, not every log line.
- Use real headings, buttons, labels and table headers.
- Link errors to their fields.
- Dialogs trap focus and return it when closed.

## 12. Page-level guidance

**Workspace (`/`)**

```
+-----------+--------------------------------------------------+
| New run   | Tickers | Timeframe | Instructions | HITL | Run  |
| History   +---------------------------+----------------------+
|  run      | (o) 1. Stock data    Done | Report               |
|  run      |  |  passes summary        |  Preview | Markdown  |
|  run      | (o) 2. Research   Running |                      |
|           |  :                        |  Copy    Download    |
| Settings  | ( ) 3. Writing    Pending |                      |
+-----------+---------------------------+----------------------+
```

- Stages are numbered because they run in a fixed order. The thread is dashed until a summary is passed, then solid.
- Transcripts stream in as messages arrive, inside each stage's disclosure.
- The report panel can expand to full width.
- Opening a past run shows the same view read-only, with its inputs, and makes no API calls.

## 13. Content rules

- Use the same verb throughout: **Run workflow** leads to "Workflow running".
- Show the data as-of date beside prices.
- Every news claim in the report should link to or name its source headline.
- Every report ends with: "AI-generated for educational use. Not financial advice."
- Treat fetched headlines and generated Markdown as untrusted: render without raw HTML or scripts.

## 14. Decisions needing approval

1. Light and dark color schemes defaulting to OS preference with manual toggle and Settings override.
2. Limits: 5 tickers, 500 characters, 3 revisions, one active run.
3. Human-in-the-loop on by default.
4. **Retry run** restarts all three stages.
5. No cancel action for an active run, though finished runs support inline rename, delete, search/filter, and bulk clear-finished.