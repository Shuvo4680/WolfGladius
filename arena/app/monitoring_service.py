import os
import hmac
import time
import threading

import httpx
import psutil
from fastapi import APIRouter, Header, HTTPException, Request
from app.wolf_wall.alert_service import (
    router as wolf_wall_router,
    evaluate_alerts,
    get_alert_snapshot,
)

router = APIRouter()

_metrics = {
    "total_requests": 0,
    "requests_by_status": {},
    "total_response_time_ms": 0.0,
    "max_response_time_ms": 0.0,
}
_metrics_lock = threading.Lock()


async def monitoring_middleware(request: Request, call_next):
    start = time.perf_counter()

    try:
        response = await call_next(request)
        status_code = response.status_code
    except Exception:
        status_code = 500
        raise
    finally:
        elapsed_ms = (time.perf_counter() - start) * 1000

        with _metrics_lock:
            _metrics["total_requests"] += 1
            status_key = str(status_code)
            _metrics["requests_by_status"][status_key] = (
                _metrics["requests_by_status"].get(status_key, 0) + 1
            )
            _metrics["total_response_time_ms"] += elapsed_ms
            _metrics["max_response_time_ms"] = max(
                _metrics["max_response_time_ms"], elapsed_ms
            )

    return response


def check_gateway_identity(value: str | None):
    expected = os.getenv("ARENA_INTERNAL_TOKEN", "")

    if (
        not expected
        or not value
        or not hmac.compare_digest(value, expected)
    ):
        raise HTTPException(
            status_code=403,
            detail="Valid gateway authentication required",
        )

@router.get("/api/arena/monitoring/health")
async def monitoring_health(
    x_arena_internal_token: str | None = Header(default=None),
):
    check_gateway_identity(x_arena_internal_token)

    runner_url = os.getenv(
        "RUNNER_URL", "http://127.0.0.1:3001"
    ).rstrip("/")

    gateway_url = os.getenv(
        "GATEWAY_HEALTH_URL", "http://127.0.0.1:8000/health"
    )

    services = {
        "arena": {"status": "online"},
        "gateway": {"status": "unknown"},
        "runner": {"status": "unknown"},
    }

    async with httpx.AsyncClient(timeout=3.0) as client:
        checks = [
            ("gateway", gateway_url),
            ("runner", f"{runner_url}/runner/status"),
        ]

        for service_name, url in checks:
            try:
                response = await client.get(url)
                services[service_name] = {
                    "status": "online" if response.is_success else "unhealthy",
                    "http_status": response.status_code,
                }
            except httpx.HTTPError:
                services[service_name] = {"status": "offline"}

    overall = (
        "healthy"
        if all(item["status"] == "online" for item in services.values())
        else "degraded"
    )

    health_result = {
        "overall_status": overall,
        "services": services,
    }

    evaluate_alerts(health=health_result)

    return {
        **health_result,
        "alerts": get_alert_snapshot(),
    }


@router.get("/api/arena/monitoring/metrics")
async def monitoring_metrics(
    x_arena_internal_token: str | None = Header(default=None),
):
    check_gateway_identity(x_arena_internal_token)

    with _metrics_lock:
        snapshot = {
            "total_requests": _metrics["total_requests"],
            "requests_by_status": dict(_metrics["requests_by_status"]),
            "average_response_time_ms": (
                round(
                    _metrics["total_response_time_ms"]
                    / _metrics["total_requests"],
                    2,
                )
                if _metrics["total_requests"]
                else 0
            ),
            "max_response_time_ms": round(
                _metrics["max_response_time_ms"], 2
            ),
        }

    memory = psutil.virtual_memory()

    snapshot["system"] = {
        "cpu_usage_percent": psutil.cpu_percent(interval=None),
        "memory_usage_percent": memory.percent,
        "memory_used_mb": round(memory.used / (1024 * 1024), 2),
        "memory_total_mb": round(memory.total / (1024 * 1024), 2),
    }

    evaluate_alerts(metrics=snapshot)

    return {
        **snapshot,
        "alerts": get_alert_snapshot(),
    }
