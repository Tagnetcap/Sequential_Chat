"""API routes (validation and delegation only, no agent logic)."""

from __future__ import annotations

from fastapi import APIRouter, Request

from app.api.schemas import SettingsResponse
from app.config import Settings

router = APIRouter(prefix="/api")


@router.get("/settings", response_model=SettingsResponse)
async def get_settings(request: Request) -> SettingsResponse:
    """Return active model name and whether an API key is configured."""
    settings: Settings = request.app.state.settings
    return SettingsResponse(
        model=settings.llm_model,
        key_configured=settings.key_configured,
    )
