"""Module 6: module-level risk scoring from Git history.

Honest description: this is a transparent *heuristic* (weighted, scaled change-metrics), with scikit-learn used
for feature scaling. There are no labelled defect data in the project, so no supervised model is trained.
Scores are RELATIVE to the other modules in the same repository (the riskiest module is near 100).
"""
from __future__ import annotations

import hashlib
import os
import re
import subprocess
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Optional

import numpy as np
from sklearn.preprocessing import MaxAbsScaler

from app.config import get_settings
from app.errors import InputValidationError, RepoError

try:  # GitPython is the preferred backend; the git CLI is the fallback
    import git as _gitpython  # type: ignore
except ImportError:  # pragma: no cover - depends on environment
    _gitpython = None

BUGFIX_RE = re.compile(r"\b(fix(es|ed)?|bug|hotfix|defect|patch|regress\w*|issue|crash|error)\b", re.I)
WEIGHTS = {"churn": 0.25, "commits": 0.20, "bugfix_commits": 0.25, "authors": 0.10, "recent_commits": 0.20}
HIGH, MEDIUM = 66.0, 33.0
MAX_COMMITS = 5000


@dataclass
class CommitInfo:
    sha: str
    author: str  # hashed, so no developer e-mail/name is exposed
    date: datetime
    message: str
    files: dict  # path -> (insertions, deletions)


def resolve_repo(repo_path: str) -> Path:
    """Only repositories inside GIT_REPOS_BASE may be analysed (blocks path traversal / arbitrary reads)."""
    base = get_settings().git_repos_base
    if not base:
        raise RepoError("GIT_REPOS_BASE is not configured")
    if not repo_path or "\x00" in repo_path:
        raise RepoError("Invalid repository path")
    base_p = Path(base).resolve()
    p = Path(repo_path)
    p = (base_p / p).resolve() if not p.is_absolute() else p.resolve()
    if base_p != p and base_p not in p.parents:
        raise RepoError("Repository path is outside the allowed base directory")
    if not (p / ".git").exists():
        raise RepoError("Not a Git repository")
    return p


def _anon(s: str) -> str:
    return hashlib.sha256(s.strip().lower().encode()).hexdigest()[:10]


def _commits_cli(repo: Path, since_days: Optional[int], max_commits: int) -> list[CommitInfo]:
    cmd = ["git", "-C", str(repo), "log", f"--max-count={max_commits}", "--numstat", "--no-renames",
           "--pretty=format:%x1e%H%x1f%ae%x1f%aI%x1f%s"]
    if since_days:
        cmd.insert(5, f"--since={since_days}.days.ago")
    env = {**os.environ, "GIT_TERMINAL_PROMPT": "0"}
    try:
        out = subprocess.run(cmd, capture_output=True, text=True, timeout=60, env=env, check=False)
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise RepoError(f"git failed: {type(exc).__name__}") from exc
    if out.returncode != 0:
        raise RepoError("git log failed (empty or unreadable repository?)")
    commits = []
    for block in out.stdout.split("\x1e"):
        if not block.strip():
            continue
        head, _, rest = block.partition("\n")
        parts = head.split("\x1f")
        if len(parts) < 4:
            continue
        files = {}
        for line in rest.splitlines():
            m = re.match(r"^(\d+|-)\t(\d+|-)\t(.+)$", line)
            if m:
                a = int(m.group(1)) if m.group(1) != "-" else 0
                d = int(m.group(2)) if m.group(2) != "-" else 0
                files[m.group(3)] = (a, d)
        commits.append(CommitInfo(parts[0], _anon(parts[1]), datetime.fromisoformat(parts[2]), parts[3], files))
    return commits


def _commits_gitpython(repo: Path, since_days: Optional[int], max_commits: int) -> list[CommitInfo]:
    r = _gitpython.Repo(str(repo))
    kwargs = {"max_count": max_commits}
    if since_days:
        kwargs["since"] = f"{since_days}.days.ago"
    commits = []
    try:
        for c in r.iter_commits(**kwargs):
            files = {p: (s.get("insertions", 0), s.get("deletions", 0)) for p, s in c.stats.files.items()}
            commits.append(CommitInfo(c.hexsha, _anon(c.author.email or c.author.name or ""),
                                      c.authored_datetime, c.summary or "", files))
    except Exception as exc:
        raise RepoError(f"GitPython failed: {type(exc).__name__}") from exc
    return commits


def collect_commits(repo: Path, since_days: Optional[int] = None, max_commits: int = MAX_COMMITS,
                    backend: str = "auto") -> list[CommitInfo]:
    if backend == "gitpython" or (backend == "auto" and _gitpython is not None):
        if _gitpython is None:
            raise RepoError("GitPython is not installed")
        return _commits_gitpython(repo, since_days, max_commits)
    return _commits_cli(repo, since_days, max_commits)


def module_of(path: str, depth: int = 1) -> str:
    parts = path.replace("\\", "/").split("/")
    return "/".join(parts[:depth]) if len(parts) > depth else "(root)"


def score_modules(commits: list[CommitInfo], depth: int = 1, recent_days: int = 30,
                  now: Optional[datetime] = None) -> list[dict]:
    if not commits:
        raise RepoError("Repository has no commits in the selected range")
    now = now or max(c.date for c in commits)
    recent_cut = now - timedelta(days=recent_days)
    agg: dict = {}
    for c in commits:
        mods = {}
        for path, (a, d) in c.files.items():
            m = module_of(path, depth)
            mods.setdefault(m, []).append((path, a + d))
        for m, items in mods.items():
            e = agg.setdefault(m, {"commits": 0, "churn": 0, "authors": set(), "bugfix_commits": 0,
                                   "recent_commits": 0, "files": set()})
            e["commits"] += 1
            e["churn"] += sum(x[1] for x in items)
            e["authors"].add(c.author)
            e["files"].update(x[0] for x in items)
            if BUGFIX_RE.search(c.message):
                e["bugfix_commits"] += 1
            if c.date >= recent_cut:
                e["recent_commits"] += 1
    if not agg:
        raise RepoError("No file changes found in history")
    names = sorted(agg)
    feats = ["churn", "commits", "bugfix_commits", "authors", "recent_commits"]
    X = np.array([[np.log1p(len(agg[n]["authors"]) if f == "authors" else agg[n][f]) for f in feats] for n in names])
    Xs = MaxAbsScaler().fit_transform(X)
    results = []
    for i, n in enumerate(names):
        score = float(sum(Xs[i, j] * WEIGHTS[f] for j, f in enumerate(feats)) * 100)
        e = agg[n]
        results.append({
            "module": n, "risk_score": round(score, 1),
            "risk_level": "high" if score >= HIGH else "medium" if score >= MEDIUM else "low",
            "color": "red" if score >= HIGH else "yellow" if score >= MEDIUM else "green",
            "metrics": {"commits": e["commits"], "churn_lines": e["churn"], "authors": len(e["authors"]),
                        "bugfix_commits": e["bugfix_commits"], "recent_commits": e["recent_commits"],
                        "files_touched": len(e["files"])}})
    return sorted(results, key=lambda r: (-r["risk_score"], r["module"]))


def analyze_repo(repo_path: str, since_days: Optional[int] = None, module_depth: int = 1,
                 tests: Optional[list] = None, backend: str = "auto") -> dict:
    if module_depth < 1 or module_depth > 5:
        raise InputValidationError("module_depth must be between 1 and 5")
    if since_days is not None and since_days < 1:
        raise InputValidationError("since_days must be >= 1")
    repo = resolve_repo(repo_path)
    modules = score_modules(collect_commits(repo, since_days, backend=backend), module_depth)
    out = {"method": "heuristic_v1 (weighted change metrics, MaxAbs-scaled; relative within this repo)",
           "weights": WEIGHTS, "modules": modules, "module_order": [m["module"] for m in modules]}
    if tests:
        score = {m["module"]: m["risk_score"] for m in modules}
        ordered = sorted(tests, key=lambda t: (-score.get(str(t.get("module")), -1.0), str(t.get("id"))))
        out["ordered_tests"] = [{"id": t.get("id"), "module": t.get("module"),
                                 "risk_score": score.get(str(t.get("module")))} for t in ordered]
        out["tests_without_module_score"] = [t.get("id") for t in tests if str(t.get("module")) not in score]
    return out
