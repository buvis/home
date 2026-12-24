"""autoclaude/autocodex report their final state to Herdr's agents list."""

from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

from test_development_plugin_skill_root import _run

_VISIBLE = '_loop_visible() { true; }; hc() { echo "$3" >>"$HOME/labels"; };'


class LoopStatusTests(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.home = Path(self._tmp.name)
        self.ap_dir = self.home / "docs/dev/project-management/autopilot"
        self.ap_dir.mkdir(parents=True)

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def _hold(self, rc: int) -> str:
        proc = _run(self.home, f"{_VISIBLE} _loop_hold codex {rc} '{self.home}' </dev/null")
        return proc.stdout

    def test_drained_backlog_is_done(self) -> None:
        self.assertIn("state=done:app=codex", self._hold(0))

    def test_paused_loop_is_blocked(self) -> None:
        (self.ap_dir / "paused-by-operator").touch()
        self.assertIn("state=blocked", self._hold(0))

    def test_failed_loop_is_blocked(self) -> None:
        self.assertIn("state=blocked", self._hold(1))

    def test_loop_you_interrupted_is_not_held(self) -> None:
        self.assertEqual(self._hold(130), "")

    def test_the_tab_is_labelled_as_a_loop_until_dismissed(self) -> None:
        _run(
            self.home,
            f"{_VISIBLE} _loop_report working codex; _loop_hold codex 0 </dev/null",
        )
        labels = (self.home / "labels").read_text().splitlines()
        self.assertEqual(labels, ["buvis.loop=autocodex", "buvis.loop="])

    def test_autoclaude_holds_once_with_the_loop_exit_code(self) -> None:
        body = (
            f"{_VISIBLE} _autopilot_skill_root() {{ echo /x; }};"
            " caffeinate() { return 1; }; _AUTOPILOT_TRACON=0 autoclaude </dev/null"
        )
        proc = _run(self.home, body)
        self.assertEqual(proc.returncode, 1, proc.stderr)
        self.assertEqual(proc.stdout.count("press Enter"), 1, proc.stdout)


if __name__ == "__main__":
    unittest.main()
