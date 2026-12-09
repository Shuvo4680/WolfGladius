from collections import defaultdict
from statistics import mean

from .history import get_history


def _records():
    return get_history(limit=10000)


def requirement_leaderboard():
    grouped = defaultdict(list)

    for record in _records():
        requirement_id = record.get("requirement_id")
        score_data = record.get("legion_score", {})
        score = score_data.get("overall_score")

        if requirement_id and isinstance(score, (int, float)):
            grouped[requirement_id].append(score)

    results = []

    for requirement_id, scores in grouped.items():
        results.append({
            "requirement_id": requirement_id,
            "record_count": len(scores),
            "latest_score": scores[-1],
            "best_score": max(scores),
            "average_score": round(mean(scores), 2),
        })

    results.sort(key=lambda item: item["average_score"], reverse=True)

    for position, item in enumerate(results, start=1):
        item["rank"] = position

    return {
        "total_requirements": len(results),
        "leaderboard": results,
    }


def component_analytics():
    grouped = defaultdict(list)

    for record in _records():
        components = record.get("legion_score", {}).get("components", {})

        if not isinstance(components, dict):
            continue

        for name, details in components.items():
            if not isinstance(details, dict):
                continue

            score = details.get("score")

            if isinstance(score, (int, float)):
                grouped[name].append(score)

    results = {}

    for name, scores in grouped.items():
        results[name] = {
            "record_count": len(scores),
            "average_score": round(mean(scores), 2),
            "highest_score": max(scores),
            "lowest_score": min(scores),
        }

    return {
        "component_count": len(results),
        "components": results,
    }


def benchmark_summary():
    records = _records()
    statuses = {"complete": 0, "partial": 0, "no_data": 0}
    scores = []

    for record in records:
        score_data = record.get("legion_score", {})
        status = score_data.get("score_status", "no_data")

        if status in statuses:
            statuses[status] += 1

        score = score_data.get("overall_score")

        if isinstance(score, (int, float)):
            scores.append(score)

    return {
        "total_records": len(records),
        "status_distribution": statuses,
        "scored_records": len(scores),
        "average_score": round(mean(scores), 2) if scores else None,
        "highest_score": max(scores) if scores else None,
        "lowest_score": min(scores) if scores else None,
    }
