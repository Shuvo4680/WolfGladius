from typing import Any


DEFAULT_WEIGHTS = {
    "coverage": 30,
    "risk_adjusted_pass_rate": 30,
    "performance": 25,
    "data_safety": 15,
}


def _validate_count(value: int, name: str) -> None:
    if isinstance(value, bool) or not isinstance(value, int) or value < 0:
        raise ValueError(f"{name} must be a non-negative integer")


def coverage_score(covered: int, total: int) -> float | None:
    _validate_count(covered, "covered")
    _validate_count(total, "total")

    if covered > total:
        raise ValueError("covered cannot exceed total")

    if total == 0:
        return None

    return round((covered / total) * 100, 2)


def risk_adjusted_pass_rate(results: list[dict[str, Any]]) -> float | None:
    total_risk = 0.0
    passed_risk = 0.0

    for result in results:
        status = result.get("status")
        risk = result.get("risk_weight", 1)

        if isinstance(risk, bool) or not isinstance(risk, (int, float)):
            raise ValueError("risk_weight must be numeric")

        if risk <= 0:
            raise ValueError("risk_weight must be greater than zero")

        if status not in {"passed", "failed", "skipped"}:
            raise ValueError("status must be passed, failed, or skipped")

        if status == "skipped":
            continue

        total_risk += risk

        if status == "passed":
            passed_risk += risk

    if total_risk == 0:
        return None

    return round((passed_risk / total_risk) * 100, 2)


def performance_score(
    p95_ms: float | None,
    threshold_ms: float | None,
) -> float | None:
    if p95_ms is None or threshold_ms is None:
        return None

    if p95_ms < 0 or threshold_ms <= 0:
        raise ValueError("Invalid performance measurements")

    if p95_ms == 0:
        return 100.0

    return round(min(100, (threshold_ms / p95_ms) * 100), 2)


def data_safety_score(
    leaked_pii_count: int | None,
    scan_completed: bool,
) -> float | None:
    if not scan_completed or leaked_pii_count is None:
        return None

    _validate_count(leaked_pii_count, "leaked_pii_count")

    return 100.0 if leaked_pii_count == 0 else 0.0


def calculate_legion_score(
    components: dict[str, float | None],
    weights: dict[str, float] | None = None,
) -> dict[str, Any]:
    selected_weights = dict(weights or DEFAULT_WEIGHTS)

    if set(selected_weights) != set(DEFAULT_WEIGHTS):
        raise ValueError("Exactly four component weights are required")

    for name, weight in selected_weights.items():
        if isinstance(weight, bool) or not isinstance(weight, (int, float)):
            raise ValueError(f"{name} weight must be numeric")
        if weight < 0:
            raise ValueError(f"{name} weight cannot be negative")

    if round(sum(selected_weights.values()), 8) != 100:
        raise ValueError("Component weights must total 100")

    if set(components) != set(DEFAULT_WEIGHTS):
        raise ValueError("Exactly four component scores are required")

    available = {}
    missing = []

    for name in DEFAULT_WEIGHTS:
        score = components[name]

        if score is None:
            missing.append(name)
            continue

        if isinstance(score, bool) or not isinstance(score, (int, float)):
            raise ValueError(f"{name} score must be numeric or None")

        if not 0 <= score <= 100:
            raise ValueError(f"{name} score must be between 0 and 100")

        available[name] = float(score)

    available_weight = sum(selected_weights[name] for name in available)

    if available_weight == 0:
        overall_score = None
    else:
        weighted_total = sum(
            available[name] * selected_weights[name]
            for name in available
        )
        overall_score = round(weighted_total / available_weight, 2)

    return {
        "overall_score": overall_score,
        "score_status": (
            "no_data" if overall_score is None
            else "complete" if not missing
            else "partial"
        ),
        "score_completeness": round(available_weight, 2),
        "components": {
            name: {
                "score": components[name],
                "weight": selected_weights[name],
                "status": "missing" if components[name] is None else "available",
            }
            for name in DEFAULT_WEIGHTS
        },
        "missing_components": missing,
    }
