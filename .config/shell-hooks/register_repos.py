"""Register owned primary GitHub checkouts on the daily shell hook."""

import argparse
import csv
import json
import os
import re
import subprocess
from pathlib import Path

OWNERS = ("buvis", "doogat", "tbouska")


def list_projects(owner: str) -> dict[str, bool]:
    result = subprocess.run(
        ["gh", "repo", "list", owner, "--limit", "1000", "--json", "nameWithOwner,isFork"],
        env={**os.environ, "GH_HOST": "github.com", "GH_PROMPT_DISABLED": "1"},
        check=True, capture_output=True, text=True, timeout=45,
    )
    rows = json.loads(result.stdout)
    if not isinstance(rows, list) or not all(
        isinstance(row, dict) and isinstance(row.get("nameWithOwner"), str)
        and isinstance(row.get("isFork"), bool) for row in rows
    ):
        raise ValueError(f"Invalid GitHub response for {owner}")
    return {row["nameWithOwner"]: row["isFork"] for row in rows}


def find_projects(root: Path) -> dict[Path, bool]:
    projects = {}
    for owner in OWNERS:
        folder = root / owner
        if not folder.is_dir() or folder.resolve() != folder:
            continue
        catalog = list_projects(owner)
        for repo in sorted(folder.iterdir()):
            slug = f"{owner}/{repo.name}"
            if slug == "buvis/claude-autopilot" or repo.name.startswith("herdr-fixture-"):
                continue
            if (not re.fullmatch(r"[A-Za-z0-9._-]+", repo.name) or repo.is_symlink()
                    or not (repo / ".git").is_dir() or (repo / ".git").is_symlink()):
                continue
            origin = subprocess.run(
                ["git", "-C", str(repo), "remote", "get-url", "--all", "origin"],
                capture_output=True, text=True, timeout=10, check=False,
            )
            if origin.returncode or origin.stderr:
                print(f"Review {slug}: missing or unreadable origin")
                continue
            urls = (f"git@github.com:{slug}", f"https://github.com/{slug}", f"ssh://git@github.com/{slug}")
            if origin.stdout.rstrip("\n").removesuffix(".git") not in urls or slug not in catalog:
                print(f"Review {slug}: origin or GitHub ownership unverified")
                continue
            projects[repo] = catalog[slug]
    return projects


def read_names(config: Path) -> dict[Path, str]:
    registry = config / "gita/repos.csv"
    if not registry.exists():
        return {}
    with registry.open(newline="") as stream:
        return {Path(row[0]): row[1] for row in csv.reader(stream)}


def register(home: Path, *, apply: bool) -> None:
    config = home / ".local/.config"
    env = {**os.environ, "GITA_PROJECT_HOME": str(config)}
    projects = find_projects(home / "git/src/github.com")
    names = read_names(config)
    pending = [str(repo) for repo in projects if repo not in names]
    for repo, fork in projects.items():
        if fork or repo not in names:
            print("Fork" if fork else "Repo", repo.parent.name + "/" + repo.name)
    print(f"{len(pending)} new repos")
    if not apply:
        return
    if pending:
        subprocess.run(["gita", "add", "--", *pending], env=env, check=True, timeout=30)
        names = read_names(config)
        if projects.keys() - names.keys():
            raise ValueError("Gita did not register all approved paths")
    forks = {names[repo] for repo, fork in projects.items() if fork}
    groups = config / "gita/groups.csv"
    if groups.exists():
        with groups.open(newline="") as stream:
            for row in csv.reader(stream, delimiter=":"):
                if row[0] == "forks":
                    forks = forks.difference(row[1].split())
    if forks:
        subprocess.run(["gita", "group", "add", "-n", "forks", "--", *sorted(forks)],
                       env=env, check=True, timeout=30)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("--apply", action="store_true")
    register(Path.home(), apply=parser.parse_args().apply)
