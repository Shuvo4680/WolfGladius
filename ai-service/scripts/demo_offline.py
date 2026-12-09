"""Runs the core modules on the sample data without FastAPI/network. Usage: python scripts/demo_offline.py"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app.services.circuit_breaker import CircuitBreaker
from app.services.embeddings import TfidfEmbedder
from app.services.leak_scan import scan_dump
from app.services.masking import mask_dump
from app.services.matching import match_requirements
from app.services.pii_detector import detect_pii
from app.services.sql_dump import parse_dump
from app.services.ssrf import validate_url
from app.errors import SSRFError
from app.services.test_generation import extract_requirements, generate_for_requirements

SECRET = os.getenv("PII_MASK_SECRET") or "demo-secret-do-not-use-in-prod-123456"
here = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

print("== 1/2 Test generation (no LLM configured -> template fallback)")
reqs = extract_requirements(open(os.path.join(here, "sample_data/sample_srs.txt")).read())
gen = generate_for_requirements(reqs, None, CircuitBreaker())
print(f"{len(reqs)} requirements -> {len(gen.test_cases)} pending test cases; sources:",
      sorted({c['source'] for c in gen.test_cases}))

print("\n== 3 Matching + coverage gaps (local TF-IDF embeddings)")
tests = [{"id": c["temp_id"], "title": c["title"], "steps": c["steps"], "expected_result": c["expected_result"]}
         for c in gen.test_cases if c["requirement_id"] != "FR3"]  # drop FR3's tests to create a gap
m = match_requirements([{"id": r.id, "text": r.text} for r in reqs], tests, TfidfEmbedder())
print("coverage:", m["coverage_percent"], "% | uncovered:", m["uncovered_requirement_ids"])

print("\n== 4/5 PII detect + mask + leak scan")
dump = parse_dump(open(os.path.join(here, "sample_data/sample_dump.sql")).read())
findings = detect_pii(dump)
print("detected:", [(f["table"], f["column"], f["pii_type"], f["confidence"]) for f in findings])
print("leak scan BEFORE masking:", scan_dump(dump)["total_leaks"], "leaks")
res = mask_dump(dump, findings, SECRET)
after = scan_dump(res.dump, res.original_values)
print("masked cells:", json.dumps(res.stats), "| embedded:", res.embedded_masked)
print("FK checks:", [(c["table"], c["columns"], c["preserved"]) for c in res.fk_checks])
print("leak scan AFTER masking:", after["total_leaks"], "leaks | passed:", after["passed"])
print(res.dump.to_sql().split("INSERT INTO `customers`")[1].split("INSERT INTO `products`")[0][:420])

print("== 8 SSRF")
for u in ("http://127.0.0.1/", "http://169.254.169.254/latest/meta-data/", "http://2130706433/", "file:///etc/passwd",
          "http://8.8.8.8/"):
    try:
        validate_url(u)
        print("ALLOWED", u)
    except SSRFError as e:
        print("BLOCKED", u, "->", e)
