"""Application configuration loaded from `.env` without modifying process env."""

from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path

from dotenv import dotenv_values

DEFAULT_LLM_BASE_URL = "https://generativelanguage.googleapis.com/v1beta/openai/"
DEFAULT_LLM_MODEL = "gemini-3.8-flash"
DEFAULT_FALLBACK_LLM_BASE_URL = "https://api.groq.com/openai/v1"
DEFAULT_FALLBACK_LLM_MODEL = "llama-3.3-70b-versatile"
DEFAULT_APP_PORT = 8000
DEFAULT_CODE_TIMEOUT_SECONDS = 30
DEFAULT_USE_DOCKER = False

BASE_DIR = Path(__file__).resolve().parent.parent


@dataclass(frozen=True)
class Settings:
    """Immutable application settings loaded from `.env`."""

    llm_api_key: str = field(repr=False)
    llm_base_url: str = DEFAULT_LLM_BASE_URL
    llm_model: str = DEFAULT_LLM_MODEL
    fallback_llm_api_key: str = field(default="", repr=False)
    fallback_llm_base_url: str = DEFAULT_FALLBACK_LLM_BASE_URL
    fallback_llm_model: str = DEFAULT_FALLBACK_LLM_MODEL
    app_port: int = DEFAULT_APP_PORT
    code_timeout_seconds: int = DEFAULT_CODE_TIMEOUT_SECONDS
    use_docker: bool = DEFAULT_USE_DOCKER

    @property
    def fallback_configured(self) -> bool:
        """Return True if a non-empty fallback LLM API key is configured."""
        return bool(self.fallback_llm_api_key.strip())

    @property
    def key_configured(self) -> bool:
        """Return True if a primary or fallback LLM API key is configured."""
        return bool(self.llm_api_key.strip() or self.fallback_llm_api_key.strip())

    @property
    def active_model(self) -> str:
        """Return the primary model name, or fallback model if only fallback is configured."""
        if self.llm_api_key.strip() or not self.fallback_configured:
            return self.llm_model
        return self.fallback_llm_model

    def redact_secret(self, text: str) -> str:
        """Scrub configured primary and fallback LLM API keys from log or error text."""
        redacted = text
        for raw_key in (self.llm_api_key, self.fallback_llm_api_key):
            key = raw_key.strip()
            if key:
                redacted = redacted.replace(key, "[REDACTED]")
        return redacted


def _parse_int(raw: str | None, default: int) -> int:
    if raw is None or not raw.strip():
        return default
    return int(raw.strip())


def _parse_bool(raw: str | None, default: bool) -> bool:
    if raw is None or not raw.strip():
        return default
    normalized = raw.strip().lower()
    if normalized in {"1", "true", "yes", "on"}:
        return True
    if normalized in {"0", "false", "no", "off"}:
        return False
    raise ValueError(f"Invalid boolean setting value: {raw!r}")


def load_settings(env_path: Path | None = None) -> Settings:
    """Load settings from `.env` using `dotenv_values` (never mutates `os.environ`)."""
    target_path = env_path if env_path is not None else BASE_DIR / ".env"
    raw_values: dict[str, str | None] = (
        dict(dotenv_values(target_path)) if target_path.exists() else {}
    )

    llm_api_key = (raw_values.get("LLM_API_KEY") or "").strip()
    llm_base_url = (raw_values.get("LLM_BASE_URL") or "").strip() or DEFAULT_LLM_BASE_URL
    llm_model = (raw_values.get("LLM_MODEL") or "").strip() or DEFAULT_LLM_MODEL
    fallback_llm_api_key = (raw_values.get("FALLBACK_LLM_API_KEY") or "").strip()
    fallback_llm_base_url = (
        raw_values.get("FALLBACK_LLM_BASE_URL") or ""
    ).strip() or DEFAULT_FALLBACK_LLM_BASE_URL
    fallback_llm_model = (
        raw_values.get("FALLBACK_LLM_MODEL") or ""
    ).strip() or DEFAULT_FALLBACK_LLM_MODEL
    app_port = _parse_int(raw_values.get("APP_PORT"), DEFAULT_APP_PORT)
    if not 1 <= app_port <= 65535:
        raise ValueError(f"APP_PORT must be between 1 and 65535, got {app_port}.")
    code_timeout_seconds = _parse_int(
        raw_values.get("CODE_TIMEOUT_SECONDS"), DEFAULT_CODE_TIMEOUT_SECONDS
    )
    if not 1 <= code_timeout_seconds <= 300:
        raise ValueError(
            f"CODE_TIMEOUT_SECONDS must be between 1 and 300, got {code_timeout_seconds}."
        )
    use_docker = _parse_bool(raw_values.get("USE_DOCKER"), DEFAULT_USE_DOCKER)

    return Settings(
        llm_api_key=llm_api_key,
        llm_base_url=llm_base_url,
        llm_model=llm_model,
        fallback_llm_api_key=fallback_llm_api_key,
        fallback_llm_base_url=fallback_llm_base_url,
        fallback_llm_model=fallback_llm_model,
        app_port=app_port,
        code_timeout_seconds=code_timeout_seconds,
        use_docker=use_docker,
    )
