"""Integration with local Git and Gita in a disposable registry. No network."""
import os
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import register_repos as registry


class TestRegistration(unittest.TestCase):
    def setUp(self) -> None:
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.home = Path(temp.name).resolve()
        self.root = self.home / "git/src/github.com"
        self.config = self.home / ".local/.config"
        self.enterContext(patch.dict(os.environ, {"GIT_CONFIG_GLOBAL": os.devnull, "GIT_CONFIG_NOSYSTEM": "1"}))
        self.catalog = self.enterContext(patch.object(registry, "list_projects", return_value={
            "buvis/project": False, "doogat/project": False, "tbouska/fork": True,
            "buvis/wrong": False, "buvis/linked": False, "buvis/missing": False,
            "buvis/claude-autopilot": False, "buvis/herdr-fixture-example": False,
            "elsewhere/tool": False,
        }))

    def make_repo(self, slug: str, origin: str | None = None) -> Path:
        path = self.root / slug
        subprocess.run(["git", "init", "-q", str(path)], check=True)
        if origin != "":
            subprocess.run(["git", "-C", str(path), "remote", "add", "origin",
                            origin or f"git@github.com:{slug}.git"], check=True)
        return path

    def gita(self, *args: str) -> str:
        return subprocess.check_output(["gita", *args], text=True,
                                       env={**os.environ, "GITA_PROJECT_HOME": str(self.config)}).strip()

    def test_only_owned_primary_checkouts_register_and_forks_are_named_once(self) -> None:
        first = self.make_repo("buvis/project")
        second = self.make_repo("doogat/project", "https://github.com/doogat/project")
        fork = self.make_repo("tbouska/fork", "ssh://git@github.com/tbouska/fork.git")
        self.make_repo("elsewhere/tool")
        self.make_repo("buvis/wrong", "https://github.com/elsewhere/wrong.git")
        self.make_repo("buvis/missing", "")
        self.make_repo("buvis/unverified")
        self.make_repo("buvis/claude-autopilot")
        self.make_repo("buvis/herdr-fixture-example")
        self.make_repo("buvis/project/nested")
        (self.root / "buvis/linked").symlink_to(first)
        registry.register(self.home, apply=False)
        self.assertFalse(self.config.exists())
        registry.register(self.home, apply=True)
        names = registry.read_names(self.config)
        self.assertEqual(set(names), {first, second, fork})
        self.assertEqual(len(set(names.values())), 3)
        self.assertEqual(self.gita("group", "ll", "forks"), names[fork])
        before = {p: p.read_bytes() for p in (self.config / "gita").iterdir()}
        registry.register(self.home, apply=True)
        self.assertEqual(before, {p: p.read_bytes() for p in (self.config / "gita").iterdir()})

    def test_existing_third_party_and_alias_survive_fork_identification(self) -> None:
        other = self.make_repo("elsewhere/tool")
        fork = self.make_repo("tbouska/fork")
        self.gita("add", str(other), str(fork))
        self.gita("rename", "fork", "custom")
        file = self.config / "gita/repos.csv"
        before = file.read_bytes()
        registry.register(self.home, apply=True)
        self.assertEqual(file.read_bytes(), before)
        self.assertEqual(self.gita("group", "ll", "forks"), "custom")

    def test_unknown_ownership_blocks_registration(self) -> None:
        self.make_repo("buvis/project")
        self.catalog.side_effect = subprocess.TimeoutExpired("gh", 45)
        with self.assertRaises(subprocess.TimeoutExpired):
            registry.register(self.home, apply=True)
        self.assertFalse(self.config.exists())


if __name__ == "__main__":
    unittest.main()
