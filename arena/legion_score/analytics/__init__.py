import os
import re
from fastapi import APIRouter, Header, HTTPException, Query

from .history import save_score, get_history, get_record
from .comparison import compare_requirements, requirement_trend

router = APIRouter()


def _authorize(value):
    expected = "wolfgladius-gateway"
    if not value or value != expected:
        raise HTTPException(403, "Gateway authentication required")


@router.get("/api/arena/legion-score/history")
async def score_history(
    requirement_id: str | None = None,
    limit: int = Query(default=50, ge=1, le=500),
    x_authenticated_client: str | None = Header(default=None),
):
    _authorize(x_authenticated_client)
    records = get_history(requirement_id, limit)
    return {"total": len(records), "records": records}


@router.get("/api/arena/legion-score/compare")
async def score_comparison(
    requirement_ids: str,
    x_authenticated_client: str | None = Header(default=None),
):
    _authorize(x_authenticated_client)
    ids = list(dict.fromkeys(
        item.strip() for item in requirement_ids.split(",") if item.strip()
    ))
    if not ids or len(ids) > 20:
        raise HTTPException(400, "Provide between 1 and 20 requirement IDs")
    return compare_requirements(ids)


@router.get("/api/arena/legion-score/trends/{requirement_id}")
async def score_trend(
    requirement_id: str,
    x_authenticated_client: str | None = Header(default=None),
):
    _authorize(x_authenticated_client)
    return requirement_trend(requirement_id)


@router.get("/api/arena/legion-score/reports/{record_id}")
async def score_report(
    record_id: str,
    x_authenticated_client: str | None = Header(default=None),
):
    _authorize(x_authenticated_client)
    record = get_record(record_id)
    if record is None:
        raise HTTPException(404, "Score report not found")
    return {"report_type": "Legion Score Report", "report": record}



# LEGION SCORE EXPORT AND DASHBOARD
import csv
import io
import json
from statistics import mean
from fastapi import Header, HTTPException, Query
from fastapi.responses import Response


@router.get("/api/arena/legion-score/export/json")
def export_score_history_json(
    requirement_id: str | None = None,
    limit: int = Query(default=1000, ge=1, le=10000),
    x_authenticated_client: str | None = Header(default=None),
):
    _authorize(x_authenticated_client)
    records = get_history(requirement_id=requirement_id, limit=limit)
    payload = {
        "report_type": "legion_score_history",
        "requirement_id": requirement_id,
        "total_records": len(records),
        "records": records,
    }
    filename = "legion-score-history.json"
    return Response(
        content=json.dumps(payload, indent=2, ensure_ascii=False, default=str),
        media_type="application/json",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.get("/api/arena/legion-score/export/csv")
def export_score_history_csv(
    requirement_id: str | None = None,
    limit: int = Query(default=1000, ge=1, le=10000),
    x_authenticated_client: str | None = Header(default=None),
):
    _authorize(x_authenticated_client)
    records = get_history(requirement_id=requirement_id, limit=limit)

    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow([
        "record_id", "requirement_id", "created_at", "overall_score",
        "score_status", "score_completeness",
        "coverage_score", "risk_adjusted_pass_rate",
        "performance_score", "data_safety_score",
    ])

    for record in records:
        result = record.get("legion_score") or {}
        components = result.get("components") or {}

        def component_score(name):
            item = components.get(name)
            return item.get("score") if isinstance(item, dict) else None

        writer.writerow([
            record.get("record_id"),
            record.get("requirement_id"),
            record.get("created_at"),
            result.get("overall_score"),
            result.get("score_status"),
            result.get("score_completeness"),
            component_score("coverage"),
            component_score("risk_adjusted_pass_rate"),
            component_score("performance"),
            component_score("data_safety"),
        ])

    return Response(
        content=output.getvalue(),
        media_type="text/csv",
        headers={
            "Content-Disposition":
                'attachment; filename="legion-score-history.csv"'
        },
    )


@router.get("/api/arena/legion-score/analytics/summary")
def legion_score_analytics_summary(
    x_authenticated_client: str | None = Header(default=None),
):
    _authorize(x_authenticated_client)
    records = get_history(limit=10000)

    scores = []
    component_values = {}
    statuses = {"complete": 0, "partial": 0, "no_data": 0}
    requirements = set()

    for record in records:
        requirements.add(record.get("requirement_id"))
        result = record.get("legion_score") or {}

        status = result.get("score_status")
        if status in statuses:
            statuses[status] += 1

        score = result.get("overall_score")
        if isinstance(score, (int, float)):
            scores.append(float(score))

        for name, item in (result.get("components") or {}).items():
            value = item.get("score") if isinstance(item, dict) else None
            if isinstance(value, (int, float)):
                component_values.setdefault(name, []).append(float(value))

    component_averages = {
        name: round(mean(values), 2)
        for name, values in component_values.items() if values
    }

    return {
        "total_records": len(records),
        "unique_requirements": len(requirements),
        "score_status_counts": statuses,
        "average_score": round(mean(scores), 2) if scores else None,
        "best_score": max(scores) if scores else None,
        "latest_score": scores[-1] if scores else None,
        "component_average_scores": component_averages,
        "recent_records": records[-10:],
    }
from .benchmarking import (
    requirement_leaderboard,
    component_analytics,
    benchmark_summary,
)


@router.get("/api/arena/legion-score/leaderboard")
async def legion_score_leaderboard(
    x_authenticated_client: str | None = Header(default=None),
):
    _authorize(x_authenticated_client)
    return requirement_leaderboard()


@router.get("/api/arena/legion-score/analytics/components")
async def legion_score_component_analytics(
    x_authenticated_client: str | None = Header(default=None),
):
    _authorize(x_authenticated_client)
    return component_analytics()


@router.get("/api/arena/legion-score/benchmark")
async def legion_score_benchmark_summary(
    x_authenticated_client: str | None = Header(default=None),
):
    _authorize(x_authenticated_client)
    return benchmark_summary()

from .insights import generate_insights


@router.get("/api/arena/legion-score/insights/{requirement_id}")
async def legion_score_automated_insights(
    requirement_id: str,
    x_authenticated_client: str | None = Header(default=None),
):
    _authorize(x_authenticated_client)
    return generate_insights(requirement_id)

from .pdf_report import generate_requirement_pdf


@router.get("/api/arena/legion-score/reports/{requirement_id}/pdf")
async def legion_score_pdf_report(
    requirement_id: str,
    x_authenticated_client: str | None = Header(default=None),
):
    _authorize(x_authenticated_client)

    from fastapi.responses import Response

    pdf_content = generate_requirement_pdf(requirement_id)

    if pdf_content is None:
        return Response(
            content="No score history found for this requirement.",
            status_code=404,
            media_type="text/plain",
        )

    safe_name = re.sub(r"[^A-Za-z0-9_-]", "_", requirement_id)

    return Response(
        content=pdf_content,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'attachment; filename="legion-score-{safe_name}.pdf"'
        },
    )

from .historical_comparison import historical_comparison


@router.get("/api/arena/legion-score/comparison/history/{requirement_id}")
async def legion_score_historical_comparison(
    requirement_id: str,
    x_authenticated_client: str | None = Header(default=None),
):
    _authorize(x_authenticated_client)
    return historical_comparison(requirement_id)