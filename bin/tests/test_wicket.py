"""Checks for ~/bin/wicket: who needs you comes first, agents start sandboxed, names are inert.

Run: python3 -m unittest discover -s ~/bin/tests -t ~/bin/tests -p 'test_wicket.py'
"""

from __future__ import annotations

import importlib.util
import json
import os
import sys
import tempfile
import unittest
from importlib.machinery import SourceFileLoader
from pathlib import Path
from unittest import mock

WICKET = Path(__file__).resolve().parent.parent / "wicket"
_spec = importlib.util.spec_from_loader(
    "wicket", SourceFileLoader("wicket", str(WICKET))
)
wicket = importlib.util.module_from_spec(_spec)
sys.modules["wicket"] = wicket
_spec.loader.exec_module(wicket)

NOW = 1_000_000.0


def terminal(
    address: str, state: str | None = None, minutes: int = 0, **more: object
) -> dict:
    """A live terminal in a tab, all turns seen, that changed `minutes` ago."""
    labels = {
        "herdr.space": "s",
        "herdr.seen": "3",
        "where": "gems / fix",
        **more.pop("labels", {}),
    }
    return {
        "address": address,
        "state": "live",
        "turn": 3,
        "parent": None,
        "title": "",
        "status": {"state": state} if state else None,
        "status_ms": (NOW - minutes * 60) * 1000,
        "labels": labels,
        **more,
    }


class Order(unittest.TestCase):
    def test_agents_that_need_you_come_first_and_shells_last(self) -> None:
        found = wicket.ordered(
            [
                terminal("shell"),
                terminal("seen", "done"),
                terminal("working", "working"),
                terminal("finished", "done", turn=4),
                terminal("blocked", "blocked", minutes=90),
            ],
            None,
        )
        self.assertEqual(
            [t["address"] for t in found],
            ["blocked", "finished", "working", "seen", "shell"],
        )

    def test_newest_comes_first_within_a_group(self) -> None:
        found = wicket.ordered(
            [terminal("old", "done", 60, turn=4), terminal("new", "done", 1, turn=4)],
            None,
        )
        self.assertEqual([t["address"] for t in found], ["new", "old"])

    def test_unseen_turn_counts_when_the_agent_already_says_idle(self) -> None:
        self.assertEqual(wicket.group(terminal("a", "idle", turn=4)), wicket.UNSEEN)

    def test_agent_marked_as_waiting_does_not_ask_for_you(self) -> None:
        waiting = terminal("a", "blocked", labels={"buvis.waiting": "CI"})
        self.assertEqual(wicket.group(waiting), wicket.QUIET)

    def test_helper_without_a_tab_shows_only_while_blocked(self) -> None:
        def helper(state: str) -> dict:
            return {**terminal("h", state, parent="t1"), "labels": {}}

        self.assertFalse(wicket.is_listed(helper("working"), None))
        self.assertTrue(wicket.is_listed(helper("blocked"), None))

    def test_own_terminal_is_left_out(self) -> None:
        self.assertEqual(wicket.ordered([terminal("me")], "me"), [])


class Hostile(unittest.TestCase):
    def test_a_seen_label_that_is_no_number_counts_as_unseen(self) -> None:
        for seen in ("²", "", "x"):
            with self.subTest(seen):
                agent = terminal("a", "idle", turn=4, labels={"herdr.seen": seen})
                self.assertEqual(wicket.group(agent), wicket.UNSEEN)

    def test_no_agent_starts_where_it_could_change_the_guards(self) -> None:
        home = Path.home()
        for folder in ("bin", "bin/tests", ".config", ".config/seatbelt", ".local/bin", "."):
            with self.subTest(folder):
                self.assertTrue(wicket.is_guarded((home / folder).resolve()))
        for folder in (".config/herdr-app", ".local", "git/src/github.com/buvis/gems", "binary"):
            with self.subTest(folder):
                self.assertFalse(wicket.is_guarded((home / folder).resolve()))

    def test_a_guarded_folder_offers_only_a_shell(self) -> None:
        place = {"name": "gems", "space": "s", "folder": str(Path.home() / "bin")}
        with (mock.patch.object(wicket, "call", autospec=True, return_value={"spaces": []}),
              mock.patch.object(wicket, "places", autospec=True, return_value=[place]),
              mock.patch.object(wicket, "pick", autospec=True, side_effect=["0", None]) as pick):
            wicket.start([])
        rows, _, header = pick.call_args.args
        self.assertEqual([key for key, _ in rows], ["shell"])
        self.assertIn(str(Path.home() / "bin"), header)


class Look(unittest.TestCase):
    def attach(self, code: int) -> list[list[str]]:
        """The hc calls after an attach to a finished, unseen agent that exits with `code`."""
        with (mock.patch.object(wicket.subprocess, "run", autospec=True) as run,
              mock.patch.object(wicket, "call", autospec=True, return_value=terminal("t9", "done", turn=4)) as call):
            run.return_value.returncode = code
            try:
                wicket.attach("t9")
            except wicket.Failed:
                pass
        return [c.args[0][1:] for c in call.call_args_list]

    def test_an_agent_you_looked_at_is_marked_seen(self) -> None:
        self.assertIn(["label", "t9", "herdr.seen=4"], self.attach(0))

    def test_a_failed_attach_marks_nothing(self) -> None:
        self.assertEqual(self.attach(3), [])


class Rows(unittest.TestCase):
    def test_row_fits_the_phone_width(self) -> None:
        text = wicket.row(terminal("a", labels={"where": "x" * 80 + " / tab"}), 47, NOW)
        mark = wicket.MARKS[wicket.SHELL]
        self.assertEqual(len(text.removeprefix(mark)) + 1, 47)

    def test_unnamed_tab_goes_by_its_title(self) -> None:
        digest = terminal("a", title="Digest neovim", labels={"where": "bim / 1"})
        self.assertEqual(wicket.label(digest, 47), "bim · Digest neovim")

    def test_long_space_name_leaves_room_for_the_tab(self) -> None:
        long = terminal(
            "a",
            labels={"where": "feature-00015-autopilot-workflow-parity / review-plan"},
        )
        self.assertTrue(wicket.label(long, 40).endswith("… / review-plan"))

    def test_control_characters_in_a_name_are_removed(self) -> None:
        shown = wicket.label(
            terminal("a", labels={"where": "gems\x1b[2J\t\n / fix"}), 47
        )
        self.assertTrue(shown.isprintable())


class Requests(unittest.TestCase):
    def setUp(self) -> None:
        holder = tempfile.TemporaryDirectory()
        self.addCleanup(holder.cleanup)
        self.spool = Path(holder.name)
        (self.spool / "requests").mkdir()
        (self.spool / "results").mkdir()

    def submit(self, rid: str, hours: float = 0) -> None:
        body = {"id": rid, "created": NOW - hours * 3600, "argv": ["ls"], "reason": ""}
        (self.spool / "requests" / f"{rid}.json").write_text(json.dumps(body))

    def test_decided_and_expired_requests_are_left_out(self) -> None:
        self.submit("open1", 1)
        self.submit("open2")
        self.submit("decided")
        (self.spool / "results" / "decided.json").write_text("{}")
        self.submit("expired", 25)
        self.assertEqual(
            [r["id"] for r in wicket.pending(self.spool, NOW)], ["open2", "open1"]
        )

    def test_a_broken_request_does_not_stop_the_list(self) -> None:
        self.submit("good")
        (self.spool / "requests" / "bad.json").write_text("{")
        (self.spool / "requests" / "list.json").write_text("[]")
        (self.spool / "requests" / "deep.json").write_text("[" * 200_000)
        (self.spool / "requests" / "huge.json").write_text('{"id":"huge","argv":[],"created":1' + "0" * 400 + "}")
        (self.spool / "requests" / "noargv.json").write_text(json.dumps({"id": "noargv", "created": NOW}))
        (self.spool / "requests" / "big.json").write_text(" " * (wicket.REQUEST_MAX_BYTES + 1))
        os.mkfifo(self.spool / "requests" / "pipe.json")
        self.assertEqual([r["id"] for r in wicket.pending(self.spool, NOW)], ["good"])


    def test_the_only_open_request_is_approved_by_id_beside_an_expired_one(self) -> None:
        self.submit("fresh")
        self.submit("expired", 25)
        with (mock.patch.object(wicket, "SPOOL", self.spool),
              mock.patch.object(wicket.time, "time", return_value=NOW),
              mock.patch.object(wicket.subprocess, "run", autospec=True) as run,
              mock.patch("builtins.input", return_value="")):
            wicket.approve()
        self.assertEqual(run.call_args.args[0], [wicket.WARRANT, "approve", "fresh"])


class Start(unittest.TestCase):
    def test_every_agent_starts_through_the_sandbox_launcher(self) -> None:
        for name, argv in wicket.PROGRAMS.items():
            with self.subTest(name):
                self.assertEqual(argv[0], str(Path.home() / "bin/run-agent"))
                self.assertNotIn("--no-sandbox", argv)

    def test_places_follow_the_terminal_not_the_folder_of_birth(self) -> None:
        spaces = [
            {
                "id": "s1",
                "name": "old",
                "machine": None,
                "tabs": [{"terminals": [{"terminal": "t1"}]}],
            },
            {
                "id": "s2",
                "name": "new",
                "machine": None,
                "tabs": [{"terminals": [{"terminal": "t2"}]}],
            },
            {
                "id": "s3",
                "name": "far",
                "machine": "hall",
                "tabs": [{"terminals": [{"terminal": "hall/t1"}]}],
            },
        ]
        terminals = [
            terminal("t1", minutes=50, cwd="/born", foreground={"cwd": "/r/a/one"}),
            terminal("t2", minutes=5, cwd="/r/a/two"),
        ]
        found = wicket.places(spaces, terminals, [Path("/r/a/one"), Path("/r/a/three")])
        self.assertEqual(
            [(p["name"], p["folder"]) for p in found],
            [
                ("new", "/r/a/two"),
                ("old", "/r/a/one"),
                ("~", str(Path.home())),
                ("a/three", "/r/a/three"),
            ],
        )


if __name__ == "__main__":
    unittest.main()
