from fastapi import APIRouter, Depends

from app.deps import get_breaker, get_llm, require_service_token
from app.errors import InputValidationError
from app.schemas import GenerateTestsRequest, MatchRequest, ReadinessRequest
from app.services import readiness
from app.services.embeddings import get_embedder
from app.services.matching import match_requirements
from app.services.test_generation import (extract_requirements, generate_for_requirements, validate_requirements)

router = APIRouter(prefix="/api/ai", tags=["ai"], dependencies=[Depends(require_service_token)])


@router.post("/generate-tests")
def generate_tests(body: GenerateTestsRequest, breaker=Depends(get_breaker), llm=Depends(get_llm)):
    if body.requirements:
        reqs = validate_requirements([r.model_dump() for r in body.requirements])
    elif body.srs_text:
        reqs = extract_requirements(body.srs_text)
    else:
        raise InputValidationError("Provide either requirements or srs_text")
    result = generate_for_requirements(reqs, llm if body.use_llm else None, breaker,
                                       max_retries=llm.settings.llm_max_retries,
                                       ensure_type_coverage=body.ensure_type_coverage)
    return {**result.to_dict(), "requirements": [{"id": r.id, "text": r.text} for r in reqs]}


@router.post("/match-requirements")
def match(body: MatchRequest):
    return match_requirements([r.model_dump() for r in body.requirements], body.test_cases,
                              get_embedder(), body.threshold, body.top_k)


@router.post("/readiness-summary")
def readiness_summary(body: ReadinessRequest, breaker=Depends(get_breaker), llm=Depends(get_llm)):
    data = body.model_dump()
    return readiness.build_summary_with_llm(data, llm if body.use_llm else None, breaker)


@router.get("/circuit-breaker")
def circuit_status(breaker=Depends(get_breaker)):
    return breaker.status()
