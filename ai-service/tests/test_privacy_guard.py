import unittest

from app.errors import PIIBlockedError
from app.services.privacy_guard import (assert_no_pii, contains_pii, find_phones, redact_text, sanitize_for_external)


class PrivacyGuardTests(unittest.TestCase):
    def test_redacts_email_and_bd_phone(self):
        out, c = redact_text("Mail rahim@gmail.com or call 01712345678 / +8801812345678")
        self.assertNotIn("@", out)
        self.assertNotRegex(out, r"\d{10}")
        self.assertEqual((c["email"], c["phone"]), (1, 2))

    def test_dates_and_short_ids_are_not_phones(self):
        self.assertEqual(find_phones("Due 2026-12-06, student 232-35-112, 50 users in 2 seconds"), [])

    def test_extra_terms_redacted_case_insensitive(self):
        out, c = redact_text("Customer Rahim Uddin ordered", extra_terms=["rahim uddin"])
        self.assertNotIn("Rahim", out)
        self.assertEqual(c["term"], 1)

    def test_assert_no_pii_blocks(self):
        with self.assertRaises(PIIBlockedError):
            assert_no_pii("contact a@b.com")
        assert_no_pii("The system shall accept 8 characters")

    def test_sanitize_returns_clean_text(self):
        out, _ = sanitize_for_external("user a@b.com logs in")
        self.assertFalse(contains_pii(out))


if __name__ == "__main__":
    unittest.main()
