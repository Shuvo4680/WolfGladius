"""Pydantic request models (thin: heavy validation lives in the services)."""
from typing import Any, Dict, List, Optional

from pydantic import BaseModel, Field


class RequirementIn(BaseModel):
    id: str = Field(min_length=1, max_length=64)
    text: str = Field(min_length=1, max_length=2000)
    title: Optional[str] = Field(default=None, max_length=200)


class GenerateTestsRequest(BaseModel):
    requirements: Optional[List[RequirementIn]] = None
    srs_text: Optional[str] = Field(default=None, max_length=200_000)
    use_llm: bool = True
    ensure_type_coverage: bool = True


class MatchRequest(BaseModel):
    requirements: List[RequirementIn]
    test_cases: List[Dict[str, Any]] = Field(default_factory=list)
    threshold: float = Field(default=0.20, ge=0.0, le=1.0)
    top_k: int = Field(default=3, ge=1, le=20)


class SQLRequest(BaseModel):
    sql: str = Field(min_length=1)
    min_confidence: float = Field(default=0.5, ge=0.0, le=1.0)


class MaskRequest(SQLRequest):
    mask_embedded: bool = True
    include_masked_sql: bool = True


class LeakScanRequest(SQLRequest):
    known_values: List[str] = Field(default_factory=list, max_length=1000)


class RiskRequest(BaseModel):
    repo_path: str = Field(min_length=1, max_length=500)
    since_days: Optional[int] = Field(default=None, ge=1, le=3650)
    module_depth: int = Field(default=1, ge=1, le=5)
    tests: Optional[List[Dict[str, Any]]] = None


class ReadinessRequest(BaseModel):
    project_name: Optional[str] = Field(default=None, max_length=200)
    coverage_percent: Optional[float] = None
    uncovered_requirement_ids: List[str] = Field(default_factory=list)
    pending_approval_count: int = Field(default=0, ge=0)
    risk_modules: List[Dict[str, Any]] = Field(default_factory=list)
    pii: Optional[Dict[str, Any]] = None
    api_pass_rate_percent: Optional[float] = None   # supplied by Laravel/Arena; not computed here
    load_test_passed: Optional[bool] = None         # supplied by Laravel/Arena; not computed here
    legion_score: Optional[float] = None            # supplied by Laravel; not computed here
    use_llm: bool = False


class URLRequest(BaseModel):
    url: str = Field(min_length=1, max_length=2048)


class TraceRequest(URLRequest):
    ownership_confirmed: bool = False
