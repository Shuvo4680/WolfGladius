"""Minimal OpenAI-compatible chat client. Every outbound string passes the PII guard first."""
from __future__ import annotations

from typing import Callable, Optional

import requests

from app.config import Settings, get_settings
from app.errors import LLMError
from app.services import audit
from app.services.privacy_guard import sanitize_for_external

Transport = Callable[[str, dict, dict, float], dict]


def _http_transport(url: str, headers: dict, payload: dict, timeout: float) -> dict:
    try:
        resp = requests.post(url, headers=headers, json=payload, timeout=timeout)
    except requests.RequestException as exc:
        raise LLMError(f"LLM request failed: {type(exc).__name__}") from exc
    if resp.status_code != 200:
        raise LLMError(f"LLM returned HTTP {resp.status_code}")
    try:
        return resp.json()
    except ValueError as exc:
        raise LLMError("LLM returned non-JSON response") from exc


class LLMClient:
    def __init__(self, settings: Optional[Settings] = None, transport: Optional[Transport] = None):
        self._settings = settings
        self._transport = transport or _http_transport

    @property
    def settings(self) -> Settings:
        return self._settings or get_settings()

    def is_configured(self) -> bool:
        return bool(self.settings.llm_api_key)

    def complete(self, system: str, user: str, extra_terms=()) -> str:
        s = self.settings
        if not s.llm_api_key:
            raise LLMError("LLM_API_KEY is not configured")
        system_r, c1 = sanitize_for_external(system, extra_terms)
        user_r, c2 = sanitize_for_external(user, extra_terms)  # raises PIIBlockedError if PII remains
        payload = {
            "model": s.llm_model,
            "temperature": 0.2,
            "messages": [{"role": "system", "content": system_r}, {"role": "user", "content": user_r}],
        }
        headers = {"Authorization": f"Bearer {s.llm_api_key}", "Content-Type": "application/json"}
        data = self._transport(f"{s.llm_base_url}/chat/completions", headers, payload, s.llm_timeout)
        try:
            text = data["choices"][0]["message"]["content"]
        except (KeyError, IndexError, TypeError) as exc:
            raise LLMError("Unexpected LLM response shape") from exc
        if not isinstance(text, str) or not text.strip():
            raise LLMError("LLM returned empty content")
        audit.log_event("llm_call", model=s.llm_model, prompt=user_r, redactions={"system": c1, "user": c2},
                        output=text[:2000])
        return text
