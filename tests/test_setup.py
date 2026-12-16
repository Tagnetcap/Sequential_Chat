"""Tests for Phase 1 project setup, configuration, security middleware, and base routes."""

from __future__ import annotations

import importlib
import os
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.config import load_settings
from app.main import create_app


def test_index_and_static_tokens_served() -> None:
    settings = load_settings(Path("nonexistent.env"))
    app = create_app(settings=settings)
    client = TestClient(app, base_url="http://127.0.0.1:8000")

    index_resp = client.get("/")
    assert index_resp.status_code == 200
    assert "text/html" in index_resp.headers["content-type"]
    assert "Multi-Agent Sequential Workflow Studio" in index_resp.text

    css_resp = client.get("/static/css/tokens.css")
    assert css_resp.status_code == 200
    assert "--color-action" in css_resp.text


def test_settings_reports_missing_key() -> None:
    settings = load_settings(Path("nonexistent.env"))
    app = create_app(settings=settings)
    client = TestClient(app, base_url="http://127.0.0.1:8000")

    resp = client.get("/api/settings")
    assert resp.status_code == 200
    assert resp.json() == {"model": "gemini-3.8-flash", "key_configured": False}


def test_settings_does_not_leak_key_or_pollute_environ(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.delenv("LLM_API_KEY", raising=False)
    secret_value = "AIzaTestSecretKeyValue123456"
    env_file = tmp_path / ".env"
    env_file.write_text(
        f"LLM_API_KEY={secret_value}\nLLM_MODEL=gemini-3.8-flash\n",
        encoding="utf-8",
    )

    settings = load_settings(env_file)
    assert settings.key_configured is True
    assert secret_value not in repr(settings)
    assert settings.redact_secret(f"error with {secret_value}") == "error with [REDACTED]"
    assert "LLM_API_KEY" not in os.environ

    app = create_app(settings=settings)
    client = TestClient(app, base_url="http://127.0.0.1:8000")
    resp = client.get("/api/settings")
    assert resp.status_code == 200
    assert resp.json() == {"model": "gemini-3.8-flash", "key_configured": True}
    assert secret_value not in resp.text


def test_non_local_host_and_origin_are_forbidden() -> None:
    app = create_app(settings=load_settings(Path("nonexistent.env")))
    client = TestClient(app, base_url="http://127.0.0.1:8000")

    bad_host = client.get("/api/settings", headers={"Host": "evil.com"})
    assert bad_host.status_code == 403
    assert bad_host.json()["error"]["code"] == "forbidden"

    bad_origin = client.get("/api/settings", headers={"Origin": "https://evil.com"})
    assert bad_origin.status_code == 403
    assert bad_origin.json()["error"]["code"] == "forbidden"


def test_post_requires_json_content_type() -> None:
    app = create_app(settings=load_settings(Path("nonexistent.env")))
    client = TestClient(app, base_url="http://127.0.0.1:8000")

    resp = client.post(
        "/api/settings",
        content="not json",
        headers={"Content-Type": "text/plain"},
    )
    assert resp.status_code == 415
    assert resp.json()["error"]["code"] == "unsupported_media_type"


@pytest.mark.parametrize(
    "module_name",
    ["fastapi", "uvicorn", "dotenv", "autogen", "yfinance", "feedparser"],
)
def test_core_dependencies_import(module_name: str) -> None:
    mod = importlib.import_module(module_name)
    assert mod is not None
