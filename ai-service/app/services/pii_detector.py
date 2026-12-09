"""Module 4a: detect name / email / phone columns in a parsed SQL dump (column-name hints + value patterns)."""
from __future__ import annotations

import re

from app.services.privacy_guard import looks_like_email, looks_like_phone
from app.services.sql_dump import SQLDump

EMAIL_COL = re.compile(r"e[-_]?mail")
PHONE_COL = re.compile(r"phone|mobile|msisdn|(^|_)cell(_?no|_?number|ular)?($|_)|(^|_)tel(ephone)?($|_)|contact_?(no|num|number)($|_)")
NAME_COL = re.compile(
    r"^(full_?name|first_?name|last_?name|middle_?name|sur_?name|given_?name|family_?name|f_?name|l_?name|"
    r"customer_?name|user_?name|display_?name|person_?name|client_?name|contact_?name|employee_?name|"
    r"student_?name|patient_?name|member_?name|cardholder_?name)$")
GENERIC_NAME = re.compile(r"^name$")
PERSON_TABLE = re.compile(r"user|customer|client|person|people|employee|student|patient|member|contact|account|profile|staff|teacher|author|guest|subscriber")
MIN_VALUE_RATIO = 0.6


def _ratio(series, fn) -> tuple[float, int]:
    vals = [str(v) for v in series if v is not None and str(v).strip() != ""]
    if not vals:
        return 0.0, 0
    return sum(1 for v in vals if fn(v)) / len(vals), len(vals)


def detect_pii(dump: SQLDump, min_confidence: float = 0.5) -> list[dict]:
    findings = []
    for tkey, table in dump.tables.items():
        df = dump.dataframe(tkey)
        if df.empty:
            continue
        col_types = {c: ("email" if EMAIL_COL.search(c.lower()) else "phone" if PHONE_COL.search(c.lower())
                         else "name" if NAME_COL.match(c.lower()) else "generic_name" if GENERIC_NAME.match(c.lower())
                         else None) for c in df.columns}
        has_other_pii = any(t in ("email", "phone") for t in col_types.values())
        for col in df.columns:
            hint = col_types[col]
            e_ratio, n = _ratio(df[col], looks_like_email)
            p_ratio, _ = _ratio(df[col], looks_like_phone)
            ptype = conf = method = ratio = None
            if hint == "email" or (hint is None and e_ratio >= MIN_VALUE_RATIO):
                ptype, ratio = "email", e_ratio
            elif hint == "phone" or (hint is None and p_ratio >= MIN_VALUE_RATIO):
                ptype, ratio = "phone", p_ratio
            elif hint in ("name", "generic_name"):
                ptype, ratio = "name", None
            if ptype is None or n == 0:
                continue
            if ptype == "name":
                if hint == "name":
                    conf, method = 0.8, "column_name"
                else:
                    ok = bool(PERSON_TABLE.search(tkey)) or has_other_pii
                    conf, method = (0.75 if ok else 0.4), "column_name"
            else:
                by_name = hint == ptype
                if by_name and ratio >= MIN_VALUE_RATIO:
                    conf, method = round(min(0.99, 0.9 + 0.09 * ratio), 2), "column_name+values"
                elif by_name:
                    conf, method = 0.65, "column_name"
                else:
                    conf, method = round(0.6 + 0.35 * ratio, 2), "values"
            if conf >= min_confidence:
                findings.append({"table": table.name, "column": col, "pii_type": ptype, "confidence": conf,
                                 "method": method, "value_match_ratio": None if ratio is None else round(ratio, 3),
                                 "non_null_rows": n})
    return sorted(findings, key=lambda f: (f["table"], f["column"]))
