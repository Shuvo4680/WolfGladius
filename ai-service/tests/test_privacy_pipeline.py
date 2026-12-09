import unittest

from app.errors import MaskingError, SQLParseError
from app.services import masking
from app.services.leak_scan import scan_dump
from app.services.masking import is_masked_token, mask_dump, pseudonym
from app.services.pii_detector import detect_pii
from app.services.sql_dump import parse_dump, split_statements
from tests.helpers import SECRET

with open("sample_data/sample_dump.sql") as _fh:
    SAMPLE = _fh.read()

EMAIL_FK_SQL = """
CREATE TABLE accounts (email varchar(100) PRIMARY KEY, full_name varchar(50));
CREATE TABLE logins (id int PRIMARY KEY, account_email varchar(100),
  FOREIGN KEY (account_email) REFERENCES accounts(email));
INSERT INTO accounts VALUES ('a@x.com','Aminul Haque'),('b@x.com','Babul Mia');
INSERT INTO logins VALUES (1,'a@x.com'),(2,'a@x.com'),(3,'b@x.com');
"""


class ParserTests(unittest.TestCase):
    def test_semicolons_quotes_and_comments(self):
        sql = "-- c\nINSERT INTO t (a,b) VALUES ('x;y','it''s'); /* c */ SELECT 1;"
        self.assertEqual(len(split_statements(sql)), 2)
        d = parse_dump("CREATE TABLE t (a text, b text);" + sql)
        self.assertEqual(d.dataframe("t").values.tolist(), [["x;y", "it's"]])

    def test_roundtrip(self):
        d = parse_dump(SAMPLE)
        d2 = parse_dump(d.to_sql())
        for t in d.tables:
            self.assertEqual(d.dataframe(t).values.tolist(), d2.dataframe(t).values.tolist())
        self.assertEqual(d.dataframe("customers")["full_name"][2], "John O'Neil")

    def test_fk_and_pk_parsed(self):
        d = parse_dump(SAMPLE)
        self.assertEqual(d.tables["orders"].primary_key, ["id"])
        self.assertEqual({(f.columns[0], f.ref_table) for f in d.tables["orders"].foreign_keys},
                         {("customer_id", "customers"), ("product_id", "products")})

    def test_errors(self):
        for bad in ("", "INSERT INTO t VALUES (1)", "CREATE TABLE t (a int); INSERT INTO t VALUES (1,2);",
                    "CREATE TABLE t (a int); INSERT INTO t VALUES ('abc);",
                    "CREATE TABLE t (a int); INSERT INTO t (a) SELECT 1"):
            with self.assertRaises(SQLParseError):
                parse_dump(bad)


class DetectionTests(unittest.TestCase):
    def test_detects_name_email_phone_only(self):
        found = {(f["table"], f["column"]): f["pii_type"] for f in detect_pii(parse_dump(SAMPLE))}
        self.assertEqual(found, {("customers", "full_name"): "name", ("customers", "email"): "email",
                                 ("customers", "phone"): "phone"})

    def test_product_name_not_flagged_and_confidence_present(self):
        findings = detect_pii(parse_dump(SAMPLE))
        self.assertNotIn("products", {f["table"] for f in findings})
        self.assertTrue(all(0.5 <= f["confidence"] <= 1 for f in findings))

    def test_value_based_detection_without_column_hint(self):
        d = parse_dump("CREATE TABLE t (id int, c1 text); INSERT INTO t VALUES (1,'a@b.com'),(2,'c@d.org');")
        self.assertEqual(detect_pii(d)[0]["pii_type"], "email")

    def test_generic_name_in_person_table_only(self):
        d = parse_dump("CREATE TABLE users (id int, name text); INSERT INTO users VALUES (1,'Ali Khan');")
        self.assertEqual(detect_pii(d)[0]["pii_type"], "name")


class MaskingTests(unittest.TestCase):
    def setUp(self):
        self.dump = parse_dump(SAMPLE)
        self.findings = detect_pii(self.dump)

    def test_100_percent_masked_and_postscan_zero(self):
        res = mask_dump(self.dump, self.findings, SECRET)
        sql = res.dump.to_sql()
        for original in ("Rahim Uddin", "rahim.uddin@example-mail.com", "01712345678", "+8801812345678",
                         "karima@sample-mail.org", "John O\\'Neil", "john.oneil@sample-mail.org"):
            self.assertNotIn(original, sql)
        self.assertEqual(res.stats["customers"], {"full_name": 3, "email": 3, "phone": 2})
        self.assertEqual(res.embedded_masked, 2)  # phone + email inside orders.note
        scan = scan_dump(res.dump, res.original_values)
        self.assertTrue(scan["passed"], scan)
        self.assertEqual(scan["total_leaks"], 0)

    def test_non_pii_untouched_and_nulls_preserved(self):
        res = mask_dump(self.dump, self.findings, SECRET)
        self.assertEqual(res.dump.dataframe("products").values.tolist(), self.dump.dataframe("products").values.tolist())
        self.assertIsNone(res.dump.dataframe("customers")["phone"][2])
        self.assertIsNone(res.dump.dataframe("orders")["note"][2])
        self.assertEqual(res.dump.dataframe("customers")["city"].tolist(), ["Dhaka", "Chattogram", "Khulna"])

    def test_original_dump_object_not_mutated(self):
        before = self.dump.to_sql()
        mask_dump(self.dump, self.findings, SECRET)
        self.assertEqual(self.dump.to_sql(), before)

    def test_foreign_keys_preserved(self):
        res = mask_dump(self.dump, self.findings, SECRET)
        self.assertTrue(res.fk_checks and all(c["preserved"] for c in res.fk_checks))
        self.assertEqual(res.dump.dataframe("orders")[["customer_id", "product_id"]].values.tolist(),
                         self.dump.dataframe("orders")[["customer_id", "product_id"]].values.tolist())

    def test_fk_on_pii_column_stays_consistent(self):
        d = parse_dump(EMAIL_FK_SQL)
        res = mask_dump(d, detect_pii(d), SECRET)
        accounts = set(res.dump.dataframe("accounts")["email"])
        logins = res.dump.dataframe("logins")["account_email"].tolist()
        self.assertTrue(set(logins) <= accounts)
        self.assertEqual(logins[0], logins[1])          # same original -> same pseudonym
        self.assertNotEqual(logins[0], logins[2])       # different originals stay different
        self.assertTrue(all(is_masked_token(x) for x in logins))
        self.assertTrue(scan_dump(res.dump, res.original_values)["passed"])

    def test_fk_column_propagation_when_only_parent_detected(self):
        sql = ("CREATE TABLE p (email varchar(50) PRIMARY KEY);"
               "CREATE TABLE c (id int, ref varchar(50), FOREIGN KEY (ref) REFERENCES p(email));"
               "INSERT INTO p VALUES ('a@x.com'); INSERT INTO c VALUES (1,'a@x.com');")
        d = parse_dump(sql)
        res = mask_dump(d, [f for f in detect_pii(d) if f["table"] == "p"], SECRET)
        self.assertIn("c.ref", res.propagated_columns)
        self.assertEqual(res.dump.dataframe("c")["ref"][0], res.dump.dataframe("p")["email"][0])

    def test_deterministic_and_secret_dependent(self):
        self.assertEqual(pseudonym("email", "A@x.com ", SECRET), pseudonym("email", "a@x.com", SECRET))
        self.assertNotEqual(pseudonym("email", "a@x.com", SECRET), pseudonym("email", "a@x.com", SECRET + "z"))

    def test_idempotent_on_masked_output(self):
        once = mask_dump(self.dump, self.findings, SECRET).dump
        twice = mask_dump(once, detect_pii(once), SECRET).dump
        self.assertEqual(once.to_sql(), twice.to_sql())

    def test_numeric_phone_column(self):
        d = parse_dump("CREATE TABLE t (id int, phone bigint); INSERT INTO t VALUES (1, 1712345678901);")
        res = mask_dump(d, detect_pii(d), SECRET)
        self.assertLessEqual(len(str(res.dump.dataframe("t")["phone"][0])), 8)
        self.assertTrue(scan_dump(res.dump)["passed"])

    def test_missing_or_short_secret_refused(self):
        for s in ("", "short"):
            with self.assertRaises(MaskingError):
                mask_dump(self.dump, self.findings, s)

    def test_integrity_failure_rolls_back(self):
        original = masking._fk_snapshot
        calls = {"n": 0}

        def flaky(dump):
            calls["n"] += 1
            snap = original(dump)
            if calls["n"] == 2:  # corrupt the "after" snapshot
                snap = {k: [not x if x is not None else x for x in v] for k, v in snap.items()}
            return snap
        masking._fk_snapshot = flaky
        try:
            before = self.dump.to_sql()
            with self.assertRaises(MaskingError):
                mask_dump(self.dump, self.findings, SECRET)
            self.assertEqual(self.dump.to_sql(), before)
        finally:
            masking._fk_snapshot = original

    def test_unexpected_exception_becomes_masking_error(self):
        bad = [{"table": "customers", "column": "email", "pii_type": "email"}]
        orig = masking.pseudonym
        masking.pseudonym = lambda *a, **k: (_ for _ in ()).throw(RuntimeError("boom"))
        try:
            with self.assertRaises(MaskingError):
                mask_dump(self.dump, bad, SECRET)
        finally:
            masking.pseudonym = orig


class LeakScanTests(unittest.TestCase):
    def test_unmasked_dump_fails_scan(self):
        scan = scan_dump(parse_dump(SAMPLE))
        self.assertFalse(scan["passed"])
        self.assertGreaterEqual(scan["by_type"]["email"], 3)
        self.assertGreaterEqual(scan["by_type"]["phone"], 2)
        self.assertGreaterEqual(scan["by_type"]["name"], 3)

    def test_report_never_contains_raw_values(self):
        import json
        report = json.dumps(scan_dump(parse_dump(SAMPLE)))
        for raw in ("rahim.uddin@example-mail.com", "01712345678", "Rahim Uddin", "karima@sample-mail.org"):
            self.assertNotIn(raw, report)

    def test_partial_masking_leak_in_free_text_detected(self):
        res = mask_dump(parse_dump(SAMPLE), detect_pii(parse_dump(SAMPLE)), SECRET, mask_embedded=False)
        scan = scan_dump(res.dump)
        self.assertFalse(scan["passed"])
        self.assertTrue(all(l["table"] == "orders" for l in scan["leaks"]))

    def test_known_original_value_in_freetext_detected(self):
        d = parse_dump("CREATE TABLE t (id int, note text); INSERT INTO t VALUES (1,'Spoke with Rahim Uddin today');")
        scan = scan_dump(d, known_values=["Rahim Uddin"])
        self.assertEqual(scan["by_type"]["known_value"], 1)

    def test_clean_dump_passes(self):
        self.assertTrue(scan_dump(parse_dump("CREATE TABLE t (id int, v text); INSERT INTO t VALUES (1,'hello');"))["passed"])


if __name__ == "__main__":
    unittest.main()
