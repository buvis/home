"""Weekly Herdr repo audit. Only --apply can remove a linked checkout."""

import argparse
import getpass
import json
import os
import re
import shutil
import subprocess
import tempfile
import time
from datetime import UTC, datetime
from pathlib import Path
from typing import Never
from urllib.parse import urlencode

from postup.domain.discovery import discover_repos
from postup.settings import PostupSettings

HOME = Path.home()
SRC = HOME / "git/src"
STATE = HOME / ".local/state/herdr-automations"
PM = Path("docs/dev/project-management")
DAY = 86400
ERRORS = (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError)


def stop(reason: str) -> Never:
    raise ValueError(reason)


def run(*args: str, cwd: Path | None = None, timeout: int = 30) -> str:
    result = subprocess.run(args, check=False, cwd=cwd, capture_output=True, timeout=timeout,
                            env={**os.environ, "GIT_TERMINAL_PROMPT": "0", "GH_PROMPT_DISABLED": "1"})
    # Dotfiles status normally warns about files protected by Seatbelt.
    if result.returncode or (result.stderr and cwd != HOME):
        # Never copy remote URLs, credentials or file contents into the briefing.
        operation = args[4] if args[0] == "git" else args[1]
        detail = f"exited {result.returncode}" if result.returncode else "reported a warning"
        stop(f"{args[0]} {operation} {detail}")
    return result.stdout.decode()


def git(path: Path, *args: str) -> str:
    return run("git", "--no-optional-locks", "-c", "core.fsmonitor=false",
               *args, cwd=path, timeout=120).rstrip("\n")


def worktrees(repo: Path) -> list[dict[str, str]]:
    records = git(repo, "worktree", "list", "--porcelain", "-z").split("\0\0")
    return [dict(field.partition(" ")[::2] for field in block.split("\0"))
            for block in records if block]


def check_sessions(path: Path) -> None:
    data = json.loads(run("hc", "ls", "--json"))
    if not isinstance(data["terminals"], list) or not data["machines"] or any(
            machine["state"] != "connected" for machine in data["machines"]):
        stop("incomplete Herdr inventory")
    folders = [term["cwd"] for term in data["terminals"]]
    processes = run("/usr/sbin/lsof", "-nP", "-a", "-u", getpass.getuser(), "-d", "cwd", "-F0n")
    cwd = [s[1:] for s in processes.split("\0") if s.startswith("n")]
    if not cwd or any(not Path(p).is_absolute() for p in folders + cwd):
        stop("unknown process directory")
    if any(Path(p).resolve().is_relative_to(path) for p in folders + cwd):
        stop("open terminal or process")
    # Brush uses pgrep for its batch guard. Only exit 1 confirms no match.
    batch = subprocess.run(["/usr/bin/pgrep", "-f", r"(^|[ /])auto(claude|codex)( |$)"],
                           check=False, capture_output=True, timeout=10)
    if batch.returncode != 1 or batch.stderr:
        stop("Autopilot running or process check unavailable")


def check_remote(repo: Path, branch: str, tip: str) -> None:
    # Read the live default tip without changing local refs. A stale clone waits.
    name = repo.name
    if (repo.parent.parent != SRC / "github.com" or repo.parent.name not in ("buvis", "doogat", "tbouska")
            or name.startswith("herdr-fixture-") or not re.fullmatch(r"[A-Za-z0-9._-]+", name)):
        stop("outside managed GitHub projects")
    owner = repo.parent.name
    slug = f"{owner}/{name}"
    url = git(repo, "remote", "get-url", "--all", "origin")
    if url.removesuffix(".git") not in (f"git@github.com:{slug}", f"https://github.com/{slug}", f"ssh://git@github.com/{slug}"):
        stop("origin differs from project")
    api = f"repos/{slug}"
    metadata = json.loads(run("gh", "api", "--hostname", "github.com", api))
    if metadata["full_name"] != slug or metadata["default_branch"] != "master":
        stop("default branch unknown or changed")
    targets = [slug]
    if metadata["fork"] is True:
        parent = metadata["parent"]["full_name"]
        if not re.fullmatch(r"[A-Za-z0-9-]+/[A-Za-z0-9._-]+", parent):
            stop("unknown fork parent")
        targets.append(parent)
    elif metadata["fork"] is not False:
        stop("unknown fork status")
    remote = run("gh", "api", "--hostname", "github.com", api + "/commits/master", "--jq", ".sha").strip()
    if remote != git(repo, "rev-parse", "--verify", "refs/remotes/origin/master"):
        stop("origin/master needs a fetch")
    git(repo, "merge-base", "--is-ancestor", tip, remote)
    query = urlencode({"state": "open", "head": f"{owner}:{branch}"})
    for target in targets:
        if json.loads(run("gh", "api", "--hostname", "github.com", f"repos/{target}/pulls?{query}")) != []:
            stop("open PR or unknown PR state")


def check_project(repo: Path, path: Path, branch: str) -> None:
    for base in (repo, path):
        admin = Path(git(base, "rev-parse", "--absolute-git-dir"))
        markers = {"rebase-merge", "rebase-apply", "MERGE_HEAD", "CHERRY_PICK_HEAD",
                   "REVERT_HEAD", "BISECT_LOG", "sequencer", "shallow", "info/grafts"}
        if any((admin / m).exists() for m in markers) or any(admin.glob("*.lock")):
            stop("Git operation or lock")
        pm = base / PM
        plan = pm / "plans" / f"next-{branch.replace('/', '-')}.md"
        if plan.exists() or (pm / "plans/next.md").exists() or any((pm / "prds/wip").glob("*.md")):
            stop("plan or work in progress")
        state = pm / "autopilot/state.json"
        if state.exists() and json.loads(state.read_text())["phase"] != "done":
            stop("Autopilot state")
    if git(repo, "replace", "-l") or git(repo, "rev-parse", "--is-shallow-repository") != "false":
        stop("incomplete or replaced history")
    git(repo, "fsck", "--full", "--no-progress")


def check_local(repo: Path, path: Path, entry: dict[str, str], now: float) -> None:
    ref = entry.get("branch", "")
    if not ref.startswith("refs/heads/") or ref == "refs/heads/master":
        stop("detached or default branch")
    if "locked" in entry or "prunable" in entry:
        stop("locked or missing")
    if (path.parent != SRC / "worktrees" / repo.name or path.resolve(strict=True) != path
            or not (path / ".git").is_file() or (path / ".git").is_symlink()
            or git(path, "rev-parse", "--show-toplevel") != str(path)
            or git(path, "rev-parse", "--path-format=absolute", "--git-common-dir") != str(repo / ".git")
            or git(path, "symbolic-ref", "HEAD") != ref or git(path, "rev-parse", "HEAD") != entry["HEAD"]):
        stop("checkout identity changed or outside managed folder")
    if int(git(path, "log", "-1", "--format=%ct")) >= now - 14 * DAY:
        stop("recent commit")
    if git(repo, "rev-list", "--count", "refs/heads/master.." + entry["HEAD"]) != "0":
        stop("commits outside local master")
    if git(path, "status", "--porcelain=v1", "--ignored", "--untracked-files=all", "--ignore-submodules=none"):
        stop("local changes, untracked or ignored files")
    if (path / ".gitmodules").exists() or any(
            not item.startswith("H ") for item in git(path, "ls-files", "-v", "-z").split("\0") if item):
        stop("submodules or hidden index changes")
    if (not git(path, "reflog", "show", "-1", "--format=%H", "HEAD")
            or git(path, "reflog", "show", "--since=" + str(int(now - 14 * DAY)), "--format=%H", "HEAD")):
        stop("recent checkout activity")


def check_candidate(repo: Path, entry: dict[str, str], now: float) -> None:
    path = Path(entry["worktree"])
    branch = entry["branch"].removeprefix("refs/heads/")
    check_local(repo, path, entry, now)
    check_project(repo, path, branch)
    check_remote(repo, branch, entry["HEAD"])
    check_sessions(path)
    if entry not in worktrees(repo)[1:]:
        stop("registration changed")
    check_local(repo, path, entry, now)


def remove_checked(repo: Path, entry: dict[str, str], now: float, recovery: Path) -> str:
    path = Path(entry["worktree"])
    recovery.mkdir(parents=True, mode=0o700, exist_ok=True)
    saved = Path(tempfile.mkdtemp(dir=recovery, prefix=repo.name + "-"))
    (saved / "record.json").write_text(json.dumps({"repo": str(repo), **entry}, indent=2))
    shutil.copytree(path, saved / "files", symlinks=True)
    check_candidate(repo, entry, now)
    run("diff", "-qr", "--no-dereference", str(path), str(saved / "files"), timeout=120)
    git(repo, "worktree", "remove", "--", str(path))
    return str(saved)


def assess(repo: Path, entry: dict[str, str], now: float, *, apply: bool) -> dict | None:
    path = Path(entry["worktree"])
    row = {"path": str(path), "branch": entry.get("branch", "detached").removeprefix("refs/heads/")}
    try:
        tip = entry["HEAD"]
        stamp, subject = git(repo, "log", "-1", "--format=%ct %s", tip).partition(" ")[::2]
        if int(stamp) >= now - 14 * DAY and path.is_dir() and "prunable" not in entry:
            return None
        row.update(date=datetime.fromtimestamp(int(stamp), UTC).astimezone().date().isoformat(), subject=subject[:120], tip=tip)
        if "prunable" in entry or not path.is_dir():
            return {**row, "registration": "checkout missing or prunable"}
        if "branch" not in entry:
            stop("detached HEAD")
        check_candidate(repo, entry, now)
        if apply:
            return {**row, "removed": remove_checked(repo, entry, now, STATE / "worktree-recovery")}
    except ERRORS as error:
        return {**row, "keep": str(error)}
    else:
        return {**row, "eligible": True}


def repo_issues(repo: Path, now: float) -> list[str]:
    status = git(repo, "status", "--porcelain=v2", "--branch", "-uno").splitlines()
    age = now - int(git(repo, "log", "-1", "--format=%ct"))
    ahead, behind = next((line.split()[2:] for line in status if line.startswith("# branch.ab ")), (None, None))
    reasons = [] if "origin" in git(repo, "remote").splitlines() else ["no origin, identify owner"]
    if ahead and ahead != "+0" and behind != "-0":
        reasons.append("diverged")
    elif age > 7 * DAY and ahead != "+0":
        reasons.append("no upstream or upstream missing" if ahead is None else "unpushed")
    if age > 7 * DAY and any(line.startswith(("1 ", "2 ", "u ")) for line in status):
        reasons.append("staged or unstaged changes")
    return reasons


def scan_repo(repo: Path, now: float, result: dict, registered: set[Path], *, apply: bool) -> None:
    if not (repo / ".git/objects").is_dir():
        stop("missing .git/objects or linked checkout")
    trees = worktrees(repo)
    if not trees or trees[0].get("worktree") != str(repo) or not (repo / ".git").is_dir():
        stop("not a primary checkout")
    registered.update(Path(t["worktree"]) for t in trees[1:])
    issues = repo_issues(repo, now)
    branches = git(repo, "for-each-ref", "--format=%(committerdate:unix) %(refname:short) %(worktreepath)",
                   "refs/heads").splitlines()
    old = [name for line in branches for stamp, name, location in [line.split(" ", 2)]
           if not location and int(stamp) < now - 30 * DAY]
    rows = [r for t in trees[1:] if (r := assess(repo, t, now, apply=apply))]
    if issues or rows or old:
        result["projects"][str(repo.relative_to(SRC))] = {"issues": issues, "worktrees": rows, "old_branches": old}
    else:
        result["quiet"] += 1


def scan(*, apply: bool) -> dict:
    now = time.time()
    warnings = []
    roots = [str(SRC / name) for name in ("github.com", "gitlab.com", ".local")]
    repos = discover_repos(PostupSettings(roots=roots, excludes=[]), warnings)
    result = {"checked": datetime.fromtimestamp(now, UTC).astimezone().isoformat(), "found": len(repos),
              "quiet": 0, "projects": {}, "excluded": [], "warnings": warnings}
    registered = set()
    for repo in repos:
        if repo == SRC / "github.com/buvis/claude-autopilot" or not any(
                repo.is_relative_to(root) for root in roots):
            result["excluded"].append(str(repo))
            continue
        try:
            scan_repo(repo, now, result, registered, apply=apply)
        except ERRORS as error:
            warnings.append(f"{repo}: {error}")
    warnings.extend(f"Unmatched worktree folder: {folder}"
                    for folder in sorted((SRC / "worktrees").glob("*/*"))
                    if folder.is_dir() and folder not in registered
                    and (not folder.name.startswith(".") or (folder / ".git").exists()))
    try:
        lines = git(HOME, f"--git-dir={HOME}/.buvis", f"--work-tree={HOME}",
                    "status", "--short", "--branch", "-uno").splitlines()
        result["dotfiles"] = {"branch": lines[0], "tracked_changes": len(lines) - 1}
    except ERRORS as error:
        warnings.append(f"Dotfiles: {error}")
    projects = result["projects"].values()
    rows = [row for project in projects for row in project["worktrees"]]
    return {**result, "repos_with_issues": sum(bool(p["issues"]) for p in projects),
            "old_branches": sum(len(p["old_branches"]) for p in projects),
            "worktree_totals": {key: sum(key in row for row in rows)
                                for key in ("keep", "eligible", "removed", "registration")}}


def report(*, apply: bool) -> str:
    output = json.dumps(scan(apply=apply), ensure_ascii=False)
    if apply:
        STATE.mkdir(mode=0o700, parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile(mode="w", dir=STATE, delete=False) as tmp:
            tmp.write(output + "\n")
        Path(tmp.name).replace(STATE / "repos-hygiene-all.json")
    return output


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("--apply", action="store_true")
    print(report(apply=parser.parse_args().apply))
