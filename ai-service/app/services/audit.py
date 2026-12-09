"""Append-only JSONL audit log for AI activity (prompts are stored redacted, never raw)."""
from __future__ import annotations

import json
import threading
from datetime import datetime, timezone
from pathlib import Path

from app.config import get_settings
from app.services.privacy_guard import redact_text

_lock = threading.Lock()


def _clean(value):
    if isinstance(value, str):
        return redact_text(value)[0]
    if isinstance(value, dict):
        return {k: _clean(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [_clean(v) for v in value]
    return value


def log_event(event: str, **fields) -> None:
    """Never raises: logging must not break a request."""
    try:
        path = Path(get_settings().audit_log_path)
        path.parent.mkdir(parents=True, exist_ok=True)
        rec = {"ts": datetime.now(timezone.utc).isoformat(), "event": event, **_clean(fields)}
        with _lock, path.open("a", encoding="utf-8") as fh:
            fh.write(json.dumps(rec, ensure_ascii=False) + "\n")
    except Exception:  # pragma: no cover
        pass
