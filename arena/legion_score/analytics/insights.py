from .history import get_history


def generate_insights(requirement_id):
    records = get_history(requirement_id=requirement_id, limit=100)

    if not records:
        return {
            "requirement_id": requirement_id,
            "status": "no_data",
            "insights": ["No score history available. Calculate a Legion Score first."],
            "recommendations": ["Run the Legion Score calculation API."]
        }

    latest = records[-1]
    score_data = latest.get("legion_score", {})
    overall = score_data.get("overall_score")
    status = score_data.get("score_status", "no_data")
    components = score_data.get("components", {})

    insights = []
    recommendations = []

    if status == "no_data":
        insights.append("Insufficient data to calculate a reliable score.")
        recommendations.append("Provide the required testing metrics and recalculate.")

    elif status == "partial":
        missing = score_data.get("missing_components", [])
        insights.append("The current Legion Score is based on incomplete component data.")
        recommendations.append(
            "Complete the missing components: " + ", ".join(map(str, missing))
        )

    if isinstance(overall, (int, float)):
        if overall < 50:
            insights.append("Overall Legion Score is critically low.")
            recommendations.append("Prioritize improvements across the weakest testing areas.")
        elif overall < 70:
            insights.append("Overall Legion Score indicates room for improvement.")
            recommendations.append("Improve low-performing components before the next assessment.")
        elif overall < 85:
            insights.append("Overall Legion Score is performing reasonably well.")
            recommendations.append("Target remaining component weaknesses to improve the score.")
        else:
            insights.append("Overall Legion Score is strong.")
            recommendations.append("Maintain current quality practices and monitor score trends.")

    weakest = None
    weakest_score = None

    for name, details in components.items():
        if not isinstance(details, dict):
            continue

        component_score = details.get("score")

        if isinstance(component_score, (int, float)):
            if weakest_score is None or component_score < weakest_score:
                weakest = name
                weakest_score = component_score

    if weakest is not None:
        insights.append(
            f"Weakest component: {weakest} ({weakest_score:.2f}/100)."
        )
        recommendations.append(
            f"Focus improvement activities on {weakest}."
        )

    if not insights:
        insights.append("No major automated insight could be generated.")

    return {
        "requirement_id": requirement_id,
        "record_id": latest.get("record_id"),
        "overall_score": overall,
        "score_status": status,
        "insights": insights,
        "recommendations": recommendations,
        "weakest_component": weakest,
        "weakest_component_score": weakest_score,
    }
