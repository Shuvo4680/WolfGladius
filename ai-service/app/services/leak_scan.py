"""Module 5: re-scan a (masked) dump and report remaining PII. Reports never contain raw values."""
from __future__ import annotations

import re

from app.services.masking import MASKED_EMAIL_RE, is_masked_token
from app.services.pii_detector import detect_pii
from app.services.privacy_guard import MIN_PHONE_DIGITS, find_emails, find_phones
from app.services.sql_dump import Raw, SQLDump

MAX_REPORTED = 200


def _preview(v) -> str:
    s = str(v)
    return f"{s[:1]}***({len(s)} chars)"


def scan_dump(dump: SQLDump, known_values=None, min_confidence: float = 0.5) -> dict:
    known = sorted({str(k).strip().lower() for k in (known_values or []) if len(str(k).strip()) >= 4})[:1000]
    exact = {str(k).strip().lower() for k in (known_values or []) if str(k).strip()}
    findings = detect_pii(dump, min_confidence)
    typed = {(f["table"].lower(), f["column"].lower()): f["pii_type"] for f in findings}
    leaks, counts, cells = [], {"email": 0, "phone": 0, "name": 0, "known_value": 0}, 0

    def add(table, col, row_i, kind, reason, v):
        counts[kind] += 1
        if len(leaks) < MAX_REPORTED:
            leaks.append({"table": table, "column": col, "row_index": row_i, "pii_type": kind,
                          "reason": reason, "preview": _preview(v)})

    for ins in dump.inserts():
        tkey = ins.table.lower()
        for ri, row in enumerate(ins.rows):
            for ci, v in enumerate(row):
                if v is None or v == "":
                    continue
                cells += 1
                col = ins.columns[ci]
                ctype = typed.get((tkey, col.lower()))
                if isinstance(v, int) and not isinstance(v, bool):
                    if ctype == "phone" and len(str(abs(v))) >= MIN_PHONE_DIGITS:
                        add(ins.table, col, ri, "phone", "numeric value in phone column", v)
                    continue
                if isinstance(v, Raw):
                    continue
                s = str(v)
                if is_masked_token(s):
                    continue
                flagged = False
                for m in find_emails(s):
                    if not MASKED_EMAIL_RE.match(m.group()):
                        add(ins.table, col, ri, "email", "email pattern found", m.group()); flagged = True
                for m in find_phones(s):
                    add(ins.table, col, ri, "phone", "phone pattern found", m.group()); flagged = True
                if not flagged and ctype == "name":
                    add(ins.table, col, ri, "name", "unmasked value in a name column", s); flagged = True
                if not flagged and ctype in ("email", "phone"):
                    add(ins.table, col, ri, ctype, f"unmasked value in a {ctype} column", s); flagged = True
                if not flagged and known:
                    low = s.lower()
                    if low.strip() in exact or (len(low) < 2000 and any(k in low for k in known)):
                        add(ins.table, col, ri, "known_value", "contains a known original PII value", s)
    total = sum(counts.values())
    return {"passed": total == 0, "total_leaks": total, "by_type": counts, "cells_scanned": cells,
            "pii_columns_checked": [f"{f['table']}.{f['column']}" for f in findings],
            "leaks": leaks, "truncated": total > len(leaks),
            "limitations": ["Names inside free-text columns cannot be detected by pattern; "
                            "they are only caught in name-typed columns or via known original values."]}
