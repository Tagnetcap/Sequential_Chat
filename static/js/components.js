/**
 * UI component renderers for ticker chips, history, 3-stage stepper, and report viewer.
 */

import {
  clearElement,
  copyTextWithFeedback,
  createElement,
  createStatusLabel,
  formatElapsed,
  formatShortTimestamp,
  getStatusLabelText,
} from "./dom.js";
import { renderSafeMarkdown } from "./markdown.js";

const FENCED_BLOCK_RE = /```([a-zA-Z0-9_-]*)\r?\n([\s\S]*?)```/g;

export function renderTickerChips(container, tickers, onRemove) {
  clearElement(container);
  for (const symbol of tickers) {
    const chip = createElement("span", { className: "ticker-chip" });
    chip.appendChild(createElement("span", { text: symbol }));
    const removeBtn = createElement("button", {
      className: "ticker-chip-remove",
      text: "×",
      attrs: {
        type: "button",
        "aria-label": `Remove ${symbol}`,
      },
    });
    removeBtn.addEventListener("click", () => onRemove(symbol));
    chip.appendChild(removeBtn);
    container.appendChild(chip);
  }
}

export function renderHistoryList(listEl, emptyEl, runs, activeRunId, onSelect) {
  clearElement(listEl);
  emptyEl.hidden = runs.length > 0;

  for (const item of runs) {
    const li = document.createElement("li");
    const isCurrent = item.id === activeRunId;
    const btn = createElement("button", {
      className: "history-item-btn",
      attrs: {
        type: "button",
        "aria-current": isCurrent ? "true" : "false",
      },
    });
    btn.appendChild(
      createElement("span", {
        className: "history-item-title",
        text: item.title,
      }),
    );

    const meta = createElement("div", { className: "history-item-meta" });
    meta.appendChild(createStatusLabel(item.status));
    meta.appendChild(
      createElement("span", {
        className: "helper-text",
        text: formatShortTimestamp(item.created_at),
      }),
    );
    btn.appendChild(meta);
    btn.addEventListener("click", () => onSelect(item.id));
    li.appendChild(btn);
    listEl.appendChild(li);
  }
}

function splitMessageParts(content) {
  const parts = [];
  let cursor = 0;
  FENCED_BLOCK_RE.lastIndex = 0;
  let match = FENCED_BLOCK_RE.exec(content);
  while (match !== null) {
    if (match.index > cursor) {
      parts.push({ type: "text", value: content.slice(cursor, match.index) });
    }
    parts.push({
      type: "code",
      language: (match[1] || "text").trim() || "text",
      value: match[2].replace(/\n$/, ""),
    });
    cursor = match.index + match[0].length;
    match = FENCED_BLOCK_RE.exec(content);
  }
  if (cursor < content.length) {
    parts.push({ type: "text", value: content.slice(cursor) });
  }
  return parts;
}

function extractExitCodeLine(text) {
  const line = text
    .split(/\r?\n/)
    .find((entry) => entry.trim().toLowerCase().startsWith("exitcode:"));
  return line ? line.trim() : null;
}

function buildMessageCard(msg) {
  const card = createElement("article", { className: "transcript-msg" });
  const header = createElement("div", { className: "transcript-msg-header" });
  header.appendChild(
    createElement("span", {
      className: "transcript-sender",
      text: msg.sender,
    }),
  );
  header.appendChild(
    createElement("span", {
      className: "helper-text",
      text: formatShortTimestamp(msg.created_at),
    }),
  );
  card.appendChild(header);

  const exitLine = extractExitCodeLine(msg.content);
  if (exitLine) {
    card.appendChild(
      createElement("span", {
        className: "helper-text mono",
        text: exitLine,
      }),
    );
  }

  for (const part of splitMessageParts(msg.content)) {
    if (part.type === "text") {
      const trimmed = part.value.trim();
      if (trimmed) {
        card.appendChild(
          createElement("p", {
            className: "transcript-text",
            text: trimmed,
          }),
        );
      }
      continue;
    }

    const wrapper = createElement("div", { className: "code-wrapper" });
    const toolbar = createElement("div", { className: "code-toolbar" });
    toolbar.appendChild(
      createElement("span", {
        className: "helper-text mono",
        text: part.language,
      }),
    );

    const copyControl = createElement("span", { className: "copy-control" });
    const copyBtn = createElement("button", {
      className: "btn btn-secondary btn-compact",
      text: "Copy code",
      attrs: { type: "button" },
    });
    copyBtn.addEventListener("click", () => {
      void copyTextWithFeedback(copyBtn, () => part.value, copyControl);
    });
    copyControl.appendChild(copyBtn);
    copyControl.appendChild(
      createElement("span", {
        className: "copy-tip",
        attrs: { role: "status" },
      }),
    );
    toolbar.appendChild(copyControl);
    wrapper.appendChild(toolbar);

    const pre = createElement("pre", {
      className: "code-block",
      attrs: { tabindex: "0" },
    });
    pre.appendChild(createElement("code", { text: part.value }));
    wrapper.appendChild(pre);
    card.appendChild(wrapper);
  }

  return card;
}

function buildCarryoverConnector(stageNumber, summaryText, expandedSet) {
  const nextStage = stageNumber + 1;
  const passed = Boolean(summaryText && summaryText.trim());
  const details = createElement("details", {
    className: "carryover-thread",
    attrs: {
      "data-passed": passed ? "true" : "false",
    },
  });
  const key = `carry-${stageNumber}`;
  if (expandedSet.has(key)) {
    details.open = true;
  }
  details.addEventListener("toggle", () => {
    if (details.open) {
      expandedSet.add(key);
    } else {
      expandedSet.delete(key);
    }
  });

  details.appendChild(
    createElement("summary", {
      text: passed
        ? `Passes summary to stage ${nextStage}`
        : `Waiting to pass summary to stage ${nextStage}`,
    }),
  );
  details.appendChild(
    createElement("p", {
      className: "carryover-text",
      text: passed ? summaryText : "No summary passed yet.",
    }),
  );
  return details;
}

function buildHitlReviewBox(hitlState, handlers) {
  const { onFeedbackInput, onSendFeedback, onApprove } = handlers;
  const revision = Number(hitlState?.revision || 0);
  const canRevise = Boolean(hitlState?.canRevise);
  const submitting = Boolean(hitlState?.submitting);
  const feedbackText = hitlState?.feedbackText || "";
  const errorMessage = hitlState?.errorMessage || "";

  const box = createElement("div", {
    className: "hitl-review-box notice notice-warning",
    attrs: { "aria-label": "Stage 3 draft review" },
  });

  const header = createElement("div", { className: "hitl-review-header" });
  header.appendChild(
    createElement("strong", {
      text: "Waiting for human input",
    }),
  );
  header.appendChild(
    createElement("span", {
      className: "helper-text",
      text: canRevise
        ? `Revision ${revision} of 3`
        : "Revision 3 of 3 — maximum revisions reached. Approve to finish.",
    }),
  );
  box.appendChild(header);

  if (canRevise) {
    const field = createElement("div", { className: "field" });
    const labelRow = createElement("div", { className: "label-row" });
    labelRow.appendChild(
      createElement("label", {
        className: "field-label",
        text: "Revision feedback",
        attrs: { for: "hitl-feedback-input" },
      }),
    );
    const countEl = createElement("span", {
      className: "helper-text",
      text: `${feedbackText.length} / 1000`,
      attrs: { id: "hitl-feedback-count" },
    });
    labelRow.appendChild(countEl);
    field.appendChild(labelRow);

    const textarea = createElement("textarea", {
      className: "text-area",
      attrs: {
        id: "hitl-feedback-input",
        rows: "3",
        maxlength: "1000",
        placeholder: "Request changes to structure, tone, or details...",
        "aria-invalid": errorMessage ? "true" : "false",
      },
    });
    textarea.value = feedbackText;
    if (submitting) {
      textarea.disabled = true;
    }

    const errorEl = createElement("p", {
      className: "field-error",
      text: errorMessage,
      attrs: { id: "hitl-feedback-error" },
    });
    if (!errorMessage) {
      errorEl.hidden = true;
    } else {
      textarea.setAttribute("aria-describedby", "hitl-feedback-error");
    }

    textarea.addEventListener("input", () => {
      countEl.textContent = `${textarea.value.length} / 1000`;
      if (textarea.value.trim()) {
        errorEl.hidden = true;
        errorEl.textContent = "";
        textarea.setAttribute("aria-invalid", "false");
        textarea.removeAttribute("aria-describedby");
      }
      if (typeof onFeedbackInput === "function") {
        onFeedbackInput(textarea.value);
      }
    });

    field.appendChild(textarea);
    field.appendChild(errorEl);
    box.appendChild(field);
  }

  const actions = createElement("div", { className: "hitl-review-actions" });
  if (canRevise) {
    const sendBtn = createElement("button", {
      className: "btn btn-secondary",
      text: submitting ? "Sending..." : "Send feedback",
      attrs: { type: "button", id: "hitl-send-btn" },
    });
    sendBtn.disabled = submitting;
    sendBtn.addEventListener("click", () => {
      if (typeof onSendFeedback === "function") {
        onSendFeedback();
      }
    });
    actions.appendChild(sendBtn);
  }

  const approveBtn = createElement("button", {
    className: "btn btn-primary",
    text: submitting ? "Submitting..." : "Approve & finish",
    attrs: { type: "button", id: "hitl-approve-btn" },
  });
  approveBtn.disabled = submitting;
  approveBtn.addEventListener("click", () => {
    if (typeof onApprove === "function") {
      onApprove();
    }
  });
  actions.appendChild(approveBtn);
  box.appendChild(actions);

  return box;
}

export function renderStages(container, run, options) {
  const {
    expandedDisclosures,
    onRetry,
    hitlState,
    onFeedbackInput,
    onSendFeedback,
    onApprove,
  } = options;
  clearElement(container);

  for (const stage of run.stages) {
    const card = createElement("article", {
      className: "stage-card",
      attrs: {
        "data-stage": String(stage.stage_number),
        "data-status": stage.status,
      },
    });

    const header = createElement("div", { className: "stage-header" });
    const headingGroup = createElement("div", { className: "stage-heading-group" });
    headingGroup.appendChild(
      createElement("h3", {
        text: `${stage.stage_number}. ${stage.stage_name}`,
      }),
    );
    headingGroup.appendChild(
      createElement("span", {
        className: "helper-text",
        text: `${stage.sender_agent} → ${stage.recipient_agent}`,
      }),
    );
    header.appendChild(headingGroup);

    const metaGroup = createElement("div", { className: "stage-meta-group" });
    const elapsed = formatElapsed(stage.started_at, stage.ended_at);
    if (elapsed) {
      metaGroup.appendChild(
        createElement("span", {
          className: "helper-text mono",
          text: elapsed,
          attrs: {
            "data-elapsed-start": stage.started_at || "",
            "data-elapsed-end": stage.ended_at || "",
          },
        }),
      );
    }
    metaGroup.appendChild(createStatusLabel(stage.status));
    header.appendChild(metaGroup);
    card.appendChild(header);

    if (stage.status === "running") {
      const latestMsg = stage.messages[stage.messages.length - 1];
      const activity = latestMsg
        ? `Latest message from ${latestMsg.sender}`
        : "Waiting for the model";
      card.appendChild(
        createElement("p", {
          className: "helper-text",
          text: activity,
        }),
      );
    }

    if (stage.carryover_summary) {
      card.appendChild(
        createElement("div", {
          className: "stage-summary-box",
          text: stage.carryover_summary,
        }),
      );
    }

    if (stage.stage_number === 3 && stage.status === "waiting_input") {
      card.appendChild(
        buildHitlReviewBox(hitlState, {
          onFeedbackInput,
          onSendFeedback,
          onApprove,
        }),
      );
    }

    if (stage.status === "failed") {
      const notice = createElement("div", { className: "notice notice-error" });
      notice.appendChild(
        createElement("p", {
          className: "notice-text",
          text:
            stage.error_message ||
            `Stage ${stage.stage_number} failed (${stage.error_code || "unknown"}).`,
        }),
      );
      if (typeof onRetry === "function") {
        const retryBtn = createElement("button", {
          className: "btn btn-secondary btn-compact",
          text: "Retry run",
          attrs: { type: "button" },
        });
        retryBtn.addEventListener("click", () => onRetry(run));
        notice.appendChild(retryBtn);
      }
      card.appendChild(notice);
    }

    const transcriptDetails = createElement("details", {
      className: "stage-transcript",
    });
    const transcriptKey = `transcript-${stage.stage_number}`;
    if (expandedDisclosures.has(transcriptKey)) {
      transcriptDetails.open = true;
    }
    transcriptDetails.addEventListener("toggle", () => {
      if (transcriptDetails.open) {
        expandedDisclosures.add(transcriptKey);
      } else {
        expandedDisclosures.delete(transcriptKey);
      }
    });

    transcriptDetails.appendChild(
      createElement("summary", {
        text: `Transcript (${stage.messages.length})`,
      }),
    );

    const msgList = createElement("div", { className: "transcript-list" });
    if (stage.messages.length === 0) {
      msgList.appendChild(
        createElement("p", {
          className: "helper-text",
          text: "No messages yet.",
        }),
      );
    } else {
      for (const msg of stage.messages) {
        msgList.appendChild(buildMessageCard(msg));
      }
    }
    transcriptDetails.appendChild(msgList);
    card.appendChild(transcriptDetails);
    container.appendChild(card);

    if (stage.stage_number < 3) {
      container.appendChild(
        buildCarryoverConnector(stage.stage_number, stage.carryover_summary, expandedDisclosures),
      );
    }
  }
}

export function updateElapsedTick(container) {
  for (const el of container.querySelectorAll("[data-elapsed-start]")) {
    const start = el.getAttribute("data-elapsed-start");
    const end = el.getAttribute("data-elapsed-end");
    if (start && !end) {
      el.textContent = formatElapsed(start, null);
    }
  }
}

export function renderReportViewer(elements, run) {
  const {
    badgeEl,
    emptyEl,
    previewEl,
    rawEl,
    copyBtn,
    downloadBtn,
  } = elements;

  const markdown = run && run.final_report_md ? run.final_report_md : "";
  const hasReport = Boolean(markdown.trim());

  copyBtn.disabled = !hasReport;
  downloadBtn.disabled = !hasReport;

  if (!hasReport) {
    badgeEl.hidden = true;
    emptyEl.hidden = false;
    previewEl.hidden = true;
    clearElement(previewEl);
    rawEl.textContent = "";
    return;
  }

  const isFinal = run.status === "completed";
  badgeEl.hidden = false;
  badgeEl.textContent = isFinal ? "Final" : "Draft";
  badgeEl.setAttribute("data-state", isFinal ? "final" : "draft");

  emptyEl.hidden = true;
  previewEl.hidden = false;
  renderSafeMarkdown(previewEl, markdown);
  rawEl.textContent = markdown;
}

export function describeRunStatus(run) {
  if (!run) {
    return "";
  }
  if (run.status === "running") {
    return "Workflow running";
  }
  return getStatusLabelText(run.status);
}
