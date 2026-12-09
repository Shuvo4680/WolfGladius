from fastapi import APIRouter, Depends

from app.config import get_settings
from app.deps import require_service_token
from app.errors import InputValidationError
from app.schemas import LeakScanRequest, MaskRequest, SQLRequest
from app.services import audit
from app.services.leak_scan import scan_dump
from app.services.masking import mask_dump
from app.services.pii_detector import detect_pii
from app.services.sql_dump import parse_dump

router = APIRouter(prefix="/api/privacy", tags=["privacy"], dependencies=[Depends(require_service_token)])


def _parse(sql: str):
    if len(sql.encode("utf-8")) > get_settings().max_sql_bytes:
        raise InputValidationError("SQL dump is too large")
    return parse_dump(sql)


@router.post("/detect")
def detect(body: SQLRequest):
    dump = _parse(body.sql)
    findings = detect_pii(dump, body.min_confidence)
    return {"findings": findings, "tables": len(dump.tables), "count": len(findings)}


@router.post("/mask")
def mask(body: MaskRequest):
    dump = _parse(body.sql)
    findings = detect_pii(dump, body.min_confidence)
    result = mask_dump(dump, findings, get_settings().pii_mask_secret, body.mask_embedded)
    leak = scan_dump(result.dump, result.original_values, body.min_confidence)  # post-mask scan (module 5)
    audit.log_event("pii_mask", columns=len(findings), embedded=result.embedded_masked, leaks=leak["total_leaks"])
    out = {"findings": findings, "masked_cells": result.stats, "embedded_values_masked": result.embedded_masked,
           "fk_propagated_columns": result.propagated_columns, "fk_checks": result.fk_checks,
           "leak_scan": leak, "committed": leak["passed"]}
    if body.include_masked_sql and leak["passed"]:
        out["masked_sql"] = result.dump.to_sql()
    elif not leak["passed"]:
        out["warning"] = "Leak scan failed; masked SQL withheld."
    return out


@router.post("/leak-scan")
def leak_scan(body: LeakScanRequest):
    return scan_dump(_parse(body.sql), body.known_values, body.min_confidence)
