import pytest

from arena.legion_score.engine import (
    coverage_score,
    risk_adjusted_pass_rate,
    performance_score,
    data_safety_score,
    calculate_legion_score,
)


def test_coverage_score():
    assert coverage_score(8, 10) == 80.0


def test_empty_coverage():
    assert coverage_score(0, 0) is None


def test_risk_adjusted_pass_rate():
    results = [
        {"status": "passed", "risk_weight": 3},
        {"status": "failed", "risk_weight": 1},
    ]
    assert risk_adjusted_pass_rate(results) == 75.0


def test_performance_score():
    assert performance_score(500, 1000) == 100.0


def test_data_safety_score():
    assert data_safety_score(0, True) == 100.0
    assert data_safety_score(2, True) == 0.0
    assert data_safety_score(None, False) is None


def test_partial_legion_score():
    components = {
        "coverage": 80,
        "risk_adjusted_pass_rate": 90,
        "performance": None,
        "data_safety": None,
    }

    result = calculate_legion_score(components)

    assert result["score_status"] == "partial"
    assert result["overall_score"] == 85.0
    assert result["score_completeness"] == 60
    assert result["missing_components"] == [
        "performance",
        "data_safety",
    ]


def test_invalid_weights():
    components = {
        "coverage": 80,
        "risk_adjusted_pass_rate": 90,
        "performance": 70,
        "data_safety": 100,
    }

    with pytest.raises(ValueError):
        calculate_legion_score(
            components,
            {"coverage": 50, "risk_adjusted_pass_rate": 50,
             "performance": 20, "data_safety": 10},
        )


def test_invalid_coverage():
    with pytest.raises(ValueError):
        coverage_score(11, 10)
