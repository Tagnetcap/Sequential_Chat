"""FastAPI application entrypoint and static asset mounting."""

from __future__ import annotations

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path

import uvicorn
from fastapi import FastAPI
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from app.agents.hitl import DEFAULT_REVIEW_TIMEOUT_SECONDS
from app.api.errors import register_error_handlers
from app.api.middleware import LocalOnlyAndJsonMiddleware
from app.api.routes import router as api_router
from app.config import BASE_DIR, Settings, load_settings
from app.db import WorkflowRepository
from app.services.run_manager import PipelineRunner, RunManager

STATIC_DIR = BASE_DIR / "static"


def create_app(
    settings: Settings | None = None,
    db_path: Path | None = None,
    workspace_root: Path | None = None,
    pipeline_runner: PipelineRunner | None = None,
    keepalive_seconds: float = 15.0,
    review_timeout_seconds: float = DEFAULT_REVIEW_TIMEOUT_SECONDS,
) -> FastAPI:
    """Create and configure the FastAPI application instance."""
    resolved_settings = settings if settings is not None else load_settings()
    repository = WorkflowRepository(db_path=db_path)
    run_manager = RunManager(
        repository=repository,
        settings=resolved_settings,
        workspace_root=workspace_root,
        pipeline_runner=pipeline_runner,
        keepalive_seconds=keepalive_seconds,
        review_timeout_seconds=review_timeout_seconds,
    )

    @asynccontextmanager
    async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
        repository.init_db()
        repository.recover_interrupted_runs()
        yield

    application = FastAPI(
        title="Multi-Agent Sequential Workflow Studio",
        docs_url=None,
        redoc_url=None,
        lifespan=lifespan,
    )
    application.state.settings = resolved_settings
    application.state.repository = repository
    application.state.run_manager = run_manager

    application.add_middleware(LocalOnlyAndJsonMiddleware)
    register_error_handlers(application)
    application.include_router(api_router)

    if STATIC_DIR.exists():
        application.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")

    @application.get("/", include_in_schema=False)
    async def index() -> FileResponse:
        return FileResponse(Path(STATIC_DIR) / "index.html")

    return application


app = create_app()


if __name__ == "__main__":
    uvicorn.run(
        app,
        host="127.0.0.1",
        port=app.state.settings.app_port,
    )
