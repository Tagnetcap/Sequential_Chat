"""API routes (validation and delegation only, no agent logic)."""

from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, Query, Request, Response, status
from fastapi.responses import StreamingResponse

from app.api.errors import AppError
from app.api.schemas import (
    CreateRunRequest,
    CreateRunResponse,
    DeleteRunsResponse,
    FeedbackRequest,
    FeedbackResponse,
    PromptsResponse,
    RunDetailResponse,
    RunListResponse,
    RunSummaryItem,
    SettingsResponse,
    StageDetailResponse,
    StageMessageResponse,
    UpdateRunRequest,
)
from app.config import Settings
from app.db import ActiveRunExistsError, RunNotFoundError
from app.services.run_manager import (
    MissingKeyError,
    NotWaitingError,
    RevisionLimitError,
    RunManager,
)

router = APIRouter(prefix="/api")


def _parse_event_cursor(request: Request, after: int) -> int:
    raw_last_id = request.headers.get("last-event-id")
    if raw_last_id is None or not raw_last_id.strip():
        return after
    try:
        parsed = int(raw_last_id.strip())
    except ValueError as exc:
        raise AppError(
            status_code=422,
            code="validation_error",
            message="Invalid Last-Event-ID header.",
            fields={"Last-Event-ID": "Must be a non-negative integer."},
        ) from exc
    if parsed < 0:
        raise AppError(
            status_code=422,
            code="validation_error",
            message="Invalid Last-Event-ID header.",
            fields={"Last-Event-ID": "Must be a non-negative integer."},
        )
    return parsed


@router.get("/settings", response_model=SettingsResponse)
async def get_settings(request: Request) -> SettingsResponse:
    """Return active model name and whether an API key is configured."""
    settings: Settings = request.app.state.settings
    return SettingsResponse(
        model=settings.active_model,
        key_configured=settings.key_configured,
    )


@router.get("/prompts", response_model=PromptsResponse)
async def get_prompts(request: Request) -> PromptsResponse:
    """Return default prompts for Stages 1 through 3."""
    run_manager: RunManager = request.app.state.run_manager
    defaults = run_manager.get_default_prompts()
    return PromptsResponse(
        stage1=defaults["stage1"],
        stage2=defaults["stage2"],
        stage3=defaults["stage3"],
    )


@router.get("/runs", response_model=RunListResponse)
async def list_runs(
    request: Request,
    limit: int = Query(default=20, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    q: str | None = Query(default=None, max_length=120),
    status_filter: Literal["running", "waiting_input", "completed", "failed"] | None = Query(
        default=None, alias="status"
    ),
) -> RunListResponse:
    """Return paginated run history newest first with optional title search and status filter."""
    run_manager: RunManager = request.app.state.run_manager
    records, total = run_manager.list_runs(
        limit=limit,
        offset=offset,
        query=q,
        status_filter=status_filter,
    )
    items = [
        RunSummaryItem(
            id=record.id,
            title=record.title,
            status=record.status,
            created_at=record.created_at,
        )
        for record in records
    ]
    return RunListResponse(items=items, total=total)


@router.patch("/runs/{run_id}", response_model=RunSummaryItem)
async def update_run(
    request: Request,
    run_id: str,
    payload: UpdateRunRequest,
) -> RunSummaryItem:
    """Rename a saved run in history."""
    run_manager: RunManager = request.app.state.run_manager
    try:
        updated = run_manager.rename_run(run_id, payload.title)
    except RunNotFoundError as exc:
        raise AppError(
            status_code=404,
            code="not_found",
            message="Workflow run not found.",
        ) from exc
    return RunSummaryItem(
        id=updated.id,
        title=updated.title,
        status=updated.status,
        created_at=updated.created_at,
    )


@router.delete("/runs/{run_id}", response_model=DeleteRunsResponse)
async def delete_run(request: Request, run_id: str) -> DeleteRunsResponse:
    """Delete a finished run from history."""
    run_manager: RunManager = request.app.state.run_manager
    try:
        run_manager.delete_run(run_id)
    except RunNotFoundError as exc:
        raise AppError(
            status_code=404,
            code="not_found",
            message="Workflow run not found.",
        ) from exc
    except ActiveRunExistsError as exc:
        raise AppError(
            status_code=409,
            code="run_active",
            message="Cannot delete an active workflow run.",
        ) from exc
    return DeleteRunsResponse(deleted=1)


@router.delete("/runs", response_model=DeleteRunsResponse)
async def clear_finished_runs(request: Request) -> DeleteRunsResponse:
    """Delete all finished runs from history while preserving any active run."""
    run_manager: RunManager = request.app.state.run_manager
    deleted_count = run_manager.clear_finished_runs()
    return DeleteRunsResponse(deleted=deleted_count)


@router.post("/runs", response_model=CreateRunResponse, status_code=status.HTTP_201_CREATED)
async def create_run(request: Request, payload: CreateRunRequest) -> CreateRunResponse:
    """Validate run inputs, start a background workflow run, and return its ID."""
    run_manager: RunManager = request.app.state.run_manager
    custom_prompts = payload.prompts.model_dump() if payload.prompts is not None else None
    try:
        run = run_manager.start_run(
            tickers=payload.tickers,
            timeframe_days=payload.timeframe_days,
            instructions=payload.instructions,
            hitl_enabled=payload.hitl_enabled,
            prompts=custom_prompts,
        )
    except MissingKeyError as exc:
        raise AppError(
            status_code=503,
            code="missing_key",
            message=str(exc),
        ) from exc
    except ActiveRunExistsError as exc:
        raise AppError(
            status_code=409,
            code="run_active",
            message="Another workflow run is already active.",
        ) from exc
    return CreateRunResponse(id=run.id)


@router.get("/runs/{run_id}", response_model=RunDetailResponse)
async def get_run(request: Request, run_id: str) -> RunDetailResponse:
    """Return a saved run with its 3 stages and latest live event ID."""
    run_manager: RunManager = request.app.state.run_manager
    loaded = run_manager.get_run_with_last_event_id(run_id)
    if loaded is None:
        raise AppError(
            status_code=404,
            code="not_found",
            message="Workflow run not found.",
        )
    run, last_event_id = loaded
    stages = [
        StageDetailResponse(
            id=stage.id,
            stage_number=stage.stage_number,
            stage_name=stage.stage_name,
            sender_agent=stage.sender_agent,
            recipient_agent=stage.recipient_agent,
            status=stage.status,
            messages=[
                StageMessageResponse(
                    seq=int(msg["seq"]),
                    sender=str(msg["sender"]),
                    content=str(msg["content"]),
                    created_at=str(msg["created_at"]),
                )
                for msg in stage.messages
            ],
            carryover_summary=stage.carryover_summary,
            error_code=stage.error_code,
            error_message=stage.error_message,
            started_at=stage.started_at,
            ended_at=stage.ended_at,
        )
        for stage in run.stages
    ]
    return RunDetailResponse(
        id=run.id,
        title=run.title,
        inputs=run.inputs,
        hitl_enabled=run.hitl_enabled,
        status=run.status,
        revisions_used=run.revisions_used,
        final_report_md=run.final_report_md,
        error_code=run.error_code,
        created_at=run.created_at,
        completed_at=run.completed_at,
        stages=stages,
        last_event_id=last_event_id,
    )


@router.get("/runs/{run_id}/events")
async def stream_run_events(
    request: Request,
    run_id: str,
    after: int = Query(default=0, ge=0),
) -> Response:
    """Stream Server-Sent Events for an active run, or return 204 when finished."""
    run_manager: RunManager = request.app.state.run_manager
    cursor = _parse_event_cursor(request, after)

    try:
        should_stream, session = run_manager.should_stream_events(run_id, cursor)
    except RunNotFoundError as exc:
        raise AppError(
            status_code=404,
            code="not_found",
            message="Workflow run not found.",
        ) from exc

    if not should_stream or session is None:
        return Response(status_code=status.HTTP_204_NO_CONTENT)

    return StreamingResponse(
        run_manager.stream_events(
            session,
            after_event_id=cursor,
            is_disconnected=request.is_disconnected,
        ),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@router.post(
    "/runs/{run_id}/feedback",
    response_model=FeedbackResponse,
    status_code=status.HTTP_202_ACCEPTED,
)
async def submit_feedback(
    request: Request,
    run_id: str,
    payload: FeedbackRequest,
) -> FeedbackResponse:
    """Submit Stage 3 revision feedback or approval for a waiting run."""
    run_manager: RunManager = request.app.state.run_manager
    try:
        run_manager.submit_feedback(
            run_id,
            action=payload.action,
            text=payload.text,
            revision=payload.revision,
        )
    except RunNotFoundError as exc:
        raise AppError(
            status_code=404,
            code="not_found",
            message="Workflow run not found.",
        ) from exc
    except NotWaitingError as exc:
        raise AppError(
            status_code=409,
            code="not_waiting",
            message=str(exc),
        ) from exc
    except RevisionLimitError as exc:
        raise AppError(
            status_code=422,
            code="validation_error",
            message=str(exc),
            fields={"action": "Only approve is allowed after 3 revisions."},
        ) from exc
    return FeedbackResponse(status="accepted")
