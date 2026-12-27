"""The agent sandbox hides ~/.local/secrets, except the ntfy credential, keeps tools read-only,
and has no way to the sockets of herdr-core and the Herdr app.

Runs the live profile over a throwaway home, so no real secret is touched.
Run: python3 -m unittest discover -s ~/bin/tests -t ~/bin/tests -p test_seatbelt_profile.py
"""

from __future__ import annotations

import errno
import re
import shutil
import socket
import subprocess
import tempfile
import unittest
from pathlib import Path

PROFILE = Path(__file__).resolve().parents[2] / ".config/seatbelt/ai-agents.sb"
SANDBOX_EXEC = Path("/usr/bin/sandbox-exec")
# One system call and its result. /bin/ln looks at the file first, and a read deny stops that look:
# the failure of such a tool says nothing about the write deny.
RENAME = ("/usr/bin/perl", "-e", "exit(rename($ARGV[0], $ARGV[1]) ? 0 : 1)")
LINK = ("/usr/bin/perl", "-e", "exit(link($ARGV[0], $ARGV[1]) ? 0 : 1)")
# Exits with the error number: a deny is EPERM, and a socket that is not there is another number.
CONNECT = (
    "/usr/bin/perl", "-MSocket", "-e",
    "socket(S, AF_UNIX, SOCK_STREAM, 0) or exit 99; exit(connect(S, sockaddr_un($ARGV[0])) ? 0 : $!+0)",
)


@unittest.skipUnless(
    SANDBOX_EXEC.is_file() and PROFILE.is_file(),
    "needs macOS sandbox-exec and the profile",
)
class SecretsFolderTests(unittest.TestCase):
    def setUp(self) -> None:
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.home = Path(tmp.name).resolve()
        self.secrets = self.home / ".local" / "secrets"
        self.secrets.mkdir(parents=True)
        for name in ("claude-setup-token", "ntfy-credentials", "any-new-secret"):
            (self.secrets / name).write_text(f"dummy {name}\n", encoding="utf-8")

    def read(self, name: str) -> subprocess.CompletedProcess[str]:
        return subprocess.run(
            [
                str(SANDBOX_EXEC),
                "-f",
                str(PROFILE),
                "-D",
                f"_HOME={self.home}",
                "-D",
                f"_PROJECT_DIR={self.home}",
                "-D",
                f"_TMPDIR={self.home}",
                "/bin/cat",
                str(self.secrets / name),
            ],
            capture_output=True,
            stdin=subprocess.DEVNULL,
            text=True,
            timeout=10,
            check=False,
        )

    def run_in(self, project: Path, *argv: str) -> int:
        params = {"_HOME": self.home, "_PROJECT_DIR": project, "_TMPDIR": self.home}
        flags = [part for name, value in params.items() for part in ("-D", f"{name}={value}")]
        return subprocess.run(
            [str(SANDBOX_EXEC), "-f", str(PROFILE), *flags, *argv],
            capture_output=True,
            stdin=subprocess.DEVNULL,
            timeout=10,
            check=False,
        ).returncode

    def test_agents_cannot_read_machine_secrets(self) -> None:
        for name in ("claude-setup-token", "any-new-secret"):
            with self.subTest(name=name):
                proc = self.read(name)
                self.assertNotEqual(proc.returncode, 0)
                self.assertEqual(proc.stdout, "")

    def test_notify_can_still_read_the_ntfy_credential(self) -> None:
        # Also the control: it proves the sandbox itself starts and can read.
        self.assertEqual(
            self.read("ntfy-credentials").stdout, "dummy ntfy-credentials\n"
        )

    def test_a_project_that_holds_secrets_cannot_move_them_out(self) -> None:
        # A rename needs only the write right, so the read deny alone does not keep a secret in its folder.
        for folder, name in (
            (".local/secrets", "claude-setup-token"),
            (".config/gh", "hosts.yml"),
            (".config/op", "config"),
        ):
            project = self.home / folder.split("/")[0]
            secret, free, moved = self.home / folder / name, project / "free", project / "moved"
            placed, alias = project / "placed", project / "alias"
            # A secret that got out of one folder must not count against the next.
            moved.unlink(missing_ok=True)
            alias.unlink(missing_ok=True)
            with self.subTest(folder=folder):
                secret.parent.mkdir(parents=True, exist_ok=True)
                secret.write_text("dummy secret\n", encoding="utf-8")
                free.write_text("free\n", encoding="utf-8")
                # The controls: this sandbox starts, moves a file inside the project and gives it a second name.
                self.assertEqual(self.run_in(project, *RENAME, str(free), str(placed)), 0)
                self.assertFalse(free.exists())
                self.assertEqual(self.run_in(project, *LINK, str(placed), str(alias)), 0)
                alias.unlink()
                self.assertNotEqual(self.run_in(project, *RENAME, str(secret), str(moved)), 0)
                self.assertNotEqual(self.run_in(project, *LINK, str(secret), str(moved)), 0)
                self.assertEqual(secret.read_text(encoding="utf-8"), "dummy secret\n")
                self.assertFalse(moved.exists())


HELD = (
    "bin",
    ".config/seatbelt",
    ".config/warrant",
    ".config/wicket",
    ".config/mise",
    ".config/bash",
    ".config/git",
    ".config/shell-hooks",
    ".config/buvis",
    ".local/.config/mise",
    ".local/.config/shell-hooks",
    ".local/bin",
    ".local/share/mise",
    ".local/share/claude",
    ".local/share/uv",
    ".local/share/herdr-core",
    ".llama-app",
    ".bash_it",
    ".krew",
    ".corral",
    ".cargo/bin",
    "go/bin",
    "Applications",
    "Library/LaunchAgents",
    "Library/pnpm/bin",
    ".local/.config/buvis",
    ".config/gita",
    ".local/.config/gita",
    ".local/.config/herdr-automations",
    ".config/herdr",
    ".config/herdr-core",
    ".local/lib",
    ".config/homebrew",
    "Library/Python",
    ".config/osewa",
    ".config/moshi",
    ".config/uv",
    ".config/pip",
    ".homebrew",
    ".local/Applications",
    ".rustup",
    ".local/secrets",
    ".config/gh",
    ".config/op",
    ".local/state/herdr-core",
    ".config/herdr-relay",
)
ABOVE = (
    ".config", ".local", ".local/.config", ".local/share", ".cargo", "go", "Library", "Library/pnpm", ".local/state",
)
HERDR_APP = ".config/herdr-app"  # held too, except when it is the project itself
HOME_FILTER = re.compile(r'\((subpath|literal) \(string-append \(param "_HOME"\) "/([^"]+)"\)\)')


@unittest.skipUnless(
    SANDBOX_EXEC.is_file() and PROFILE.is_file(),
    "needs macOS sandbox-exec and the profile",
)
class ToolFolderTests(unittest.TestCase):
    """The throwaway home lies in the temp folder, where the profile allows all writes: only a deny stops one."""

    def setUp(self) -> None:
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.home = Path(tmp.name).resolve() / "home"
        for name in (*HELD, *ABOVE):
            (self.home / name).mkdir(parents=True, exist_ok=True)
        for name in HELD:
            (self.home / name / "tool").write_text("kept\n", encoding="utf-8")

    def run_in(self, project: Path, *argv: str) -> int:
        params = {"_HOME": self.home, "_PROJECT_DIR": project, "_TMPDIR": self.home.parent}
        flags = [part for name, value in params.items() for part in ("-D", f"{name}={value}")]
        return subprocess.run(
            [str(SANDBOX_EXEC), "-f", str(PROFILE), *flags, *argv],
            capture_output=True,
            stdin=subprocess.DEVNULL,
            timeout=10,
            check=False,
        ).returncode

    def test_a_project_that_holds_tools_cannot_change_them(self) -> None:
        free, alias, prepared, placed = (self.home / part for part in ("free", "alias", "prepared", "placed"))
        for name in HELD:
            project = self.home / name.split("/")[0]
            tool = self.home / name / "tool"
            # A link that got through for one folder must not count against the next.
            alias.unlink(missing_ok=True)
            with self.subTest(name=name):
                # The control: this sandbox starts and writes, so each refusal below is the profile's.
                self.assertEqual(self.run_in(project, "/usr/bin/touch", str(free)), 0)
                self.assertTrue(free.is_file())
                self.assertNotEqual(self.run_in(project, "/usr/bin/touch", str(self.home / name / "x")), 0)
                self.assertFalse((self.home / name / "x").exists())
                # A tool that is there: not written again, not removed, not replaced by a move.
                self.assertNotEqual(self.run_in(project, "/bin/sh", "-c", 'echo changed > "$0"', str(tool)), 0)
                self.assertNotEqual(self.run_in(project, "/bin/rm", str(tool)), 0)
                self.assertNotEqual(self.run_in(project, "/bin/mv", str(free), str(tool)), 0)
                self.assertEqual(tool.read_text(encoding="utf-8"), "kept\n")
                # Nor does it get a second name. The control: this sandbox links a file that is not held.
                self.assertEqual(self.run_in(project, *LINK, str(free), str(alias)), 0)
                alias.unlink()
                self.assertNotEqual(self.run_in(project, *LINK, str(tool), str(alias)), 0)
                self.assertFalse(alias.exists())
                # A tool folder that is not there yet cannot be made: the deny is by path.
                shutil.rmtree(self.home / name)
                self.assertNotEqual(self.run_in(project, "/bin/mkdir", str(self.home / name)), 0)
                self.assertFalse((self.home / name).exists())
                # Nor can a folder that was made elsewhere take its name. The control: this sandbox moves that folder.
                prepared.mkdir(exist_ok=True)
                self.assertEqual(self.run_in(project, "/bin/mv", str(prepared), str(placed)), 0)
                placed.rename(prepared)
                self.assertNotEqual(self.run_in(project, "/bin/mv", str(prepared), str(self.home / name)), 0)
                self.assertFalse((self.home / name).exists())

    def test_the_rest_of_such_a_project_stays_writable(self) -> None:
        # Library/pnpm/store is in an allow form of the profile: the deny of Library/pnpm/bin must leave it.
        # A deny ends at the end of a name: .config/gh does not hold .config/gh-agent, nor .config/herdr its neighbour.
        for name in ("Library/pnpm/store", ".config/gh-agent", ".config/herdr-other"):
            (self.home / name).mkdir()
        for name in (
            "free", ".local/free", ".local/share/free", ".config/free", "Library/free",
            ".local/.config/free", ".cargo/free", "go/free", "Library/pnpm/free", "Library/pnpm/store/free",
            ".config/gh-agent/free", ".config/herdr-other/free", ".local/state/free",
        ):
            with self.subTest(name=name):
                self.assertEqual(self.run_in(self.home / ".local", "/usr/bin/touch", str(self.home / name)), 0)
                self.assertTrue((self.home / name).is_file())

    def test_a_project_cannot_plant_a_shell_start_file(self) -> None:
        # ~/.bash_profile sources ~/.local/.bashrc when it is there. An older line of the profile holds it:
        # no project gets a .bashrc of its own.
        project = self.home / ".local"
        free, start = project / "free", project / ".bashrc"
        # The control: this sandbox starts and writes in the project.
        self.assertEqual(self.run_in(project, "/usr/bin/touch", str(free)), 0)
        self.assertTrue(free.is_file())
        self.assertNotEqual(self.run_in(project, "/bin/sh", "-c", 'echo planted > "$0"', str(start)), 0)
        self.assertNotEqual(self.run_in(project, *RENAME, str(free), str(start)), 0)
        self.assertFalse(start.exists())

    def test_a_tool_folder_cannot_be_moved_away_with_its_parent(self) -> None:
        # The control: this sandbox starts and moves a folder that is not held.
        loose, away = self.home / ".local/loose", self.home.parent / "away"
        loose.mkdir()
        self.assertEqual(self.run_in(self.home / ".local", "/bin/mv", str(loose), str(away)), 0)
        self.assertTrue(away.is_dir())
        for at, name in enumerate((*ABOVE, *HELD)):
            with self.subTest(name=name):
                # One target for each move: a folder that got away must not turn the later moves red.
                moved = self.home.parent / f"moved-{at}"
                self.assertNotEqual(self.run_in(self.home / ".local", "/bin/mv", str(self.home / name), str(moved)), 0)
                self.assertTrue((self.home / name).is_dir())
                self.assertFalse(moved.exists())


@unittest.skipUnless(
    SANDBOX_EXEC.is_file() and PROFILE.is_file(),
    "needs macOS sandbox-exec and the profile",
)
class HerdrTests(unittest.TestCase):
    """Real sockets in a throwaway home: herdr-core and the Herdr app are closed, the relays are open."""

    CORE = ".local/state/herdr-core/default/default.sock"
    HOLDER = ".local/state/herdr-core/default/default.holder.ee29c3a3.sock"
    APP = f"{HERDR_APP}/herdr-app.sock"
    RELAYS = (".config/herdr-relay/hc.sock", ".config/herdr-relay/relay.sock")

    def setUp(self) -> None:
        # A socket path has at most 104 bytes on macOS, so keep the folder short.
        tmp = tempfile.TemporaryDirectory(prefix="sb-", dir="/tmp")
        self.addCleanup(tmp.cleanup)
        self.home = Path(tmp.name).resolve() / "home"
        self.repo = self.home / "git/src/repo"
        self.repo.mkdir(parents=True)
        for name in (self.CORE, self.HOLDER, self.APP, *self.RELAYS):
            path = self.home / name
            path.parent.mkdir(parents=True, exist_ok=True)
            server = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
            self.addCleanup(server.close)
            server.bind(str(path))
            server.listen(32)

    def run_in(self, project: str, *argv: str) -> int:
        params = {"_HOME": self.home, "_PROJECT_DIR": self.home / project, "_TMPDIR": self.home.parent}
        flags = [part for name, value in params.items() for part in ("-D", f"{name}={value}")]
        return subprocess.run(
            [str(SANDBOX_EXEC), "-f", str(PROFILE), *flags, *argv],
            capture_output=True,
            stdin=subprocess.DEVNULL,
            timeout=10,
            check=False,
        ).returncode

    def assert_closed(self, project: str, path: Path) -> None:
        self.assertIn(self.run_in(project, *CONNECT, str(path)), (errno.EPERM, errno.EACCES))

    def test_no_project_reaches_the_core_and_every_project_reaches_the_relays(self) -> None:
        for project in ("git/src/repo", ".local", ".local/state", ".config", HERDR_APP):
            with self.subTest(project=project):
                for name in self.RELAYS:
                    self.assertEqual(self.run_in(project, *CONNECT, str(self.home / name)), 0)
                for name in (self.CORE, self.HOLDER):
                    self.assert_closed(project, self.home / name)

    def test_only_its_own_project_reaches_the_herdr_app(self) -> None:
        self.assertEqual(self.run_in(HERDR_APP, *CONNECT, str(self.home / self.APP)), 0)
        for project in ("git/src/repo", ".config", f"{HERDR_APP}/mods", ".config/herdr-app-two"):
            with self.subTest(project=project):
                self.assert_closed(project, self.home / self.APP)

    def test_another_name_for_a_closed_socket_is_closed_too(self) -> None:
        for name in (self.CORE, self.APP):
            link = self.repo / Path(name).name
            link.symlink_to(self.home / name)
            folder = self.repo / f"folder-of-{link.name}"
            folder.symlink_to((self.home / name).parent)
            for path in (link, folder / link.name, self.home / name.upper()):
                with self.subTest(path=path):
                    if path.exists():  # the last one is not there on a disk that knows upper from lower case
                        self.assert_closed("git/src/repo", path)

    def test_only_its_own_project_changes_the_herdr_app(self) -> None:
        app, free = self.home / HERDR_APP, self.home / ".config/free"
        mod = app / "mod.mjs"
        mod.write_text("kept\n", encoding="utf-8")
        # The control: this sandbox starts and writes beside the folder.
        self.assertEqual(self.run_in(".config", "/usr/bin/touch", str(free)), 0)
        self.assertTrue(free.is_file())
        for argv in (
            ("/usr/bin/touch", str(app / "new")),
            ("/bin/sh", "-c", 'echo changed > "$0"', str(mod)),
            (*RENAME, str(free), str(mod)),
            (*RENAME, str(app), str(self.home / ".config/moved")),
            (*LINK, str(mod), str(self.home / ".config/alias")),
        ):
            with self.subTest(argv=argv):
                self.assertNotEqual(self.run_in(".config", *argv), 0)
        self.assertEqual(mod.read_text(encoding="utf-8"), "kept\n")
        self.assertEqual(self.run_in(HERDR_APP, "/usr/bin/touch", str(app / "new")), 0)
        self.assertTrue((app / "new").is_file())


def top_level_forms(text: str) -> list[str]:
    """The top-level forms of a profile in file order, without comments."""
    text = re.sub(r";.*", "", text)
    forms, depth, start = [], 0, 0
    for at, char in enumerate(text):
        if char == "(":
            start = at if depth == 0 else start
            depth += 1
        elif char == ")":
            depth -= 1
            if depth == 0:
                forms.append(" ".join(text[start : at + 1].split()))
    return forms


class DenyFormTests(unittest.TestCase):
    """Reads the profile as text, so it also runs where a sandbox cannot start (inside another one)."""

    def setUp(self) -> None:
        self.forms = top_level_forms(PROFILE.read_text(encoding="utf-8"))

    def deny_form(self, kind: str, first: str) -> int:
        """Where the one deny form is that starts with this folder."""
        start = f'(deny file-write* ({kind} (string-append (param "_HOME") "/{first}"))'
        found = [at for at, form in enumerate(self.forms) if form.startswith(start)]
        self.assertEqual(len(found), 1, start)
        return found[0]

    def test_both_deny_forms_come_after_the_last_allow(self) -> None:
        last_allow = max(at for at, form in enumerate(self.forms) if form.startswith("(allow"))
        self.assertGreater(self.deny_form("subpath", HELD[0]), last_allow)
        self.assertGreater(self.deny_form("literal", ABOVE[0]), last_allow)

    def test_the_herdr_app_is_held_after_the_last_allow_unless_it_is_the_project(self) -> None:
        last_allow = max(at for at, form in enumerate(self.forms) if form.startswith("(allow"))
        folder = f'(string-append (param "_HOME") "/{HERDR_APP}")'
        held = f'(if (not (string=? (param "_PROJECT_DIR") {folder})) (deny file-write* (subpath {folder})))'
        self.assertEqual([at for at, form in enumerate(self.forms) if form == held and at > last_allow], [len(self.forms) - 1])

    def test_each_folder_that_the_forms_deny_is_one_that_the_tests_try(self) -> None:
        for kind, names in (("subpath", HELD), ("literal", ABOVE)):
            with self.subTest(kind=kind):
                form = self.forms[self.deny_form(kind, names[0])]
                self.assertEqual(HOME_FILTER.findall(form), [(kind, name) for name in names])

    def test_each_parent_of_a_held_folder_is_locked_by_name(self) -> None:
        # A held folder at a new depth needs its parent in the second form of the profile.
        held = HOME_FILTER.findall(self.forms[self.deny_form("subpath", HELD[0])])
        above = HOME_FILTER.findall(self.forms[self.deny_form("literal", ABOVE[0])])
        parents = {str(parent) for _, name in held for parent in Path(name).parents} - {"."}
        self.assertEqual({name for _, name in above}, parents)


if __name__ == "__main__":
    unittest.main()
