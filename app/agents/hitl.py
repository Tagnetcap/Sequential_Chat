"""Human-in-the-loop Stage 3 UserProxyAgent override (no web layer imports)."""

from __future__ import annotations

import queue
from collections.abc import Callable
from typing import Any

from autogen import UserProxyAgent
from autogen.io.base import InputStream

MAX_REVISIONS = 3
DEFAULT_REVIEW_TIMEOUT_SECONDS = 1800.0


class ReviewTimeoutError(Exception):
    """Raised when human review exceeds the configured timeout."""


def _coerce_message_text(message: dict[str, Any] | str | None) -> str:
    if message is None:
        return ""
    if isinstance(message, str):
        return message
    content = message.get("content")
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        parts = [
            item.get("text", "")
            for item in content
            if isinstance(item, dict) and isinstance(item.get("text"), str)
        ]
        return "\n".join(part for part in parts if part)
    if isinstance(content, dict):
        return str(content.get("content", ""))
    return ""


class HITLUserProxyAgent(UserProxyAgent):
    """UserProxyAgent that pauses Stage 3 for human review via a reply queue."""

    def __init__(
        self,
        *,
        reply_queue: queue.Queue[str],
        on_waiting_input: Callable[[int, str, bool], Any],
        on_resumed: Callable[[], Any],
        max_revisions: int = MAX_REVISIONS,
        review_timeout_seconds: float = DEFAULT_REVIEW_TIMEOUT_SECONDS,
        name: str = "User_Proxy",
        max_consecutive_auto_reply: int = 10,
        **kwargs: Any,
    ) -> None:
        super().__init__(
            name=name,
            human_input_mode="ALWAYS",
            max_consecutive_auto_reply=max_consecutive_auto_reply,
            code_execution_config=False,
            **kwargs,
        )
        self._reply_queue = reply_queue
        self._on_waiting_input = on_waiting_input
        self._on_resumed = on_resumed
        self._max_revisions = max_revisions
        self._review_timeout_seconds = review_timeout_seconds
        self._revisions_used = 0

    def _extract_latest_draft(self) -> str:
        try:
            msg = self.last_message()
            text = _coerce_message_text(msg).strip()
            if text:
                return text
        except ValueError:
            pass

        for conversation in reversed(list(self._oai_messages.values())):
            for msg in reversed(conversation):
                text = _coerce_message_text(msg).strip()
                if text:
                    return text
        return ""

    def get_human_input(
        self,
        prompt: str,
        *,
        iostream: InputStream | None = None,
    ) -> str:
        """Publish the latest draft and block until human feedback or timeout."""
        del prompt, iostream
        revision = self._revisions_used
        can_revise = revision < self._max_revisions
        draft_md = self._extract_latest_draft()
        self._on_waiting_input(revision, draft_md, can_revise)

        try:
            raw_reply = self._reply_queue.get(timeout=self._review_timeout_seconds)
        except queue.Empty as exc:
            raise ReviewTimeoutError(
                "Human review timed out after 30 minutes. The latest draft has been kept."
            ) from exc

        reply = str(raw_reply).strip()
        if not reply or reply.lower() == "exit" or self._revisions_used >= self._max_revisions:
            self._on_resumed()
            self._human_input.append("exit")
            return "exit"

        self._revisions_used += 1
        self._on_resumed()
        self._human_input.append(reply)
        return reply
