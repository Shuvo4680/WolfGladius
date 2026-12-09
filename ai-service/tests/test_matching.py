import unittest

from app.errors import InputValidationError, LLMError, PIIBlockedError
from app.services.embeddings import HttpEmbedder, TfidfEmbedder
from app.services.matching import match_requirements
from app.config import Settings, get_settings
from tests.helpers import set_env

REQS = [
    {"id": "FR1", "text": "The system shall allow users to register with an email address and password"},
    {"id": "FR2", "text": "The system shall lock an account after 5 failed login attempts"},
    {"id": "FR3", "text": "The system shall generate a PDF invoice report for each order"},
]
TESTS = [
    {"id": "T1", "title": "Register user with valid email and password", "steps": ["open registration form"],
     "expected_result": "account created"},
    {"id": "T2", "title": "Account locked after failed login attempts", "steps": ["enter wrong password 5 times"],
     "expected_result": "account is locked"},
    {"id": "T3", "title": "Unrelated gardening watering schedule", "steps": ["water plants"], "expected_result": "wet"},
]


class MatchingTests(unittest.TestCase):
    def test_links_gaps_and_coverage(self):
        r = match_requirements(REQS, TESTS, TfidfEmbedder(), threshold=0.2)
        best = {x["requirement_id"]: x["test_case_ids"] for x in r["rtm"]}
        self.assertEqual(best["FR1"][0], "T1")
        self.assertEqual(best["FR2"][0], "T2")
        self.assertEqual(r["uncovered_requirement_ids"], ["FR3"])
        self.assertEqual(r["coverage_percent"], 66.67)
        self.assertEqual(r["orphan_test_case_ids"], ["T3"])
        self.assertTrue(all("similarity" in l and 0 <= l["similarity"] <= 1 for l in r["links"]))
        self.assertTrue(all(l["status"] == "suggested" for l in r["links"]))

    def test_no_tests_means_all_gaps(self):
        r = match_requirements(REQS, [], TfidfEmbedder())
        self.assertEqual(r["coverage_percent"], 0.0)
        self.assertEqual(len(r["coverage_gaps"]), 3)

    def test_high_threshold_removes_links(self):
        r = match_requirements(REQS, TESTS, TfidfEmbedder(), threshold=0.99)
        self.assertEqual(r["links"], [])

    def test_validation(self):
        with self.assertRaises(InputValidationError):
            match_requirements([], TESTS, TfidfEmbedder())
        with self.assertRaises(InputValidationError):
            match_requirements(REQS, TESTS, TfidfEmbedder(), threshold=1.5)
        with self.assertRaises(InputValidationError):
            match_requirements(REQS + [REQS[0]], TESTS, TfidfEmbedder())
        with self.assertRaises(InputValidationError):
            match_requirements(REQS, TESTS + [TESTS[0]], TfidfEmbedder())

    def test_stop_word_only_text_does_not_crash(self):
        # Degenerate input must not crash. (Char n-grams keep stop words, so a similarity value is still produced;
        # we only assert the output is well-formed, not a particular match.)
        r = match_requirements([{"id": "A", "text": "the and of"}], [{"id": "T", "title": "the of"}], TfidfEmbedder())
        self.assertIn(r["coverage_percent"], (0.0, 100.0))
        self.assertTrue(all(0 <= l["similarity"] <= 1 for l in r["links"]))
        r = match_requirements([{"id": "A", "text": "!!! ???"}], [{"id": "T", "title": "..."}], TfidfEmbedder())
        self.assertEqual(r["coverage_percent"], 0.0)


class HttpEmbedderTests(unittest.TestCase):
    def setUp(self):
        self.restore = set_env(EMBEDDING_API_KEY="k", LLM_API_KEY="k")
        self.sent = []

    def tearDown(self):
        self.restore()

    def test_redacts_before_sending_and_orders_by_index(self):
        def transport(url, headers, payload, timeout):
            self.sent.append(payload)
            n = len(payload["input"])
            return {"data": [{"index": i, "embedding": [float(i), 1.0]} for i in reversed(range(n))]}
        emb = HttpEmbedder(transport=transport).embed(["mail a@b.com now", "call 01712345678"])
        self.assertEqual(emb.tolist(), [[0.0, 1.0], [1.0, 1.0]])
        blob = str(self.sent)
        self.assertNotIn("a@b.com", blob)
        self.assertNotIn("01712345678", blob)

    def test_missing_key_and_bad_shape(self):
        restore = set_env(EMBEDDING_API_KEY="", LLM_API_KEY="")
        try:
            with self.assertRaises(LLMError):
                HttpEmbedder(transport=lambda *a: {}).embed(["x"])
        finally:
            restore()
        with self.assertRaises(LLMError):
            HttpEmbedder(transport=lambda *a: {"nope": 1}).embed(["x"])


if __name__ == "__main__":
    unittest.main()
