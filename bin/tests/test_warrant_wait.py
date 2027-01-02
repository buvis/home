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
        self.assertRegex(first[1], r"^check:\d{13}:\d{13}$")
        self.assertEqual(last, (rid, ""))

    def test_running_replaces_review_before_the_next_heartbeat_and_preserves_the_exit(self):
        rid, events = self.path.stem, []
        self.site.checked.mkdir()
        (self.site.checked / rid).touch()
        def mark(_, value):
            events.append(value.split(":")[0])
            if value.startswith("review"):
                (self.site.spool / (rid + ".running")).mkdir()
            elif value.startswith("running"):
                warrant.finish(self.site, self.path, rid, {"status": "executed", "exit": 7})
        with patch.object(warrant.time, "monotonic", side_effect=[0, 0, 1, 3]), patch.object(warrant.time, "sleep"):
            self.assertEqual(warrant.wait_for(self.site, rid, 3, quiet, mark=mark), 7)
        self.assertEqual(events, ["review", "running", ""])

    def test_an_interrupted_launch_cannot_keep_a_still_open_request_hidden(self):
        rid, events = self.path.stem, []
        running = self.site.spool / (rid + ".running")
        running.mkdir()
        def mark(_, value):
            events.append(value.split(":")[0])
            if running.exists():
                running.rmdir()
        with patch.object(warrant.time, "monotonic", side_effect=[0, 0, 1, 3]), patch.object(warrant.time, "sleep"):
            warrant.wait_for(self.site, rid, 3, quiet, mark=mark, reject=True)
        self.assertEqual(events, ["running", "reject", ""])

    def test_short_probe_does_not_change_any_status_or_label(self):
        path = self.path
        with patch.object(warrant, "SPOOL", self.site.spool), \
                patch.dict(warrant.os.environ, HC_TERMINAL_ID="t1"), \
                patch.object(warrant.subprocess, "run") as run, \
                patch.object(warrant.time, "monotonic", side_effect=[0, 0, 2]), patch.object(warrant.time, "sleep"):
            self.assertEqual(warrant.main(["wait", path.stem, "--timeout", "2"]), warrant.EXIT_NO_VERDICT)
            run.assert_not_called()

    def test_herdr_review_stays_working_and_silent_until_the_intent_check_is_done(self):
        rid = self.path.stem
        events = []

        def mark(request, value):
            events.append(("label", value.split(":")[0]))
            if value.startswith("check") and len(events) == 2:
                self.site.checked.mkdir()
                (self.site.checked / rid).touch()
            if value.startswith("review"):
                warrant.finish(self.site, self.path, rid, {"status": "executed", "exit": 0})

        with patch.object(warrant.time, "monotonic", side_effect=[0, 11, 12, 13]), patch.object(warrant.time, "sleep"):
            warrant.wait_for(self.site, rid, None, quiet, mark=mark, herdr=lambda: {"app": "codex", "state": "working"},
                             tell=lambda app, state: events.append(("tell", state)), notify=lambda: events.append(("ping",)))
        self.assertEqual(events, [("label", "check"), ("label", "check"), ("ping",), ("label", "review"),
                                  ("tell", "blocked"), ("label", ""), ("tell", "working")])
        self.assertFalse((self.site.checked / rid).exists())

    def test_a_missing_intent_check_delays_the_review_by_at_most_the_cap(self):
        rid = self.path.stem
        labels, pings = [], []

        def mark(request, value):
            labels.append(value.split(":")[0])
            if value.startswith("review"):
                warrant.finish(self.site, self.path, rid, {"status": "executed", "exit": 0})

        cap = warrant.CHECK_WAIT_SEC
        with patch.object(warrant.time, "monotonic", side_effect=[0, 5, cap]), patch.object(warrant.time, "sleep"):
            warrant.wait_for(self.site, rid, None, quiet, mark=mark, notify=lambda: pings.append(1))
        self.assertEqual((labels, pings), (["check", "review", ""], [1]))

    def test_request_outside_herdr_pings_at_once(self):
        pings = []
        warrant.request(self.site, ["true"], Path("/"), {}, "x", None, quiet, notify=lambda req: pings.append(req) or True,
                        wait=False, mark=None)
        self.assertEqual(len(pings), 1)

    def test_a_wait_that_ends_during_the_check_still_pings_once(self):
        rid, pings = self.path.stem, []
        ping = warrant.pinger(self.site, {"id": rid}, lambda req: pings.append(req) or True, quiet)
        with patch.object(warrant.time, "monotonic", side_effect=[0, 0, 5]), patch.object(warrant.time, "sleep"):
            code = warrant.wait_for(self.site, rid, 5, quiet, mark=lambda *_: None, notify=ping)
        self.assertEqual(code, warrant.EXIT_NO_VERDICT)
        ping()  # a re-attached waiter reaching review later
        self.assertEqual(len(pings), 1)

    def test_outside_herdr_a_request_pings_at_once_and_skips_the_check(self):
        hook = self.site.spool / "notify.py"
        hook.write_text("")
        with patch.object(warrant, "SPOOL", self.site.spool), patch.object(warrant, "NOTIFY_HOOK", hook), \
                patch.dict(warrant.os.environ, clear=True), patch.object(warrant.subprocess, "run") as run, \
                patch.object(warrant, "wait_for", return_value=0) as wait:
            run.return_value.returncode = 0
            warrant.main(["request", "--", "true"])
        self.assertEqual([c.args[0][1] for c in run.call_args_list], [str(hook)])
        self.assertIsNone(wait.call_args.kwargs["mark"])
        self.assertIsNone(wait.call_args.kwargs["notify"])
