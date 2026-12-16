"""FastAPI application entrypoint and static asset mounting."""

from __future__ import annotations

from pathlib import Path

import uvicorn
from fastapi import FastAPI
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from app.api.errors import register_error_handlers
from app.api.middleware import LocalOnlyAndJsonMiddleware
from app.api.routes import router as api_router
from app.config import BASE_DIR, Settings, load_settings

STATIC_DIR = BASE_DIR / "static"


def create_app(settings: Settings | None = None) -> FastAPI:
    """Create and configure the FastAPI application instance."""
    resolved_settings = settings if settings is not None else load_settings()

    application = FastAPI(
        title="Multi-Agent Sequential Workflow Studio",
        docs_url=None,
        redoc_url=None,
    )
    application.state.settings = resolved_settings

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
        "app.main:app",
        host="127.0.0.1",
        port=app.state.settings.app_port,
        workers=1,
    )
