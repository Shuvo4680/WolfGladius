from .history import get_history


def historical_comparison(requirement_id):
    records = get_history(requirement_id=requirement_id, limit=100)

    if not records:
        return {
            "requirement_id": requirement_id,
            "status": "no_data",
            "message": "No historical score records found."
        }

    records = list(records)

    scored_records = [
        item for item in records
        if isinstance(
            item.get("legion_score", {}).get("overall_score"),
            (int, float)
        )
    ]

    if not scored_records:
        return {
            "requirement_id": requirement_id,
            "status": "no_scored_data",
            "total_records": len(records)
        }

    previous = scored_records[-2] if len(scored_records) >= 2 else None
    current = scored_records[-1]

    current_data = current.get("legion_score", {})
    current_score = current_data.get("overall_score")

    previous_data = previous.get("legion_score", {}) if previous else {}
    previous_score = previous_data.get("overall_score")

    change = (
        round(current_score - previous_score, 2)
        if previous_score is not None else None
    )

    if change is None:
        direction = "insufficient_history"
    elif change > 0:
        direction = "improved"
    elif change < 0:
        direction = "declined"
    else:
        direction = "unchanged"

    old_components = previous_data.get("components", {})
    new_components = current_data.get("components", {})

    component_changes = {}

    for name in set(old_components) | set(new_components):
        old_score = old_components.get(name, {}).get("score")
        new_score = new_components.get(name, {}).get("score")

        if isinstance(old_score, (int, float)) and isinstance(new_score, (int, float)):
            component_changes[name] = {
                "previous_score": old_score,
                "current_score": new_score,
                "change": round(new_score - old_score, 2)
            }
        else:
            component_changes[name] = {
                "previous_score": old_score,
                "current_score": new_score,
                "change": None,
                "status": "insufficient_comparable_data"
            }

    all_scores = [
        item["legion_score"]["overall_score"]
        for item in scored_records
    ]

    return {
        "requirement_id": requirement_id,
        "status": "comparison_available",
        "total_assessments": len(records),
        "scored_assessments": len(scored_records),
        "previous_assessment": {
            "record_id": previous.get("record_id"),
            "score": previous_score
        } if previous else None,
        "current_assessment": {
            "record_id": current.get("record_id"),
            "score": current_score
        },
        "score_change": change,
        "performance_direction": direction,
        "historical_summary": {
            "highest_score": max(all_scores),
            "lowest_score": min(all_scores),
            "average_score": round(sum(all_scores) / len(all_scores), 2)
        },
        "component_changes": component_changes
    }
