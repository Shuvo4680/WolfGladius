import json
import unittest

from app.config import get_settings
from app.errors import InputValidationError, LLMError
from app.services.circuit_breaker import CircuitBreaker
from app.services.llm_client import LLMClient
from app.services.test_generation import (Requirement, dedupe, extract_requirements, generate_for_requirements,
                                          parse_llm_output, template_cases, validate_case, validate_requirements)
from tests.helpers import audit_tmp, llm_ok_json, set_env


class GenBase(unittest.TestCase):
    def setUp(self):
        self.restore = set_env(LLM_API_KEY="test-key", AI_AUDIT_LOG=audit_tmp())
        self.sent = []

    def tearDown(self):
        self.restore()

    def client(self, responder):
        def transport(url, headers, payload, timeout):
            self.sent.append(payload)
            return responder(payload)
        return LLMClient(transport=transport)

    @staticmethod
    def wrap(text):
        return {"choices": [{"message": {"content": text}}]}


class ParsingTests(unittest.TestCase):
    def test_extract_from_srs(self):
        with open("sample_data/sample_srs.txt") as fh:
            txt = fh.read()
        reqs = extract_requirements(txt)
        self.assertEqual([r.id for r in reqs], ["FR1", "FR2", "FR3", "FR4", "NFR1"])
        self.assertIn("at least 8 characters", reqs[0].text)

    def test_extract_empty_raises(self):
        with self.assertRaises(InputValidationError):
            extract_requirements("   ")
        with self.assertRaises(InputValidationError):
            extract_requirements("just a title with nothing normative")

    def test_validate_requirements_errors(self):
        for bad in ([], [{"id": "", "text": "x"}], [{"id": "A", "text": "x"}, {"id": "A", "text": "y"}],
                    [{"id": "A", "text": "x" * 2001}]):
            with self.assertRaises(InputValidationError):
                validate_requirements(bad)

    def test_parse_fenced_and_wrapped_json(self):
        self.assertEqual(len(parse_llm_output("```json\n" + llm_ok_json() + "\n```")), 3)
        self.assertEqual(len(parse_llm_output("Here you go: " + llm_ok_json() + " thanks")), 3)
        self.assertEqual(len(parse_llm_output(json.dumps({"test_cases": json.loads(llm_ok_json())}))), 3)
        with self.assertRaises(LLMError):
            parse_llm_output("not json at all")

    def test_validate_case_rejects_empty_and_bad_type(self):
        good = {"title": "t", "type": "positive", "steps": ["a"], "expected_result": "e"}
        self.assertIsNotNone(validate_case(good))
        for patch in ({"title": " "}, {"steps": []}, {"expected_result": ""}, {"type": "smoke"}, {"steps": 5}):
            self.assertIsNone(validate_case({**good, **patch}))
        self.assertEqual(validate_case({**good, "priority": "urgent"})["priority"], "medium")

    def test_dedupe(self):
        a = validate_case({"title": "Login OK", "type": "positive", "steps": ["x"], "expected_result": "e"})
        b = validate_case({"title": "login  ok!", "type": "positive", "steps": ["y"], "expected_result": "e"})
        self.assertEqual(len(dedupe([a, b])), 1)

    def test_template_boundary_uses_number(self):
        b = [c for c in template_cases(Requirement("R1", "Lock after 5 failed attempts")) if c["type"] == "boundary"][0]
        self.assertTrue(any("4" in s for s in b["steps"]) and any("6" in s for s in b["steps"]))


class GenerationTests(GenBase):
    def test_llm_success_all_pending(self):
        llm = self.client(lambda p: self.wrap(llm_ok_json()))
        res = generate_for_requirements([Requirement("FR1", "Register with 8 char password")], llm, CircuitBreaker())
        self.assertEqual({c["type"] for c in res.test_cases}, {"positive", "negative", "boundary"})
        self.assertTrue(all(c["status"] == "pending_approval" and c["source"] == "llm" for c in res.test_cases))
        self.assertEqual(res.per_requirement[0]["source"], "llm")

    def test_invalid_output_retries_then_falls_back_to_template(self):
        llm = self.client(lambda p: self.wrap("garbage"))
        cb = CircuitBreaker(failure_threshold=10)
        res = generate_for_requirements([Requirement("FR1", "x shall work")], llm, cb, max_retries=1)
        self.assertEqual(len(self.sent), 2)  # 1 try + 1 retry
        self.assertTrue(all(c["source"] == "template" for c in res.test_cases))
        self.assertIn("LLM failure", res.per_requirement[0]["fallback_reason"])

    def test_breaker_opens_and_stops_calling_llm(self):
        def fail(_):
            raise LLMError("HTTP 500")
        llm = self.client(fail)
        cb = CircuitBreaker(failure_threshold=2)
        reqs = [Requirement(f"R{i}", f"Requirement {i} shall do {i} things") for i in range(4)]
        res = generate_for_requirements(reqs, llm, cb, max_retries=1)
        self.assertEqual(len(self.sent), 2)  # breaker opened after 2 failures; no more calls
        self.assertEqual(res.breaker["state"], "open")
        self.assertEqual({r["requirement_id"] for r in res.per_requirement}, {"R0", "R1", "R2", "R3"})
        self.assertTrue(all(r["source"] == "template" and r["cases"] >= 1 for r in res.per_requirement))
        self.assertIn("circuit breaker open", res.per_requirement[3]["fallback_reason"])

    def test_missing_api_key_uses_template_without_calling(self):
        restore = set_env(LLM_API_KEY="")
        try:
            llm = self.client(lambda p: self.wrap(llm_ok_json()))
            res = generate_for_requirements([Requirement("FR1", "Something shall happen")], llm, CircuitBreaker())
            self.assertEqual(self.sent, [])
            self.assertEqual(res.per_requirement[0]["fallback_reason"], "LLM not configured")
        finally:
            restore()

    def test_llm_disabled_flag(self):
        res = generate_for_requirements([Requirement("FR1", "Something shall happen")], None, CircuitBreaker())
        self.assertEqual({c["type"] for c in res.test_cases}, {"positive", "negative", "boundary"})

    def test_missing_types_topped_up_from_template(self):
        only_pos = json.dumps([{"title": "ok", "type": "positive", "steps": ["a"], "expected_result": "e"}])
        llm = self.client(lambda p: self.wrap(only_pos))
        res = generate_for_requirements([Requirement("FR1", "Limit is 10 items")], llm, CircuitBreaker())
        types = {c["type"]: c["source"] for c in res.test_cases}
        self.assertEqual(types, {"positive": "llm", "negative": "template", "boundary": "template"})
        self.assertTrue(res.warnings)

    def test_raw_pii_never_reaches_llm_payload(self):
        llm = self.client(lambda p: self.wrap(llm_ok_json()))
        req = Requirement("FR9", "Notify rahim.uddin@gmail.com and call 01712345678 when order ships")
        generate_for_requirements([req], llm, CircuitBreaker())
        blob = json.dumps(self.sent)
        self.assertNotIn("rahim.uddin@gmail.com", blob)
        self.assertNotIn("01712345678", blob)
        self.assertIn("[EMAIL]", blob)

    def test_every_requirement_gets_at_least_one_case(self):
        llm = self.client(lambda p: self.wrap(json.dumps([{"title": "", "type": "x"}])))
        res = generate_for_requirements([Requirement("A", "a shall b"), Requirement("B", "c shall d")], llm,
                                        CircuitBreaker(failure_threshold=50), max_retries=0)
        self.assertEqual({c["requirement_id"] for c in res.test_cases}, {"A", "B"})

    def test_audit_log_written_redacted(self):
        llm = self.client(lambda p: self.wrap(llm_ok_json()))
        generate_for_requirements([Requirement("FR9", "Email a@b.com when done")], llm, CircuitBreaker())
        with open(get_settings().audit_log_path) as fh:
            log = fh.read()
        self.assertIn("llm_call", log)
        self.assertNotIn("a@b.com", log)


if __name__ == "__main__":
    unittest.main()
