"""Tests for Phase 1 project setup, configuration, security middleware, and base routes."""

from __future__ import annotations

import importlib
import os
import re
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

    css_paths = re.findall(r'href="(/static/assets/[^"]+\.css)"', index_resp.text)
    assert css_paths
    css_resp = client.get(css_paths[0])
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


def test_static_assets_and_warning_style_served() -> None:
    app = create_app(settings=load_settings(Path("nonexistent.env")))
    client = TestClient(app, base_url="http://127.0.0.1:8000")

    index_html = client.get("/").text
    js_paths = re.findall(r'src="(/static/assets/[^"]+\.js)"', index_html)
    css_paths = re.findall(r'href="(/static/assets/[^"]+\.css)"', index_html)
    assert js_paths
    assert css_paths

    for path in ("/static/theme-init.js", *js_paths, *css_paths):
        resp = client.get(path)
        assert resp.status_code == 200, path

    css_bundle = "\n".join(client.get(p).text for p in css_paths)
    assert re.search(r'\[data-status="?warning"?\]', css_bundle)


def test_load_settings_parses_custom_values_and_validates_bool(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.delenv("LLM_API_KEY", raising=False)
    monkeypatch.delenv("LLM_MODEL", raising=False)

    env_file = tmp_path / ".env"
    env_file.write_text(
        "\n".join(
            [
                "LLM_API_KEY=test-key-value",
                "LLM_BASE_URL=https://api.groq.com/openai/v1",
                "LLM_MODEL=llama-3.3-70b-versatile",
                "APP_PORT=8123",
                "CODE_TIMEOUT_SECONDS=45",
                "USE_DOCKER=true",
            ]
        ),
        encoding="utf-8",
    )

    settings = load_settings(env_file)
    assert settings.llm_base_url == "https://api.groq.com/openai/v1"
    assert settings.llm_model == "llama-3.3-70b-versatile"
    assert settings.app_port == 8123
    assert settings.code_timeout_seconds == 45
    assert settings.use_docker is True
    assert "LLM_API_KEY" not in os.environ
    assert "LLM_MODEL" not in os.environ

    bad_env = tmp_path / "bad.env"
    bad_env.write_text("USE_DOCKER=maybe\n", encoding="utf-8")
    with pytest.raises(ValueError, match="Invalid boolean setting value"):
        load_settings(bad_env)


def test_local_and_malformed_host_origin_variants() -> None:
    app = create_app(settings=load_settings(Path("nonexistent.env")))
    client = TestClient(app, base_url="http://127.0.0.1:8000")

    for valid_host in ("localhost:8000", "[::1]:8000"):
        resp = client.get(
            "/api/settings",
            headers={"Host": valid_host, "Origin": "http://127.0.0.1:8000"},
        )
        assert resp.status_code == 200, valid_host

    for bad_host in ("127.0.0.1:abc", "[::1]evil.com"):
        resp = client.get("/api/settings", headers={"Host": bad_host})
        assert resp.status_code == 403, bad_host
        assert resp.json()["error"]["code"] == "forbidden"

    for bad_origin in ("null", "ftp://localhost"):
        resp = client.get("/api/settings", headers={"Origin": bad_origin})
        assert resp.status_code == 403, bad_origin
        assert resp.json()["error"]["code"] == "forbidden"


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


def test_fallback_settings_loaded_and_redacted_without_environ_pollution(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.delenv("LLM_API_KEY", raising=False)
    monkeypatch.delenv("FALLBACK_LLM_API_KEY", raising=False)

    primary_secret = "AIzaPrimaryKeySecret"
    fallback_secret = "gsk_FallbackGroqSecret"
    env_file = tmp_path / ".env"
    env_file.write_text(
        "\n".join(
            [
                f"LLM_API_KEY={primary_secret}",
                "LLM_MODEL=gemini-3.8-flash",
                f"FALLBACK_LLM_API_KEY={fallback_secret}",
                "FALLBACK_LLM_BASE_URL=https://api.groq.com/openai/v1",
                "FALLBACK_LLM_MODEL=llama-3.3-70b-versatile",
            ]
        ),
        encoding="utf-8",
    )

    settings = load_settings(env_file)
    assert settings.key_configured is True
    assert settings.fallback_configured is True
    assert settings.active_model == "gemini-3.8-flash"
    assert primary_secret not in repr(settings)
    assert fallback_secret not in repr(settings)
    assert "LLM_API_KEY" not in os.environ
    assert "FALLBACK_LLM_API_KEY" not in os.environ

    redacted = settings.redact_secret(f"keys: {primary_secret} and {fallback_secret}")
    assert primary_secret not in redacted
    assert fallback_secret not in redacted
    assert redacted == "keys: [REDACTED] and [REDACTED]"

    fallback_only_env = tmp_path / "fallback_only.env"
    fallback_only_env.write_text(f"FALLBACK_LLM_API_KEY={fallback_secret}\n", encoding="utf-8")
    fallback_only = load_settings(fallback_only_env)
    assert fallback_only.key_configured is True
    assert fallback_only.fallback_configured is True
    assert fallback_only.active_model == "llama-3.3-70b-versatile"
