"""Standalone Google News RSS helper copied into each run's work folder."""

from __future__ import annotations

import re
import urllib.request
from typing import Any
from urllib.parse import quote_plus

import feedparser

GOOGLE_NEWS_RSS_BASE = "https://news.google.com/rss/search"
TICKER_RE = re.compile(r"^[A-Z0-9][A-Z0-9.\-]{0,14}$")
DEFAULT_TIMEOUT_SECONDS = 10.0
MAX_RSS_BYTES = 2 * 1024 * 1024
USER_AGENT = "WorkflowStudio/1.0 (+https://127.0.0.1)"


def build_news_url(ticker: str) -> str:
    """Build the fixed-host Google News RSS search URL for a validated ticker."""
    clean = ticker.strip().upper()
    if not TICKER_RE.fullmatch(clean):
        raise ValueError(f"Invalid ticker symbol: {ticker!r}")
    query = quote_plus(f"{clean} stock")
    return f"{GOOGLE_NEWS_RSS_BASE}?q={query}&hl=en-US&gl=US&ceid=US:en"


def _extract_source(entry: Any, title: str) -> str:
    source_obj = entry.get("source")
    if isinstance(source_obj, dict):
        source_title = str(source_obj.get("title", "")).strip()
        if source_title:
            return source_title
    elif source_obj is not None and hasattr(source_obj, "get"):
        source_title = str(source_obj.get("title", "")).strip()
        if source_title:
            return source_title
    if " - " in title:
        return title.rsplit(" - ", 1)[-1].strip()
    return ""


def get_news(
    ticker: str,
    limit: int = 5,
    timeout: float = DEFAULT_TIMEOUT_SECONDS,
) -> list[dict[str, str]]:
    """Fetch up to `limit` Google News RSS items for `ticker`; return [] on failure."""
    try:
        url = build_news_url(ticker)
    except ValueError:
        return []

    bounded_limit = max(1, min(int(limit), 20))
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})

    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            raw_bytes = response.read(MAX_RSS_BYTES)
        parsed = feedparser.parse(raw_bytes)
    except Exception:
        return []

    entries = getattr(parsed, "entries", None) or []
    items: list[dict[str, str]] = []
    for entry in entries[:bounded_limit]:
        title = str(entry.get("title", "")).strip()
        link = str(entry.get("link", "")).strip()
        published = str(entry.get("published", "") or entry.get("updated", "")).strip()
        source = _extract_source(entry, title)
        if not title:
            continue
        items.append(
            {
                "title": title,
                "source": source,
                "published": published,
                "link": link,
            }
        )
    return items
