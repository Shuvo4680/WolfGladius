import os
import sys
sys.path.insert(0, os.path.dirname(os.path.dirname(__file__)))
from app.main import safe_public_url
from fastapi import HTTPException
import pytest

@pytest.mark.parametrize("url", [
    "http://example.com", "https://localhost", "https://127.0.0.1",
    "https://192.168.1.1", "https://10.0.0.1", "https://169.254.169.254",
    "https://service.local",
])
def test_unsafe_urls_rejected(url):
    with pytest.raises(HTTPException):
        safe_public_url(url)


def test_runner_request_requires_explicit_authorization(monkeypatch):
    from fastapi.testclient import TestClient
    from app.main import app

    monkeypatch.setenv("ARENA_INTERNAL_TOKEN", "test")
    client = TestClient(app)
    response = client.post(
        "/api/arena/runner/execute",
        headers={"X-Arena-Internal-Token": "test", "X-Authenticated-Client": "wolfgladius-gateway"},
        json={
            "target_url": "https://example.com",
            "ownership_confirmed": False,
            "test_cases": [{"type": "title", "expected": "Example"}],
        },
    )
    assert response.status_code == 400
    assert "ownership" in response.json()["detail"].lower()


def test_runner_test_case_requires_selectors_for_dom_actions():
    from pydantic import ValidationError
    from app.main import RunnerTestCase

    with pytest.raises(ValidationError):
        RunnerTestCase(type="text", expected="Welcome")

    with pytest.raises(ValidationError):
        RunnerTestCase(type="click", selector="#submit", expected="Done")


def test_runner_test_case_accepts_risk_weight():
    from app.main import RunnerTestCase

    case = RunnerTestCase(
        id="TC-1", type="title", expected="Example", risk_weight=5
    )
    assert case.risk_weight == 5
