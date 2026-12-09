import os
import smtplib
import threading
from email.message import EmailMessage
from collections import deque
from datetime import datetime, timezone
from .audit_service import record_event

_lock = threading.Lock()
_notifications = deque(maxlen=500)
_sent_alert_ids = set()


def _now():
    return datetime.now(timezone.utc).isoformat()


def send_alert_notification(alert):
    alert_id = alert.get("id")

    if not alert_id:
        return {"status": "skipped", "reason": "Missing alert ID"}

    with _lock:
        if alert_id in _sent_alert_ids:
            return {"status": "skipped", "reason": "Duplicate notification"}

        _sent_alert_ids.add(alert_id)

    recipient = os.getenv("WOLF_WALL_EMAIL_TO", "")
    sender = os.getenv("WOLF_WALL_EMAIL_FROM", "")
    password = os.getenv("WOLF_WALL_EMAIL_PASSWORD", "")
    host = os.getenv("WOLF_WALL_SMTP_HOST", "")
    port = int(os.getenv("WOLF_WALL_SMTP_PORT", "587"))

    if not all([recipient, sender, password, host]):
        result = {
            "alert_id": alert_id,
            "status": "skipped",
            "reason": "SMTP configuration incomplete",
            "created_at": _now(),
        }
    else:
        message = EmailMessage()
        message["Subject"] = (
            f"[Wolf Wall {alert.get('severity', 'INFO').upper()}] "
            f"{alert.get('title', 'System Alert')}"
        )
        message["From"] = sender
        message["To"] = recipient
        message.set_content(
            f"Alert: {alert.get('title')}\n"
            f"Severity: {alert.get('severity')}\n"
            f"Message: {alert.get('message')}\n"
            f"Created: {alert.get('created_at')}"
        )

        try:
            with smtplib.SMTP(host, port, timeout=10) as server:
                server.starttls()
                server.login(sender, password)
                server.send_message(message)

            result = {
                "alert_id": alert_id,
                "status": "sent",
                "created_at": _now(),
            }
        except Exception as exc:
            result = {
                "alert_id": alert_id,
                "status": "failed",
                "reason": str(exc)[:300],
                "created_at": _now(),
            }

    with _lock:
        _notifications.append(result.copy())

    record_event("notification." + result["status"], {
        "alert_id": alert_id,
        "reason": result.get("reason"),
    })

    return result


def get_notification_history():
    with _lock:
        return list(_notifications)


def notification_status():
    with _lock:
        items = list(_notifications)

    return {
        "total": len(items),
        "sent": sum(x["status"] == "sent" for x in items),
        "failed": sum(x["status"] == "failed" for x in items),
        "skipped": sum(x["status"] == "skipped" for x in items),
        "history": items[-50:],
    }
