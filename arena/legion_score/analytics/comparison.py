from .history import get_history


def compare_requirements(requirement_ids):
    results = []

    for requirement_id in requirement_ids:
        records = get_history(requirement_id, 500)
        scores = [
            item["legion_score"]["overall_score"]
            for item in records
            if item.get("legion_score", {}).get("overall_score") is not None
        ]

        results.append({
            "requirement_id": requirement_id,
            "record_count": len(records),
            "latest_score": scores[-1] if scores else None,
            "average_score": (
                round(sum(scores) / len(scores), 2) if scores else None
            ),
            "best_score": max(scores) if scores else None,
            "score_status": "available" if scores else "no_data",
        })

    return {"comparison_count": len(results), "requirements": results}


def requirement_trend(requirement_id):
    records = get_history(requirement_id, 500)
    points = []

    for item in records:
        result = item.get("legion_score", {})
        points.append({
            "record_id": item["record_id"],
            "created_at": item["created_at"],
            "score": result.get("overall_score"),
            "score_status": result.get("score_status"),
            "score_completeness": result.get("score_completeness"),
        })

    valid = [item["score"] for item in points if item["score"] is not None]

    change = (
        round(valid[-1] - valid[0], 2)
        if len(valid) >= 2 else None
    )

    return {
        "requirement_id": requirement_id,
        "data_points": points,
        "score_change": change,
        "trend": (
            "improving" if change is not None and change > 0
            else "declining" if change is not None and change < 0
            else "unchanged_or_insufficient_data"
        ),
    }
