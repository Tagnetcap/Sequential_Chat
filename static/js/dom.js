/**
 * Safe DOM, status, formatting, and clipboard helpers.
 */

const copyTimers = new WeakMap();
let lastCopyAnnouncement = "";

export function createElement(tag, options = {}) {
  const element = document.createElement(tag);
  if (options.className) {
    element.className = options.className;
  }
  if (options.text !== undefined) {
    element.textContent = String(options.text);
  }
  if (options.attrs) {
    for (const [key, value] of Object.entries(options.attrs)) {
      if (value !== undefined && value !== null) {
        element.setAttribute(key, String(value));
      }
    }
  }
  return element;
}

export function clearElement(element) {
  while (element.firstChild) {
    element.removeChild(element.firstChild);
  }
}

export function announceStatus(message) {
  const liveRegion = document.getElementById("live-status");
  if (!liveRegion || !message) {
    return;
  }
  liveRegion.textContent = "";
  window.requestAnimationFrame(() => {
    liveRegion.textContent = message;
  });
}

const STATUS_META = {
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

export function createStatusLabel(status, overrideText = null) {
  const meta = STATUS_META[status] || STATUS_META.pending;
  const wrapper = createElement("span", {
    className: "status-label",
    attrs: { "data-status": status || "pending" },
  });
  wrapper.appendChild(
    createElement("span", {
      className: "status-icon",
      text: meta.icon,
      attrs: { "aria-hidden": "true" },
    }),
  );
  wrapper.appendChild(
    createElement("span", {
      text: overrideText || meta.label,
    }),
  );
  return wrapper;
}

export function formatElapsed(startedAt, endedAt = null) {
  if (!startedAt) {
    return "";
  }
  const startMs = Date.parse(startedAt);
  const endMs = endedAt ? Date.parse(endedAt) : Date.now();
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

export async function copyTextWithFeedback(button, getText, controlWrapper) {
  const text = typeof getText === "function" ? getText() : String(getText || "");
  if (!text) {
    return;
  }

  let ok = false;
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      await navigator.clipboard.writeText(text);
      ok = true;
    } else {
      ok = legacyCopyText(text);
    }
  } catch {
    try {
      ok = legacyCopyText(text);
    } catch {
      ok = false;
    }
  }

  const tip = controlWrapper ? controlWrapper.querySelector(".copy-tip") : null;
  window.clearTimeout(copyTimers.get(button));
  let message = ok ? "Copied" : "Copy failed";
  if (message === lastCopyAnnouncement) {
    message += "\u00A0";
  }
  lastCopyAnnouncement = message;

  if (controlWrapper) {
    controlWrapper.setAttribute("data-state", ok ? "copied" : "failed");
  }
  if (tip) {
    tip.textContent = "";
    window.requestAnimationFrame(() => {
      tip.textContent = message;
    });
  }

  copyTimers.set(
    button,
    window.setTimeout(() => {
      if (controlWrapper) {
        controlWrapper.removeAttribute("data-state");
      }
      if (tip) {
        tip.textContent = "";
      }
    }, 2000),
  );
}
