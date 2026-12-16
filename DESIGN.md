# DESIGN.md: Multi-Agent Sequential Workflow Studio

**Status:** Draft, awaiting approval
**Source:** `PRD.md`

Items marked **[A]** are assumptions. Section 14 lists the decisions that need approval.

## 1. Visual direction and principles

The Studio is a quiet workbench for watching three agent chats hand work to one another. Its one distinctive element is the **carryover thread**: a vertical line joining the stages, showing exactly what text passes to the next one.

1. **Show the handoff.** Every summary passed forward is visible and labelled.
2. **Answer first, logs on demand.** Summaries are open; transcripts and code are collapsed.
3. **Never hide cost or risk.** Code execution, failures and waiting states are stated plainly.
4. **One primary action at a time.** Run, then approve.
5. **No decoration without information.** No gradients, hero banners, avatars or illustrations.

## 2. Colors

Light and dark themes via `color-scheme: light dark` and CSS `light-dark()` tokens (defaulting to the user's system preference, with a sidebar quick toggle and System / Light / Dark override inside Settings).

| Token | Light | Dark | Use |
|---|---|---|---|
| `bg` | `#EEF2F7` | `#0B1120` | Page background canvas |
| `surface` | `#FFFFFF` | `#11192C` | Primary panels |
| `surface-elevated` | `#F8FAFC` | `#17223B` | Inputs, stage cards, summary boxes |
| `sidebar-bg` | `#F4F7FB` | `#0F172A` | Left navigation & run history panel |
| `ink` | `#0F172A` | `#E2E8F0` | Primary text |
| `muted` | `#475569` | `#94A3B8` | Secondary text |
| `line` | `#D6DFE9` | `#25324B` | Dividers and panel borders |
| `control-line` | `#94A3B8` | `#3B4E70` | Input and secondary borders |
| `action` | `#1D4ED8` | `#60A5FA` | Links, focus, active tabs, running accent |
| `action-bg` | `#1D4ED8` | `#2563EB` | Primary action button fill |
| `carry` | `#0F766E` | `#2DD4BF` | Carryover thread and labels |
| `success` | `#15803D` | `#34D399` | Completed, approved |
| `warning` | `#9A5B00` | `#FBBF24` | Needs review, fallback warning |
| `danger` | `#B91C1C` | `#F87171` | Failed, destructive actions |

Status is always rendered as a tinted pill with an icon and a word, never color alone. Forced Colors Mode preserves explicit borders and disables decorative shadows.

## 3. Typography

| Role | Family | Size / line height |
|---|---|---|
| Page title | Source Sans 3, 600 | 24 / 32 px |
| Stage heading | Source Sans 3, 600 | 18 / 26 px |
| Body and controls | Source Sans 3, 400 | 16 / 24 px |
| Helper text | Source Sans 3, 400 | 14 / 20 px |
| Report body | Source Serif 4, 400 | 18 / 29 px |
| Code, logs, tickers | Source Code Pro, 400 | 14 / 21 px |

Fallbacks are `system-ui`, `Georgia` and `monospace`. Sentence case everywhere. Numbers in tables use tabular figures and align right.

## 4. Spacing and layout

- Spacing scale: 4, 8, 12, 16, 24, 32, 48 px.
- Radius: 6 px for controls, 10 px for panels, 999 px for status pills.
- Panels use a 1 px `line` border and subtle surface elevation shadow.
- Maximum page width: 1320 px. Report line length: 72 characters.
- Desktop layout: 256 px sticky history sidebar, flexible run area, report panel (see section 12).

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

**Navigation:** one workspace at `/`. A left sidebar holds **New run** and the run history, newest first. A **Settings** button opens the read-only modal. There is no login.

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

- The only ambient motion is a small pulse on the running stage.
- The thread turns solid over 200 ms when a summary is passed.
- Disclosures open in 150 ms.
- Do not scroll the page automatically while the user is reading.
- With reduced motion enabled, remove all animation.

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
5. No cancel or delete-history actions, since the PRD does not ask for them.