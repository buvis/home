"""Herdr signals during a real wait. Use a private test spool and no terminal."""

import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from test_warrant import quiet, warrant


class WaitCase(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.site = warrant.Site(Path(tmp.name) / "spool", Path(tmp.name) / "unused")
        self.path = warrant.submit(self.site, warrant.build_request(["true"], Path(tmp.name), {}, "test"))

    def test_wait_retries_status_and_preserves_a_newer_idle_report(self):
        path = self.path
        reports = iter([None, {"app": "codex", "state": "working"}, {"app": "codex", "state": "idle"}])
        with patch.object(warrant.time, "monotonic", side_effect=[0, 0, 11, 22]), \
                patch.object(warrant.time, "sleep"), patch.object(warrant, "tell_herdr") as tell:
            warrant.wait_for(self.site, path.stem, 20, quiet, herdr=lambda: next(reports), tell=tell)
            tell.assert_called_once_with("codex", "blocked")

    def test_reject_wait_refreshes_its_own_label_and_clears_on_interrupt(self):
        path = self.path
        with patch.object(warrant, "SPOOL", self.site.spool), \
                patch.dict(warrant.os.environ, HC_TERMINAL_ID="t1"), \
                patch.object(warrant.subprocess, "run") as run, \
                patch.object(warrant.time, "monotonic", side_effect=[0, 11]), \
                patch.object(warrant.time, "time", side_effect=[100, 111]), \
                patch.object(warrant.time, "sleep", side_effect=[None, KeyboardInterrupt]):
            run.return_value.stdout = "{}"
            with self.assertRaises(KeyboardInterrupt):
                warrant.main(["wait", path.stem, "--expect-rejection"])
            key = f"buvis.warrant.{path.stem}="
            labels = [c.args[0] for c in run.call_args_list if c.args[0][1] == "label"]
            self.assertEqual(labels, [["hc", "label", "t1", key + value]
                                      for value in ("reject:100000:100000", "reject:100000:111000", "")])

    def test_verdict_clears_the_review_and_reattaching_does_not_republish_it(self):
        rid = self.path.stem
        updates = []

        def mark(request, value):
            updates.append((request, value))
            if value:
                warrant.finish(self.site, self.path, rid, {"status": "executed", "exit": 7})

        for _ in range(2):
            self.assertEqual(warrant.wait_for(self.site, rid, None, quiet, poll=0, mark=mark), 7)
        first, last = updates
        self.assertEqual(first[0], rid)
        self.assertRegex(first[1], r"^review:\d{13}:\d{13}$")
        self.assertEqual(last, (rid, ""))

    def test_short_probe_does_not_change_any_status_or_label(self):
        path = self.path
        with patch.object(warrant, "SPOOL", self.site.spool), \
                patch.dict(warrant.os.environ, HC_TERMINAL_ID="t1"), \
                patch.object(warrant.subprocess, "run") as run, \
                patch.object(warrant.time, "monotonic", side_effect=[0, 0, 2]), patch.object(warrant.time, "sleep"):
            self.assertEqual(warrant.main(["wait", path.stem, "--timeout", "2"]), warrant.EXIT_NO_VERDICT)
            run.assert_not_called()
