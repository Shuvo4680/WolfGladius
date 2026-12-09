"""WolfGladius AI service (Imran's modules). Run: uvicorn app.main:app --port 8001"""
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

from app.errors import (CircuitOpenError, InputValidationError, LLMError, MaskingError, PIIBlockedError, RepoError,
                        SQLParseError, SSRFError)
from app.routers import ai, privacy, risk, security

app = FastAPI(title="WolfGladius AI Service", version="1.0.0",
              description="LLM test generation, embedding matching, PII masking, risk scoring, readiness, SSRF checks")

_STATUS = {InputValidationError: 422, SQLParseError: 422, RepoError: 400, SSRFError: 400, PIIBlockedError: 422,
           MaskingError: 500, LLMError: 502, CircuitOpenError: 503}


def _handler(status: int):
    async def handle(_: Request, exc: Exception):
        return JSONResponse(status_code=status, content={"error": type(exc).__name__, "detail": str(exc)})
    return handle


for _exc, _code in _STATUS.items():
    app.add_exception_handler(_exc, _handler(_code))

for _r in (ai.router, privacy.router, risk.router, security.router):
    app.include_router(_r)


@app.get("/health", tags=["meta"])
def health():
    return {"status": "ok", "service": "wolfgladius-ai"}
