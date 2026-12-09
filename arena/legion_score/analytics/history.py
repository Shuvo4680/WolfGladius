import json
import threading
import uuid
from pathlib import Path
from datetime import datetime, timezone

_LOCK = threading.Lock()
_HISTORY_FILE = Path(__file__).resolve().parent / "score_history.json"


def _read():
    if not _HISTORY_FILE.exists():
        return []
    try:
        data = json.loads(_HISTORY_FILE.read_text(encoding="utf-8"))
        return data if isinstance(data, list) else []
    except (OSError, json.JSONDecodeError):
        return []


def save_score(requirement_id, score_result):
    record = {
        "record_id": str(uuid.uuid4()),
        "requirement_id": requirement_id,
        "created_at": datetime.now(timezone.utc).isoformat(),
        "legion_score": score_result,
    }

    with _LOCK:
        records = _read()
        records.append(record)
        _HISTORY_FILE.parent.mkdir(parents=True, exist_ok=True)
        temporary = _HISTORY_FILE.with_suffix(".tmp")
        temporary.write_text(
            json.dumps(records, indent=2, ensure_ascii=False),
            encoding="utf-8",
        )
        temporary.replace(_HISTORY_FILE)

    return record


def get_history(requirement_id=None, limit=50):
    with _LOCK:
        records = _read()

    if requirement_id:
        records = [
            item for item in records
            if item.get("requirement_id") == requirement_id
        ]

    return records[-limit:][::-1]


def get_record(record_id):
    with _LOCK:
        records = _read()

    return next(
        (item for item in records if item.get("record_id") == record_id),
        None,
    )
