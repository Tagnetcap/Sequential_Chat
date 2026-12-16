"""Security middleware restricting requests to localhost and JSON POST bodies."""

from __future__ import annotations

from urllib.parse import urlparse

from fastapi.responses import JSONResponse
from starlette.middleware.base import BaseHTTPMiddleware, RequestResponseEndpoint
from starlette.requests import Request
from starlette.responses import Response

from app.api.errors import error_payload

LOCAL_HOSTNAMES = frozenset({"127.0.0.1", "localhost", "::1"})


def _extract_host_hostname(host_header: str) -> str:
    value = host_header.strip().lower()
    if not value:
        return ""
    if value.startswith("["):
        end_bracket = value.find("]")
        if end_bracket == -1:
            return ""
        suffix = value[end_bracket + 1 :]
        if suffix:
            if not suffix.startswith(":") or not suffix[1:].isdigit():
                return ""
        return value[1:end_bracket]
    # Split single host:port; bare IPv6 without brackets is rejected as invalid Host header.
    if ":" in value:
        host_part, port = value.split(":", 1)
        if not port.isdigit():
            return ""
        return host_part
    return value


def _is_local_origin(origin_header: str) -> bool:
    parsed = urlparse(origin_header.strip())
    if parsed.scheme.lower() not in {"http", "https"}:
        return False
    hostname = (parsed.hostname or "").lower()
    return hostname in LOCAL_HOSTNAMES


class LocalOnlyAndJsonMiddleware(BaseHTTPMiddleware):
    """Enforce local-only Host/Origin checks and JSON Content-Type on API POST requests."""

    async def dispatch(self, request: Request, call_next: RequestResponseEndpoint) -> Response:
        host_header = request.headers.get("host", "")
        if _extract_host_hostname(host_header) not in LOCAL_HOSTNAMES:
            return JSONResponse(
                status_code=403,
                content=error_payload("forbidden", "Local requests only."),
            )

        origin_header = request.headers.get("origin")
        if origin_header is not None and not _is_local_origin(origin_header):
            return JSONResponse(
                status_code=403,
                content=error_payload("forbidden", "Local requests only."),
            )

        if request.method.upper() == "POST" and request.url.path.startswith("/api/"):
            content_type = request.headers.get("content-type", "")
            media_type = content_type.split(";", 1)[0].strip().lower()
            if media_type != "application/json":
                return JSONResponse(
                    status_code=415,
                    content=error_payload(
                        "unsupported_media_type",
                        "Content-Type must be application/json.",
                    ),
                )

        return await call_next(request)
