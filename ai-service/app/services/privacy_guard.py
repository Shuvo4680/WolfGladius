"""PII patterns + the outbound guard that keeps raw PII away from external LLMs/embedding APIs."""
from __future__ import annotations

import re
from typing import Iterable

from app.errors import PIIBlockedError

EMAIL_RE = re.compile(r"[A-Za-z0-9._%+\-]+@[A-Za-z0-9\-]+(?:\.[A-Za-z0-9\-]+)*\.[A-Za-z]{2,}")
# Candidate phone: optional +, digit, then digits/separators, ending in a digit.
_PHONE_CANDIDATE_RE = re.compile(r"(?<![\w.])\+?\d[\d\s().\-]{7,}\d(?![\w])")
# Bangladesh mobile numbers (01XXXXXXXXX, +8801XXXXXXXXX, 8801XXXXXXXXX)
BD_PHONE_RE = re.compile(r"^(?:\+?88)?01[3-9]\d{8}$")

MIN_PHONE_DIGITS = 10
MAX_PHONE_DIGITS = 15


def _digits(s: str) -> int:
    return sum(ch.isdigit() for ch in s)


def find_emails(text: str) -> list[re.Match]:
    return list(EMAIL_RE.finditer(text or ""))


def find_phones(text: str) -> list[re.Match]:
    """Phone-like numbers with 10-15 digits (so dates like 2026-12-06 and short IDs are ignored)."""
    out = []
    for m in _PHONE_CANDIDATE_RE.finditer(text or ""):
        if MIN_PHONE_DIGITS <= _digits(m.group()) <= MAX_PHONE_DIGITS:
            out.append(m)
    return out


def looks_like_phone(value: str) -> bool:
    v = (value or "").strip()
    if not v:
        return False
    if BD_PHONE_RE.match(re.sub(r"[\s\-()]", "", v)):
        return True
    return bool(re.fullmatch(r"\+?\d[\d\s().\-]{7,}\d", v)) and MIN_PHONE_DIGITS <= _digits(v) <= MAX_PHONE_DIGITS


def looks_like_email(value: str) -> bool:
    return bool(EMAIL_RE.fullmatch((value or "").strip()))


def redact_text(text: str, extra_terms: Iterable[str] = ()) -> tuple[str, dict]:
    """Replace emails/phones (and any caller-supplied known terms, e.g. detected names) with placeholders."""
    counts = {"email": 0, "phone": 0, "term": 0}
    if not text:
        return text or "", counts

    def _sub(pattern_matches, label, s):
        # replace from the end so offsets stay valid
        for m in reversed(pattern_matches):
            s = s[: m.start()] + f"[{label}]" + s[m.end():]
        return s

    emails = find_emails(text)
    counts["email"] = len(emails)
    text = _sub(emails, "EMAIL", text)
    phones = find_phones(text)
    counts["phone"] = len(phones)
    text = _sub(phones, "PHONE", text)
    for term in extra_terms:
        if term and len(term) >= 3:
            pat = re.compile(re.escape(term), re.IGNORECASE)
            text, n = pat.subn("[NAME]", text)
            counts["term"] += n
    return text, counts


def contains_pii(text: str) -> bool:
    return bool(find_emails(text) or find_phones(text))


def assert_no_pii(text: str) -> None:
    """Last line of defence before any external call."""
    if contains_pii(text):
        raise PIIBlockedError("Outbound payload still contains PII; external call blocked.")


def sanitize_for_external(text: str, extra_terms: Iterable[str] = ()) -> tuple[str, dict]:
    """Redact, then verify. Use this on EVERY string that leaves the service for an external AI API."""
    redacted, counts = redact_text(text, extra_terms)
    assert_no_pii(redacted)
    return redacted, counts
