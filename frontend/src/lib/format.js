/**
 * Formatting, status metadata, message parsing, and clipboard helpers.
 */

export const TICKER_RE = /^[A-Z0-9][A-Z0-9.\-]{0,14}$/;
export const NARROW_MEDIA_QUERY = "(max-width: 899px)";
const FENCED_BLOCK_RE = /```([a-zA-Z0-9_-]*)\r?\n([\s\S]*?)```/g;

export const STATUS_META = {
  pending: { icon: "○", label: "Pending" },
  running: { icon: "●", label: "Running" },
  waiting_input: { icon: "◐", label: "Waiting for human input" },
  completed: { icon: "✓", label: "Completed" },
  failed: { icon: "✕", label: "Failed" },
  warning: { icon: "!", label: "Warning" },
};

export function getStatusLabelText(status) {
  return STATUS_META[status]?.label || "Pending";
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

export function isActiveRunStatus(status) {
  return status === "running" || status === "waiting_input";
}

export function formatElapsed(startedAt, endedAt = null, nowMs = Date.now()) {
  if (!startedAt) {
    return "";
  }
  const startMs = Date.parse(startedAt);
  const endMs = endedAt ? Date.parse(endedAt) : nowMs;
  if (Number.isNaN(startMs) || Number.isNaN(endMs)) {
    return "";
  }
  const totalSeconds = Math.max(0, Math.floor((endMs - startMs) / 1000));
  if (totalSeconds < 60) {
    return `${totalSeconds}s`;
  }
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}m ${seconds}s`;
}

export function formatShortTimestamp(isoString) {
  if (!isoString) {
    return "";
  }
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return "";
  }
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function splitMessageParts(content) {
  const text = String(content || "");
  const parts = [];
  let cursor = 0;
  FENCED_BLOCK_RE.lastIndex = 0;
  let match = FENCED_BLOCK_RE.exec(text);
  while (match !== null) {
    if (match.index > cursor) {
      parts.push({ type: "text", value: text.slice(cursor, match.index) });
    }
    parts.push({
      type: "code",
      language: (match[1] || "text").trim() || "text",
      value: match[2].replace(/\n$/, ""),
    });
    cursor = match.index + match[0].length;
    match = FENCED_BLOCK_RE.exec(text);
  }
  if (cursor < text.length) {
    parts.push({ type: "text", value: text.slice(cursor) });
  }
  return parts;
}

export function extractExitCodeLine(text) {
  const line = String(text || "")
    .split(/\r?\n/)
    .find((entry) => entry.trim().toLowerCase().startsWith("exitcode:"));
  return line ? line.trim() : null;
}

function legacyCopyText(text) {
  const previousFocus = document.activeElement;
  const field = document.createElement("textarea");
  field.value = text;
  field.setAttribute("readonly", "");
  field.style.cssText = "position:fixed;inset-block-start:0;opacity:0";
  document.body.append(field);
  field.select();
  try {
    return document.execCommand("copy");
  } finally {
    field.remove();
    if (previousFocus && typeof previousFocus.focus === "function") {
      previousFocus.focus({ preventScroll: true });
    }
  }
}

export async function copyTextToClipboard(text) {
  const value = String(text || "");
  if (!value) {
    return false;
  }
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      await navigator.clipboard.writeText(value);
      return true;
    }
    return legacyCopyText(value);
  } catch {
    try {
      return legacyCopyText(value);
    } catch {
      return false;
    }
  }
}
