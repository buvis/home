"""~/bin/run-agent: the sandbox's writable project is the folder you are in, never one a repo names.

Works on a throwaway home. The launcher is traced (`bash -x`), so the project it hands to
sandbox-exec can be read also where the sandbox itself cannot start (inside another one).
The repos are files that this suite writes. It never starts git: it also runs outside the
sandbox, and git would obey config and hooks in the temp folder, which agents can write.
Run: python3 -m unittest discover -s ~/bin/tests -t ~/bin/tests -p test_run_agent.py
"""

from __future__ import annotations

import os
import re
import subprocess
import tempfile
import unittest
from pathlib import Path

LAUNCHER = Path(__file__).resolve().parent.parent / "run-agent"
# The config of a new repo. The attack adds one line to it: `worktree = <folder>`.
CONFIG = "[core]\n\trepositoryformatversion = 0\n\tbare = false\n"


class ProjectFolderTests(unittest.TestCase):
    def setUp(self) -> None:
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.home = Path(tmp.name).resolve()
        for above in self.home.parents:
            self.assertFalse((above / ".git").exists(), f"{above} holds .git: the launcher takes it as the project")
        profile = self.home / ".config/seatbelt/ai-agents.sb"
        profile.parent.mkdir(parents=True)
        profile.write_text("(version 1)(allow default)\n")
        (self.home / "bin").mkdir()
        # A repo as files, one that `git rev-parse --show-toplevel` accepts.
        self.repo = self.home / "git/src/repo"
        (self.repo / "deep/er").mkdir(parents=True)
        (self.repo / ".git/objects").mkdir(parents=True)
        (self.repo / ".git/refs").mkdir()
        (self.repo / ".git/HEAD").write_text("ref: refs/heads/master\n")
        (self.repo / ".git/config").write_text(CONFIG)

    def checkout(self, top: Path, gitdir: str) -> Path:
        """A worktree or a submodule: its top holds a `.git` file, not a folder."""
        (top / "deep").mkdir(parents=True)
        (top / ".git").write_text(f"gitdir: {gitdir}\n")
        return top

    def launch(self, folder: Path) -> tuple[str | None, str, int]:
        """The project given to sandbox-exec (None: refused before that), what was said, and the exit status."""
        done = subprocess.run(
            ["bash", "-x", str(LAUNCHER), "/usr/bin/true"], cwd=folder, capture_output=True, text=True,
            env={"PATH": os.environ["PATH"], "HOME": str(self.home), "PWD": str(folder)}, timeout=20, check=False,
        )
        found = re.search(r"^\+ exec /usr/bin/sandbox-exec .* -D '?_PROJECT_DIR=(.*?)'? -D ", done.stderr, re.M)
        return found and found.group(1), done.stderr, done.returncode

    def test_the_project_is_the_checkout_you_are_in(self) -> None:
        tree = self.checkout(self.home / "git/src/tree", f"{self.repo}/.git/worktrees/tree")
        plain = self.home / "plain/deep"
        plain.mkdir(parents=True)
        for folder, project in (
            (self.repo, self.repo),
            (self.repo / "deep/er", self.repo),
            (tree, tree),
            (tree / "deep", tree),
            (plain, plain),
        ):
            with self.subTest(folder=folder):
                self.assertEqual(self.launch(folder)[0], str(project))

    def test_a_repo_config_cannot_name_another_project(self) -> None:
        for named in ("bin", ".config", "git"):
            with self.subTest(named=named):
                (self.repo / ".git/config").write_text(f"{CONFIG}\tworktree = {self.home / named}\n")
                self.assertEqual(self.launch(self.repo)[0], str(self.repo))
                self.assertEqual(self.launch(self.repo / "deep/er")[0], str(self.repo))

    def test_a_submodule_is_its_own_project(self) -> None:
        sub = self.checkout(self.repo / "sub", "../.git/modules/sub")
        for folder in (sub, sub / "deep"):
            with self.subTest(folder=folder):
                self.assertEqual(self.launch(folder)[0], str(sub))

    def test_home_and_root_are_refused(self) -> None:
        for folder, message in (
            (self.home, "ERROR: Refusing to sandbox entire HOME directory"),
            (Path("/"), "ERROR: Refusing to sandbox filesystem root"),
        ):
            with self.subTest(folder=folder):
                project, said, status = self.launch(folder)
                self.assertIsNone(project)
                self.assertNotEqual(status, 0)
                self.assertIn(f"\n{message}\n", said)


if __name__ == "__main__":
    unittest.main()
