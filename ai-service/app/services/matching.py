"""Module 3: match requirements to test cases by cosine similarity; build RTM rows and coverage gaps."""
from __future__ import annotations

from sklearn.metrics.pairwise import cosine_similarity

from app.errors import InputValidationError
from app.services.embeddings import Embedder

MAX_ITEMS = 2000


def _test_text(t: dict) -> str:
    steps = t.get("steps") or []
    if isinstance(steps, list):
        steps = " ".join(str(s) for s in steps)
    return " ".join(str(x) for x in (t.get("title", ""), steps, t.get("expected_result", "")) if x)


def match_requirements(requirements: list[dict], test_cases: list[dict], embedder: Embedder,
                       threshold: float = 0.20, top_k: int = 3) -> dict:
    if not requirements:
        raise InputValidationError("requirements must be non-empty")
    if len(requirements) > MAX_ITEMS or len(test_cases) > MAX_ITEMS:
        raise InputValidationError(f"At most {MAX_ITEMS} requirements/tests per request")
    if not 0.0 <= threshold <= 1.0:
        raise InputValidationError("threshold must be between 0 and 1")
    if top_k < 1:
        raise InputValidationError("top_k must be >= 1")
    rids = [str(r.get("id", "")).strip() for r in requirements]
    if not all(rids) or len(set(rids)) != len(rids):
        raise InputValidationError("Requirement ids must be non-empty and unique")
    tids = [str(t.get("id", "")).strip() for t in test_cases]
    if not all(tids) or len(set(tids)) != len(tids):
        raise InputValidationError("Test case ids must be non-empty and unique")
    r_texts = [f"{r.get('title', '')} {r.get('text', '')}".strip() for r in requirements]
    if not all(r_texts):
        raise InputValidationError("Every requirement needs text")

    sims = None
    if test_cases:
        t_texts = [_test_text(t) for t in test_cases]
        emb = embedder.embed(r_texts + t_texts)  # one call: TF-IDF is fitted on the whole corpus
        sims = cosine_similarity(emb[: len(r_texts)], emb[len(r_texts):])

    links, rtm, gaps, linked_tests = [], [], [], set()
    for i, rid in enumerate(rids):
        ranked = []
        if sims is not None:
            ranked = sorted(((float(sims[i, j]), tids[j]) for j in range(len(tids))), reverse=True)
        chosen = [(s, t) for s, t in ranked if s >= threshold][:top_k]
        for s, t in chosen:
            links.append({"requirement_id": rid, "test_case_id": t, "similarity": round(s, 4), "status": "suggested"})
            linked_tests.add(t)
        rtm.append({"requirement_id": rid, "covered": bool(chosen), "test_case_ids": [t for _, t in chosen],
                    "best_similarity": round(ranked[0][0], 4) if ranked else 0.0})
        if not chosen:
            gaps.append({"requirement_id": rid,
                         "best_candidate_test_id": ranked[0][1] if ranked else None,
                         "best_similarity": round(ranked[0][0], 4) if ranked else 0.0,
                         "reason": "no test cases supplied" if not ranked else "no test above similarity threshold"})
    covered = sum(1 for r in rtm if r["covered"])
    return {
        "embedder": embedder.name, "threshold": threshold, "top_k": top_k,
        "links": links, "rtm": rtm, "coverage_gaps": gaps,
        "uncovered_requirement_ids": [g["requirement_id"] for g in gaps],
        "orphan_test_case_ids": [t for t in tids if t not in linked_tests],
        "coverage_percent": round(100.0 * covered / len(rids), 2),
        "total_requirements": len(rids), "covered_requirements": covered,
    }
