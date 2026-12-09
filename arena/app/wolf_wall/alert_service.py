import os
import hmac
import threading
import json
import time
import uuid
import ipaddress
from datetime import datetime, timezone
from collections import deque

from fastapi import APIRouter, Header, HTTPException
from .audit_service import record_event, get_audit_events
from .notification_service import send_alert_notification, notification_status

router = APIRouter()

_lock = threading.Lock()
_active_alerts = {}
_alert_history = deque(maxlen=500)



def _forward_alert_to_laravel(alert: dict) -> None:
    base_url = os.getenv("LARAVEL_BACKEND_URL", "").strip().rstrip("/")
    token = os.getenv("ARENA_INTERNAL_TOKEN", "").strip()
    if not base_url or not token:
        return
    try:
        import urllib.request
        payload = json.dumps({
            "title": alert.get("title", "Wolf Wall Alert"),
            "severity": alert.get("severity", "warning"),
            "message": alert.get("message", ""),
        }).encode("utf-8")
        req = urllib.request.Request(
            f"{base_url}/api/internal/wolf-wall-alert",
            data=payload,
            headers={
                "Content-Type": "application/json",
                "Accept": "application/json",
                "X-Arena-Internal-Token": token,
            },
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=5):
            pass
    except Exception:
        pass

def _open_alert_locked(item):
    """Create and announce a new alert. Caller must hold _lock."""
    alert = {
        "id": str(uuid.uuid4()),
        **item,
        "status": "active",
        "acknowledged": False,
        "created_at": _now(),
        "last_seen": _now(),
        "resolved_at": None,
    }
    _active_alerts[item["key"]] = alert
    _alert_history.append(alert.copy())

    record_event("alert.created", {
        "alert_id": alert["id"],
        "title": alert["title"],
        "severity": alert["severity"],
    })

    threading.Thread(target=send_alert_notification, args=(alert.copy(),), daemon=True).start()
    threading.Thread(target=_forward_alert_to_laravel, args=(alert.copy(),), daemon=True).start()
    return alert


# --- FR-021: repeated failed logins / HTTP 429 from one IP -------------------
# The PDF requires an alert when the same IP repeatedly fails login or receives
# HTTP 429 but gives no numbers, so both are configurable.
SECURITY_EVENT_TYPES = {
    "failed_login": "Repeated Failed Logins",
    "rate_limited": "Repeated HTTP 429 Responses",
}
_security_events = {}


def _security_settings():
    window = int(os.getenv("SECURITY_EVENT_WINDOW_SECONDS", "300"))
    threshold = int(os.getenv("SECURITY_EVENT_THRESHOLD", "5"))
    return max(window, 1), max(threshold, 1)


def _security_key(event_type, client_ip):
    return f"security_{event_type}_{client_ip}"


def _prune_security_locked(now_ts):
    window, threshold = _security_settings()
    for key in list(_security_events):
        events = _security_events[key]
        while events and now_ts - events[0] > window:
            events.popleft()
        alert_key = f"security_{key[0]}_{key[1]}"
        if len(events) < threshold and alert_key in _active_alerts:
            alert = _active_alerts.pop(alert_key)
            alert["status"] = "resolved"
            alert["resolved_at"] = _now()
            _alert_history.append(alert.copy())
        if not events:
            del _security_events[key]


def record_security_event(event_type, client_ip, now_ts=None):
    """Count one security event; raise an alert when the threshold is reached."""
    if event_type not in SECURITY_EVENT_TYPES:
        raise ValueError("unsupported security event type")
    now_ts = time.time() if now_ts is None else now_ts
    window, threshold = _security_settings()
    raised = False
    with _lock:
        events = _security_events.setdefault((event_type, client_ip), deque())
        events.append(now_ts)
        _prune_security_locked(now_ts)
        count = len(_security_events.get((event_type, client_ip), ()))
        key = _security_key(event_type, client_ip)
        if count >= threshold:
            message = (
                f"{count} {event_type.replace('_', ' ')} events from {client_ip} "
                f"within {window} seconds (threshold {threshold})."
            )
            if key in _active_alerts:
                _active_alerts[key]["last_seen"] = _now()
                _active_alerts[key]["message"] = message
            else:
                _open_alert_locked({
                    "key": key,
                    "title": f"{SECURITY_EVENT_TYPES[event_type]}: {client_ip}",
                    "severity": "warning",
                    "message": message,
                })
                raised = True
    record_event("security.event", {"type": event_type, "client_ip": client_ip, "count": count})
    return {"recorded": True, "count": count, "threshold": threshold, "window_seconds": window, "alert_raised": raised}


def _now():
    return datetime.now(timezone.utc).isoformat()


def evaluate_alerts(health=None, metrics=None):
    conditions = []

    if health is not None:
        for service, details in health.get("services", {}).items():
            if details.get("status") in ("offline", "unhealthy"):
                conditions.append({
                    "key": f"service_{service}",
                    "title": f"{service.title()} Service Unavailable",
                    "severity": "critical",
                    "message": f"{service.title()} service is {details.get('status')}.",
                })

    if metrics is not None:
        system = metrics.get("system", {})

        cpu = system.get("cpu_usage_percent")
        if cpu is not None and cpu >= 85:
            conditions.append({
                "key": "high_cpu",
                "title": "High CPU Usage",
                "severity": "warning",
                "message": f"CPU usage is {cpu}%. Threshold: 85%.",
            })

        memory = system.get("memory_usage_percent")
        if memory is not None and memory >= 90:
            conditions.append({
                "key": "high_memory",
                "title": "Critical Memory Usage",
                "severity": "critical",
                "message": f"Memory usage is {memory}%. Threshold: 90%.",
            })

        avg = metrics.get("average_response_time_ms")
        if avg is not None and avg >= 2000:
            conditions.append({
                "key": "high_response_time",
                "title": "High API Response Time",
                "severity": "warning",
                "message": f"Average response time is {avg} ms.",
            })

        total = metrics.get("total_requests", 0)
        statuses = metrics.get("requests_by_status", {})
        errors = sum(
            count for status, count in statuses.items()
            if str(status).startswith("5")
        )

        if total >= 10 and errors / total >= 0.05:
            rate = round(errors / total * 100, 2)
            conditions.append({
                "key": "high_server_error_rate",
                "title": "High HTTP 5xx Error Rate",
                "severity": "critical",
                "message": f"HTTP 5xx error rate is {rate}%.",
            })

    with _lock:
        detected_keys = {item["key"] for item in conditions}

        for item in conditions:
            key = item["key"]

            if key in _active_alerts:
                _active_alerts[key]["last_seen"] = _now()
                _active_alerts[key]["message"] = item["message"]
            else:
                _open_alert_locked(item)

        # Resolve only alert categories whose data was supplied.
        if health is not None:
            checked = {
                f"service_{name}"
                for name in health.get("services", {})
            }
            _resolve_missing(checked, detected_keys)

        if metrics is not None:
            _resolve_missing(
                {
                    "high_cpu",
                    "high_memory",
                    "high_response_time",
                    "high_server_error_rate",
                },
                detected_keys,
            )


def _resolve_missing(checked_keys, detected_keys):
    for key in checked_keys:
        if key in _active_alerts and key not in detected_keys:
            alert = _active_alerts.pop(key)
            alert["status"] = "resolved"
            alert["resolved_at"] = _now()
            _alert_history.append(alert.copy())


def get_alert_snapshot():
    with _lock:
        _prune_security_locked(time.time())
        active = [item.copy() for item in _active_alerts.values()]
        history = [item.copy() for item in list(_alert_history)[-50:]]

    return {
        "active_alert_count": len(active),
        "active_alerts": active,
        "recent_history": history,
    }


@router.get("/api/arena/wolf-wall/alerts")
async def wolf_wall_alerts(
    severity: str | None = None,
    x_arena_internal_token: str | None = Header(default=None),
):
    expected = os.getenv("ARENA_INTERNAL_TOKEN", "")

    if (
        not expected
        or not x_arena_internal_token
        or not hmac.compare_digest(x_arena_internal_token, expected)
    ):
        raise HTTPException(
            status_code=403,
            detail="Valid gateway authentication required",
        )

    if severity and severity.lower() not in {"critical", "warning", "info"}:
        raise HTTPException(400, "Invalid severity filter")

    snapshot = get_alert_snapshot()

    if severity:
        selected = severity.lower()
        snapshot["active_alerts"] = [
            alert for alert in snapshot["active_alerts"]
            if alert["severity"] == selected
        ]
        snapshot["recent_history"] = [
            alert for alert in snapshot["recent_history"]
            if alert["severity"] == selected
        ]
        snapshot["active_alert_count"] = len(snapshot["active_alerts"])

    return {
        "service": "Wolf Wall",
        "status": "online",
        **snapshot,
    }


def _authorize_alert_request(value):
    expected = os.getenv("ARENA_INTERNAL_TOKEN", "")
    if not expected or not value or not hmac.compare_digest(value, expected):
        raise HTTPException(403, "Valid gateway authentication required")


@router.get("/api/arena/wolf-wall/alerts/{alert_id}")
async def wolf_wall_alert_details(
    alert_id: str,
    x_arena_internal_token: str | None = Header(default=None),
):
    _authorize_alert_request(x_arena_internal_token)

    with _lock:
        for alert in list(_active_alerts.values()) + list(_alert_history):
            if alert["id"] == alert_id:
                return alert.copy()

    raise HTTPException(404, "Alert not found")


@router.post("/api/arena/wolf-wall/alerts/{alert_id}/acknowledge")
async def acknowledge_wolf_wall_alert(
    alert_id: str,
    x_arena_internal_token: str | None = Header(default=None),
):
    _authorize_alert_request(x_arena_internal_token)

    with _lock:
        for alert in _active_alerts.values():
            if alert["id"] == alert_id:
                alert["acknowledged"] = True
                alert["acknowledged_at"] = _now()

                record_event("alert.acknowledged", {
                    "alert_id": alert_id,
                    "severity": alert["severity"],
                })

                for item in reversed(_alert_history):
                    if item["id"] == alert_id:
                        item.update(alert)
                        break

                return {"message": "Alert acknowledged", "alert": alert.copy()}

    raise HTTPException(404, "Active alert not found")


@router.post("/api/arena/wolf-wall/alerts/{alert_id}/resolve")
async def resolve_wolf_wall_alert(
    alert_id: str,
    x_arena_internal_token: str | None = Header(default=None),
):
    _authorize_alert_request(x_arena_internal_token)

    with _lock:
        for key, alert in list(_active_alerts.items()):
            if alert["id"] == alert_id:
                resolved = alert.copy()
                resolved["status"] = "resolved"
                resolved["resolved_at"] = _now()
                _active_alerts.pop(key)
                _alert_history.append(resolved.copy())

                record_event("alert.manually_resolved", {
                    "alert_id": alert_id,
                    "severity": resolved["severity"],
                })

                return {"message": "Alert resolved", "alert": resolved}

    raise HTTPException(404, "Active alert not found")


@router.get("/api/arena/wolf-wall/notifications")
async def wolf_wall_notification_status(
    x_arena_internal_token: str | None = Header(default=None),
):
    _authorize_alert_request(x_arena_internal_token)

    return {
        "service": "Wolf Wall Notification Engine",
        **notification_status(),
    }


@router.get("/api/arena/wolf-wall/dashboard")
async def wolf_wall_dashboard(
    x_arena_internal_token: str | None = Header(default=None),
):
    _authorize_alert_request(x_arena_internal_token)

    from app.monitoring_service import monitoring_health, monitoring_metrics

    health = await monitoring_health(x_arena_internal_token)
    metrics = await monitoring_metrics(x_arena_internal_token)

    evaluate_alerts(health=health)
    evaluate_alerts(metrics=metrics)

    alerts = get_alert_snapshot()

    critical = sum(
        item["severity"] == "critical"
        for item in alerts["active_alerts"]
    )
    warning = sum(
        item["severity"] == "warning"
        for item in alerts["active_alerts"]
    )

    return {
        "dashboard": "Wolf Wall",
        "overall_status": health["overall_status"],
        "services": health["services"],
        "system": metrics["system"],
        "performance": {
            "total_requests": metrics["total_requests"],
            "average_response_time_ms": metrics["average_response_time_ms"],
            "max_response_time_ms": metrics["max_response_time_ms"],
            "requests_by_status": metrics["requests_by_status"],
        },
        "alerts": {
            "active_count": alerts["active_alert_count"],
            "critical_count": critical,
            "warning_count": warning,
            "recent_history": alerts["recent_history"][-10:],
        },
        "notifications": notification_status(),
    }


@router.get("/api/arena/wolf-wall/audit")
async def wolf_wall_audit_history(
    limit: int = 50,
    x_arena_internal_token: str | None = Header(default=None),
):
    _authorize_alert_request(x_arena_internal_token)

    return {
        "service": "Wolf Wall Audit",
        "events": get_audit_events(limit),
    }


@router.post("/api/arena/wolf-wall/security-events")
async def ingest_security_event(
    payload: dict,
    x_arena_internal_token: str | None = Header(default=None),
):
    _authorize_alert_request(x_arena_internal_token)
    event_type = str(payload.get("event_type", ""))
    if event_type not in SECURITY_EVENT_TYPES:
        raise HTTPException(400, "event_type must be one of: " + ", ".join(sorted(SECURITY_EVENT_TYPES)))
    try:
        client_ip = str(ipaddress.ip_address(str(payload.get("client_ip", "")).strip()))
    except ValueError:
        raise HTTPException(400, "client_ip must be a valid IP address")
    return record_security_event(event_type, client_ip)
