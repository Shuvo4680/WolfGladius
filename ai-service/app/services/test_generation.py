"""Module 1+2: LLM test-case generation with validation, de-duplication and circuit-breaker fallback."""
from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from typing import Optional

from app.errors import CircuitOpenError, InputValidationError, LLMError, PIIBlockedError
from app.services.circuit_breaker import CircuitBreaker
from app.services.llm_client import LLMClient

VALID_TYPES = ("positive", "negative", "boundary")
VALID_PRIORITIES = ("high", "medium", "low")
MAX_REQ_CHARS = 2000
MAX_REQUIREMENTS = 100


@dataclass
class Requirement:
    id: str
    text: str


# ----------------------------------------------------------------- SRS parsing
_ID_LINE = re.compile(r"^\s*(?:[-*\u2022]\s*)?((?:NFR|FR|REQ|SR|R)[-_ ]?\d+)\s*[:.\-)\]]?\s*(.+\S)\s*$", re.I)
_NUM_LINE = re.compile(r"^\s*(\d+(?:\.\d+)*)[.)]\s+(.+\S)\s*$")
_MODAL = re.compile(r"\b(shall|must|should|will be able to)\b", re.I)


def extract_requirements(srs_text: str) -> list[Requirement]:
    """Very simple SRS parser: ID-prefixed lines (FR1, REQ-2...), numbered lines, else lines with 'shall/must'."""
    if not isinstance(srs_text, str) or not srs_text.strip():
        raise InputValidationError("srs_text is empty")
    reqs: list[Requirement] = []
    seen: set[str] = set()
    for line in srs_text.splitlines():
        m = _ID_LINE.match(line)
        rid = text = None
        if m:
            rid, text = re.sub(r"[\s_]", "-", m.group(1).upper()), m.group(2)
        else:
            m = _NUM_LINE.match(line)
            if m and _MODAL.search(m.group(2)):
                rid, text = f"REQ-{m.group(1)}", m.group(2)
            elif _MODAL.search(line) and len(line.strip()) > 15:
                rid, text = None, line.strip(" -*\u2022\t")
        if text:
            if rid is None or rid in seen:
                rid = f"REQ-{len(reqs) + 1:03d}"
            seen.add(rid)
            reqs.append(Requirement(rid, text.strip()))
    if not reqs:
        raise InputValidationError("No requirements could be extracted from srs_text")
    return reqs[:MAX_REQUIREMENTS]


def validate_requirements(items) -> list[Requirement]:
    if not isinstance(items, list) or not items:
        raise InputValidationError("requirements must be a non-empty list")
    if len(items) > MAX_REQUIREMENTS:
        raise InputValidationError(f"At most {MAX_REQUIREMENTS} requirements per request")
    out, ids = [], set()
    for it in items:
        rid = str(getattr(it, "id", None) or (it.get("id") if isinstance(it, dict) else "")).strip()
        txt = str(getattr(it, "text", None) or (it.get("text") if isinstance(it, dict) else "")).strip()
        if not rid or not txt:
            raise InputValidationError("Every requirement needs a non-empty id and text")
        if len(txt) > MAX_REQ_CHARS:
            raise InputValidationError(f"Requirement {rid} is longer than {MAX_REQ_CHARS} characters")
        if rid in ids:
            raise InputValidationError(f"Duplicate requirement id: {rid}")
        ids.add(rid)
        out.append(Requirement(rid, txt))
    return out


# ------------------------------------------------------------- prompt / parse
SYSTEM_PROMPT = (
    "You are a senior QA engineer. Given ONE software requirement, write test cases. "
    "Return ONLY a JSON array (no markdown). Each item: "
    '{"title": str, "type": "positive"|"negative"|"boundary", "steps": [str, ...], '
    '"expected_result": str, "priority": "high"|"medium"|"low"}. '
    "Include at least one positive, one negative and one boundary test. Do not invent personal data."
)


def build_prompt(req: Requirement) -> str:
    return f"Requirement {req.id}: {req.text}"


def parse_llm_output(raw: str) -> list:
    text = (raw or "").strip()
    text = re.sub(r"^```(?:json)?\s*|\s*```$", "", text, flags=re.I).strip()
    try:
        data = json.loads(text)
    except json.JSONDecodeError:
        m = re.search(r"\[.*\]", text, re.S)  # tolerate prose around the array
        if not m:
            raise LLMError("LLM output is not valid JSON")
        try:
            data = json.loads(m.group())
        except json.JSONDecodeError as exc:
            raise LLMError("LLM output is not valid JSON") from exc
    if isinstance(data, dict):
        data = data.get("test_cases") or data.get("tests") or []
    if not isinstance(data, list):
        raise LLMError("LLM JSON is not a list of test cases")
    return data


def validate_case(raw) -> Optional[dict]:
    """Return a clean case dict or None when the item is empty/invalid."""
    if not isinstance(raw, dict):
        return None
    title = str(raw.get("title") or "").strip()
    expected = str(raw.get("expected_result") or raw.get("expected") or "").strip()
    steps = raw.get("steps")
    if isinstance(steps, str):
        steps = [s.strip() for s in re.split(r"\n|;", steps) if s.strip()]
    if not isinstance(steps, list):
        return None
    steps = [str(s).strip() for s in steps if str(s).strip()]
    ctype = str(raw.get("type") or "").strip().lower()
    if not title or not steps or not expected or ctype not in VALID_TYPES:
        return None
    prio = str(raw.get("priority") or "medium").strip().lower()
    return {"title": title[:200], "type": ctype, "steps": [s[:500] for s in steps[:15]],
            "expected_result": expected[:500], "priority": prio if prio in VALID_PRIORITIES else "medium"}


def _norm(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", s.lower()).strip()


def dedupe(cases: list[dict]) -> list[dict]:
    seen, out = set(), []
    for c in cases:
        key = (_norm(c["title"]), _norm(" ".join(c["steps"])))
        key_title = _norm(c["title"])
        if key in seen or key_title in seen:
            continue
        seen.add(key)
        seen.add(key_title)
        out.append(c)
    return out


# -------------------------------------------------------------- template fallback
def _short(text: str, n: int = 70) -> str:
    t = text.strip().rstrip(".")
    return t if len(t) <= n else t[: n - 1].rstrip() + "…"


def template_cases(req: Requirement, only_types=VALID_TYPES) -> list[dict]:
    short = _short(req.text)
    cases = {
        "positive": {
            "title": f"Verify requirement works with valid input: {short}", "type": "positive", "priority": "high",
            "steps": ["Prepare valid input data that satisfies the requirement",
                      f"Perform the action described by the requirement: {short}", "Observe the system response"],
            "expected_result": f"The system behaves as specified: {short}"},
        "negative": {
            "title": f"Verify invalid or missing input is rejected: {short}", "type": "negative", "priority": "high",
            "steps": ["Prepare invalid input (empty, wrong format or unauthorised user)",
                      f"Attempt the action described by the requirement: {short}", "Observe the system response"],
            "expected_result": "The system rejects the request with a clear error message and changes no data"},
    }
    nums = [int(n) for n in re.findall(r"\b\d{1,6}\b", req.text)[:1]]
    if nums:
        n = nums[0]
        steps = [f"Run the scenario with the limit value {n - 1 if n > 0 else 0}",
                 f"Run the scenario with exactly {n}", f"Run the scenario with {n + 1}"]
        exp = f"Values on the allowed side of the limit ({n}) are accepted; values beyond it are rejected"
    else:
        steps = ["Run the scenario with the minimum allowed value (e.g. 1 character / empty list)",
                 "Run the scenario with the maximum allowed value", "Run the scenario just beyond the maximum"]
        exp = "Minimum and maximum allowed values are accepted; values beyond the limits are rejected"
    cases["boundary"] = {"title": f"Verify boundary values: {short}", "type": "boundary", "priority": "medium",
                         "steps": steps, "expected_result": exp}
    return [cases[t] for t in only_types if t in cases]


# --------------------------------------------------------------------- orchestration
@dataclass
class GenerationResult:
    test_cases: list = field(default_factory=list)
    per_requirement: list = field(default_factory=list)
    breaker: dict = field(default_factory=dict)
    warnings: list = field(default_factory=list)

    def to_dict(self) -> dict:
        return {"test_cases": self.test_cases, "per_requirement": self.per_requirement,
                "circuit_breaker": self.breaker, "warnings": self.warnings,
                "total": len(self.test_cases)}


def _finalise(req: Requirement, case: dict, source: str, idx: int) -> dict:
    return {"requirement_id": req.id, "temp_id": f"{req.id}-TC{idx:02d}", **case,
            "source": source, "status": "pending_approval"}


def generate_for_requirements(requirements: list[Requirement], llm: Optional[LLMClient],
                              breaker: CircuitBreaker, max_retries: int = 1,
                              ensure_type_coverage: bool = True) -> GenerationResult:
    result = GenerationResult()
    for req in requirements:
        cases, source, note = [], "llm", None
        if llm is None:
            source, note = "template", "LLM disabled by request"
        elif not llm.is_configured():
            source, note = "template", "LLM not configured"
        else:
            def _attempt(r=req):
                raw = llm.complete(SYSTEM_PROMPT, build_prompt(r))
                valid = [c for c in (validate_case(x) for x in parse_llm_output(raw)) if c]
                if not valid:
                    raise LLMError("LLM returned no valid test cases")
                return dedupe(valid)

            for attempt in range(max_retries + 1):
                try:
                    cases = breaker.call(_attempt, ignore=(PIIBlockedError,))
                    break
                except CircuitOpenError:
                    note = "circuit breaker open"
                    break
                except PIIBlockedError:
                    note = "request blocked by PII guard"
                    break
                except Exception as exc:  # LLMError or anything unexpected; already counted by the breaker
                    note = f"LLM failure: {exc if isinstance(exc, LLMError) else type(exc).__name__}"
            if not cases:
                source = "template"
        if source == "template" and not cases:
            cases = template_cases(req)
        elif ensure_type_coverage:
            missing = [t for t in VALID_TYPES if t not in {c["type"] for c in cases}]
            if missing:
                extra = template_cases(req, only_types=missing)
                result.warnings.append(f"{req.id}: added template cases for missing types {missing}")
                cases = cases + [dict(c, _template=True) for c in extra]
        for i, c in enumerate(cases, 1):
            is_tpl = c.pop("_template", False)
            result.test_cases.append(_finalise(req, c, "template" if (source == "template" or is_tpl) else "llm", i))
        result.per_requirement.append({"requirement_id": req.id, "source": source, "cases": len(cases),
                                       "fallback_reason": note if source == "template" else None})
    result.breaker = breaker.status()
    return result
