from fastapi import APIRouter, Depends

from app.deps import require_service_token
from app.schemas import RiskRequest
from app.services.git_risk import analyze_repo

router = APIRouter(prefix="/api/risk", tags=["risk"], dependencies=[Depends(require_service_token)])


@router.post("/analyze")
def analyze(body: RiskRequest):
    return analyze_repo(body.repo_path, body.since_days, body.module_depth, body.tests)
