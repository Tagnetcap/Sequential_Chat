"""Tests for Phase 5 static UI assets, local vendoring, and semantic invariants."""

from __future__ import annotations

import re
from pathlib import Path

from fastapi.testclient import TestClient

from app.config import load_settings
from app.main import create_app


def test_index_has_no_cdn_links_or_inline_handlers(tmp_path: Path) -> None:
    app = create_app(
        settings=load_settings(Path("nonexistent.env")),
        db_path=tmp_path / "ui.db",
    )
    with TestClient(app, base_url="http://127.0.0.1:8000") as client:
        resp = client.get("/")
        assert resp.status_code == 200
        html = resp.text

    assert "http://" not in html
    assert "https://" not in html
    assert not re.search(r"\son[a-z]+\s*=", html, re.IGNORECASE)

    assert "/static/vendor/marked.min.js" in html
    assert "/static/vendor/purify.min.js" in html
    assert "/static/js/theme-init.js" in html
    assert '<meta name="color-scheme" content="light dark"' in html
    assert 'id="theme-toggle-btn"' in html
    assert '<dialog id="settings-dialog"' in html
    assert 'role="dialog"' not in html
    assert "aria-modal=" not in html
    assert 'id="live-status"' in html
    assert 'role="tablist"' in html
    assert 'role="tabpanel"' in html
    assert 'rel="icon"' in html
    assert "This runs AI-generated code on your computer." in html


def test_all_static_assets_and_vendor_bundles_served(tmp_path: Path) -> None:
    app = create_app(
        settings=load_settings(Path("nonexistent.env")),
        db_path=tmp_path / "assets.db",
    )
    with TestClient(app, base_url="http://127.0.0.1:8000") as client:
        paths = (
            "/static/css/tokens.css",
            "/static/css/base.css",
            "/static/css/components.css",
            "/static/vendor/marked.min.js",
            "/static/vendor/purify.min.js",
            "/static/js/api.js",
            "/static/js/dom.js",
            "/static/js/markdown.js",
            "/static/js/components.js",
            "/static/js/main.js",
            "/static/js/theme-init.js",
        )
        for path in paths:
            resp = client.get(path)
            assert resp.status_code == 200, path
            assert len(resp.content) > 50, path

        tokens_css = client.get("/static/css/tokens.css").text
        assert "color-scheme: light dark;" in tokens_css
        assert "light-dark(" in tokens_css

        base_css = client.get("/static/css/base.css").text
        assert "[hidden]" in base_css

        markdown_js = client.get("/static/js/markdown.js").text
        assert '"#text"' in markdown_js
        assert "DOMPurify.sanitize" in markdown_js
        assert "ALLOW_ARIA_ATTR: false" in markdown_js
        assert "ALLOW_DATA_ATTR: false" in markdown_js
