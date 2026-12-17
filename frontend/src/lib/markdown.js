/**
 * Safe Markdown rendering using bundled marked + DOMPurify.
 */

import DOMPurify from "dompurify";
import { marked } from "marked";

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

const UNICODE_DASH_RE = /[\u2010-\u2015\u2212]/g;
const UNICODE_SPACE_RE = /[\u00A0\u202F]/g;

const NUMERIC_CELL_RE =
  /^[+\-]?(?:[$€£¥]|(?:USD|EUR|GBP|INR|JPY)\s*)?\s*\d[\d,.]*(?:\s*(?:%|B|M|K|T|USD|EUR|GBP))?$/i;
const POSITIVE_DELTA_RE = /^\+\s*\d[\d,.]*\s*%$/;
const NEGATIVE_DELTA_RE = /^-\s*\d[\d,.]*\s*%$/;

function normalizeMetricText(raw) {
  return String(raw || "")
    .replace(UNICODE_DASH_RE, "-")
    .replace(UNICODE_SPACE_RE, " ")
    .trim();
}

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

  const headings = [];
  let headingIdx = 0;
  for (const heading of docBody.querySelectorAll("h1, h2, h3")) {
    const text = (heading.textContent || "").trim();
    if (!text) {
      continue;
    }
    const id = `report-sec-${headingIdx}`;
    headingIdx += 1;
    heading.setAttribute("id", id);
    headings.push({
      id,
      level: Number(heading.tagName.slice(1)),
      text,
    });
  }

  for (const table of docBody.querySelectorAll("table")) {
    table.classList.add("data-table");

    const headerCells = Array.from(table.querySelectorAll("thead th"));
    const bodyRows = Array.from(table.querySelectorAll("tbody tr"));
    const colStats = new Map();

    for (const row of bodyRows) {
      const cells = Array.from(row.children);
      cells.forEach((cell, colIdx) => {
        if (cell.tagName !== "TD") {
          return;
        }
        const value = normalizeMetricText(cell.textContent);
        if (!value) {
          return;
        }
        const stat = colStats.get(colIdx) || { total: 0, numeric: 0 };
        stat.total += 1;

        if (NUMERIC_CELL_RE.test(value)) {
          cell.classList.add("num");
          stat.numeric += 1;
        }
        if (POSITIVE_DELTA_RE.test(value)) {
          cell.classList.add("delta-pos");
        } else if (NEGATIVE_DELTA_RE.test(value)) {
          cell.classList.add("delta-neg");
        }

        colStats.set(colIdx, stat);
      });
    }

    for (const [colIdx, stat] of colStats.entries()) {
      if (stat.total > 0 && stat.numeric === stat.total && headerCells[colIdx]) {
        headerCells[colIdx].classList.add("num");
      }
    }

    const wrapper = document.createElement("div");
    wrapper.className = "table-scroll";
    table.replaceWith(wrapper);
    wrapper.appendChild(table);
  }

  return headings;
}

export function renderSafeMarkdown(container, markdownText) {
  if (!container) {
    return [];
  }
  while (container.firstChild) {
    container.removeChild(container.firstChild);
  }

  const text = String(markdownText || "").trim();
  if (!text) {
    return [];
  }

  const rawHtml = marked.parse(text, { gfm: true, breaks: false });
  const cleanHtml = DOMPurify.sanitize(rawHtml, {
    ALLOWED_TAGS,
    ALLOWED_ATTR: ["href", "title"],
    ALLOW_ARIA_ATTR: false,
    ALLOW_DATA_ATTR: false,
    KEEP_CONTENT: false,
  });

  const parsedDoc = new DOMParser().parseFromString(cleanHtml, "text/html");
  const headings = enhanceSanitizedDocument(parsedDoc.body);
  container.replaceChildren(...parsedDoc.body.childNodes);
  return headings;
}
