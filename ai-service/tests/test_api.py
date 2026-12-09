"""HTTP-layer tests. They need fastapi + httpx; they are SKIPPED (not passed) when those are not installed."""
import json
import os
import unittest

try:
    from fastapi.testclient import TestClient
    from app.main import app
    HAVE_FASTAPI = True
except Exception:  # pragma: no cover
    HAVE_FASTAPI = False

from tests.helpers import SECRET, audit_tmp, llm_ok_json, set_env

H = {"X-Service-Token": "tok-123"}


@unittest.skipUnless(HAVE_FASTAPI, "fastapi/httpx not installed")
class ApiTests(unittest.TestCase):
    def setUp(self):
        self.restore = set_env(SERVICE_TOKEN="tok-123", LLM_API_KEY="", PII_MASK_SECRET=SECRET,
                               AI_AUDIT_LOG=audit_tmp(), EMBEDDING_PROVIDER="local")
        self.c = TestClient(app)

    def tearDown(self):
        self.restore()

    def test_health_open_but_api_needs_token(self):
        self.assertEqual(self.c.get("/health").status_code, 200)
        self.assertEqual(self.c.post("/api/security/validate-url", json={"url": "http://x.com"}).status_code, 401)
        self.assertEqual(self.c.post("/api/security/validate-url", json={"url": "http://x.com"},
                                     headers={"X-Service-Token": "wrong"}).status_code, 401)

    def test_fails_closed_without_configured_token(self):
        r2 = set_env(SERVICE_TOKEN="")
        try:
            self.assertEqual(self.c.get("/api/ai/circuit-breaker", headers=H).status_code, 503)
        finally:
            r2()

    def test_generate_tests_template_fallback(self):
        r = self.c.post("/api/ai/generate-tests", headers=H, json={"requirements": [
            {"id": "FR1", "text": "Users shall register with a password of at least 8 characters"}]})
        self.assertEqual(r.status_code, 200, r.text)
        body = r.json()
        self.assertEqual({t["type"] for t in body["test_cases"]}, {"positive", "negative", "boundary"})
        self.assertEqual(body["per_requirement"][0]["fallback_reason"], "LLM not configured")

    def test_generate_tests_from_srs_and_validation(self):
        with open("sample_data/sample_srs.txt") as fh:
            r = self.c.post("/api/ai/generate-tests", headers=H, json={"srs_text": fh.read()})
        self.assertEqual(len(r.json()["requirements"]), 5)
        self.assertEqual(self.c.post("/api/ai/generate-tests", headers=H, json={}).status_code, 422)

    def test_match_endpoint(self):
        r = self.c.post("/api/ai/match-requirements", headers=H, json={
            "requirements": [{"id": "FR1", "text": "register with email and password"}],
            "test_cases": [{"id": "T1", "title": "Register with email and password"}]})
        self.assertEqual(r.status_code, 200, r.text)
        self.assertEqual(r.json()["coverage_percent"], 100.0)

    def test_mask_endpoint_end_to_end(self):
        with open("sample_data/sample_dump.sql") as fh:
            sql = fh.read()
        r = self.c.post("/api/privacy/mask", headers=H, json={"sql": sql})
        self.assertEqual(r.status_code, 200, r.text)
        body = r.json()
        self.assertTrue(body["committed"] and body["leak_scan"]["passed"])
        self.assertNotIn("rahim.uddin@example-mail.com", body["masked_sql"])
        r = self.c.post("/api/privacy/detect", headers=H, json={"sql": sql})
        self.assertEqual(r.json()["count"], 3)

    def test_bad_sql_is_422_and_missing_secret_500(self):
        self.assertEqual(self.c.post("/api/privacy/detect", headers=H, json={"sql": "INSERT INTO t VALUES (1)"}).status_code, 422)
        r2 = set_env(PII_MASK_SECRET="")
        try:
            r = self.c.post("/api/privacy/mask", headers=H, json={"sql": "CREATE TABLE users (email text); INSERT INTO users VALUES ('a@b.com');"})
            self.assertEqual(r.status_code, 500)
        finally:
            r2()

    def test_validate_url_endpoint(self):
        r = self.c.post("/api/security/validate-url", headers=H, json={"url": "http://169.254.169.254/"})
        self.assertEqual(r.status_code, 200)
        self.assertFalse(r.json()["allowed"])
        self.assertEqual(self.c.post("/api/security/trace-redirects", headers=H,
                                     json={"url": "http://8.8.8.8/"}).status_code, 422)  # ownership not confirmed

    def test_readiness_endpoint(self):
        r = self.c.post("/api/ai/readiness-summary", headers=H, json={"coverage_percent": 30})
        self.assertEqual(r.json()["status"], "not_ready")


if __name__ == "__main__":
    unittest.main()
