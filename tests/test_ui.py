"""Tests for Phase 5 static UI assets, Vite bundle, and semantic invariants."""

from __future__ import annotations

import re
from pathlib import Path

from fastapi.testclient import TestClient

from app.config import load_settings
from app.main import create_app


def _extract_bundle_paths(html: str) -> tuple[list[str], list[str]]:
    js_paths = re.findall(r'src="(/static/assets/[^"]+\.js)"', html)
    css_paths = re.findall(r'href="(/static/assets/[^"]+\.css)"', html)
    return js_paths, css_paths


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
    # Ensure every <script> tag is an external local script (strict CSP script-src 'self').
    scripts = re.findall(r"<script\b[^>]*>", html, re.IGNORECASE)
    assert len(scripts) >= 2
    for tag in scripts:
        assert 'src="/static/' in tag

    assert "/static/theme-init.js" in html
    assert '<meta name="color-scheme" content="light dark"' in html
    assert 'rel="icon"' in html
    assert 'id="root"' in html

    js_paths, css_paths = _extract_bundle_paths(html)
    assert len(js_paths) >= 1
    assert len(css_paths) >= 1


def test_all_static_assets_and_vendor_bundles_served(tmp_path: Path) -> None:
    app = create_app(
        settings=load_settings(Path("nonexistent.env")),
        db_path=tmp_path / "assets.db",
    )
    with TestClient(app, base_url="http://127.0.0.1:8000") as client:
        index_html = client.get("/").text
        js_paths, css_paths = _extract_bundle_paths(index_html)
        all_paths = ["/static/theme-init.js", *js_paths, *css_paths]

        for path in all_paths:
            resp = client.get(path)
            assert resp.status_code == 200, path
            assert len(resp.content) > 50, path

        css_bundle = "\n".join(client.get(p).text for p in css_paths)
        assert re.search(r"color-scheme:\s*light dark", css_bundle)
        assert "light-dark(" in css_bundle
        assert "[hidden]" in css_bundle
        assert re.search(r'\[data-status="?warning"?\]', css_bundle)

        js_bundle = "\n".join(client.get(p).text for p in js_paths)
        assert "This runs AI-generated code on your computer." in js_bundle
        assert "settings-dialog" in js_bundle
        assert "live-status" in js_bundle
        assert "tablist" in js_bundle
        assert "tabpanel" in js_bundle
        assert "theme-toggle-btn" in js_bundle
        assert 'role:"dialog"' not in js_bundle
        assert "aria-modal" not in js_bundle

    markdown_source = Path("frontend/src/lib/markdown.js").read_text(encoding="utf-8")
    assert '"#text"' in markdown_source
    assert "DOMPurify.sanitize" in markdown_source
    assert "ALLOW_ARIA_ATTR: false" in markdown_source
    assert "ALLOW_DATA_ATTR: false" in markdown_source
