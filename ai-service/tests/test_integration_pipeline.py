"""End-to-end flow at service level (no HTTP): SRS -> generate -> match -> PII mask -> readiness."""
import json
import unittest

from app.services.circuit_breaker import CircuitBreaker
from app.services.embeddings import TfidfEmbedder
from app.services.leak_scan import scan_dump
from app.services.llm_client import LLMClient
from app.services.masking import mask_dump
from app.services.matching import match_requirements
from app.services.pii_detector import detect_pii
from app.services.readiness import build_summary
from app.services.sql_dump import parse_dump
from app.services.test_generation import extract_requirements, generate_for_requirements
from tests.helpers import SECRET, audit_tmp, set_env


class PipelineTests(unittest.TestCase):
    def test_full_flow_with_llm_outage_fallback(self):
        restore = set_env(LLM_API_KEY="k", AI_AUDIT_LOG=audit_tmp())
        try:
            def down(*a):
                raise RuntimeError("503")
            with open("sample_data/sample_srs.txt") as fh:
                reqs = extract_requirements(fh.read())
            gen = generate_for_requirements(reqs, LLMClient(transport=down), CircuitBreaker(2), max_retries=0)
            self.assertEqual(len(gen.per_requirement), len(reqs))
            self.assertTrue(all(p["source"] == "template" for p in gen.per_requirement))
            tests = [{"id": c["temp_id"], "title": c["title"], "steps": c["steps"],
                      "expected_result": c["expected_result"]} for c in gen.test_cases]
            m = match_requirements([{"id": r.id, "text": r.text} for r in reqs], tests, TfidfEmbedder())
            # template tests quote their own requirement text, so every requirement must be covered
            self.assertEqual(m["coverage_percent"], 100.0, m["uncovered_requirement_ids"])
            # each requirement's best-linked test belongs to that requirement
            for row in m["rtm"]:
                self.assertTrue(row["test_case_ids"][0].startswith(row["requirement_id"] + "-"), row)

            with open("sample_data/sample_dump.sql") as fh:
                dump = parse_dump(fh.read())
            res = mask_dump(dump, detect_pii(dump), SECRET)
            leak = scan_dump(res.dump, res.original_values)
            self.assertTrue(leak["passed"])

            summary = build_summary({"coverage_percent": m["coverage_percent"],
                                     "pending_approval_count": len(gen.test_cases),
                                     "pii": {"leak_scan_passed": leak["passed"], "leaks_count": leak["total_leaks"]}})
            self.assertTrue(any("pending" in r["message"] for r in summary["risks"]))
            json.dumps(summary)
        finally:
            restore()


if __name__ == "__main__":
    unittest.main()
