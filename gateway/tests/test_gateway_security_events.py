import pytest
from fastapi.testclient import TestClient

from gateway import app as gateway_app


@pytest.fixture(autouse=True)
def configured(monkeypatch):
    monkeypatch.setattr(gateway_app, "API_KEY", "good-key")
    monkeypatch.setattr(gateway_app, "ARENA_INTERNAL_TOKEN", "arena-token")
    monkeypatch.setattr(gateway_app, "RATE_LIMIT", 2)
    gateway_app._hits.clear()
    calls = []

    async def fake_report(event_type, ip):
        calls.append((event_type, ip))

    monkeypatch.setattr(gateway_app, "report_security_event", fake_report)
    return calls


def test_bad_api_key_is_reported_as_failed_login(configured):
    client = TestClient(gateway_app.app)
    response = client.get("/api/arena/health", headers={"X-API-Key": "wrong"})
    assert response.status_code == 401
    assert configured and configured[0][0] == "failed_login"


def test_rate_limit_is_reported_as_429_event(configured):
    client = TestClient(gateway_app.app)
    headers = {"X-API-Key": "good-key"}
    statuses = []
    for _ in range(3):
        statuses.append(client.get("/api/privacy/ping", headers=headers).status_code)
    assert 429 in statuses
    assert ("rate_limited" in [event for event, _ in configured])


def test_clients_cannot_forge_security_events_through_the_gateway(configured):
    client = TestClient(gateway_app.app)
    response = client.post(
        "/api/arena/wolf-wall/security-events",
        headers={"X-API-Key": "good-key"},
        json={"event_type": "failed_login", "client_ip": "203.0.113.9"},
    )
    assert response.status_code == 404


def test_proxy_headers_ignored_unless_trusted(monkeypatch):
    client = TestClient(gateway_app.app)
    monkeypatch.setattr(gateway_app, "TRUST_PROXY_HEADERS", False)
    seen = []
    monkeypatch.setattr(gateway_app, "report_security_event", lambda t, ip: seen.append(ip) or _noop())
    client.get("/api/arena/x", headers={"X-API-Key": "bad", "X-Forwarded-For": "198.51.100.77"})
    assert "198.51.100.77" not in seen

    monkeypatch.setattr(gateway_app, "TRUST_PROXY_HEADERS", True)
    client.get("/api/arena/x", headers={"X-API-Key": "bad", "X-Forwarded-For": "198.51.100.77"})
    assert "198.51.100.77" in seen


async def _noop():
    return None
