"""Pydantic request and response schemas for the API."""

from __future__ import annotations

import re
from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator, model_validator

TICKER_PATTERN = re.compile(r"^[A-Z0-9][A-Z0-9.\-]{0,14}$")


class SettingsResponse(BaseModel):
    """Read-only configuration status exposed to the UI."""

    model: str
    key_configured: bool


class PromptsResponse(BaseModel):
    """Default stage prompts."""

    stage1: str
    stage2: str
    stage3: str


class StagePromptsInput(BaseModel):
    """Optional custom stage prompts supplied when creating a run."""

    stage1: str
    stage2: str
    stage3: str

    @field_validator("stage1", "stage2", "stage3")
    @classmethod
    def _validate_prompt_text(cls, value: str) -> str:
        cleaned = value.strip()
        if not 1 <= len(cleaned) <= 4000:
            raise ValueError("Each prompt must be between 1 and 4000 characters.")
        return cleaned


class CreateRunRequest(BaseModel):
    """Validated payload for `POST /api/runs`."""

    tickers: list[str]
    timeframe_days: int = 30
    instructions: str = ""
    hitl_enabled: bool = True
    prompts: StagePromptsInput | None = None

    @field_validator("tickers")
    @classmethod
    def _validate_tickers(cls, value: list[str]) -> list[str]:
        if not 1 <= len(value) <= 5:
            raise ValueError("Enter 1 to 5 tickers.")
        cleaned: list[str] = []
        seen: set[str] = set()
        for raw in value:
            symbol = raw.strip().upper()
            if not symbol or not TICKER_PATTERN.fullmatch(symbol):
                raise ValueError(f"Invalid ticker symbol: {raw!r}.")
            if symbol not in seen:
                seen.add(symbol)
                cleaned.append(symbol)
        if not 1 <= len(cleaned) <= 5:
            raise ValueError("Enter 1 to 5 unique tickers.")
        return cleaned

    @field_validator("timeframe_days", mode="before")
    @classmethod
    def _validate_timeframe_days(cls, value: Any) -> int:
        if isinstance(value, bool) or not isinstance(value, int):
            raise ValueError("timeframe_days must be an integer between 1 and 365.")
        if not 1 <= value <= 365:
            raise ValueError("timeframe_days must be between 1 and 365.")
        return value

    @field_validator("instructions", mode="before")
    @classmethod
    def _validate_instructions(cls, value: Any) -> str:
        if value is None:
            return ""
        if not isinstance(value, str):
            raise ValueError("instructions must be a string.")
        cleaned = value.strip()
        if len(cleaned) > 500:
            raise ValueError("instructions must be 500 characters or fewer.")
        return cleaned


class CreateRunResponse(BaseModel):
    """Response body returned by `POST /api/runs`."""

    id: str


class RunSummaryItem(BaseModel):
    """Single item in the `GET /api/runs` history list."""

    id: str
    title: str
    status: str
    created_at: str


class RunListResponse(BaseModel):
    """Paginated run history response."""

    items: list[RunSummaryItem]
    total: int


class UpdateRunRequest(BaseModel):
    """Validated payload for `PATCH /api/runs/{id}`."""

    title: str

    @field_validator("title", mode="before")
    @classmethod
    def _validate_title(cls, value: Any) -> str:
        if not isinstance(value, str):
            raise ValueError("title must be a string.")
        cleaned = value.strip()
        if not 1 <= len(cleaned) <= 120:
            raise ValueError("Title must be between 1 and 120 characters.")
        return cleaned


class DeleteRunsResponse(BaseModel):
    """Response body returned by `DELETE /api/runs/{id}` and `DELETE /api/runs`."""

    deleted: int


class StageMessageResponse(BaseModel):
    """Single message in a stage transcript."""

    seq: int
    sender: str
    content: str
    created_at: str


class StageDetailResponse(BaseModel):
    """Stage execution details returned inside `GET /api/runs/{id}`."""

    id: str
    stage_number: int
    stage_name: str
    sender_agent: str
    recipient_agent: str
    status: str
    messages: list[StageMessageResponse]
    carryover_summary: str | None = None
    error_code: str | None = None
    error_message: str | None = None
    started_at: str | None = None
    ended_at: str | None = None


class RunDetailResponse(BaseModel):
    """Full saved run with ordered stages and latest live event ID."""

    id: str
    title: str
    inputs: dict[str, Any]
    hitl_enabled: bool
    status: str
    revisions_used: int = Field(ge=0, le=3)
    final_report_md: str | None = None
    error_code: str | None = None
    created_at: str
    completed_at: str | None = None
    stages: list[StageDetailResponse]
    last_event_id: int = 0


class FeedbackRequest(BaseModel):
    """Validated payload for `POST /api/runs/{id}/feedback`."""

    action: Literal["revise", "approve"]
    text: str = ""
    revision: int

    @field_validator("revision", mode="before")
    @classmethod
    def _validate_revision(cls, value: Any) -> int:
        if isinstance(value, bool) or not isinstance(value, int):
            raise ValueError("revision must be an integer between 0 and 3.")
        if not 0 <= value <= 3:
            raise ValueError("revision must be between 0 and 3.")
        return value

    @field_validator("text", mode="before")
    @classmethod
    def _validate_text(cls, value: Any) -> str:
        if value is None:
            return ""
        if not isinstance(value, str):
            raise ValueError("text must be a string.")
        return value.strip()

    @model_validator(mode="after")
    def _validate_action_rules(self) -> FeedbackRequest:
        if self.action == "revise":
            if not 1 <= len(self.text) <= 1000:
                raise ValueError("Feedback text must be between 1 and 1000 characters.")
            if self.revision >= 3:
                raise ValueError("Maximum of 3 revisions reached. Approve to finish.")
        else:
            self.text = ""
        return self


class FeedbackResponse(BaseModel):
    """Response body returned by `POST /api/runs/{id}/feedback`."""

    status: str = "accepted"
