/**
 * Safe Markdown rendering using local marked + DOMPurify.
 */

import { clearElement, createElement } from "./dom.js";

const ALLOWED_TAGS = [
  "#text",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "p",
  "br",
  "hr",
  "ul",
  "ol",
  "li",
  "strong",
  "em",
  "code",
  "pre",
  "blockquote",
  "table",
  "thead",
  "tbody",
  "tr",
  "th",
  "td",
  "a",
];

const NUMERIC_CELL_RE = /^[+\-$€£¥]?\s*\d[\d,.]*(?:\s*%|\s*[A-Z]{3})?$/;

function isSafeHttpUrl(href) {
  if (!href) {
    return false;
  }
  try {
    const parsed = new URL(href, window.location.origin);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function enhanceSanitizedDocument(docBody) {
  for (const anchor of docBody.querySelectorAll("a")) {
    const href = anchor.getAttribute("href") || "";
    if (!isSafeHttpUrl(href)) {
      anchor.replaceWith(document.createTextNode(anchor.textContent || ""));
      continue;
    }
    anchor.setAttribute("target", "_blank");
    anchor.setAttribute("rel", "noopener noreferrer");
  }

  for (const pre of docBody.querySelectorAll("pre")) {
    pre.classList.add("code-block");
  }

  for (const table of docBody.querySelectorAll("table")) {
    table.classList.add("data-table");
    for (const cell of table.querySelectorAll("td")) {
      const value = (cell.textContent || "").trim();
      if (NUMERIC_CELL_RE.test(value)) {
        cell.classList.add("num");
      }
    }
    const wrapper = createElement("div", { className: "table-scroll" });
    table.replaceWith(wrapper);
    wrapper.appendChild(table);
  }
}

export function renderSafeMarkdown(container, markdownText) {
  clearElement(container);
  const text = String(markdownText || "").trim();
  if (!text) {
    return;
  }

  if (!window.marked || !window.DOMPurify) {
    container.appendChild(createElement("p", { text }));
    return;
  }

  const rawHtml = window.marked.parse(text, { gfm: true, breaks: false });
  const cleanHtml = window.DOMPurify.sanitize(rawHtml, {
    ALLOWED_TAGS,
    ALLOWED_ATTR: ["href", "title"],
    ALLOW_ARIA_ATTR: false,
    ALLOW_DATA_ATTR: false,
    KEEP_CONTENT: false,
  });

  const parsedDoc = new DOMParser().parseFromString(cleanHtml, "text/html");
  enhanceSanitizedDocument(parsedDoc.body);
  container.replaceChildren(...parsedDoc.body.childNodes);
}
