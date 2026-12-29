"""~/bin/run-agent: the sandbox's writable project is the folder you are in, never one a repo names.
What runs in the sandbox reaches herdr-core only through ~/bin/hc-relay.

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


class LauncherCase(unittest.TestCase):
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

    def launch(self, folder: Path, *options: str, **env: str) -> tuple[str | None, str, int]:
        """The project given to sandbox-exec (None: refused before that), what was said, and the exit status."""
        done = subprocess.run(
            ["bash", "-x", str(LAUNCHER), *options, "/usr/bin/env"], cwd=folder, capture_output=True, text=True,
            env={"PATH": os.environ["PATH"], "HOME": str(self.home), "PWD": str(folder)} | env, timeout=20, check=False,
        )
        self.printed = done.stdout.splitlines()
        found = re.search(r"^\+ exec /usr/bin/sandbox-exec .* -D '?_PROJECT_DIR=(.*?)'? -D ", done.stderr, re.M)
        return found and found.group(1), done.stderr, done.returncode


class AgentHomeTests(LauncherCase):
    def trace(self, *argv, **env):
        return subprocess.run(
            ["/bin/bash", "-x", str(LAUNCHER), *argv], cwd=self.repo, capture_output=True, text=True,
            env={"PATH": os.environ["PATH"], "HOME": str(self.home)} | env, timeout=20,
        ).stderr

    def test_sandboxed_agents_use_separate_settings_homes(self):
        for command, agent in (("codex", "codex"), ("/some/bin/claude", "claude"), ("copilot", "copilot")):
            with self.subTest(agent=agent):
                trace = self.trace(command, "--version")
                start = next(line for line in trace.splitlines() if line.startswith("+ exec /usr/bin/sandbox-exec "))
                self.assertIn(f"/bin/prepare-agent-home {agent} {command}", start)

    def test_explicit_and_unsandboxed_homes_keep_the_existing_launch_path(self):
        for argv, env in (
            (("codex", "--version"), {"CODEX_HOME": str(self.home / "explicit")}),
            (("--no-sandbox", "/usr/bin/env"), {}),
            (("/usr/bin/env",), {}),
        ):
            with self.subTest(argv=argv):
                self.assertNotIn("prepare-agent-home", self.trace(*argv, **env))

    def test_home_preparation_preserves_the_original_and_never_resets_a_saved_model(self):
        original = self.home / ".copilot"
        original.mkdir()
        target = self.home / "copilot-shared.json"
        target.write_text('{"model":"original"}')
        (original / "settings.json").symlink_to(target)
        helper = LAUNCHER.with_name("prepare-agent-home")
        env = os.environ | {"HOME": str(self.home)}
        command = ["/bin/bash", str(helper), "copilot", "/usr/bin/printenv", "COPILOT_HOME"]
        result = subprocess.run(command, env=env, capture_output=True, text=True, timeout=20, check=True)
        sandbox_settings = Path(result.stdout.strip()) / "settings.json"
        self.assertFalse(sandbox_settings.is_symlink())
        self.assertEqual(sandbox_settings.read_text(), target.read_text())
        sandbox_settings.write_text('{"model":"saved"}')
        subprocess.run(command, env=env, capture_output=True, timeout=20, check=True)
        self.assertEqual(sandbox_settings.read_text(), '{"model":"saved"}')
        self.assertEqual(target.read_text(), '{"model":"original"}')


class GitIdentityTests(LauncherCase):
    def test_agent_commits_require_agent_signatures_even_when_the_key_is_missing(self) -> None:
        key = self.home / ".ssh/agent_github"
        key.parent.mkdir()
        for present in (False, True):
            with self.subTest(present=present):
                if present:
                    key.touch()
                    key.with_suffix(".pub").touch()
                _, trace, _ = self.launch(self.repo, SSH_AUTH_SOCK="personal")
                env = dict(re.findall(r"^\+ export '?(GIT_\w+|SSH_AUTH_SOCK)=(.*?)'?$", trace, re.M))
                config = {env[f"GIT_CONFIG_KEY_{i}"]: env[f"GIT_CONFIG_VALUE_{i}"]
                          for i in range(int(env.get("GIT_CONFIG_COUNT", "0")))}
                self.assertEqual(config.get("commit.gpgsign"), "true")
                self.assertEqual(config["user.signingkey"], f"{key}.pub")
                self.assertEqual(config["gpg.ssh.program"], "/usr/bin/ssh-keygen")
                self.assertEqual(env["GIT_COMMITTER_NAME"], "Agent ran by Tomáš Bouška")
                self.assertEqual(env["GIT_AUTHOR_NAME"], env["GIT_COMMITTER_NAME"])
                self.assertEqual(env["SSH_AUTH_SOCK"], "")
                if present:
                    self.assertIn("IdentityAgent=none", env["GIT_SSH_COMMAND"])
                    self.assertIn(f"-i {key} ", env["GIT_SSH_COMMAND"])
                else:
                    self.assertEqual(env["GIT_SSH_COMMAND"], "/usr/bin/false")


class TerminalPathTests(LauncherCase):
    """Status hooks and warrant write the agent's state to $GPG_TTY. No login shell sets it for a helper."""

    def exported(self, stdin: int, **env: str) -> list[str]:
        done = subprocess.run(
            ["bash", "-x", str(LAUNCHER), "/usr/bin/env"], cwd=self.repo, stdin=stdin, capture_output=True, text=True,
            env={"PATH": os.environ["PATH"], "HOME": str(self.home), "PWD": str(self.repo)} | env, timeout=20, check=False,
        )
        return re.findall(r"^\+ export GPG_TTY=(.*)$", done.stderr, re.M)

    def test_an_agent_knows_its_own_terminal(self) -> None:
        main, side = os.openpty()
        self.addCleanup(os.close, main)
        self.addCleanup(os.close, side)
        self.assertEqual(self.exported(side), [os.ttyname(side)])
        self.assertEqual(self.exported(side, GPG_TTY="/dev/ttys999"), [os.ttyname(side)], "the terminal of the starter")

    def test_a_start_without_a_terminal_names_none(self) -> None:
        self.assertEqual(self.exported(subprocess.DEVNULL), [])


class ProjectFolderTests(LauncherCase):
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

    def test_a_project_that_the_caller_expects_starts(self) -> None:
        for folder in (self.repo, self.repo / "deep"):
            with self.subTest(folder=folder):
                self.assertEqual(self.launch(folder, "--project", str(self.repo))[0], str(self.repo))

    def test_another_project_than_the_expected_one_is_refused(self) -> None:
        other = self.home / "other"
        other.mkdir()
        link = self.home / "link"
        link.symlink_to(self.repo)
        for folder, expected in (
            (self.repo, other),
            (other, self.repo),
            (self.repo / "deep", self.repo / "deep"),
            (link, link),  # what was a folder at the check is a symlink at the start
            (self.repo, self.home / "*/*/repo"),
        ):
            with self.subTest(folder=folder, expected=expected):
                project, said, status = self.launch(folder, "--project", str(expected))
                self.assertIsNone(project)
                self.assertEqual(status, 1)
                self.assertRegex(said, rf"\nERROR: The project is .+, not {re.escape(str(expected))}\n")

    def test_the_expected_project_cannot_open_home(self) -> None:
        project, _, status = self.launch(self.home, "--project", str(self.home))
        self.assertIsNone(project)
        self.assertNotEqual(status, 0)

    def test_an_expected_project_without_a_folder_is_a_usage_error(self) -> None:
        project, said, status = self.launch(self.repo, "--project", "")
        self.assertIsNone(project)
        self.assertEqual(status, 2)
        self.assertIn("\nERROR: --project needs a folder\n", said)

    def test_the_expected_project_does_not_open_the_sandbox(self) -> None:
        _, said, status = self.launch(self.repo, "--project", str(self.repo), "--no-sandbox")
        self.assertNotIn("running without Seatbelt sandbox", said)
        self.assertNotEqual(status, 0)
        self.assertEqual(self.printed, [])


class CoreSocketTests(LauncherCase):
    """Which socket `hc` and Revive's hook dial. In the sandbox, read from the trace: it may not start here."""

    RELAY = ".config/herdr-relay/hc.sock"

    def exported(self, said: str) -> dict[str, str]:
        before, start, _ = said.partition("\n+ exec /usr/bin/sandbox-exec ")
        self.assertTrue(start, said)
        return dict(re.findall(r"^\+ export '?(HC_\w+)=(.*?)'?$", before, re.M))

    def test_a_sandboxed_program_gets_the_relay(self) -> None:
        relay = str(self.home / self.RELAY)
        for given, wanted in (
            ({}, {"HC_SOCKET": relay}),
            ({"HC_SOCKET": "/core.sock"}, {"HC_SOCKET": relay}),
            ({"HC_TERMINAL_SOCKET": "/core.sock"}, {"HC_SOCKET": relay, "HC_TERMINAL_SOCKET": relay}),
        ):
            with self.subTest(given=given):
                _, said, _ = self.launch(self.repo, **given)
                self.assertEqual(self.exported(said), wanted)

    def test_a_program_outside_the_sandbox_keeps_its_own_sockets(self) -> None:
        for given in ({}, {"HC_TERMINAL_SOCKET": "/core.sock"}):
            with self.subTest(given=given):
                self.launch(self.repo, "--no-sandbox", **given)
                self.assertEqual(
                    [line for line in self.printed if line.startswith("HC_")],
                    [f"{name}={value}" for name, value in given.items()],
                )


if __name__ == "__main__":
    unittest.main()
