import os
import tempfile

SECRET = "unit-test-secret-0123456789abcdef"


def set_env(**kw):
    """Set env vars for a test and return a restore function."""
    old = {k: os.environ.get(k) for k in kw}
    for k, v in kw.items():
        if v is None:
            os.environ.pop(k, None)
        else:
            os.environ[k] = v

    def restore():
        for k, v in old.items():
            if v is None:
                os.environ.pop(k, None)
            else:
                os.environ[k] = v
    return restore


def audit_tmp():
    return os.path.join(tempfile.mkdtemp(), "audit.jsonl")


def llm_ok_json():
    import json
    return json.dumps([
        {"title": "Register with valid data", "type": "positive", "steps": ["Open form", "Submit valid data"],
         "expected_result": "Account created", "priority": "high"},
        {"title": "Register with invalid email", "type": "negative", "steps": ["Open form", "Enter bad email"],
         "expected_result": "Error shown", "priority": "high"},
        {"title": "Password of exactly 8 characters", "type": "boundary", "steps": ["Enter 8 char password"],
         "expected_result": "Accepted", "priority": "medium"}])
