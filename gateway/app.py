import asyncio
import hmac
import ipaddress
import os
import time
from collections import defaultdict, deque
from pathlib import Path

import httpx
from dotenv import load_dotenv
from fastapi import FastAPI, Header, HTTPException, Request
from fastapi.responses import Response

load_dotenv(Path(__file__).resolve().parents[1] / ".env")
API_KEY = os.getenv("GATEWAY_API_KEY", "")
ARENA_URL = os.getenv("ARENA_URL", "http://127.0.0.1:8001")
ARENA_INTERNAL_TOKEN = os.getenv("ARENA_INTERNAL_TOKEN", "")
AI_SERVICE_URL = os.getenv("AI_SERVICE_URL", "http://127.0.0.1:8002").rstrip("/")
AI_SERVICE_TOKEN = os.getenv("AI_SERVICE_TOKEN", "")
RATE_LIMIT = int(os.getenv("RATE_LIMIT_PER_MINUTE", "60"))
# Only trust X-Forwarded-For / X-Real-IP when the gateway sits behind our own Nginx.
TRUST_PROXY_HEADERS = os.getenv("GATEWAY_TRUST_PROXY", "false").strip().lower() in {"1", "true", "yes"}
app = FastAPI(title="WolfGladius API Gateway", version="0.1.0")
_hits = defaultdict(deque)
_background_tasks = set()

def authenticate(x_api_key: str | None, authorization: str | None):
    supplied = x_api_key
    if not supplied and authorization and authorization.lower().startswith("bearer "):
        supplied = authorization[7:].strip()
    if not API_KEY or not supplied or not hmac.compare_digest(supplied, API_KEY):
        raise HTTPException(401, "Invalid or missing API credentials")

def rate_check(client: str):
    now = time.monotonic()
    q = _hits[client]
    while q and now - q[0] > 60:
        q.popleft()
    if len(q) >= RATE_LIMIT:
        raise HTTPException(429, "Rate limit exceeded")
    q.append(now)


def client_ip(request: Request) -> str:
    """Best-effort client IP; proxy headers are used only when explicitly trusted."""
    if TRUST_PROXY_HEADERS:
        candidate = request.headers.get("x-real-ip") or (request.headers.get("x-forwarded-for", "").split(",")[0])
        try:
            return str(ipaddress.ip_address(candidate.strip()))
        except ValueError:
            pass
    return request.client.host if request.client else "unknown"


async def report_security_event(event_type: str, ip: str) -> None:
    """Tell Wolf Wall (Arena) about a failed login or HTTP 429. Never raises."""
    if not ARENA_INTERNAL_TOKEN:
        return
    try:
        ipaddress.ip_address(ip)
    except ValueError:
        return
    try:
        async with httpx.AsyncClient(timeout=3.0) as session:
            await session.post(
                f"{ARENA_URL}/api/arena/wolf-wall/security-events",
                json={"event_type": event_type, "client_ip": ip},
                headers={"X-Arena-Internal-Token": ARENA_INTERNAL_TOKEN},
            )
    except httpx.HTTPError:
        pass


def _fire_and_forget(coro) -> None:
    task = asyncio.ensure_future(coro)
    _background_tasks.add(task)
    task.add_done_callback(_background_tasks.discard)


def guard(request: Request, x_api_key: str | None, authorization: str | None) -> str:
    """Authenticate and rate-limit; report failures to Wolf Wall. Returns the client IP."""
    ip = client_ip(request)
    try:
        authenticate(x_api_key, authorization)
    except HTTPException:
        _fire_and_forget(report_security_event("failed_login", ip))
        raise
    try:
        rate_check(ip)
    except HTTPException:
        _fire_and_forget(report_security_event("rate_limited", ip))
        raise
    return ip

@app.api_route("/api/arena/{path:path}", methods=["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"])
async def arena_proxy(path: str, request: Request, x_api_key: str | None = Header(default=None), authorization: str | None = Header(default=None)):
    guard(request, x_api_key, authorization)
    if path.strip("/").startswith("wolf-wall/security-events"):
        # Reserved for the gateway itself; clients must not be able to forge security events.
        raise HTTPException(404, "Service route not found")
    url = f"{ARENA_URL}/api/arena/{path}"
    body = await request.body()
    if not ARENA_INTERNAL_TOKEN:
        raise HTTPException(500, "Arena internal authentication is not configured")
    headers = {
        "X-Arena-Internal-Token": ARENA_INTERNAL_TOKEN,
        "X-Authenticated-Client": "wolfgladius-gateway",
    }
    if request.headers.get("content-type"):
        headers["content-type"] = request.headers["content-type"]
    try:
        async with httpx.AsyncClient(timeout=30.0) as client_session:
            upstream = await client_session.request(request.method, url, params=request.query_params, content=body, headers=headers)
    except httpx.HTTPError:
        raise HTTPException(502, "Arena service unavailable")
    return Response(content=upstream.content, status_code=upstream.status_code, headers={k:v for k,v in upstream.headers.items() if k.lower() in {"content-type", "content-length"}})

@app.get("/health")
async def gateway_health():
    return {"status": "ok", "service": "gateway"}


_AI_PREFIXES = ("ai", "privacy", "risk", "security")

@app.api_route("/api/{service}/{path:path}", methods=["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"])
async def ai_service_proxy(service: str, path: str, request: Request, x_api_key: str | None = Header(default=None), authorization: str | None = Header(default=None)):
    if service not in _AI_PREFIXES:
        raise HTTPException(404, "Service route not found")
    guard(request, x_api_key, authorization)
    if not AI_SERVICE_TOKEN:
        raise HTTPException(503, "AI service authentication is not configured")
    url = f"{AI_SERVICE_URL}/api/{service}/{path}"
    headers = {"X-Service-Token": AI_SERVICE_TOKEN}
    if request.headers.get("content-type"):
        headers["content-type"] = request.headers["content-type"]
    try:
        async with httpx.AsyncClient(timeout=60.0) as client_session:
            upstream = await client_session.request(request.method, url, params=request.query_params, content=await request.body(), headers=headers)
    except httpx.HTTPError:
        raise HTTPException(502, "AI service unavailable")
    return Response(content=upstream.content, status_code=upstream.status_code, headers={k:v for k,v in upstream.headers.items() if k.lower() in {"content-type", "content-length"}})

@app.get("/api/ai-health")
async def ai_service_health(x_api_key: str | None = Header(default=None), authorization: str | None = Header(default=None)):
    authenticate(x_api_key, authorization)
    try:
        async with httpx.AsyncClient(timeout=5.0) as client_session:
            upstream = await client_session.get(f"{AI_SERVICE_URL}/health")
        return Response(content=upstream.content, status_code=upstream.status_code, media_type="application/json")
    except httpx.HTTPError:
        raise HTTPException(502, "AI service unavailable")
