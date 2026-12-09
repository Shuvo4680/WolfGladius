import unittest

from app.errors import InputValidationError
from app.services.circuit_breaker import CircuitBreaker
from app.services.llm_client import LLMClient
from app.services.readiness import build_summary, build_summary_with_llm
from tests.helpers import audit_tmp, set_env


class ReadinessTests(unittest.TestCase):
    def test_not_ready_on_critical(self):
        r = build_summary({"coverage_percent": 40, "pii": {"leak_scan_passed": False, "leaks_count": 3},
                           "uncovered_requirement_ids": ["FR3", "FR4"]})
        self.assertEqual(r["status"], "not_ready")
        self.assertTrue(r["human_review_required"])
        self.assertTrue(any(x["severity"] == "critical" for x in r["risks"]))
        self.assertTrue(r["suggestions"])
        self.assertIn("FR3", r["summary"] + str(r["risks"]))

    def test_ready_for_review_when_all_good(self):
        r = build_summary({"coverage_percent": 95, "risk_modules": [{"module": "a", "risk_score": 10}],
                           "pii": {"leak_scan_passed": True}, "api_pass_rate_percent": 98,
                           "load_test_passed": True, "legion_score": 88})
        self.assertEqual(r["status"], "ready_for_review")
        self.assertEqual(r["missing_components"], [])

    def test_missing_components_shown_not_hidden(self):
        r = build_summary({"coverage_percent": 90})
        self.assertIn("PII leak scan", r["missing_components"])
        self.assertIn("Legion Score", r["missing_components"])
        self.assertIn("Not provided", r["summary"])
        self.assertEqual(r["status"], "ready_with_risks")

    def test_high_risk_modules_and_pending_warn(self):
        r = build_summary({"coverage_percent": 85, "pending_approval_count": 4,
                           "risk_modules": [{"module": "payment", "risk_score": 95, "risk_level": "high"}],
                           "pii": {"leak_scan_passed": True}, "api_pass_rate_percent": 95, "load_test_passed": True,
                           "legion_score": 80})
        self.assertEqual(r["status"], "ready_with_risks")
        self.assertTrue(any("payment" in x["message"] for x in r["risks"]))
        self.assertTrue(any("pending" in x["message"] for x in r["risks"]))

    def test_insufficient_data_and_validation(self):
        self.assertEqual(build_summary({})["status"], "insufficient_data")
        with self.assertRaises(InputValidationError):
            build_summary({"coverage_percent": 150})
        with self.assertRaises(InputValidationError):
            build_summary({"coverage_percent": "abc"})

    def test_llm_polish_used_and_falls_back(self):
        restore = set_env(LLM_API_KEY="k", AI_AUDIT_LOG=audit_tmp())
        try:
            sent = []

            def ok(url, h, payload, t):
                sent.append(payload)
                return {"choices": [{"message": {"content": "Polished text."}}]}

            def bad(url, h, payload, t):
                raise RuntimeError("down")
            data = {"project_name": "Shop", "coverage_percent": 60}
            r = build_summary_with_llm(data, LLMClient(transport=ok), CircuitBreaker())
            self.assertEqual((r["summary"], r["narrative_source"]), ("Polished text.", "llm"))
            self.assertEqual(len(sent), 1)
            r = build_summary_with_llm(data, LLMClient(transport=bad), CircuitBreaker())
            self.assertIn("unavailable", r["narrative_source"])
            self.assertIn("Shop", r["summary"])
            r = build_summary_with_llm(data, None, CircuitBreaker())
            self.assertEqual(r["narrative_source"], "rules")
        finally:
            restore()


if __name__ == "__main__":
    unittest.main()
