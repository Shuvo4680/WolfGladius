import os
import hmac
import asyncio
import json
import shutil
from pathlib import Path
from typing import Any

import yaml
import httpx
from dotenv import load_dotenv
import ipaddress
import socket
from urllib.parse import urlparse
from fastapi import FastAPI, Header, HTTPException, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field, model_validator
from legion_score.engine import (
    coverage_score,
    risk_adjusted_pass_rate,
    performance_score,
    data_safety_score,
    calculate_legion_score,
)
from legion_score.analytics import (
    router as legion_analytics_router,
    save_score,
)

load_dotenv(Path(__file__).resolve().parents[2] / ".env")
RUNNER_URL = os.getenv("RUNNER_URL", "http://127.0.0.1:3001").rstrip("/")
RUNNER_INTERNAL_TOKEN = os.getenv("RUNNER_INTERNAL_TOKEN", "")
PROJECT_ROOT = Path(__file__).resolve().parents[2]
LOAD_TEST_SCRIPT = PROJECT_ROOT / "load-tests" / "arena-load.js"
LOAD_REPORT_DIR = PROJECT_ROOT / "load-tests" / "reports"
LOAD_TEST_TIMEOUT = 90
class LegionTestResult(BaseModel):
    status: str
    risk_weight: float = Field(default=1, gt=0)




class RunnerTestCase(BaseModel):
    id: str = Field(default="TC-UNKNOWN", max_length=100)
    name: str = Field(default="Unnamed test", max_length=200)
    type: str
    expected: str = Field(min_length=1, max_length=2000)
    selector: str | None = Field(default=None, max_length=500)
    verify_selector: str | None = Field(default=None, max_length=500)
    risk_weight: float = Field(default=1.0, gt=0, le=100)

    @model_validator(mode="after")
    def validate_test_shape(self):
        if self.type not in {"title", "text", "click"}:
            raise ValueError("Unsupported Playwright test type")
        if self.type in {"text", "click"} and not self.selector:
            raise ValueError("selector is required for text and click tests")
        if self.type == "click" and not self.verify_selector:
            raise ValueError("verify_selector is required for click tests")
        return self


class RunnerExecuteRequest(BaseModel):
    target_url: str = Field(min_length=8, max_length=2048)
    ownership_confirmed: bool
    suite_name: str = Field(default="WolfGladius Authorized Test Suite", max_length=120)
    test_cases: list[RunnerTestCase] = Field(min_length=1, max_length=20)


class LegionScoreRequest(BaseModel):
    requirement_id: str = Field(min_length=1, max_length=128)
    covered_tests: int | None = Field(default=None, ge=0)
    total_tests: int | None = Field(default=None, ge=0)
    test_results: list[LegionTestResult] = Field(default_factory=list)
    p95_ms: float | None = Field(default=None, ge=0)
    threshold_ms: float | None = Field(default=None, gt=0)
    leaked_pii_count: int | None = Field(default=None, ge=0)
    pii_scan_completed: bool = False
    weights: dict[str, float] | None = None


app = FastAPI(title="WolfGladius Arena API", version="0.2.0")
app.include_router(legion_analytics_router)

@app.middleware("http")
async def require_arena_internal_token(request: Request, call_next):
    if request.url.path.startswith("/api/arena/"):
        expected = os.getenv("ARENA_INTERNAL_TOKEN", "")
        supplied = request.headers.get("X-Arena-Internal-Token", "")
        if not expected or not supplied or not hmac.compare_digest(supplied, expected):
            return JSONResponse(status_code=403, content={"detail": "Valid gateway authentication required"})
    return await call_next(request)

from app.backup_service import router as backup_router
app.include_router(backup_router)

MAX_SPEC_BYTES = int(os.getenv("MAX_SPEC_BYTES", "1048576"))
SPECS: dict[str, dict[str, Any]] = {}


def require_internal_identity(value: str | None):
    if value != "wolfgladius-gateway":
        raise HTTPException(401, "Gateway authentication required")


class SpecUpload(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    content: str = Field(min_length=2)


class SpecDocument(BaseModel):
    content: str = Field(min_length=2)


def parse_spec(content: str) -> dict[str, Any]:
    if len(content.encode("utf-8")) > MAX_SPEC_BYTES:
        raise HTTPException(413, "Specification too large")
    try:
        spec = yaml.safe_load(content)
    except Exception:
        raise HTTPException(400, "Invalid YAML/JSON specification")
    if not isinstance(spec, dict) or not isinstance(spec.get("paths"), dict):
        raise HTTPException(400, "Expected an OpenAPI document with paths")
    return spec


def operations(spec: dict[str, Any]) -> list[dict[str, Any]]:
    result = []
    for path, path_item in spec["paths"].items():
        if not isinstance(path_item, dict):
            continue
        for method, operation in path_item.items():
            if method.lower() not in {
                "get", "post", "put", "patch", "delete", "head", "options"
            }:
                continue
            operation = operation if isinstance(operation, dict) else {}
            result.append({
                "operation_id": operation.get(
                    "operationId", f"{method.lower()}_{path}"
                ),
                "method": method.upper(),
                "path": path,
                "parameters": operation.get("parameters", []),
                "expected_status": operation.get("x-expected-status", 200),
                "expected_fields": operation.get("x-expected-fields", []),
                "security": operation.get("security", spec.get("security", [])),
            })
    return result


def generate_crud_test_cases(method: str) -> list[dict[str, Any]]:
    cases = {
        "GET": [
            {"id": "GET-01", "scenario": "Retrieve all specifications",
             "expected_status": 200},
            {"id": "GET-02", "scenario": "Empty specification collection",
             "expected_status": 200},
            {"id": "GET-03", "scenario": "Missing gateway identity",
             "expected_status": 401},
        ],
        "POST": [
            {"id": "POST-01", "scenario": "Create a valid specification",
             "expected_status": 201},
            {"id": "POST-02", "scenario": "Reject duplicate specification name",
             "expected_status": 409},
            {"id": "POST-03", "scenario": "Reject invalid specification",
             "expected_status": 400},
            {"id": "POST-04", "scenario": "Reject oversized specification",
             "expected_status": 413},
        ],
        "PUT": [
            {"id": "PUT-01", "scenario": "Replace an existing specification",
             "expected_status": 200},
            {"id": "PUT-02", "scenario": "Replace a missing specification",
             "expected_status": 404},
            {"id": "PUT-03", "scenario": "Reject invalid replacement document",
             "expected_status": 400},
        ],
        "PATCH": [
            {"id": "PATCH-01", "scenario": "Update selected specification fields",
             "expected_status": 200},
            {"id": "PATCH-02", "scenario": "Preserve fields not included in patch",
             "expected_status": 200},
            {"id": "PATCH-03", "scenario": "Patch a missing specification",
             "expected_status": 404},
            {"id": "PATCH-04", "scenario": "Reject invalid patch document",
             "expected_status": 400},
        ],
        "DELETE": [
            {"id": "DELETE-01", "scenario": "Delete an existing specification",
             "expected_status": 200},
            {"id": "DELETE-02", "scenario": "Delete a missing specification",
             "expected_status": 404},
        ],
    }
    return cases[method]


def merge_dicts(original: dict, updates: dict) -> dict:
    merged = dict(original)
    for key, value in updates.items():
        if isinstance(value, dict) and isinstance(merged.get(key), dict):
            merged[key] = merge_dicts(merged[key], value)
        else:
            merged[key] = value
    return merged


@app.get("/api/arena/specifications")
async def get_specifications(
    x_authenticated_client: str | None = Header(default=None),
):
    require_internal_identity(x_authenticated_client)
    return {
        "method": "GET",
        "specifications": [
            {
                "name": name,
                "openapi": spec.get("openapi"),
                "operation_count": len(operations(spec)),
            }
            for name, spec in SPECS.items()
        ],
        "test_cases": generate_crud_test_cases("GET"),
    }


@app.post("/api/arena/specifications", status_code=201)
async def create_specification(
    body: SpecUpload,
    x_authenticated_client: str | None = Header(default=None),
):
    require_internal_identity(x_authenticated_client)
    if body.name in SPECS:
        raise HTTPException(409, "Specification name already exists")

    spec = parse_spec(body.content)
    SPECS[body.name] = spec
    return {
        "method": "POST",
        "name": body.name,
        "openapi": spec.get("openapi"),
        "operation_count": len(operations(spec)),
        "operations": operations(spec),
        "test_cases": generate_crud_test_cases("POST"),
    }


def safe_public_url(url: str) -> str:
    parsed = urlparse(url)

    if (
        parsed.scheme != "https"
        or not parsed.hostname
        or parsed.username
        or parsed.password
    ):
        raise HTTPException(400, "Only public HTTPS target URLs are allowed")

    if parsed.port not in (None, 443):
        raise HTTPException(400, "Non-standard target ports are blocked")

    host = parsed.hostname.rstrip(".").lower()

    if (
        host in {"localhost", "localhost.localdomain"}
        or host.endswith(".localhost")
        or host.endswith(".local")
    ):
        raise HTTPException(400, "Local and internal hostnames are blocked")

    try:
        records = socket.getaddrinfo(host, 443, type=socket.SOCK_STREAM)
    except socket.gaierror:
        raise HTTPException(400, "Target DNS resolution failed")

    if not records:
        raise HTTPException(400, "Target has no DNS records")

    for record in records:
        ip = ipaddress.ip_address(record[4][0])
        if ip.version != 4 or not ip.is_global:
            raise HTTPException(400, "Private, internal or unsupported target IP blocked")

    return url.rstrip("/")


@app.put("/api/arena/specifications/{name}")
async def replace_specification(
    name: str,
    body: SpecDocument,
    x_authenticated_client: str | None = Header(default=None),
):
    require_internal_identity(x_authenticated_client)

    if name not in SPECS:
        raise HTTPException(404, "Specification not found")

    spec = parse_spec(body.content)
    SPECS[name] = spec

    return {
        "method": "PUT",
        "name": name,
        "openapi": spec.get("openapi"),
        "operation_count": len(operations(spec)),
        "operations": operations(spec),
        "test_cases": generate_crud_test_cases("PUT"),
    }

@app.patch("/api/arena/specifications/{name}")
async def patch_specification(
    name: str,
    body: SpecDocument,
    x_authenticated_client: str | None = Header(default=None),
):
    require_internal_identity(x_authenticated_client)
    if name not in SPECS:
        raise HTTPException(404, "Specification not found")

    patch = parse_spec(body.content)
    updated = merge_dicts(SPECS[name], patch)
    SPECS[name] = updated
    return {
        "method": "PATCH",
        "name": name,
        "openapi": updated.get("openapi"),
        "operation_count": len(operations(updated)),
        "operations": operations(updated),
        "test_cases": generate_crud_test_cases("PATCH"),
    }


@app.delete("/api/arena/specifications/{name}")
async def delete_specification(
    name: str,
    x_authenticated_client: str | None = Header(default=None),
):
    require_internal_identity(x_authenticated_client)
    if name not in SPECS:
        raise HTTPException(404, "Specification not found")

    del SPECS[name]
    return {
        "method": "DELETE",
        "status": "deleted",
        "name": name,
        "test_cases": generate_crud_test_cases("DELETE"),
    }


@app.post("/api/arena/runner/execute")
async def execute_runner(
    body: RunnerExecuteRequest,
    x_authenticated_client: str | None = Header(default=None),
):
    require_internal_identity(x_authenticated_client)

    if body.ownership_confirmed is not True:
        raise HTTPException(400, "Confirm ownership or authorization before testing this target")
    if not RUNNER_INTERNAL_TOKEN:
        raise HTTPException(503, "Runner internal authentication is not configured")

    target_url = safe_public_url(body.target_url)
    payload = {
        "suite_name": body.suite_name,
        "target_url": target_url,
        "ownership_confirmed": True,
        "test_cases": [
            item.model_dump(exclude_none=True)
            for item in sorted(body.test_cases, key=lambda test: test.risk_weight, reverse=True)
        ],
    }

    try:
        async with httpx.AsyncClient(timeout=120.0) as client:
            response = await client.post(
                f"{RUNNER_URL}/runner/execute",
                json=payload,
                headers={"X-Runner-Internal-Token": RUNNER_INTERNAL_TOKEN},
            )
            response.raise_for_status()
        return {
            "source": "arena-api",
            "runner": "playwright",
            "target_url": target_url,
            "execution": response.json(),
        }
    except httpx.TimeoutException:
        raise HTTPException(504, "Runner request timed out")
    except httpx.HTTPStatusError as exc:
        raise HTTPException(502, f"Runner returned HTTP {exc.response.status_code}")
    except httpx.RequestError:
        raise HTTPException(503, "Runner service is unavailable")


LOAD_TEST_LOCK = asyncio.Lock()


@app.post("/api/arena/load/execute")
async def execute_load_test(
    x_authenticated_client: str | None = Header(default=None),
):
    require_internal_identity(x_authenticated_client)

    k6_path = shutil.which("k6") or r"C:\Program Files\k6\k6.exe"

    if not Path(k6_path).is_file():
        raise HTTPException(503, "k6 executable not found")

    if not LOAD_TEST_SCRIPT.is_file():
        raise HTTPException(404, "Load test script not found")

    if LOAD_TEST_LOCK.locked():
        raise HTTPException(409, "Another load test is already running")

    async with LOAD_TEST_LOCK:
        LOAD_REPORT_DIR.mkdir(parents=True, exist_ok=True)
        report_file = LOAD_REPORT_DIR / "arena-load-api-summary.json"

        if report_file.exists():
            report_file.unlink()

        try:
            process = await asyncio.create_subprocess_exec(
                k6_path,
                "run",
                f"--summary-export={report_file}",
                str(LOAD_TEST_SCRIPT),
                cwd=str(PROJECT_ROOT),
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.STDOUT,
            )

            try:
                stdout, _ = await asyncio.wait_for(
                    process.communicate(),
                    timeout=LOAD_TEST_TIMEOUT,
                )
            except asyncio.TimeoutError:
                process.kill()
                await process.communicate()
                raise HTTPException(504, "Load test execution timed out")

            output = stdout.decode("utf-8", errors="replace")

            if process.returncode != 0:
                raise HTTPException(
                    502,
                    f"k6 execution failed: {output[-1500:]}"
                )

            if not report_file.is_file():
                raise HTTPException(502, "k6 summary report was not generated")

            try:
                report = json.loads(report_file.read_text(encoding="utf-8"))
            except (json.JSONDecodeError, OSError):
                raise HTTPException(502, "Invalid k6 summary report")

            metrics = report.get("metrics", {})
            duration = metrics.get("http_req_duration", {})
            requests = metrics.get("http_reqs", {})
            failures = metrics.get("http_req_failed", {})
            checks = metrics.get("checks", {})

            return {
                "source": "arena-api",
                "service": "k6",
                "status": "completed",
                "summary": {
                    "total_requests": requests.get("count", 0),
                    "requests_per_second": requests.get("rate", 0),
                    "avg_response_ms": duration.get("avg", 0),
                    "p95_response_ms": duration.get("p(95)", 0),
                    "failed_request_rate": failures.get("value", 0),
                    "checks_passed": checks.get("passes", 0),
                    "checks_failed": checks.get("fails", 0),
                },
                "report_file": "load-tests/reports/arena-load-api-summary.json",
                "output": output[-2000:],
            }

        except HTTPException:
            raise
        except OSError:
            raise HTTPException(503, "Unable to start k6 process")




@app.post("/api/arena/legion-score/calculate")
async def calculate_requirement_legion_score(
    body: LegionScoreRequest,
    x_authenticated_client: str | None = Header(default=None),
):
    require_internal_identity(x_authenticated_client)

    try:
        if (body.covered_tests is None) != (body.total_tests is None):
            raise ValueError(
                "covered_tests and total_tests must both be provided"
            )

        coverage = (
            coverage_score(body.covered_tests, body.total_tests)
            if body.covered_tests is not None
            else None
        )

        test_results = [
            {"status": item.status, "risk_weight": item.risk_weight}
            for item in body.test_results
        ]

        components = {
            "coverage": coverage,
            "risk_adjusted_pass_rate": risk_adjusted_pass_rate(test_results),
            "performance": performance_score(
                body.p95_ms, body.threshold_ms
            ),
            "data_safety": data_safety_score(
                body.leaked_pii_count, body.pii_scan_completed
            ),
        }

        result = calculate_legion_score(
            components,
            body.weights,
        )

        saved_record = save_score(body.requirement_id, result)

        return {
            "source": "arena-api",
            "requirement_id": body.requirement_id,
            "legion_score": result,
            "history_record_id": saved_record["record_id"],
            "recorded_at": saved_record["created_at"],
        }

    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc))

# WolfGladius Monitoring Integration
from app.monitoring_service import router as monitoring_router, wolf_wall_router
from app.monitoring_service import monitoring_middleware

app.include_router(monitoring_router)
app.include_router(wolf_wall_router)
app.middleware("http")(monitoring_middleware)
