"""Pydantic response schemas for the API."""

from __future__ import annotations

from pydantic import BaseModel


class SettingsResponse(BaseModel):
    """Read-only configuration status exposed to the UI."""

    model: str
    key_configured: bool
