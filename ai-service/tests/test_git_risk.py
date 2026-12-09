import os
import shutil
import subprocess
import tempfile
import unittest

from app.errors import InputValidationError, RepoError
from app.services.git_risk import analyze_repo, module_of, resolve_repo
from tests.helpers import set_env


def git(repo, *args, env=None):
    e = {**os.environ, "GIT_AUTHOR_NAME": "Dev", "GIT_COMMITTER_NAME": "Dev", **(env or {})}
    subprocess.run(["git", "-C", repo, *args], check=True, capture_output=True, env=e)


def commit(repo, files: dict, msg, author="dev1@example.com"):
    for path, content in files.items():
        full = os.path.join(repo, path)
        os.makedirs(os.path.dirname(full), exist_ok=True)
        with open(full, "a") as fh:
            fh.write(content)
    git(repo, "add", "-A")
    git(repo, "commit", "-q", "-m", msg, env={"GIT_AUTHOR_EMAIL": author, "GIT_COMMITTER_EMAIL": author})


class GitRiskTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.base = tempfile.mkdtemp()
        cls.repo = os.path.join(cls.base, "shop")
        os.makedirs(cls.repo)
        subprocess.run(["git", "init", "-q", cls.repo], check=True)
        git(cls.repo, "config", "user.name", "Dev")
        git(cls.repo, "config", "user.email", "dev@example.com")
        # "payment": many commits, many bug fixes, several authors, big churn
        for i in range(8):
            commit(cls.repo, {"payment/pay.py": "line\n" * 40, "payment/util.py": "x\n" * 5},
                   f"fix: payment bug #{i}", author=f"dev{i % 3}@example.com")
        # "auth": a few commits
        for i in range(3):
            commit(cls.repo, {"auth/login.py": "line\n" * 10}, f"add auth feature {i}")
        # "docs": one tiny commit
        commit(cls.repo, {"docs/readme.md": "hi\n"}, "docs")
        commit(cls.repo, {"README.md": "root\n"}, "root file")
        cls.restore = set_env(GIT_REPOS_BASE=cls.base)

    @classmethod
    def tearDownClass(cls):
        cls.restore()
        shutil.rmtree(cls.base, ignore_errors=True)

    def test_ranking_and_levels(self):
        out = analyze_repo(self.repo, backend="cli")
        order = out["module_order"]
        self.assertEqual(order[0], "payment")
        self.assertLess(order.index("payment"), order.index("auth"))
        self.assertLess(order.index("auth"), order.index("docs"))
        pay = out["modules"][0]
        self.assertEqual(pay["risk_level"], "high")
        self.assertEqual(pay["color"], "red")
        self.assertEqual(pay["metrics"]["commits"], 8)
        self.assertEqual(pay["metrics"]["bugfix_commits"], 8)
        self.assertEqual(pay["metrics"]["authors"], 3)
        self.assertEqual(pay["metrics"]["churn_lines"], 8 * 45)
        self.assertTrue(all(0 <= m["risk_score"] <= 100 for m in out["modules"]))
        self.assertIn("(root)", order)

    def test_no_author_identity_leaked(self):
        self.assertNotIn("example.com", str(analyze_repo(self.repo, backend="cli")))

    def test_test_ordering_by_module_risk(self):
        tests = [{"id": "t_docs", "module": "docs"}, {"id": "t_pay", "module": "payment"},
                 {"id": "t_auth", "module": "auth"}, {"id": "t_unknown", "module": "zzz"}]
        out = analyze_repo(self.repo, tests=tests, backend="cli")
        self.assertEqual([t["id"] for t in out["ordered_tests"]], ["t_pay", "t_auth", "t_docs", "t_unknown"])
        self.assertEqual(out["tests_without_module_score"], ["t_unknown"])

    def test_module_depth(self):
        self.assertEqual(module_of("payment/api/x.py", 2), "payment/api")
        self.assertEqual(module_of("payment/x.py", 2), "(root)")

    def test_path_traversal_and_non_repo_rejected(self):
        for bad in ("../", "/etc", "/tmp", os.path.join(self.repo, "..", "..")):
            with self.assertRaises(RepoError):
                resolve_repo(bad)
        os.makedirs(os.path.join(self.base, "plain"), exist_ok=True)
        with self.assertRaises(RepoError):
            resolve_repo("plain")

    def test_relative_path_under_base_ok(self):
        self.assertEqual(resolve_repo("shop"), resolve_repo(self.repo))

    def test_requires_base_configured(self):
        restore = set_env(GIT_REPOS_BASE="")
        try:
            with self.assertRaises(RepoError):
                resolve_repo(self.repo)
        finally:
            restore()

    def test_invalid_params(self):
        with self.assertRaises(InputValidationError):
            analyze_repo(self.repo, module_depth=0)
        with self.assertRaises(InputValidationError):
            analyze_repo(self.repo, since_days=0)

    def test_empty_repo_errors(self):
        empty = os.path.join(self.base, "empty")
        os.makedirs(empty)
        subprocess.run(["git", "init", "-q", empty], check=True)
        with self.assertRaises(RepoError):
            analyze_repo(empty, backend="cli")

    def test_gitpython_backend_error_when_missing(self):
        import app.services.git_risk as gr
        if gr._gitpython is None:
            with self.assertRaises(RepoError):
                analyze_repo(self.repo, backend="gitpython")
        else:
            self.assertEqual(analyze_repo(self.repo, backend="gitpython")["module_order"][0], "payment")


if __name__ == "__main__":
    unittest.main()
