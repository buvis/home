"""run-shell-hooks does not trust its state folder, which every sandboxed agent can write.

Runs the script on a throwaway home, so no real state is touched.
Run: python3 -m unittest discover -s ~/bin/tests -t ~/bin/tests -p test_run_shell_hooks.py
"""

from __future__ import annotations

import os
import shutil
import stat
import subprocess
import tempfile
import time
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[1] / "run-shell-hooks"


def find_yq_dir() -> str | None:
    # The mise shim needs the real HOME, so the tests put the folder of the real binary on PATH.
    # The installer has a fixed PATH without mise, so mise is also tried at its own place.
    found = ""
    for mise in ("mise", str(Path.home() / ".local/bin/mise")):
        try:
            proc = subprocess.run(
                [mise, "which", "yq"],
                capture_output=True,
                text=True,
                timeout=30,
                check=False,
            )
        except OSError:
            continue
        if proc.returncode == 0 and proc.stdout.strip():
            found = proc.stdout.strip()
            break
    found = found or shutil.which("yq") or ""
    return str(Path(found).parent) if found else None


def find_bash_dir() -> str | None:
    # The script starts with `env bash` and needs bash 4 or later (its ticker). macOS has
    # 3.2 in /bin, and a caller with /bin first on PATH (the installer) would else test
    # another shell than the one that the shells of the user start.
    for bash in (shutil.which("bash"), "/opt/homebrew/bin/bash", "/usr/local/bin/bash"):
        if not bash:
            continue
        try:
            proc = subprocess.run(
                [bash, "-c", "echo ${BASH_VERSINFO[0]}"],
                capture_output=True,
                text=True,
                timeout=30,
                check=False,
            )
        except OSError:
            continue
        if (
            proc.returncode == 0
            and proc.stdout.strip().isdigit()
            and int(proc.stdout) >= 4
        ):
            return str(Path(bash).parent)
    return None


YQ_DIR = find_yq_dir()
BASH_DIR = find_bash_dir()
NEEDS = "needs yq, and bash 4 or later"


@unittest.skipUnless(YQ_DIR and BASH_DIR, NEEDS)
class HooksCase(unittest.TestCase):
    def setUp(self) -> None:
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.home = Path(tmp.name).resolve()
        self.state = self.home / ".local" / "state" / "shell-hooks"
        self.state.mkdir(parents=True)
        config = self.home / ".config" / "shell-hooks"
        config.mkdir(parents=True)
        (config / "tasks.yaml").write_text(
            "tasks:\n  a: {every: 1d, run: echo A}\n",
            encoding="utf-8",
        )
        self.marker = self.home / "marker"
        # Bash runs a command substitution that stands in a value of an arithmetic expression.
        # The value has no space, because `read` splits the line there. It names a variable
        # that is always set, because the script runs under `set -u`, and one that the script
        # does not name, so a renamed variable there does not make the value harmless. The 1+
        # keeps it a command behind the 10# of the script too, which else makes it an error.
        self.command = f"1+HOME[$(>{self.marker})]"

    def run_hooks(
        self, *args: str, first_on_path: Path | None = None
    ) -> subprocess.CompletedProcess[str]:
        folders = [str(first_on_path)] if first_on_path else []
        env = {
            **os.environ,
            "HOME": str(self.home),
            "XDG_CONFIG_HOME": str(self.home / ".config"),
            "XDG_STATE_HOME": str(self.home / ".local" / "state"),
            "PATH": os.pathsep.join(
                [*folders, str(BASH_DIR), str(YQ_DIR), os.environ["PATH"]]
            ),
        }
        return subprocess.run(
            [str(SCRIPT), *args],
            capture_output=True,
            stdin=subprocess.DEVNULL,
            text=True,
            timeout=30,
            check=False,
            env=env,
        )

    def write_last(self, text: str) -> None:
        (self.state / "a.last").write_text(text, encoding="utf-8")


class StateFileTests(HooksCase):
    def test_a_command_in_the_time_of_a_state_file_does_not_run(self) -> None:
        self.write_last(f"{self.command} 0\n")
        proc = self.run_hooks()
        self.assertFalse(self.marker.exists())
        # The file counts as "never run": the task runs and writes a clean file.
        self.assertIn("\nA\n", proc.stdout)
        self.assertRegex(
            (self.state / "a.last").read_text(encoding="utf-8"), r"^[0-9]+ 0\n$"
        )

    def test_a_command_in_the_exit_code_of_a_state_file_does_not_run(self) -> None:
        self.write_last(f"{int(time.time()) - 10} {self.command}\n")
        proc = self.run_hooks()
        self.assertFalse(self.marker.exists())
        # The run ends well and says nothing: the task is not due and no failure is known.
        self.assertEqual((proc.returncode, proc.stdout, proc.stderr), (0, "", ""))

    def test_the_list_does_not_run_a_command_from_a_state_file(self) -> None:
        self.write_last(f"{self.command} {self.command}\n")
        proc = self.run_hooks("--list")
        self.assertFalse(self.marker.exists())
        self.assertEqual(proc.returncode, 0)
        self.assertRegex(proc.stdout, r"(?m)^a\s+1d\s+never\s+-\s*$")

    def test_a_time_in_the_future_counts_as_never_run(self) -> None:
        self.write_last("99999999999 0\n")
        self.assertIn("\nA\n", self.run_hooks().stdout)

    def test_a_valid_state_file_keeps_its_meaning(self) -> None:
        self.write_last(f"{int(time.time()) - 10} 3\n")
        proc = self.run_hooks()
        self.assertNotIn("\nA\n", proc.stdout)
        self.assertIn("a failed", proc.stderr)
        self.assertIn("(rc 3)", proc.stderr)

    def test_numbers_with_a_leading_zero_are_read_in_base_ten(self) -> None:
        # Bash reads 08 as a wrong octal number unless the script says base ten.
        self.write_last(f"0{int(time.time()) - 10} 08\n")
        proc = self.run_hooks()
        self.assertNotIn("\nA\n", proc.stdout)
        self.assertIn("(rc 8)", proc.stderr)

    def test_a_stamp_that_another_shell_wrote_during_the_start_is_valid(self) -> None:
        # The clock says 2000000000 at the start of the script and one second more from then
        # on. A stamp of that later second is one that another shell wrote before this one
        # got the lock: it is not the future, and the task is not due.
        tools = self.home / "tools"
        tools.mkdir()
        fake = tools / "date"
        fake.write_text(
            '#!/bin/sh\nif [ -e "$0.called" ]; then echo 2000000001; else : > "$0.called"; echo 2000000000; fi\n',
            encoding="utf-8",
        )
        fake.chmod(0o755)
        self.write_last("2000000001 0\n")
        proc = self.run_hooks(first_on_path=tools)
        self.assertEqual((proc.returncode, proc.stdout, proc.stderr), (0, "", ""))

    def test_a_task_whose_state_file_cannot_be_written_does_not_run(self) -> None:
        # Such a task could not stamp its run and would start again in each shell.
        for kind in ("folder", "read-only file", "write-only file", "append-only file"):
            with self.subTest(kind=kind):
                last = self.state / "a.last"
                if kind == "folder":
                    last.mkdir()
                    self.addCleanup(shutil.rmtree, last, True)
                else:
                    shutil.rmtree(self.state)
                    self.state.mkdir()
                    self.write_last("0 0\n")
                    last.chmod({"read-only file": 0o444, "write-only file": 0o200}.get(kind, 0o644))
                if kind == "append-only file":
                    os.chflags(last, stat.UF_APPEND)
                    self.addCleanup(os.chflags, last, 0)
                proc = self.run_hooks()
                self.assertEqual(proc.returncode, 0)
                self.assertNotIn("\nA\n", proc.stdout)
                self.assertIn("cannot write", proc.stderr)


class StateFolderTests(HooksCase):
    def assert_stopped(
        self, proc: subprocess.CompletedProcess[str], entry: Path
    ) -> None:
        self.assertEqual(proc.returncode, 1, proc.stderr)
        self.assertIn(str(entry), proc.stderr)
        self.assertNotIn("\nA\n", proc.stdout)

    def test_a_link_in_the_state_folder_stops_the_run(self) -> None:
        target = self.home / "target"
        folder = self.home / "folder"
        folder.mkdir()
        for name, to in (
            ("a.log", target),
            ("a.last", target),
            (".mark", target),
            (".lock", folder),
            (".lock/pid", target),
        ):
            with self.subTest(name=name):
                # A new folder for each link: a run that was not stopped leaves files behind.
                shutil.rmtree(self.state)
                self.state.mkdir()
                target.write_text("keep\n", encoding="utf-8")
                link = self.state / name
                link.parent.mkdir(exist_ok=True)
                link.symlink_to(to)
                self.assert_stopped(self.run_hooks(), link)
                self.assertEqual(target.read_text(encoding="utf-8"), "keep\n")
                self.assertEqual(list(folder.iterdir()), [])
                # No file is written beside the link either.
                left = [str(entry.relative_to(self.state)) for entry in self.state.rglob("*")]
                self.assertEqual(left, [".lock", name] if "/" in name else [name])

    def test_a_second_name_of_a_file_in_the_state_folder_stops_the_run(self) -> None:
        # A hard link: the write of the log would change the file under its other name.
        target = self.home / "target"
        target.write_text("keep\n", encoding="utf-8")
        os.link(target, self.state / "a.log")
        self.assert_stopped(self.run_hooks(), self.state / "a.log")
        self.assertEqual(target.read_text(encoding="utf-8"), "keep\n")

    def test_a_pipe_in_the_state_folder_stops_the_run(self) -> None:
        # Without the check the read of the state file waits for a writer and the shell hangs.
        os.mkfifo(self.state / "a.last")
        self.assert_stopped(self.run_hooks(), self.state / "a.last")

    def test_a_state_file_without_an_end_stops_the_run(self) -> None:
        # A plain file of one name, but not a state file: 1 GiB with no line end. A state
        # file is two numbers, and the read of a huge file takes as long as the file is large.
        # The disk of a Mac ignores case: a.LAST opens as a.last, and so does the long s.
        for name in ("a.last", "a.LAST", "a.la\u017ft", ".lock/pid", ".lock/PID"):
            with self.subTest(name=name):
                shutil.rmtree(self.state)
                huge = self.state / name
                huge.parent.mkdir(parents=True)
                huge.touch()
                os.truncate(huge, 1 << 30)
                proc = self.run_hooks()
                self.assertEqual(proc.returncode, 1, proc.stderr)
                self.assertIn("not a plain file in the state folder", proc.stderr)
                self.assertNotIn("\nA\n", proc.stdout)

    def test_a_state_folder_that_cannot_be_listed_stops_the_run(self) -> None:
        # The owner can still open a name in such a folder, so the writes would go through.
        target = self.home / "target"
        target.write_text("keep\n", encoding="utf-8")
        (self.state / "a.log").symlink_to(target)
        self.state.chmod(0o300)
        self.addCleanup(self.state.chmod, 0o755)
        proc = self.run_hooks()
        self.assertEqual(proc.returncode, 1, proc.stderr)
        self.assertIn("cannot be read", proc.stderr)
        self.assertNotIn("\nA\n", proc.stdout)
        self.assertEqual(target.read_text(encoding="utf-8"), "keep\n")

    def test_the_stop_message_is_short_and_plain(self) -> None:
        # A name can hold an escape sequence that wipes the message, and there can be many.
        for at in range(30):
            (self.state / f"n{at}\x1b[2J.log").symlink_to(self.home / "target")
        proc = self.run_hooks()
        self.assertEqual(proc.returncode, 1)
        self.assertNotIn("\x1b", proc.stderr)
        self.assertLessEqual(len(proc.stderr.splitlines()), 21)

    def test_a_state_folder_that_is_a_link_stops_the_run(self) -> None:
        elsewhere = self.home / "elsewhere"
        elsewhere.mkdir()
        self.state.rmdir()
        self.state.symlink_to(elsewhere)
        self.assert_stopped(self.run_hooks(), self.state)
        self.assertEqual(list(elsewhere.iterdir()), [])

    def test_the_list_stops_at_a_link_too(self) -> None:
        link = self.state / "a.last"
        link.symlink_to(self.home / "target")
        proc = self.run_hooks("--list")
        self.assertEqual(proc.returncode, 1)
        self.assertIn(str(link), proc.stderr)

    def test_nothing_runs_when_the_state_folder_cannot_be_written(self) -> None:
        self.state.chmod(0o555)
        self.addCleanup(self.state.chmod, 0o755)
        proc = self.run_hooks()
        self.assertEqual((proc.returncode, proc.stdout, proc.stderr), (0, "", ""))
        proc = self.run_hooks("a")
        self.assertEqual(proc.returncode, 0)
        self.assertNotIn("\nA\n", proc.stdout)
        self.assertIn("cannot write", proc.stderr)

    def test_the_list_still_works_when_the_state_folder_cannot_be_written(self) -> None:
        self.write_last(f"{int(time.time()) - 10} 0\n")
        self.state.chmod(0o555)
        self.addCleanup(self.state.chmod, 0o755)
        proc = self.run_hooks("--list")
        self.assertEqual(proc.returncode, 0)
        self.assertRegex(proc.stdout, r"(?m)^a\s+1d\s+0h ago\s+0\s*$")


@unittest.skipUnless(YQ_DIR and BASH_DIR, NEEDS)
class OwnChecksTests(unittest.TestCase):
    def test_the_self_test_of_the_script_passes(self) -> None:
        # The self-test finds yq with mise or on PATH. The installer has a PATH without both.
        proc = subprocess.run(
            [str(SCRIPT), "--self-test"],
            capture_output=True,
            stdin=subprocess.DEVNULL,
            text=True,
            timeout=180,
            check=False,
            env={
                **os.environ,
                "PATH": os.pathsep.join(
                    [str(BASH_DIR), str(YQ_DIR), os.environ["PATH"]]
                ),
            },
        )
        self.assertEqual(proc.stdout.strip(), "self-test ok", proc.stderr)


if __name__ == "__main__":
    unittest.main()
