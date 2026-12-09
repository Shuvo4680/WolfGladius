import hmac
from functools import lru_cache

from fastapi import Header, HTTPException

from app.config import get_settings
from app.services.circuit_breaker import CircuitBreaker
from app.services.llm_client import LLMClient


def require_service_token(x_service_token: str = Header(default="")) -> None:
    """Laravel must send X-Service-Token. If SERVICE_TOKEN is unset the API refuses to serve (fail closed)."""
    expected = get_settings().service_token
    if not expected:
        raise HTTPException(status_code=503, detail="SERVICE_TOKEN is not configured on the AI service")
    if not hmac.compare_digest(x_service_token.encode(), expected.encode()):
        raise HTTPException(status_code=401, detail="Invalid service token")


@lru_cache(maxsize=1)
def get_breaker() -> CircuitBreaker:
    s = get_settings()
    return CircuitBreaker(s.cb_failure_threshold, s.cb_recovery_seconds)


def get_llm() -> LLMClient:
    return LLMClient()
