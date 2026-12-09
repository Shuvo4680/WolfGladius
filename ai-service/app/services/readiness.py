"""Module 7: AI readiness summary. Rule-based facts first; an LLM may only polish wording (guarded + optional).

The output is advisory. It never makes a release decision: human_review_required is always True.
"""
from __future__ import annotations

from typing import Optional

from app.errors import InputValidationError
from app.services.circuit_breaker import CircuitBreaker
from app.services.llm_client import LLMClient


def _opt_float(d: dict, k: str, lo: float = 0, hi: float = 100):
    v = d.get(k)
    if v is None:
        return None
    try:
        f = float(v)
    except (TypeError, ValueError):
        raise InputValidationError(f"{k} must be a number")
    if not lo <= f <= hi:
        raise InputValidationError(f"{k} must be between {lo} and {hi}")
    return f


def build_summary(data: dict) -> dict:
    cov = _opt_float(data, "coverage_percent")
    api = _opt_float(data, "api_pass_rate_percent")
    legion = _opt_float(data, "legion_score")
    pending = int(data.get("pending_approval_count") or 0)
    uncovered = list(data.get("uncovered_requirement_ids") or [])
    modules = data.get("risk_modules") or []
    pii = data.get("pii") or {}
    load = data.get("load_test_passed")
    risks, suggestions, missing, strengths = [], [], [], []

    def risk(sev, msg, sug=None):
        risks.append({"severity": sev, "message": msg})
        if sug:
            suggestions.append(sug)

    if cov is None:
        missing.append("requirement coverage")
    elif cov < 50:
        risk("critical", f"Requirement coverage is only {cov:.0f}%.", "Generate and approve tests for uncovered requirements before release.")
    elif cov < 80:
        risk("warning", f"Requirement coverage is {cov:.0f}% (target 80%+).", "Close the remaining coverage gaps, starting with high-risk modules.")
    else:
        strengths.append(f"Requirement coverage is {cov:.0f}%.")
    if uncovered:
        shown = ", ".join(map(str, uncovered[:8])) + (" …" if len(uncovered) > 8 else "")
        risk("warning", f"{len(uncovered)} requirement(s) have no linked test: {shown}.", "Add or link test cases for each uncovered requirement.")
    if pending > 0:
        risk("warning", f"{pending} AI-generated test case(s) are still pending human approval.", "Review and approve or reject pending test cases; unapproved AI output must not count as evidence.")
    high = [m for m in modules if str(m.get("risk_level", "")).lower() == "high" or float(m.get("risk_score", 0) or 0) >= 66]
    if modules:
        if high:
            names = ", ".join(str(m.get("module")) for m in high[:5])
            risk("warning", f"High change-risk modules: {names}.", "Run tests for these modules first and add regression tests.")
        else:
            strengths.append("No module is in the high change-risk band.")
    else:
        missing.append("module risk scores")
    if not pii:
        missing.append("PII leak scan")
    else:
        if pii.get("leak_scan_passed") is False:
            risk("critical", f"Post-masking leak scan found {int(pii.get('leaks_count') or 0)} remaining PII item(s).", "Do not use the dataset until the leak scan reports 0 findings.")
        elif pii.get("leak_scan_passed") is True:
            strengths.append("Masked dataset passed the PII leak scan.")
        else:
            missing.append("PII leak scan result")
    if api is None:
        missing.append("API test results")
    elif api < 70:
        risk("critical", f"API test pass rate is {api:.0f}%.", "Investigate failing API tests before release.")
    elif api < 90:
        risk("warning", f"API test pass rate is {api:.0f}% (target 90%+).", "Fix or triage failing API tests.")
    else:
        strengths.append(f"API test pass rate is {api:.0f}%.")
    if load is None:
        missing.append("load test result")
    elif load is False:
        risk("critical", "The load test did not meet its thresholds.", "Profile slow endpoints and re-run the load test.")
    else:
        strengths.append("Load test met its thresholds.")
    if legion is None:
        missing.append("Legion Score")

    severities = {r["severity"] for r in risks}
    if cov is None and not modules and not pii and api is None and load is None:
        status = "insufficient_data"
    elif "critical" in severities:
        status = "not_ready"
    elif "warning" in severities or len(missing) >= 3:
        status = "ready_with_risks"
    else:
        status = "ready_for_review"
    label = {"insufficient_data": "Insufficient data", "not_ready": "Not ready", "ready_with_risks": "Ready with risks",
             "ready_for_review": "Ready for human review"}[status]
    parts = [f"{data.get('project_name') or 'The project'}: {label.lower()}."]
    if risks:
        parts.append(f"{len(risks)} issue(s) found, {sum(r['severity'] == 'critical' for r in risks)} critical.")
    if strengths:
        parts.append(" ".join(strengths[:3]))
    if missing:
        parts.append("Not provided (shown explicitly, not hidden): " + ", ".join(missing) + ".")
    parts.append("This summary is advisory; a human must make the release decision.")
    if not suggestions:
        suggestions.append("Keep monitoring risk and coverage as requirements change.")
    return {"status": status, "status_label": label, "summary": " ".join(parts), "risks": risks,
            "suggestions": suggestions, "strengths": strengths, "missing_components": missing,
            "human_review_required": True, "narrative_source": "rules"}


POLISH_SYSTEM = ("Rewrite the QA readiness facts as a short, plain-language paragraph for a project manager. "
                 "Use ONLY the facts given. Do not add numbers, do not make a release decision.")


def build_summary_with_llm(data: dict, llm: Optional[LLMClient], breaker: CircuitBreaker) -> dict:
    result = build_summary(data)
    if llm is None or not llm.is_configured():
        return result
    facts = result["summary"] + " Risks: " + "; ".join(r["message"] for r in result["risks"])
    try:
        text = breaker.call(llm.complete, POLISH_SYSTEM, facts)
        result["summary"] = text.strip()
        result["narrative_source"] = "llm"
    except Exception:
        result["narrative_source"] = "rules (LLM unavailable)"
    return result
