"""Central configuration. All secrets come from environment variables (.env)."""
from __future__ import annotations

import os
from dataclasses import dataclass

try:  # python-dotenv is optional at runtime
    from dotenv import load_dotenv

    load_dotenv()
except ImportError:  # pragma: no cover
    pass


def _int(name: str, default: int) -> int:
    try:
        return int(os.getenv(name, default))
    except (TypeError, ValueError):
        return default


def _float(name: str, default: float) -> float:
    try:
        return float(os.getenv(name, default))
    except (TypeError, ValueError):
        return default


@dataclass(frozen=True)
class Settings:
    service_token: str
    llm_api_key: str
    llm_base_url: str
    llm_model: str
    llm_timeout: float
    llm_max_retries: int
    cb_failure_threshold: int
    cb_recovery_seconds: float
    embedding_provider: str  # "local" (TF-IDF, no network) or "http"
    embedding_api_key: str
    embedding_base_url: str
    embedding_model: str
    pii_mask_secret: str
    git_repos_base: str
    max_sql_bytes: int
    ssrf_allowed_ports: tuple
    audit_log_path: str


def get_settings() -> Settings:
    """Read settings fresh each call so tests can override environment variables."""
    ports = tuple(
        int(p) for p in os.getenv("SSRF_ALLOWED_PORTS", "80,443,8080,8443").split(",") if p.strip().isdigit()
    )
    return Settings(
        service_token=os.getenv("SERVICE_TOKEN", ""),
        llm_api_key=os.getenv("LLM_API_KEY", ""),
        llm_base_url=os.getenv("LLM_BASE_URL", "https://api.openai.com/v1").rstrip("/"),
        llm_model=os.getenv("LLM_MODEL", "gpt-4o-mini"),
        llm_timeout=_float("LLM_TIMEOUT_SECONDS", 30.0),
        llm_max_retries=_int("LLM_MAX_RETRIES", 1),
        cb_failure_threshold=_int("CB_FAILURE_THRESHOLD", 3),
        cb_recovery_seconds=_float("CB_RECOVERY_SECONDS", 60.0),
        embedding_provider=os.getenv("EMBEDDING_PROVIDER", "local").lower(),
        embedding_api_key=os.getenv("EMBEDDING_API_KEY", "") or os.getenv("LLM_API_KEY", ""),
        embedding_base_url=os.getenv("EMBEDDING_BASE_URL", "https://api.openai.com/v1").rstrip("/"),
        embedding_model=os.getenv("EMBEDDING_MODEL", "text-embedding-3-small"),
        pii_mask_secret=os.getenv("PII_MASK_SECRET", ""),
        git_repos_base=os.getenv("GIT_REPOS_BASE", ""),
        max_sql_bytes=_int("MAX_SQL_BYTES", 5_000_000),
        ssrf_allowed_ports=ports or (80, 443),
        audit_log_path=os.getenv("AI_AUDIT_LOG", "logs/ai_audit.jsonl"),
    )
