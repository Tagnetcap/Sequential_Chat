/**
 * Extracts verified news sources gathered in Stage 2 (news_tool.get_news) for SourceStack.
 */

const MONOCHROME_BADGE_COLORS = [
  "#27272A",
  "#3F3F46",
  "#334155",
  "#44403C",
  "#292524",
  "#1F2937",
];

const TICKER_HEADER_RE = /Latest news for ([A-Z0-9][A-Z0-9.\-]{0,14})/i;
const STRUCTURED_ITEM_RE =
  /-\s*Title:\s*(.+?)\r?\n\s*Source:\s*(.+?)\r?\n(?:\s*Published:\s*(.+?)\r?\n)?\s*Link:\s*(https?:\/\/\S+)/gi;
const JSON_ITEM_RE =
  /\{[^{}]*['"]title['"]\s*:\s*(['"])(.*?)\1[^{}]*['"]source['"]\s*:\s*(['"])(.*?)\3[^{}]*(?:['"]published['"]\s*:\s*(['"])(.*?)\5[^{}]*)?['"]link['"]\s*:\s*(['"])(https?:\/\/[^'"]+)\7[^{}]*\}/gi;
const MARKDOWN_LINK_RE = /\[([^\]]{6,200})\]\((https?:\/\/[^\s)]+)\)/g;

function isSafeHttpUrl(href) {
  if (!href) {
    return false;
  }
  try {
    const parsed = new URL(href.trim());
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function cleanHeadline(rawTitle, publisher) {
  let title = String(rawTitle || "").trim();
  const pub = String(publisher || "").trim();
  if (pub && title.endsWith(` - ${pub}`)) {
    title = title.slice(0, title.length - pub.length - 3).trim();
  }
  return title;
}

function formatPublishedLabel(rawPublished) {
  const value = String(rawPublished || "").trim();
  if (!value || value === "N/A") {
    return "";
  }
  const parsed = Date.parse(value);
  if (Number.isNaN(parsed)) {
    return value;
  }
  return new Date(parsed).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function pickBadgeColor(publisher) {
  let hash = 0;
  for (let i = 0; i < publisher.length; i += 1) {
    hash = (hash * 31 + publisher.charCodeAt(i)) >>> 0;
  }
  return MONOCHROME_BADGE_COLORS[hash % MONOCHROME_BADGE_COLORS.length];
}

function addSource(list, seen, entry) {
  const href = String(entry.href || "").trim();
  if (!isSafeHttpUrl(href)) {
    return;
  }
  const publisher = String(entry.publisher || "News").trim() || "News";
  const title = cleanHeadline(entry.title, publisher);
  if (!title) {
    return;
  }
  const dedupeKey = `${href}::${title.toLowerCase()}`;
  if (seen.has(href) || seen.has(dedupeKey)) {
    return;
  }
  seen.add(href);
  seen.add(dedupeKey);

  const dateText = formatPublishedLabel(entry.published);
  const tickerPart = entry.ticker ? `${entry.ticker}` : "";
  const excerptParts = [tickerPart, dateText ? `Published ${dateText}` : ""].filter(Boolean);

  list.push({
    publisher,
    title,
    href,
    excerpt: excerptParts.join(" · "),
    color: pickBadgeColor(publisher),
  });
}

function resolveTickerAtOffset(text, offset) {
  const slice = text.slice(0, offset);
  const lines = slice.split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const m = lines[i].match(TICKER_HEADER_RE);
    if (m) {
      return m[1].toUpperCase();
    }
  }
  return "";
}

export function extractNewsSourcesFromRun(run) {
  if (!run) {
    return [];
  }

  const stage2 = Array.isArray(run.stages)
    ? run.stages.find((s) => s.stage_number === 2)
    : null;

  const texts = [];
  if (Array.isArray(stage2?.messages)) {
    // Prioritize tool execution output messages (contain raw URLs), then other Stage 2 messages.
    const sorted = [...stage2.messages].sort((a, b) => {
      const aHasLink = String(a?.content || "").includes("Link:") ? 0 : 1;
      const bHasLink = String(b?.content || "").includes("Link:") ? 0 : 1;
      return aHasLink - bHasLink;
    });
    for (const msg of sorted) {
      if (msg?.content) {
        texts.push(String(msg.content));
      }
    }
  }
  if (run.final_report_md) {
    texts.push(String(run.final_report_md));
  }

  const results = [];
  const seen = new Set();

  for (const text of texts) {
    STRUCTURED_ITEM_RE.lastIndex = 0;
    let match = STRUCTURED_ITEM_RE.exec(text);
    while (match !== null) {
      addSource(results, seen, {
        title: match[1],
        publisher: match[2],
        published: match[3] || "",
        href: match[4],
        ticker: resolveTickerAtOffset(text, match.index),
      });
      match = STRUCTURED_ITEM_RE.exec(text);
    }

    JSON_ITEM_RE.lastIndex = 0;
    let jsonMatch = JSON_ITEM_RE.exec(text);
    while (jsonMatch !== null) {
      addSource(results, seen, {
        title: jsonMatch[2],
        publisher: jsonMatch[4],
        published: jsonMatch[6] || "",
        href: jsonMatch[8],
        ticker: resolveTickerAtOffset(text, jsonMatch.index),
      });
      jsonMatch = JSON_ITEM_RE.exec(text);
    }
  }

  if (results.length === 0) {
    for (const text of texts) {
      MARKDOWN_LINK_RE.lastIndex = 0;
      let mdMatch = MARKDOWN_LINK_RE.exec(text);
      while (mdMatch !== null) {
        let publisher = "Source";
        try {
          publisher = new URL(mdMatch[2]).hostname.replace(/^www\./, "");
        } catch {
          publisher = "Source";
        }
        addSource(results, seen, {
          title: mdMatch[1],
          publisher,
          published: "",
          href: mdMatch[2],
          ticker: "",
        });
        mdMatch = MARKDOWN_LINK_RE.exec(text);
      }
    }
  }

  return results;
}
