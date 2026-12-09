import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(__file__)))

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.wolf_wall import alert_service

TOKEN = {"X-Arena-Internal-Token": "test-token"}


@pytest.fixture(autouse=True)
def clean_state(monkeypatch):
    monkeypatch.setenv("ARENA_INTERNAL_TOKEN", "test-token")
    monkeypatch.setenv("SECURITY_EVENT_THRESHOLD", "3")
    monkeypatch.setenv("SECURITY_EVENT_WINDOW_SECONDS", "60")
    monkeypatch.delenv("LARAVEL_BACKEND_URL", raising=False)
    monkeypatch.setattr(alert_service, "send_alert_notification", lambda alert: None)
    alert_service._security_events.clear()
    alert_service._active_alerts.clear()
    yield
    alert_service._security_events.clear()
    alert_service._active_alerts.clear()


def test_alert_raised_only_when_threshold_reached():
    results = [alert_service.record_security_event("failed_login", "203.0.113.9", now_ts=1000 + i) for i in range(3)]
    assert [r["alert_raised"] for r in results] == [False, False, True]
    assert results[-1]["count"] == 3
    keys = list(alert_service._active_alerts)
    assert keys == ["security_failed_login_203.0.113.9"]


def test_events_are_counted_per_ip_and_per_type():
    for _ in range(2):
        alert_service.record_security_event("failed_login", "203.0.113.9", now_ts=1000)
        alert_service.record_security_event("failed_login", "203.0.113.10", now_ts=1000)
        alert_service.record_security_event("rate_limited", "203.0.113.9", now_ts=1000)
    assert alert_service._active_alerts == {}


def test_old_events_outside_window_do_not_count():
    alert_service.record_security_event("rate_limited", "198.51.100.4", now_ts=1000)
    alert_service.record_security_event("rate_limited", "198.51.100.4", now_ts=1010)
    result = alert_service.record_security_event("rate_limited", "198.51.100.4", now_ts=1100)
    assert result["count"] == 1
    assert result["alert_raised"] is False


def test_alert_resolves_after_window_passes():
    for i in range(3):
        alert_service.record_security_event("failed_login", "203.0.113.9", now_ts=1000 + i)
    assert alert_service._active_alerts
    with alert_service._lock:
        alert_service._prune_security_locked(5000)
    assert alert_service._active_alerts == {}
    assert alert_service._alert_history[-1]["status"] == "resolved"


def test_endpoint_requires_internal_token():
    client = TestClient(app)
    response = client.post("/api/arena/wolf-wall/security-events", json={"event_type": "failed_login", "client_ip": "203.0.113.9"})
    assert response.status_code == 403


def test_endpoint_validates_input_and_records():
    client = TestClient(app)
    bad_type = client.post("/api/arena/wolf-wall/security-events", headers=TOKEN, json={"event_type": "nope", "client_ip": "203.0.113.9"})
    bad_ip = client.post("/api/arena/wolf-wall/security-events", headers=TOKEN, json={"event_type": "failed_login", "client_ip": "not-an-ip; drop"})
    ok = client.post("/api/arena/wolf-wall/security-events", headers=TOKEN, json={"event_type": "failed_login", "client_ip": "203.0.113.9"})
    assert bad_type.status_code == 400
    assert bad_ip.status_code == 400
    assert ok.status_code == 200 and ok.json()["count"] == 1
