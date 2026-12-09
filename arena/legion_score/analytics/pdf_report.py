from io import BytesIO
from html import escape
from datetime import datetime, timezone
import re

from .history import get_history
from .insights import generate_insights


def generate_requirement_pdf(requirement_id):
    records = get_history(requirement_id=requirement_id, limit=100)

    if not records:
        return None

    record = records[-1]
    score_data = record.get("legion_score", {})
    insights_data = generate_insights(requirement_id)

    from reportlab.lib import colors
    from reportlab.lib.enums import TA_CENTER
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
    from reportlab.lib.units import mm
    from reportlab.platypus import (
        SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle
    )

    buffer = BytesIO()
    document = SimpleDocTemplate(
        buffer,
        pagesize=A4,
        rightMargin=20 * mm,
        leftMargin=20 * mm,
        topMargin=18 * mm,
        bottomMargin=18 * mm,
        title=f"Legion Score Report - {requirement_id}",
        author="WolfGladius Arena API",
    )

    styles = getSampleStyleSheet()
    title_style = ParagraphStyle(
        "ReportTitle",
        parent=styles["Title"],
        alignment=TA_CENTER,
        spaceAfter=12,
    )

    story = [
        Paragraph("WOLFGLADIUS - LEGION SCORE REPORT", title_style),
        Paragraph(f"Requirement ID: {escape(str(requirement_id))}", styles["Heading2"]),
        Paragraph(
            "Generated: " + datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC"),
            styles["Normal"],
        ),
        Spacer(1, 12),
    ]

    overall = score_data.get("overall_score")
    status = score_data.get("score_status", "no_data")
    completeness = score_data.get("score_completeness", "N/A")

    story.append(Paragraph("Overall Assessment", styles["Heading2"]))
    story.append(Paragraph(
        f"Overall Score: {overall if overall is not None else 'N/A'} / 100",
        styles["Normal"],
    ))
    story.append(Paragraph(f"Score Status: {escape(str(status))}", styles["Normal"]))
    story.append(Paragraph(
        f"Score Completeness: {escape(str(completeness))}",
        styles["Normal"],
    ))
    story.append(Spacer(1, 12))

    story.append(Paragraph("Component Breakdown", styles["Heading2"]))

    table_data = [["Component", "Score", "Weight", "Status"]]
    components = score_data.get("components", {})

    for name, details in components.items():
        if not isinstance(details, dict):
            continue
        table_data.append([
            str(name),
            str(details.get("score", "N/A")),
            str(details.get("weight", "N/A")),
            str(details.get("status", "N/A")),
        ])

    if len(table_data) == 1:
        table_data.append(["No component data", "-", "-", "-"])

    component_table = Table(
        table_data,
        colWidths=[65 * mm, 30 * mm, 30 * mm, 35 * mm],
        repeatRows=1,
    )
    component_table.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#243B53")),
        ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
        ("GRID", (0, 0), (-1, -1), 0.5, colors.grey),
        ("PADDING", (0, 0), (-1, -1), 7),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
    ]))
    story.extend([component_table, Spacer(1, 14)])

    story.append(Paragraph("Automated Insights", styles["Heading2"]))
    for item in insights_data.get("insights", []):
        story.append(Paragraph("• " + escape(str(item)), styles["Normal"]))
        story.append(Spacer(1, 4))

    story.append(Spacer(1, 8))
    story.append(Paragraph("Recommendations", styles["Heading2"]))
    for item in insights_data.get("recommendations", []):
        story.append(Paragraph("• " + escape(str(item)), styles["Normal"]))
        story.append(Spacer(1, 4))

    story.extend([
        Spacer(1, 18),
        Paragraph(
            "Generated automatically by WolfGladius Legion Score Analytics.",
            styles["Italic"],
        ),
    ])

    document.build(story)
    return buffer.getvalue()
