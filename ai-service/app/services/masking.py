"""Module 4b: deterministic PII masking with foreign-key preservation and all-or-nothing semantics.

Deterministic = the same original value always becomes the same pseudonym (HMAC-SHA256 with PII_MASK_SECRET),
so values that were equal (and therefore joinable / FK-matched) remain equal after masking.
The work happens on an in-memory copy; if anything fails or integrity checks do not pass the copy is discarded
(equivalent to a rollback) and the original dump is returned untouched. NOTE: this does not execute against a
live MySQL server.
"""
from __future__ import annotations

import hashlib
import hmac
import re
from dataclasses import dataclass, field

from app.errors import MaskingError
from app.services.privacy_guard import EMAIL_RE, find_phones
from app.services.sql_dump import Raw, SQLDump

MASKED_EMAIL_RE = re.compile(r"^user_[0-9a-f]{12}@example\.com$")
MASKED_NAME_RE = re.compile(r"^Person_[0-9a-f]{10}$")
MASKED_PHONE_RE = re.compile(r"^MASKED-[0-9a-f]{8}$")
MIN_SECRET_LEN = 16


def _h(secret: str, kind: str, norm: str) -> str:
    return hmac.new(secret.encode(), f"{kind}\0{norm}".encode(), hashlib.sha256).hexdigest()


def pseudonym(kind: str, value, secret: str) -> str:
    if kind == "email":
        return f"user_{_h(secret, 'email', str(value).strip().lower())[:12]}@example.com"
    if kind == "phone":
        digits = re.sub(r"\D", "", str(value))
        return f"MASKED-{_h(secret, 'phone', digits)[:8]}"
    return f"Person_{_h(secret, 'name', str(value).strip().lower())[:10]}"


def _numeric_phone(value, secret: str) -> int:
    return int(_h(secret, "phone", re.sub(r"\D", "", str(value)))[:7], 16) % 10**8  # <=8 digits: not phone-like


def is_masked_token(value: str) -> bool:
    v = str(value)
    return bool(MASKED_EMAIL_RE.match(v) or MASKED_NAME_RE.match(v) or MASKED_PHONE_RE.match(v))


def _mask_embedded(text: str, secret: str) -> tuple[str, int]:
    """Mask emails/phones that appear inside free-text cells."""
    n = 0

    def _email(m):
        nonlocal n
        if MASKED_EMAIL_RE.match(m.group()):
            return m.group()
        n += 1
        return pseudonym("email", m.group(), secret)

    text = EMAIL_RE.sub(_email, text)
    for m in reversed(find_phones(text)):
        n += 1
        text = text[: m.start()] + pseudonym("phone", m.group(), secret) + text[m.end():]
    return text, n


@dataclass
class MaskResult:
    dump: SQLDump
    stats: dict = field(default_factory=dict)       # table -> column -> cells masked
    embedded_masked: int = 0
    fk_checks: list = field(default_factory=list)
    propagated_columns: list = field(default_factory=list)
    original_values: set = field(default_factory=set)  # kept in memory only, never returned by the API


def _fk_snapshot(dump: SQLDump) -> dict:
    """For every FK: per child row, does it match a parent row? (None child values are 'no reference')."""
    snap = {}
    for tkey, t in dump.tables.items():
        for fk in t.foreign_keys:
            pkey = fk.ref_table.lower()
            if pkey not in dump.tables:
                continue
            parent = dump.dataframe(pkey)
            child = dump.dataframe(tkey)
            pcols = [next((c for c in parent.columns if c.lower() == rc.lower()), None) for rc in fk.ref_columns]
            ccols = [next((c for c in child.columns if c.lower() == cc.lower()), None) for cc in fk.columns]
            if None in pcols or None in ccols:
                continue
            keys = {tuple(r) for r in parent[pcols].itertuples(index=False, name=None)}
            snap[(t.name, tuple(fk.columns), fk.ref_table)] = [
                (None if any(v is None for v in r) else (tuple(r) in keys))
                for r in child[ccols].itertuples(index=False, name=None)]
    return snap


def mask_dump(dump: SQLDump, findings: list, secret: str, mask_embedded: bool = True) -> MaskResult:
    if not secret or len(secret) < MIN_SECRET_LEN:
        raise MaskingError(f"PII_MASK_SECRET must be set and at least {MIN_SECRET_LEN} characters")
    try:
        work = dump.deepcopy()
        targets: dict = {}  # (table_lower, col_lower) -> pii_type
        for f in findings:
            targets[(f["table"].lower(), f["column"].lower())] = f["pii_type"]
        # propagate through foreign keys (both directions) until stable, so relationships stay consistent
        propagated, changed = [], True
        while changed:
            changed = False
            for tkey, t in work.tables.items():
                for fk in t.foreign_keys:
                    for cc, rc in zip(fk.columns, fk.ref_columns):
                        a, b = (tkey, cc.lower()), (fk.ref_table.lower(), rc.lower())
                        if a in targets and b not in targets:
                            targets[b] = targets[a]; propagated.append(f"{fk.ref_table}.{rc}"); changed = True
                        elif b in targets and a not in targets:
                            targets[a] = targets[b]; propagated.append(f"{t.name}.{cc}"); changed = True

        before_fk = _fk_snapshot(work)
        before_distinct = {}
        res = MaskResult(dump=work, propagated_columns=sorted(set(propagated)))
        for ins in work.inserts():
            tkey = ins.table.lower()
            idx = {c.lower(): i for i, c in enumerate(ins.columns)}
            tcols = {i: targets[(tkey, c)] for c, i in idx.items() if (tkey, c) in targets}
            for ci, kind in tcols.items():
                before_distinct.setdefault((tkey, ins.columns[ci].lower()), set()).update(
                    r[ci] for r in ins.rows if r[ci] not in (None, ""))
            for row in ins.rows:
                for ci in range(len(row)):
                    v = row[ci]
                    if v is None or (isinstance(v, str) and v == ""):
                        continue
                    if ci in tcols:
                        kind = tcols[ci]
                        if isinstance(v, str) and is_masked_token(v):
                            continue  # already masked: keep masking idempotent
                        res.original_values.add(str(v).strip().lower())
                        if isinstance(v, int) and not isinstance(v, bool):
                            row[ci] = _numeric_phone(v, secret) if kind == "phone" else pseudonym(kind, v, secret)
                        elif isinstance(v, Raw):
                            continue
                        else:
                            row[ci] = pseudonym(kind, v, secret)
                        res.stats.setdefault(ins.table, {}).setdefault(ins.columns[ci], 0)
                        res.stats[ins.table][ins.columns[ci]] += 1
                    elif mask_embedded and isinstance(v, str) and not isinstance(v, Raw):
                        new, n = _mask_embedded(v, secret)
                        if n:
                            row[ci] = new
                            res.embedded_masked += n
        # integrity checks -> failure discards everything
        after_fk = _fk_snapshot(work)
        if after_fk != before_fk:
            raise MaskingError("Foreign-key relationships changed after masking")
        res.fk_checks = [{"table": k[0], "columns": list(k[1]), "references": k[2], "rows_checked": len(v),
                          "preserved": True} for k, v in after_fk.items()]
        for (tkey, ckey), before_vals in before_distinct.items():
            after_vals = set()
            for ins in work.inserts(tkey):
                idx = {c.lower(): i for i, c in enumerate(ins.columns)}
                if ckey in idx:
                    after_vals.update(r[idx[ckey]] for r in ins.rows if r[idx[ckey]] not in (None, ""))
            if len(after_vals) != len(before_vals):
                raise MaskingError(f"Masking collision in {tkey}.{ckey}; distinct values changed")
        return res
    except MaskingError:
        raise
    except Exception as exc:  # any unexpected failure => nothing is returned (rollback)
        raise MaskingError(f"Masking failed and was rolled back: {type(exc).__name__}: {exc}") from exc
