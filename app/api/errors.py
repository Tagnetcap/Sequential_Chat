"""Structured error envelope and FastAPI exception handlers."""

from __future__ import annotations

import logging
import traceback
from typing import Any

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

logger = logging.getLogger(__name__)


class AppError(Exception):
    """Domain or HTTP error serialized into the standard API error envelope."""

    def __init__(
        self,
        status_code: int,
        code: str,
        message: str,
        fields: dict[str, str] | None = None,
    ) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.message = message
        self.fields = fields


def error_payload(
    code: str,
    message: str,
    fields: dict[str, str] | None = None,
) -> dict[str, Any]:
    """Build the standard error JSON envelope defined in API.md."""
    error_body: dict[str, Any] = {"code": code, "message": message}
    if fields:
        error_body["fields"] = fields
    return {"error": error_body}


def _scrub_for_log(request: Request, text: str) -> str:
    settings = getattr(request.app.state, "settings", None)
    if settings is not None and hasattr(settings, "redact_secret"):
        return str(settings.redact_secret(text))
    return text


def register_error_handlers(app: FastAPI) -> None:
    """Register consistent JSON error handlers on the FastAPI application."""

    @app.exception_handler(AppError)
    async def handle_app_error(_request: Request, exc: AppError) -> JSONResponse:
        return JSONResponse(
            status_code=exc.status_code,
            content=error_payload(exc.code, exc.message, exc.fields),
        )

    @app.exception_handler(RequestValidationError)
    async def handle_validation_error(
        _request: Request, exc: RequestValidationError
    ) -> JSONResponse:
        fields: dict[str, str] = {}
        for err in exc.errors():
            loc = [str(part) for part in err.get("loc", ()) if part != "body"]
            field_name = ".".join(loc) if loc else "body"
            fields[field_name] = str(err.get("msg", "Invalid value"))
        return JSONResponse(
            status_code=422,
            content=error_payload("validation_error", "Invalid request input.", fields or None),
        )

    @app.exception_handler(StarletteHTTPException)
    async def handle_http_exception(_request: Request, exc: StarletteHTTPException) -> JSONResponse:
        code = "not_found" if exc.status_code == 404 else "http_error"
        message = str(exc.detail) if exc.detail else "Request failed."
        return JSONResponse(
            status_code=exc.status_code,
            content=error_payload(code, message),
        )

    @app.exception_handler(Exception)
    async def handle_unexpected_error(request: Request, exc: Exception) -> JSONResponse:
        # Log scrubbed traceback locally; never expose internal details or secrets to clients.
        tb = "".join(traceback.format_exception(type(exc), exc, exc.__traceback__))
        logger.error("Unhandled exception:\n%s", _scrub_for_log(request, tb))
        return JSONResponse(
            status_code=500,
            content=error_payload("unknown", "An unexpected error occurred."),
        )
