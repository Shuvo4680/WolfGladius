import json
import threading
from pathlib import Path
from datetime import datetime, timezone
from collections import deque

_lock = threading.Lock()
_events = deque(maxlen=1000)

AUDIT_FILE = Path(__file__).resolve().parent / "audit.log"


def record_event(event_type, details=None):
    event = {
        "event_id": __import__("uuid").uuid4().hex,
        "event_type": event_type,
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "details": details or {},
    }

    with _lock:
        _events.append(event)

        try:
            with AUDIT_FILE.open("a", encoding="utf-8") as file:
                file.write(json.dumps(event, ensure_ascii=False) + "\n")
        except OSError:
            pass

    return event


def get_audit_events(limit=50):
    limit = max(1, min(limit, 200))

    with _lock:
        return list(_events)[-limit:][::-1]
