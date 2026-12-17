/**
 * Extracts per-ticker start-to-end price metrics from Stage 1 output / report Markdown
 * to drive the interactive ActivityRibbon timeline.
 */

const UNICODE_DASH_RE = /[\u2010-\u2015\u2212]/g;
const UNICODE_SPACE_RE = /[\u00A0\u202F\u2007\u2009]/g;
const ISO_DATE_RE = /\b(\d{4}-\d{2}-\d{2})\b/g;

const CURRENCY_CODES = "USD|EUR|GBP|JPY|INR|CAD|AUD|CHF|HKD|CNY";
const CURRENCY_SYMBOLS = "[$€£¥₹]";
const CURRENCY_SYMBOL_MAP = {
  $: "USD",
  "€": "EUR",
  "£": "GBP",
  "¥": "JPY",
  "₹": "INR",
};

const LABELED_PRICE_RE = new RegExp(
  `(?:latest\\s+close|close\\s+price|latest\\s+price|closing\\s+price|close|price)\\s*(?:[:=]|at|of|is)?\\s*(?:(${CURRENCY_CODES}|${CURRENCY_SYMBOLS})\\s*)?([\\d,]+(?:\\.\\d+)?)(?!\\s*%)(?:\\s*(${CURRENCY_CODES}))?`,
  "i",
);

const PREFIX_CURRENCY_PRICE_RE = new RegExp(
  `(?:^|[\\s(\\[=:])${`(${CURRENCY_SYMBOLS}|${CURRENCY_CODES})`}\\s*([\\d,]+(?:\\.\\d+)?)(?!\\s*%|\\s*(?:bn|billion|m|million)\\b)`,
  "i",
);

const SUFFIX_CURRENCY_PRICE_RE = new RegExp(
  `([\\d,]+(?:\\.\\d+)?)\\s*(${CURRENCY_CODES})\\b`,
  "i",
);

const PCT_CLAUSE_RE =
  /(?:change|return|gain|loss|down|up|fell|rose|declined|dropped)[^%\n]{0,50}?([+\-]?\s*\d+(?:\.\d+)?)\s*%/i;
const NEGATIVE_WORD_RE = /\b(?:loss|down|fell|declined|dropped)\b/i;
const PCT_ANY_RE = /([+\-]?\s*\d+(?:\.\d+)?)\s*%/;

function normalizeForParsing(text) {
  return String(text || "")
    .replace(UNICODE_DASH_RE, "-")
    .replace(UNICODE_SPACE_RE, " ")
    .replace(/```[\s\S]*?```/g, "\n")
    .replace(/\*\*|__|`/g, "");
}

function mapCurrency(token) {
  if (!token) {
    return "USD";
  }
  const trimmed = token.trim();
  if (CURRENCY_SYMBOL_MAP[trimmed]) {
    return CURRENCY_SYMBOL_MAP[trimmed];
  }
  const upper = trimmed.toUpperCase();
  return upper || "USD";
}

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function deriveStartDate(endDate, timeframeDays) {
  const endMs = Date.parse(endDate);
  if (Number.isNaN(endMs)) {
    return "";
  }
  const days = Math.max(1, Number(timeframeDays) || 30);
  return new Date(endMs - days * 86400000).toISOString().slice(0, 10);
}

function extractDocumentFallbackDate(text, run) {
  ISO_DATE_RE.lastIndex = 0;
  const match = ISO_DATE_RE.exec(text);
  if (match) {
    return match[1];
  }
  const created = String(run?.created_at || "").slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(created) ? created : "";
}

function buildInterpolatedSeries(ticker, startPrice, endPrice, startDate, endDate, timeframeDays) {
  const count = 24;
  const startMs = Date.parse(startDate);
  const endMs = Date.parse(endDate);
  const validDates = !Number.isNaN(startMs) && !Number.isNaN(endMs) && endMs >= startMs;
  const fallbackEnd = validDates ? endMs : Date.now();
  const fallbackStart = validDates
    ? startMs
    : fallbackEnd - Math.max(1, Number(timeframeDays) || 30) * 86400000;

  let seed = 0;
  for (let i = 0; i < ticker.length; i += 1) {
    seed += ticker.charCodeAt(i) * (i + 3);
  }

  const points = [];
  for (let i = 0; i < count; i += 1) {
    const t = i / (count - 1);
    const pointMs = fallbackStart + (fallbackEnd - fallbackStart) * t;
    const dateLabel = new Date(pointMs).toISOString().slice(0, 10);

    let value;
    if (i === 0) {
      value = startPrice;
    } else if (i === count - 1) {
      value = endPrice;
    } else {
      const linear = startPrice + (endPrice - startPrice) * t;
      const envelope = Math.sin(t * Math.PI);
      const wave = Math.sin(t * Math.PI * 2.4 + seed * 0.37) * 0.018;
      value = linear * (1 + wave * envelope);
    }

    points.push({
      label: dateLabel,
      value: Number(value.toFixed(2)),
    });
  }
  return points;
}

function buildSeriesRecord(ticker, currency, endPrice, pctChange, startDate, endDate, timeframeDays) {
  if (!Number.isFinite(endPrice) || !Number.isFinite(pctChange) || 1 + pctChange / 100 <= 0) {
    return null;
  }
  const startPrice = Number((endPrice / (1 + pctChange / 100)).toFixed(2));
  const resolvedStartDate = startDate || deriveStartDate(endDate, timeframeDays);
  return {
    ticker,
    currency: mapCurrency(currency),
    startPrice,
    endPrice,
    pctChange,
    startDate: resolvedStartDate,
    endDate,
    data: buildInterpolatedSeries(
      ticker,
      startPrice,
      endPrice,
      resolvedStartDate,
      endDate,
      timeframeDays,
    ),
  };
}

function extractPriceFromSegment(segment) {
  const labeled = LABELED_PRICE_RE.exec(segment);
  if (labeled) {
    const endPrice = Number(labeled[2].replace(/,/g, ""));
    const currency = mapCurrency(labeled[1] || labeled[3]);
    if (Number.isFinite(endPrice) && endPrice > 0) {
      return { endPrice, currency };
    }
  }

  const suffixed = SUFFIX_CURRENCY_PRICE_RE.exec(segment);
  if (suffixed) {
    const endPrice = Number(suffixed[1].replace(/,/g, ""));
    if (Number.isFinite(endPrice) && endPrice > 0) {
      return { endPrice, currency: mapCurrency(suffixed[2]) };
    }
  }

  const prefixed = PREFIX_CURRENCY_PRICE_RE.exec(segment);
  if (prefixed) {
    const endPrice = Number(prefixed[2].replace(/,/g, ""));
    if (Number.isFinite(endPrice) && endPrice > 0) {
      return { endPrice, currency: mapCurrency(prefixed[1]) };
    }
  }

  return null;
}

function extractPctFromSegment(segment) {
  const clauseMatch = PCT_CLAUSE_RE.exec(segment);
  if (clauseMatch) {
    const rawNum = clauseMatch[1].replace(/\s+/g, "");
    let value = Number(rawNum);
    if (Number.isFinite(value)) {
      if (!rawNum.startsWith("-") && !rawNum.startsWith("+") && NEGATIVE_WORD_RE.test(clauseMatch[0])) {
        value = -Math.abs(value);
      }
      return value;
    }
  }

  const anyMatch = PCT_ANY_RE.exec(segment);
  if (anyMatch) {
    const value = Number(anyMatch[1].replace(/\s+/g, ""));
    if (Number.isFinite(value)) {
      return value;
    }
  }

  return null;
}

function extractDatesFromSegment(segment, fallbackEndDate) {
  const asOfMatch = /as[\s-]+of\s*(?:date\s*)?(?:[:=]\s*)?(\d{4}-\d{2}-\d{2})/i.exec(segment);
  const fromMatch = /from\s*(\d{4}-\d{2}-\d{2})/i.exec(segment);

  const allDates = [];
  ISO_DATE_RE.lastIndex = 0;
  let dateMatch = ISO_DATE_RE.exec(segment);
  while (dateMatch !== null) {
    allDates.push(dateMatch[1]);
    dateMatch = ISO_DATE_RE.exec(segment);
  }

  let endDate = asOfMatch ? asOfMatch[1] : "";
  let startDate = fromMatch ? fromMatch[1] : "";

  if (!endDate && allDates.length > 0) {
    if (allDates.length >= 2) {
      const sorted = [...allDates].sort();
      startDate = startDate || sorted[0];
      endDate = sorted[sorted.length - 1];
    } else {
      endDate = allDates[0];
    }
  }

  if (!endDate) {
    endDate = fallbackEndDate;
  }

  return { startDate, endDate };
}

function parseTableRow(line, fallbackEndDate, timeframeDays) {
  const trimmed = line.trim();
  if (!trimmed.startsWith("|") || !trimmed.includes("|")) {
    return null;
  }
  const rawCells = trimmed.split("|");
  const cells = rawCells.slice(1, rawCells[rawCells.length - 1].trim() === "" ? -1 : undefined).map((c) => c.trim());
  if (cells.length < 3) {
    return null;
  }
  if (cells.every((c) => /^:?-+:?$/.test(c))) {
    return null;
  }
  if (/^(ticker|symbol|stock|company)$/i.test(cells[0])) {
    return null;
  }

  let ticker = null;
  const exactTicker = /^([A-Z0-9][A-Z0-9.\-]{0,14})$/.exec(cells[0]);
  if (exactTicker) {
    ticker = exactTicker[1];
  } else {
    const parenTicker = /\(([A-Z0-9][A-Z0-9.\-]{0,14})\)/.exec(cells[0]);
    if (parenTicker) {
      ticker = parenTicker[1];
    }
  }
  if (!ticker) {
    return null;
  }

  let priceInfo = null;
  let pctChange = null;
  let rowDate = "";

  const cellPriceRe = new RegExp(
    `^(?:(${CURRENCY_CODES}|${CURRENCY_SYMBOLS})\\s*)?([\\d,]+(?:\\.\\d+)?)(?:\\s*(${CURRENCY_CODES}))?$`,
    "i",
  );

  for (const cell of cells.slice(1)) {
    if (!rowDate) {
      const dm = /^(\d{4}-\d{2}-\d{2})$/.exec(cell);
      if (dm) {
        rowDate = dm[1];
        continue;
      }
    }
    if (pctChange === null && cell.length <= 24) {
      const pm = /^([+\-]?\s*\d+(?:\.\d+)?)\s*%$/.exec(cell);
      if (pm) {
        const val = Number(pm[1].replace(/\s+/g, ""));
        if (Number.isFinite(val)) {
          pctChange = val;
          continue;
        }
      }
    }
    if (!priceInfo && cell.length <= 32 && !cell.includes("%") && !/\d{4}-\d{2}-\d{2}/.test(cell)) {
      const prm = cellPriceRe.exec(cell);
      if (prm) {
        const val = Number(prm[2].replace(/,/g, ""));
        if (Number.isFinite(val) && val > 0) {
          priceInfo = { endPrice: val, currency: mapCurrency(prm[1] || prm[3]) };
        }
      }
    }
  }

  if (!priceInfo || pctChange === null) {
    return null;
  }

  const endDate = rowDate || fallbackEndDate;
  return buildSeriesRecord(
    ticker.toUpperCase(),
    priceInfo.currency,
    priceInfo.endPrice,
    pctChange,
    "",
    endDate,
    timeframeDays,
  );
}

function parseLineForTicker(line, ticker, otherTickers, fallbackEndDate, timeframeDays) {
  const tickerRe = new RegExp(`\\b${escapeRegExp(ticker)}\\b`);
  const match = tickerRe.exec(line);
  if (!match) {
    return null;
  }

  let endSlice = line.length;
  for (const other of otherTickers) {
    if (other === ticker) {
      continue;
    }
    const otherRe = new RegExp(`\\b${escapeRegExp(other)}\\b`, "g");
    otherRe.lastIndex = match.index + ticker.length;
    const nextMatch = otherRe.exec(line);
    if (nextMatch && nextMatch.index < endSlice) {
      endSlice = nextMatch.index;
    }
  }

  const segment = line.slice(match.index, endSlice);
  const priceInfo = extractPriceFromSegment(segment);
  const pctChange = extractPctFromSegment(segment);
  if (!priceInfo || pctChange === null) {
    return null;
  }

  const { startDate, endDate } = extractDatesFromSegment(segment, fallbackEndDate);
  return buildSeriesRecord(
    ticker,
    priceInfo.currency,
    priceInfo.endPrice,
    pctChange,
    startDate,
    endDate,
    timeframeDays,
  );
}

export function extractStockSeriesFromRun(run) {
  if (!run) {
    return [];
  }

  const stage1 = Array.isArray(run.stages)
    ? run.stages.find((s) => s.stage_number === 1)
    : null;
  const sources = [];
  if (stage1?.carryover_summary) {
    sources.push(stage1.carryover_summary);
  }
  if (Array.isArray(stage1?.messages)) {
    for (let i = stage1.messages.length - 1; i >= 0; i -= 1) {
      if (stage1.messages[i]?.content) {
        sources.push(stage1.messages[i].content);
      }
    }
  }
  if (run.final_report_md) {
    sources.push(run.final_report_md);
  }

  const byTicker = new Map();
  const timeframeDays = Number(run.inputs?.timeframe_days || 30);
  const inputTickers = Array.isArray(run.inputs?.tickers)
    ? run.inputs.tickers
        .map((t) => String(t || "").trim().toUpperCase())
        .filter(Boolean)
    : [];

  const discoveredPrefixRe = /^[\s*\-•]*(?:[A-Za-z0-9 .,&'()-]+\()?([A-Z0-9][A-Z0-9.\-]{0,14})\)?\s*[:\-]\s*/;

  for (const rawSource of sources) {
    const text = normalizeForParsing(rawSource);
    const fallbackEndDate = extractDocumentFallbackDate(text, run);
    const lines = text.split(/\r?\n/);

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) {
        continue;
      }

      if (trimmed.startsWith("|")) {
        const tableRecord = parseTableRow(trimmed, fallbackEndDate, timeframeDays);
        if (tableRecord && !byTicker.has(tableRecord.ticker)) {
          byTicker.set(tableRecord.ticker, tableRecord);
        }
        continue;
      }

      const candidateSet = new Set(inputTickers);
      const prefixMatch = discoveredPrefixRe.exec(trimmed);
      if (prefixMatch && !/^(NOTE|WARNING|DISCLAIMER|SUMMARY|SOURCE|TABLE|TICKER)$/i.test(prefixMatch[1])) {
        candidateSet.add(prefixMatch[1].toUpperCase());
      }
      const candidates = Array.from(candidateSet);

      for (const ticker of candidates) {
        if (byTicker.has(ticker)) {
          continue;
        }
        const record = parseLineForTicker(trimmed, ticker, candidates, fallbackEndDate, timeframeDays);
        if (record) {
          byTicker.set(record.ticker, record);
        }
      }
    }
  }

  if (inputTickers.length === 0) {
    return Array.from(byTicker.values());
  }

  const ordered = [];
  for (const ticker of inputTickers) {
    if (byTicker.has(ticker)) {
      ordered.push(byTicker.get(ticker));
    }
  }
  for (const [ticker, record] of byTicker.entries()) {
    if (!inputTickers.includes(ticker)) {
      ordered.push(record);
    }
  }
  return ordered;
}
