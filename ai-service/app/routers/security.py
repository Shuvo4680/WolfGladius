from fastapi import APIRouter, Depends

from app.deps import require_service_token
from app.errors import InputValidationError, SSRFError
from app.schemas import TraceRequest, URLRequest
from app.services.ssrf import trace_redirects, validate_url

router = APIRouter(prefix="/api/security", tags=["security"], dependencies=[Depends(require_service_token)])


@router.post("/validate-url")
def check_url(body: URLRequest):
    try:
        v = validate_url(body.url)
        return {"allowed": True, "hostname": v.hostname, "port": v.port, "resolved_ips": v.ips}
    except SSRFError as exc:
        return {"allowed": False, "reason": str(exc)}


@router.post("/trace-redirects")
def trace(body: TraceRequest):
    if not body.ownership_confirmed:  # FR24: user must declare ownership/authorisation first
        raise InputValidationError("ownership_confirmed must be true before the target is contacted")
    try:
        return {"allowed": True, **trace_redirects(body.url)}
    except SSRFError as exc:
        return {"allowed": False, "reason": str(exc)}
