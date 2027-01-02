"""Checks for ~/bin/wicket: who needs you comes first, agents start sandboxed, names are inert.

Run: python3 -m unittest discover -s ~/bin/tests -t ~/bin/tests -p 'test_wicket.py'
"""

from __future__ import annotations

import importlib.util
import json
import os
import re
import sys
import tempfile
import time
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


def item(
    address: str, state: str | None = None, folder: str = "", space: str = "s", **more: object
) -> object:
    place = wicket.Place(space, space, folder, space, space, folder == wicket.AUTOMATIONS)
    return wicket.Item(terminal(address, state, **more), place)


def space(sid: str, *addresses: str) -> dict:
    return {"id": sid, "name": sid, "tabs": [{"terminals": [{"terminal": a} for a in addresses]}]}


class Kind(unittest.TestCase):
    def test_a_prompt_or_running_command_releases_only_the_wait_it_supersedes(self):
        now = 1798880050
        stamp = now * 1000
        key, session = "buvis.warrant." + "a" * 32, "a" * 36
        labels = {key: f"review:{stamp-5000}:{stamp}", "revive.session": session,
                  "buvis.warrant-prompt": f"{session}:{stamp-2000}"}
        k = terminal("a", "blocked", labels=labels, status_ms=stamp-3000)
        with mock.patch.object(wicket.time, "time", return_value=now):
            for status, expected in [({"app":"codex"}, "working"), ({"app":"codex", "kind":"permission"}, "blocked"),
                                     ({"app":"codex", "state":"idle"}, "blocked"), ({"app":"kiro"}, "blocked"),
                                     ({"state":"working", "msg":"1 shell still running"}, "blocked")]:
                self.assertEqual(wicket.kind(k | {"status": k["status"] | status}), expected)
            self.assertEqual(wicket.kind(k | {"labels": {key: f"running:{stamp-10}:{stamp}"}}), "working")
            self.assertEqual(wicket.kind(k | {"labels": {key: f"running:{stamp-60000}:{stamp-40000}"}}), "blocked")

    def test_unseen_turn_counts_when_the_agent_already_says_idle(self) -> None:
        self.assertEqual(wicket.kind(terminal("a", "idle", turn=4)), "done")
        self.assertEqual(wicket.kind(terminal("a", "done")), "idle")

    def test_waiting_mark_holds_until_the_agent_works_again(self) -> None:
        for state, expected in (("blocked", "waiting"), ("working", "working")):
            with self.subTest(state):
                marked = terminal("a", state, labels={"buvis.waiting": "CI"})
                self.assertEqual(wicket.kind(marked), expected)

    def test_helper_without_a_tab_shows_only_while_blocked(self) -> None:
        def helper(state: str) -> dict:
            return {**terminal("h", state, parent="t1"), "labels": {}}

        self.assertFalse(wicket.is_listed(helper("working"), None))
        self.assertTrue(wicket.is_listed(helper("blocked"), None))

    def test_a_blocked_helper_is_in_the_space_of_its_parent(self) -> None:
        helper = {**terminal("h", "blocked", parent="t1"), "labels": {}}
        place = wicket.Place("s1", "s1", "f", "s1", "s1")
        found = wicket.list_items([terminal("t1"), helper], [space("s1", "t1")], [place], None)
        self.assertEqual([i.place for i in found], [place, place])

    def test_own_terminal_is_left_out(self) -> None:
        self.assertEqual(wicket.list_items([terminal("me")], [], [], "me"), [])


class Filter(unittest.TestCase):
    def shown(self, view: object, *items: object, focus: object = None, keep: object = None) -> list[str]:
        return [i.terminal["address"] for i in items if wicket.is_shown(i, view, focus, NOW, keep)]

    def test_work_waits_and_shells_are_hidden_at_first(self) -> None:
        marked = item("wait", "idle", labels={"buvis.waiting": "x"})
        found = self.shown(
            wicket.View(), item("busy", "working"), item("shell"), marked,
            item("idle", "idle"), item("asks", "blocked"),
        )
        self.assertEqual(found, ["idle", "asks"])

    def test_pinned_and_last_opened_agents_stay_with_their_state_off(self) -> None:
        pinned = item("pin", "working", labels={"herdr.pinned": "1"})
        found = self.shown(
            wicket.View(), pinned, item("last", "working"), item("other", "working"), keep="last"
        )
        self.assertEqual(found, ["pin", "last"])

    def test_clock_hides_or_keeps_only_agents_older_than_four_hours(self) -> None:
        both = item("new", "idle", minutes=239), item("old", "idle", minutes=241)
        self.assertEqual(self.shown(wicket.View(old="hide"), *both), ["new"])
        self.assertEqual(self.shown(wicket.View(old="only"), *both), ["old"])

    def test_focus_on_a_state_shows_it_while_the_filter_hides_it(self) -> None:
        focus = wicket.Focus("state", "working", "Working")
        self.assertEqual(self.shown(wicket.View(), item("busy", "working"), focus=focus), ["busy"])

    def test_automation_runs_show_only_in_focus_or_while_blocked(self) -> None:
        runs = item("run", "done", "automations", turn=4), item("stuck", "blocked", "automations")
        self.assertEqual(self.shown(wicket.View(), *runs), ["stuck"])
        focus = wicket.Focus("folder", "automations", "Automations")
        self.assertEqual(self.shown(wicket.View(), *runs, focus=focus), ["run", "stuck"])

    def test_the_header_says_what_is_hidden(self) -> None:
        items = [item("a", "working"), item("b"), item("c"), item("r", "idle", "automations")]
        self.assertEqual(wicket.hidden_note(items, [], None), "1 working, 2 shell, 1 runs")

    def test_focus_on_other_holds_the_terminals_without_a_space(self) -> None:
        items = [wicket.Item(terminal("loose"), None), item("a", "idle", "f")]
        found = wicket.narrow(items, wicket.Focus("folder", "", "Other"))
        self.assertEqual([i.terminal["address"] for i in found], ["loose"])

    def test_a_plain_space_dragged_to_automations_is_not_hidden(self) -> None:
        plain = wicket.Item(terminal("a", "idle"), wicket.Place("s", "s", "automations", "s", "s"))
        self.assertEqual(self.shown(wicket.View(), plain), ["a"])

    def test_a_filter_that_cannot_be_kept_still_changes(self) -> None:
        with tempfile.TemporaryDirectory() as holder:
            path = Path(holder) / "view.json"
            path.mkdir()
            answers = [wicket.Answer("idle", "", ""), None]
            with (mock.patch.object(wicket, "VIEW", path),
                  mock.patch.object(wicket, "ask", autospec=True, side_effect=answers) as ask):
                view, _ = wicket.set_filters(wicket.View(), [], NOW)
            self.assertIn("idle", view.off)
            self.assertIn("could not keep", ask.call_args.args[2])
            self.assertEqual([p.name for p in Path(holder).iterdir()], ["view.json"])

    def test_filter_is_kept_and_a_bad_file_gives_the_first_filter(self) -> None:
        with tempfile.TemporaryDirectory() as holder:
            path = Path(holder) / "new" / "view.json"
            view = wicket.View("state", False, frozenset(("idle",)), "only")
            wicket.save_view(path, view)
            self.assertEqual(wicket.load_view(path), view)
            good = {"by": "folder", "oldest": True, "off": [], "old": ""}
            bad = ("{", "[]", "[" * 200_000, *(
                json.dumps({**good, key: value})
                for key, value in (("by", "x"), ("oldest", 1), ("off", ["x"]), ("off", [[]]), ("old", []))
            ))
            for text in bad:
                with self.subTest(text[:60]):
                    path.write_text(text)
                    self.assertEqual(wicket.load_view(path), wicket.View())

    def test_saving_the_filter_does_not_write_through_a_planted_link(self) -> None:
        with tempfile.TemporaryDirectory() as holder:
            guard, path = Path(holder) / "guard", Path(holder) / "view.json"
            guard.write_text("rules")
            path.symlink_to(guard)
            wicket.save_view(path, wicket.View())
            self.assertEqual(guard.read_text(), "rules")


class Groups(unittest.TestCase):
    def setUp(self) -> None:
        holder = tempfile.TemporaryDirectory()
        self.addCleanup(holder.cleanup)
        self.root = Path(holder.name).resolve()

    def checkout(self, name: str) -> str:
        (self.root / name / ".git").mkdir(parents=True)
        return str(self.root / name)

    def worktree(self, name: str, of: str) -> str:
        (self.root / name / "deep").mkdir(parents=True)
        (self.root / name / ".git").write_text(f"gitdir: {self.root}/{of}/.git/worktrees/{name}\n")
        return str(self.root / name / "deep")

    def settle(self, folders: dict[str, str], saved: object) -> list:
        terminals = [terminal(f"t-{sid}", cwd=cwd) for sid, cwd in folders.items()]
        return wicket.settle([space(sid, f"t-{sid}") for sid in folders], terminals, saved)

    def test_a_project_holds_its_worktrees_in_the_folder_of_its_checkout(self) -> None:
        saved = wicket.Folders([wicket.Folder("f", "F", f"{self.root}/repo")], {}, {})
        found = self.settle(
            {"tree": self.worktree("tree", "repo"), "other": self.checkout("other"),
             "main": self.checkout("repo"), "main2": f"{self.root}/repo"}, saved,
        )
        repo, other = (f"repo {self.root}/{name}/.git" for name in ("repo", "other"))
        self.assertEqual(
            [(p.id, p.folder, p.project) for p in found],
            [("other", "", other), ("main", "f", repo), ("tree", "f", repo), ("main2", "f", "main2")],
        )

    def test_a_project_is_the_same_one_after_its_checkout_opens(self) -> None:
        saved = wicket.Folders([wicket.Folder("f", "F", "")], {}, {})
        tree, main = self.worktree("one", "repo"), self.checkout("repo")
        before = self.settle({"one": tree}, saved)
        after = self.settle({"one": tree, "main": main}, saved)
        self.assertEqual({p.project for p in before}, {p.project for p in after})

    def test_a_repo_with_only_an_automation_run_can_still_be_chosen(self) -> None:
        repo = self.checkout("repo")
        run = terminal("t1", cwd=repo, labels={"automation": "x"})
        found = wicket.settle([space("run", "t1")], [run], wicket.Folders([wicket.Folder("f", "", "")], {}, {}))
        self.assertIn(repo, [o.folder for o in wicket.targets(found, None, [Path(repo)])])

    def test_a_new_checkout_space_is_kept_in_the_folder_of_its_worktrees(self) -> None:
        path = self.root / "folders.json"
        path.write_text(json.dumps({"list": [{"id": "f", "color": "x"}], "of": {"a": "g"}, "repos": {}, "at": 1}))
        with (mock.patch.object(wicket, "pick", autospec=True, return_value="shell"),
              mock.patch.object(wicket, "attach", autospec=True),
              mock.patch.object(wicket, "FOLDERS", path), mock.patch.object(wicket, "KEEP_AFTER_SEC", 0),
              mock.patch.object(wicket, "call", autospec=True, return_value={"terminal": "t7", "space": "s7"})):
            wicket.start([wicket.Target("repo", None, str(self.root / "repo"), "f")])
        saved = json.loads(path.read_text())
        self.assertEqual(saved["of"], {"a": "g", "s7": "f"})
        self.assertEqual(saved["repos"], {f"{self.root}/repo/.git": "f"})
        self.assertEqual(saved["list"], [{"id": "f", "color": "x"}])
        self.assertGreater(saved["at"], 1)
        path.write_text(json.dumps({"list": [{"name": "\ud83d"}], "of": {}, "repos": {}}))
        wicket.keep_folder(path, "s", "r", "f")
        self.assertEqual(json.loads(path.read_text())["of"], {"s": "f"})
        path.write_text("[]")
        wicket.keep_folder(path, "s", "r", "f")
        self.assertEqual(path.read_text(), "[]")

    def test_worktrees_without_a_checkout_space_are_a_project_named_after_the_repo(self) -> None:
        saved = wicket.Folders(
            [wicket.Folder("f", "F", "")], {}, {f"{self.root}/repo/.git": "f"}
        )
        found = self.settle(
            {"one": self.worktree("one", "repo"), "other": self.checkout("other"),
             "two": self.worktree("two", "repo")}, saved,
        )
        self.assertEqual([(p.id, p.folder, p.title) for p in found],
                         [("one", "f", "repo"), ("two", "f", "repo"), ("other", "", "other")])
        self.assertEqual(found[0].project, found[1].project)

    def test_a_new_session_starts_at_the_top_of_its_checkout_or_worktree(self) -> None:
        tree, repo = self.worktree("tree", "repo"), self.checkout("repo")
        held = [terminal("t1", cwd="/"), terminal("t2", cwd=repo + "/src")]
        found = wicket.settle([space("late", "t1", "t2")], held, wicket.Folders(
            [wicket.Folder("f", "F", "")], {}, {}))
        self.assertEqual(found[0].root, repo)
        self.assertEqual(wicket.repo_of(Path(tree)).top, str(self.root / "tree"))

    def test_in_a_focus_a_session_goes_to_its_checkouts_and_worktrees_only(self) -> None:
        saved = wicket.Folders([wicket.Folder("f", "F", "")], {}, {f"{self.root}/repo/.git": "f"})
        found = self.settle({"feature-one": self.worktree("one", "repo"), "other": self.checkout("other")}, saved)
        checkout = wicket.Target("repo", None, str(self.root / "repo"), "f")
        tree = wicket.Target("repo › one", "feature-one", str(self.root / "one"))
        for focus in (wicket.Focus("folder", "f", "F"), wicket.Focus("project", found[0].project, "repo")):
            with self.subTest(focus):
                self.assertEqual(wicket.targets(found, focus, []), [checkout, tree])
        everywhere = [o.name for o in wicket.targets(found, None, [self.root / "new"])]
        self.assertEqual(sorted(everywhere), sorted(["repo › one", "other", "~", f"{self.root.name}/new"]))

    def test_a_checkout_from_the_full_list_also_joins_its_worktrees(self) -> None:
        saved = wicket.Folders([wicket.Folder("f", "F", "")], {}, {f"{self.root}/repo/.git": "f"})
        found = self.settle({"one": self.worktree("one", "repo")}, saved)
        options = wicket.targets(found, None, [self.root / "repo", self.root / "new"])
        self.assertEqual({o.folder: o.keep for o in options if o.space is None},
                         {str(self.root / "repo"): "f", str(self.root / "new"): "", str(wicket.HOME): ""})

    def test_a_checkout_without_a_known_folder_is_left_to_the_rules(self) -> None:
        with (mock.patch.object(wicket, "pick", autospec=True, return_value="shell"),
              mock.patch.object(wicket, "attach", autospec=True),
              mock.patch.object(wicket, "KEEP_AFTER_SEC", 0),
              mock.patch.object(wicket, "keep_folder", autospec=True) as keep,
              mock.patch.object(wicket, "call", autospec=True, return_value={"terminal": "t7", "space": "s7"})):
            wicket.start([wicket.Target("repo", None, str(self.root))])
        keep.assert_not_called()

    def test_a_dragged_space_beats_the_rules_and_the_deepest_rule_wins(self) -> None:
        saved = wicket.Folders(
            [wicket.Folder("wide", "", "~/git"), wicket.Folder("deep", "", "~/git/*/gems, x")],
            {"dragged": "wide", "out": ""}, {},
        )
        path = str(Path.home() / "git/src/gems/sub")
        self.assertEqual(wicket.folder_of("new", path, saved), "deep")
        self.assertEqual(wicket.folder_of("dragged", path, saved), "wide")
        self.assertEqual(wicket.folder_of("out", path, saved), "")
        self.assertEqual(wicket.folder_of("new", str(Path.home() / "github"), saved), "")

    def test_a_bare_name_matches_at_any_depth(self) -> None:
        self.assertGreater(wicket.reach("gems", "/a/b/gems/c"), 0)
        self.assertEqual(wicket.reach("gems", "/a/gemstone"), 0)

    def test_a_broken_folders_file_still_gives_a_list(self) -> None:
        path = self.root / "folders.json"
        for text in ("{", "[]", '{"list": 1, "of": []}', '{"list": [1, {"id": 2}], "of": {"a": 1}}'):
            with self.subTest(text):
                path.write_text(text)
                found = wicket.read_folders(path)
                self.assertEqual([f.id for f in found.list], ["automations"])
                self.assertEqual((found.of, found.repos), ({}, {}))

    def test_a_closed_window_groups_by_the_terminals_own_labels(self) -> None:
        with mock.patch.object(wicket, "call", autospec=True, side_effect=wicket.Failed("closed")):
            found = wicket.list_spaces([terminal("t1"), terminal("t2")])
        self.assertEqual([(s["id"], s["name"]) for s in found], [("s", "gems")])
        self.assertEqual(len(wicket.held_by(found[0], {"t1": {}, "t2": {}})), 2)

    def rows(self, items: list, view: object, focus: object = None) -> list[object]:
        folders = wicket.Folders([wicket.Folder("f", "Fold", "")], {}, {})
        found = wicket.list_rows(items, items, view, focus, folders, 47, NOW)
        self.texts = [re.sub(r"\033\[[0-9;]*m", "", text) for _, text in found]
        return [getattr(value, "id", value) for value, _ in found]

    def items(self) -> list:
        def at(address: str, sid: str, project: str, rank: int, minutes: int) -> object:
            place = wicket.Place(sid, sid, "f", project, project, linked=sid != project, rank=rank)
            return wicket.Item(terminal(address, "idle", minutes, labels={"where": f"{sid} / tab"}), place)

        return [at("w1", "feature-x", "gems", 1, 99), at("b1", "bim", "bim", 2, 90),
                at("a1", "gems", "gems", 0, 5), at("a2", "gems", "gems", 0, 60)]

    def test_folders_hold_projects_and_projects_their_worktrees(self) -> None:
        self.assertEqual(self.rows(self.items(), wicket.View()),
                         ["f", "gems", "a2", "a1", "w1", "bim", "b1"])
        self.assertIn("○ tab ", self.texts[2])
        self.assertIn("○ x / tab", self.texts[4])
        self.assertEqual(self.rows(self.items(), wicket.View(oldest=False))[2:4], ["a1", "a2"])

    def test_a_focused_folder_needs_no_heading_of_its_own(self) -> None:
        focus = wicket.Focus("folder", "f", "Fold")
        self.assertEqual(self.rows(self.items(), wicket.View(), focus)[0], "gems")

    def test_search_words_are_there_but_past_the_edge(self) -> None:
        self.rows(self.items(), wicket.View())
        for text in self.texts[2:5]:
            seen, beyond = text[:47], text[47:]
            self.assertIn("gems", beyond)
            self.assertIn("Fold", beyond)
            self.assertIn("idle", beyond)
            self.assertNotIn("Fold", seen)

    def test_state_view_puts_blocked_first(self) -> None:
        items = [item("i", "idle", "f", "s1"), item("b", "blocked", "f", "s2")]
        self.assertEqual(self.rows(items, wicket.View(by="state")), ["blocked", "b", "idle", "i"])

    def test_automation_runs_are_listed_without_projects(self) -> None:
        runs = [item("r1", "idle", "automations", "s1"), item("r2", "idle", "automations", "s2")]
        folders = wicket.Folders([wicket.Folder("automations", "Automations", "")], {}, {})
        focus = wicket.Focus("folder", "automations", "Automations")
        found = wicket.list_rows(runs, runs, wicket.View(), focus, folders, 47, NOW)
        self.assertEqual([getattr(v, "id", v) for v, _ in found], ["automations", "r1", "r2"])


class Menu(unittest.TestCase):
    """The main list's loop, with fzf's answers given."""

    def run_show(self, *answers: object) -> tuple[mock.Mock, dict[str, mock.Mock]]:
        agent = terminal("t1", "idle", cwd="/none")
        given = [a and wicket.Answer(*a) for a in answers]
        names = ("start", "approve", "attach")
        with (mock.patch.object(wicket, "list_terminals", autospec=True, return_value=[agent]),
              mock.patch.object(wicket, "list_spaces", autospec=True, return_value=[space("s", "t1")]),
              mock.patch.object(wicket, "read_folders", autospec=True,
                                return_value=wicket.Folders([wicket.Folder("f", "F", "")], {"s": "f"}, {})),
              mock.patch.object(wicket, "pending", autospec=True, return_value=[]),
              mock.patch.object(wicket, "find_repos", autospec=True, return_value=[]),
              mock.patch.object(wicket, "ask", autospec=True, side_effect=given) as ask,
              mock.patch.multiple(wicket, **{n: mock.DEFAULT for n in names}) as did):
            self.assertEqual(wicket.show(wicket.View()), 0)
        return ask, did

    def test_right_arrow_never_opens_warrant_or_a_session(self) -> None:
        _, did = self.run_show(("warrant", "right", ""), ("new", "right", ""), None)
        did["approve"].assert_not_called()
        did["start"].assert_not_called()

    def test_enter_opens_them(self) -> None:
        _, did = self.run_show(("warrant", "", ""), ("new", "", ""), ("t1", "", ""), None)
        did["approve"].assert_called_once_with()
        did["start"].assert_called_once()
        did["attach"].assert_called_once_with("t1")

    def test_escape_leaves_a_focus_before_it_leaves_wicket(self) -> None:
        focus = wicket.Focus("folder", "f", "F")
        ask, _ = self.run_show((focus, "", ""), None, None)
        headers = [call.args[2] for call in ask.call_args_list]
        self.assertEqual(["Focus: F" in h for h in headers], [False, True, False])

    def test_a_search_without_a_match_looks_in_what_the_filter_hides(self) -> None:
        ask, _ = self.run_show((None, "", "busy"), None, None)
        self.assertEqual(ask.call_args_list[1].args[4], "busy")

    def test_right_arrow_without_a_match_keeps_the_search_as_it_is(self) -> None:
        ask, _ = self.run_show((None, "right", "busy"), None)
        self.assertEqual(ask.call_args.args[4], "busy")

    def test_the_filter_menu_ends_a_widened_search(self) -> None:
        with mock.patch.object(wicket, "set_filters", autospec=True, return_value=(wicket.View(), None)):
            ask, _ = self.run_show((None, "", "zz"), ("t1", "tab", ""), None)  # one Esc is enough
        self.assertEqual(ask.call_count, 3)

    def test_a_focus_on_a_space_that_ended_goes_away(self) -> None:
        ask, _ = self.run_show((wicket.Focus("project", "gone", "Gone"), "", ""), None)
        self.assertNotIn("Focus", ask.call_args.args[2])

    def test_right_arrow_opens_a_session_in_that_project(self) -> None:
        focus = wicket.Focus("folder", "f", "F")
        for row in (focus, "t1"):
            _, did = self.run_show((row, "right", ""), ("new", "", ""), None)
            (options,), _ = did["start"].call_args
            self.assertEqual([(o.space, o.folder) for o in options], [("s", "/none")])
            did["attach"].assert_not_called()

    def test_focus_project_holds_when_you_are_in_it_already(self) -> None:
        only = wicket.Focus("project", "s", "s")
        ask, _ = self.run_show((only, "", ""), ("t1", "right", ""), (only, "", ""), None, None)
        self.assertIn("Focus: s", ask.call_args_list[3].args[2])

    def test_the_cursor_stays_on_a_heading_after_its_menu(self) -> None:
        head = wicket.Focus("project", "s", "s")
        ask, _ = self.run_show((head, "right", ""), None, None)
        self.assertEqual(ask.call_args.args[5], head)

    def test_pin_sets_and_removes_the_mark_herdr_uses(self) -> None:
        folders = wicket.Folders([], {}, {})
        for labels, expected in (({}, "herdr.pinned=1"), ({"herdr.pinned": "1"}, "herdr.pinned=")):
            with (self.subTest(expected),
                  mock.patch.object(wicket, "pick", autospec=True, return_value="pin"),
                  mock.patch.object(wicket, "call", autospec=True) as call):
                self.assertIsNone(wicket.act_on(item("t9", "idle", labels=labels), folders))
            self.assertEqual(call.call_args.args[0][1:], ["label", "t9", expected])


class Rename(unittest.TestCase):
    def setUp(self) -> None:
        self.folders = wicket.Folders([], {}, {})
        self.tab = {"id": "tb2", "name": "fix / login", "terminals": [{"terminal": "t2"}]}
        other = {"id": "tb1", "active": True, "terminals": [{"terminal": "t1"}]}
        self.spaces = [{"id": "s", "tabs": [other, self.tab]}]
        self.agent = terminal("t2", "idle", labels={"herdr.tab": "tb1"})

    def choose(self, answer: object) -> tuple[mock.Mock, mock.Mock]:
        selected, = wicket.list_items([self.agent], self.spaces, [], None)
        with (mock.patch.object(wicket, "ask", side_effect=[wicket.Answer("rename", "", ""), answer]) as ask,
              mock.patch.object(wicket, "call", return_value={"spaces": self.spaces}) as call):
            wicket.act_on(selected, self.folders)
        self.assertIn(("rename", "Rename session"), ask.call_args_list[0].args[0])
        return ask, call

    def test_edit_the_selected_tab_even_when_its_label_points_at_the_active_tab(self) -> None:
        name = '--id "42" / příprava'
        ask, call = self.choose(wicket.Answer(None, "", name))
        self.assertEqual(ask.call_args.kwargs["query"], "fix / login")
        argv, = call.call_args.args
        self.assertEqual(argv[:3], [wicket.HERDR, "do", "tab.rename"])
        self.assertEqual(json.loads(argv[3]), {"id": "tb2", "name": name})

    def test_a_shell_with_a_number_starts_with_an_empty_name(self) -> None:
        self.agent = terminal("t2", title="bash")
        self.tab["name"] = "2"
        ask, call = self.choose(wicket.Answer(None, "", "build"))
        self.assertEqual(ask.call_args.kwargs["query"], "")
        self.assertEqual(json.loads(call.call_args.args[0][-1])["name"], "build")

    def test_escape_blank_or_unchanged_leaves_the_name_alone(self) -> None:
        for answer in (None, wicket.Answer(None, "", "  "), wicket.Answer(None, "", "fix / login")):
            with self.subTest(answer):
                _, call = self.choose(answer)
                call.assert_not_called()

    def test_a_moved_closed_or_renamed_tab_cannot_be_overwritten(self) -> None:
        selected, = wicket.list_items([self.agent], self.spaces, [], None)
        for change in ({"id": "tb3"}, {"terminals": []}, {"name": "another edit"}):
            spaces = [{"tabs": [{**self.tab, **change}]}]
            with (self.subTest(change), mock.patch.object(wicket, "pick", return_value="rename"),
                  mock.patch.object(wicket, "type_text", return_value="new"),
                  mock.patch.object(wicket, "call", return_value={"spaces": spaces}) as call):
                with self.assertRaisesRegex(wicket.Failed, "session changed"):
                    wicket.act_on(selected, self.folders)
                call.assert_called_once_with([wicket.HERDR, "ls"])

    def test_the_full_name_shows_even_when_it_contains_the_space_separator(self) -> None:
        place = wicket.Place("s", "gems", "", "s", "gems")
        items = wicket.list_items([self.agent], self.spaces, [place], None)
        rows = wicket.list_rows(items, items, wicket.View(), None, self.folders, 47, NOW)
        self.assertIn("fix / login", dict(rows)["t2"][:47])

    def test_a_short_number_other_than_the_tab_position_is_a_name(self) -> None:
        self.tab["name"] = "42"
        ask, _ = self.choose(None)
        self.assertEqual(ask.call_args.kwargs["query"], "42")

    def test_split_panes_keep_their_titles_and_share_a_searchable_tab_name(self) -> None:
        self.tab["terminals"].append({"terminal": "t3"})
        agents = [terminal("t2", title="build"), terminal("t3", title="test")]
        items = wicket.list_items(agents, self.spaces, [], None)
        rows = dict(wicket.list_rows(items, items, wicket.View(), None, self.folders, 47, NOW))
        for agent in agents:
            row = rows[agent["address"]]
            self.assertIn(agent["title"], row[:47])
            self.assertIn("fix / login", row[47:])

    def test_no_rename_for_a_helper_or_when_the_window_is_closed(self) -> None:
        helper = {**terminal("h", "blocked", parent="t2"), "labels": {}}
        for agent, spaces in ((helper, self.spaces), (self.agent, [space("s", "t2")])):
            selected, = wicket.list_items([agent], spaces, [], None)
            with mock.patch.object(wicket, "pick", return_value=None) as pick:
                wicket.act_on(selected, self.folders)
            self.assertNotIn("rename", dict(pick.call_args.args[0]))


class Phone(unittest.TestCase):
    def test_only_a_login_from_a_phone_starts_the_menu(self) -> None:
        ssh = {"SSH_CONNECTION": "1 2 3 4"}
        for env, columns, expected in (
            (ssh, 51, True),
            (ssh, 120, False),
            ({**ssh, "MOSHI_CLIENT": "1"}, 120, True),
            ({}, 51, False),
            ({**ssh, "HC_TERMINAL_ID": "t1"}, 51, False),
            ({**ssh, "TMUX": "x"}, 51, False),
        ):
            with self.subTest(env=env, columns=columns):
                self.assertEqual(wicket.is_phone(env, columns), expected)


    def test_turning_the_phone_does_not_change_its_keys(self) -> None:
        self.addCleanup(wicket.on_phone.cache_clear)
        wicket.on_phone.cache_clear()
        found = []
        for columns in (51, 110):
            with (mock.patch.dict(os.environ, {"SSH_CONNECTION": "1 2 3 4"}, clear=True),
                  mock.patch.object(wicket.shutil, "get_terminal_size",
                                    return_value=os.terminal_size((columns, 34)))):
                found.append(wicket.on_phone())
        self.assertEqual(found, [True, True])

    def test_a_phone_leaves_an_agent_with_a_letter_and_a_desktop_does_not(self) -> None:
        with tempfile.TemporaryDirectory() as holder:
            (Path(holder) / "herdr-core").mkdir()
            (Path(holder) / "herdr-core/config.toml").write_text('detach_key = "ctrl+q"')
            for phone, key in ((True, "ctrl+q"), (False, "ctrl+\\")):
                with (self.subTest(phone),
                      mock.patch.object(wicket, "PHONE_CONFIG", Path(holder)),
                      mock.patch.object(wicket, "on_phone", autospec=True, return_value=phone),
                      mock.patch.object(wicket, "call", autospec=True, return_value={}),
                      mock.patch.object(wicket.subprocess, "run", autospec=True) as run):
                    run.return_value.returncode = 0
                    self.assertEqual(wicket.leave_key(), key)
                    wicket.attach("t1")
                    self.assertEqual(run.call_args.kwargs["env"].get("XDG_CONFIG_HOME") == holder, phone)

    def test_without_its_settings_a_phone_is_told_the_key_that_works(self) -> None:
        with (mock.patch.object(wicket, "PHONE_CONFIG", Path("/none")),
              mock.patch.object(wicket, "on_phone", autospec=True, return_value=True)):
            self.assertEqual(wicket.leave_key(), "ctrl+\\")


class Hostile(unittest.TestCase):
    def test_a_seen_label_that_is_no_number_counts_as_unseen(self) -> None:
        for seen in ("²", "", "x"):
            with self.subTest(seen):
                agent = terminal("a", "idle", turn=4, labels={"herdr.seen": seen})
                self.assertEqual(wicket.kind(agent), "done")

    def test_no_agent_starts_where_it_could_change_the_guards(self) -> None:
        home = Path.home()
        for folder in ("bin", "bin/tests", ".config", ".config/seatbelt", ".local", ".local/share", ".local/bin", "."):
            with self.subTest(folder):
                self.assertTrue(wicket.is_guarded((home / folder).resolve()))
        for folder in (".config/herdr-app", ".local/state", "git/src"):
            with self.subTest(folder):
                self.assertFalse(wicket.is_guarded(home / folder))

    def test_the_folder_with_the_phone_settings_is_guarded(self) -> None:
        self.assertIn(wicket.PHONE_CONFIG, wicket.TOOLS)

    def test_another_spelling_of_a_guarded_folder_is_guarded_too(self) -> None:
        with tempfile.TemporaryDirectory() as holder:
            root = Path(holder).resolve()
            (root / "conf/guard/sub").mkdir(parents=True)
            (root / "free").mkdir()
            (root / "link").symlink_to(root / "conf/guard/sub")
            (root / "loop").symlink_to(root / "loop")
            names = ["conf", "conf/guard", "link", "loop", "missing"]
            if (root / "CONF").exists():  # a disk that ignores case, as a Mac's does
                names += ["CONF", "conf/GUARD", "CONF/Guard/SUB"]
            with (mock.patch.object(wicket, "GUARDS", (root / "conf/guard",)),
                  mock.patch.object(wicket, "TOOLS", ())):
                for name in names:
                    with self.subTest(name):
                        self.assertTrue(wicket.is_guarded(root / name))
                self.assertFalse(wicket.is_guarded(root / "free"))
        data = Path("/System/Volumes/Data") / str(wicket.HOME / "bin").lstrip("/")
        if data.exists():
            self.assertTrue(wicket.is_guarded(data))

    def test_a_guarded_folder_offers_only_a_shell(self) -> None:
        with mock.patch.object(wicket, "pick", autospec=True, return_value=None) as pick:
            wicket.start([wicket.Target("gems", "s", str(Path.home() / "bin"))])
        rows, _, header = pick.call_args.args
        self.assertEqual([key for key, _ in rows], ["shell"])
        self.assertIn("~/bin\n", header)

    def test_a_long_folder_shows_its_end(self) -> None:
        with (mock.patch.object(wicket, "pick", autospec=True, return_value=None) as pick,
              mock.patch.object(wicket, "is_guarded", autospec=True, return_value=False),
              mock.patch.object(wicket.shutil, "get_terminal_size", return_value=os.terminal_size((51, 34)))):
            wicket.start([wicket.Target("x", "s", "/r/" + "deep/" * 20 + "end")])
        self.assertTrue(pick.call_args.args[2].endswith("deep/end"))
        self.assertEqual(len(pick.call_args.args[2]), 47)

    def test_a_hostile_git_file_does_not_stop_the_list(self) -> None:
        with tempfile.TemporaryDirectory() as holder:
            git = Path(holder) / ".git"
            for text in ("gitdir: /worktrees/x", "gitdir: a\0b", "gitdir: " + "a/" * 500_000, "", "\udcff"):
                with self.subTest(text[:30]):
                    git.write_bytes(text.encode(errors="surrogatepass"))
                    found = wicket.settle(
                        [space("s", "t1")], [terminal("t1", cwd=holder)], wicket.Folders(
                            [wicket.Folder("f", "F", "")], {}, {}))
                    self.assertEqual([p.id for p in found], ["s"])

    def test_a_huge_rule_list_is_cut(self) -> None:
        with mock.patch.object(wicket, "fnmatchcase", autospec=True, return_value=False) as match:
            wicket.reach(",".join(f"a{n}*" for n in range(100_000)), "/a/b/c")
        self.assertLess(match.call_count, 1000)

    def test_a_folder_that_cannot_be_searched_does_not_stop_the_list(self) -> None:
        with tempfile.TemporaryDirectory() as holder:
            closed = Path(holder) / "closed"
            closed.mkdir()
            closed.chmod(0)
            try:
                wicket.repo_of(closed)
            finally:
                closed.chmod(0o700)

    def test_a_submodule_in_a_worktree_is_no_worktree_of_the_outer_repo(self) -> None:
        with tempfile.TemporaryDirectory() as holder:
            (Path(holder) / ".git").write_text("gitdir: /r/.git/worktrees/x/modules/sub")
            self.assertEqual(wicket.repo_of(Path(holder))[:2], ("/r/.git/worktrees/x/modules/sub", False))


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
        self.assertEqual(len(re.sub(r"\033\[[0-9;]*m", "", text)), 47)

    def test_unnamed_tab_goes_by_its_title(self) -> None:
        digest = terminal("a", title="Digest neovim", labels={"where": "bim / 1"})
        self.assertEqual(wicket.label(digest, 47), "bim · Digest neovim")
        named = terminal("a", title="Digest neovim", labels={"where": "bim / 00017"})
        self.assertEqual(wicket.label(named, 47), "bim / 00017")
        self.assertEqual(wicket.label(named, 47, crowded=True), "bim · Digest neovim")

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
        (self.spool / "requests" / "big.json").write_text(" " * (wicket.FILE_MAX_BYTES + 1))
        os.mkfifo(self.spool / "requests" / "pipe.json")
        self.assertEqual([r["id"] for r in wicket.pending(self.spool, NOW)], ["good"])


    def test_wicket_never_offers_running_or_checking_requests_or_approves_without_an_id(self):
        rid = "a" * 32
        self.submit(rid)
        (self.spool / (rid + ".running")).mkdir()
        self.assertEqual(wicket.pending(self.spool, NOW), [])
        with mock.patch.object(wicket, "SPOOL", self.spool), mock.patch.object(wicket.time, "time", return_value=NOW), \
                mock.patch.object(wicket, "list_terminals", return_value=[]), mock.patch("builtins.input", return_value=""), \
                mock.patch.object(wicket.subprocess, "run") as run:
            wicket.approve()
            run.assert_not_called()
        (self.spool / (rid + ".running")).rmdir()
        self.assertEqual(wicket.pending(self.spool, NOW, {rid: "check"}), [])
        self.assertEqual(wicket.pending(self.spool, NOW, {rid: "running"}), [])

    def test_an_obsolete_warrant_on_the_phone_can_only_be_rejected(self):
        now, rid = 1798880050, "a" * 32
        self.submit(rid, (NOW - now) / 3600)
        k = terminal("a", "blocked", labels={"buvis.warrant." + rid: f"reject:{now*1000}:{now*1000}"})
        with mock.patch.object(wicket, "SPOOL", self.spool), mock.patch.object(wicket.time, "time", return_value=now), \
                mock.patch.object(wicket, "list_terminals", return_value=[k]), mock.patch("builtins.input", return_value=""), \
                mock.patch.object(wicket.subprocess, "run") as run:
            wicket.approve()
            run.assert_called_once_with([wicket.WARRANT, "approve", "--reject-only", rid], check=False)

    def test_a_change_while_choosing_on_the_phone_never_opens_a_stale_approval(self):
        now, rid = 1798880050, "a" * 32
        self.submit(rid, (NOW - now) / 3600)
        self.submit("b" * 32, (NOW - now) / 3600)
        for phase in ("running", "reject"):
            k = terminal("a", "blocked", labels={"buvis.warrant." + rid: f"{phase}:{now*1000}:{now*1000}"})
            with mock.patch.object(wicket, "SPOOL", self.spool), mock.patch.object(wicket.time, "time", return_value=now), \
                    mock.patch.object(wicket, "list_terminals", side_effect=[[], [k]]), mock.patch("builtins.input"), \
                    mock.patch.object(wicket, "pick", return_value=rid) as pick, mock.patch.object(wicket.subprocess, "run") as run:
                wicket.approve()
                self.assertIn("Review …aaaaaaaa", dict(pick.call_args.args[0])[rid])
                run.assert_not_called()

    def test_the_only_open_request_is_approved_by_id_beside_an_expired_one(self) -> None:
        self.submit("fresh")
        self.submit("expired", 25)
        with (mock.patch.object(wicket, "SPOOL", self.spool),
              mock.patch.object(wicket, "list_terminals", return_value=[]),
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

    def setUp(self) -> None:
        holder = tempfile.TemporaryDirectory()
        self.addCleanup(holder.cleanup)
        self.folder = os.path.realpath(holder.name)

    def test_an_agent_starts_in_the_chosen_space_and_folder(self) -> None:
        with (mock.patch.object(wicket, "pick", autospec=True, return_value="claude"),
              mock.patch.object(wicket, "attach", autospec=True) as attach,
              mock.patch.object(wicket, "call", autospec=True, return_value={"terminal": "t7"}) as call):
            self.assertEqual(wicket.start([wicket.Target("gems", "s1", self.folder)]), "t7")
        argv = call.call_args.args[0]
        self.assertEqual(argv[2:], ["tab.new", "--folder", self.folder, "--focus", "false", "--space", "s1",
                                    "--argv", json.dumps(wicket.PROGRAMS["claude"])])
        attach.assert_called_once_with("t7")


class Scroll(unittest.TestCase):
    def test_only_a_phone_turns_the_wheel_around(self) -> None:
        for phone in (True, False):
            with (self.subTest(phone),
                  mock.patch.object(wicket, "on_phone", autospec=True, return_value=phone),
                  mock.patch.object(wicket.subprocess, "run", autospec=True) as run):
                run.return_value.returncode = 130
                wicket.ask([("a", "a")], "›", "")
            self.assertEqual("--bind=scroll-up:down,scroll-down:up" in run.call_args.args[0], phone)


class Panels(unittest.TestCase):
    """The side panels. Their helper is a file that agents can write: here it is hostile."""

    def setUp(self) -> None:
        holder = tempfile.TemporaryDirectory()
        self.addCleanup(holder.cleanup)
        self.root = Path(holder.name).resolve()
        self.repo = self.root / "repo"
        (self.repo / ".git").mkdir(parents=True)

    def place(self, sid: str = "s", root: Path | None = None) -> object:
        return wicket.Place(sid, sid, "f", "repo", "repo", root=str(root or self.repo))

    def helper(self, body: str) -> dict:
        """The answer when the launcher is a shell script with `body`."""
        script = self.root / "launcher"
        script.write_text(f"#!/bin/sh\n{body}\n")
        script.chmod(0o755)
        with mock.patch.object(wicket, "RUN_AGENT", str(script)):
            return wicket.ask_pocket(str(self.repo), {"view": "plan", "folder": "/from/a/row"})

    def test_the_helper_runs_in_the_sandbox_in_an_empty_folder_without_git_or_a_terminal(self) -> None:
        said = self.helper(
            'printf \'{"argv":"%s","in":"%s","git":"%s","asked":%s,"tty":"%s"}\' '
            '"$*" "$(pwd -P)" "$GIT_DIR" "$(cat)" "$( (: </dev/tty) 2>/dev/null && echo yes || echo no)"'
        )
        self.assertEqual(said, {"argv": f"{wicket.NODE} {wicket.POCKET}", "in": "/private/var/empty", "git": "/dev/null",
                                "asked": {"view": "plan", "folder": str(self.repo)}, "tty": "no"})
        facts = os.stat(wicket.NOWHERE)
        self.assertEqual((facts.st_uid, facts.st_mode & 0o022), (0, 0))  # nobody can swap it
        self.assertEqual(wicket.RUN_AGENT, str(Path.home() / "bin/run-agent"))

    def test_no_folder_that_an_agent_names_becomes_the_project_of_the_sandbox(self) -> None:
        home, guard = self.root / "herdr", self.root / "guard"
        for folder in (home / "mods", guard):
            folder.mkdir(parents=True)
        (home / "link").symlink_to(guard)
        cases = ((home, home), (home / "mods", home), (home / "link", wicket.NOWHERE), (guard, wicket.NOWHERE),
                 (self.root, wicket.NOWHERE), (self.repo, wicket.NOWHERE), ("a\0b", wicket.NOWHERE))
        with (mock.patch.object(wicket, "GUARDS", (guard,)), mock.patch.object(wicket, "HERDR_HOME", home),
              mock.patch.object(wicket.subprocess, "Popen", side_effect=OSError) as popen):
            for folder, project in cases:
                with self.subTest(folder), self.assertRaises(wicket.Failed):
                    wicket.ask_pocket(str(folder), {})
                self.assertEqual(popen.call_args.kwargs["cwd"], project)

    def test_a_link_into_the_folder_of_herdr_is_handed_over_as_the_real_folder(self) -> None:
        home = self.root / "herdr"
        home.mkdir()
        (self.repo / ".git").rmdir()
        self.repo.rmdir()
        self.repo.symlink_to(home)  # an agent can point it at its own repo right after the check
        with mock.patch.object(wicket, "HERDR_HOME", home):
            said = self.helper('printf \'{"in":"%s","asked":%s}\' "$(pwd -P)" "$(cat)"')
        self.assertEqual((said["in"], said["asked"]["folder"]), (str(home), str(home)))

    def test_nothing_that_the_helper_started_goes_on_after_its_answer(self) -> None:
        mark = self.root / "mark"
        self.helper(f"(sleep 0.4; touch {mark}) >/dev/null 2>&1 &\necho '{{}}'")
        time.sleep(0.7)
        self.assertFalse(mark.exists())

    def test_values_nested_past_all_sense_do_not_stop_wicket(self) -> None:
        deep: list = []
        for _ in range(100_000):
            deep = [deep]
        self.assertEqual(wicket.panel_rows({"rows": [{"text": deep, "look": deep}]})[0][1], "\033[0m\033[0m")
        with self.assertRaises(wicket.Failed):
            wicket.ask_pocket(str(self.repo), {"view": deep})
        self.browse([None], [{"title": deep, "notes": [deep], "rows": [{"text": "x"}]}])

    def test_a_helper_that_hangs_floods_or_babbles_fails_with_its_words_made_harmless(self) -> None:
        with mock.patch.object(wicket, "PANEL_TIMEOUT_SEC", 0.3), self.assertRaisesRegex(wicket.Failed, "no answer"):
            self.helper("(sleep 5) & sleep 5")
        with self.assertRaisesRegex(wicket.Failed, "too long"):
            self.helper("yes")
        for body in ("printf 'x\\033[2J'", "echo '[1]'", "echo '{\"error\":\"a\\u001b[2Jb\"}'", "true"):
            with self.subTest(body), self.assertRaises(wicket.Failed) as failed:
                self.helper(body)
            self.assertTrue(str(failed.exception).isprintable())

    def test_rows_hold_no_control_characters_and_only_known_actions(self) -> None:
        rows = wicket.panel_rows({"rows": [
            {"text": "a\x1b[2J\tb\nc", "look": ["x"], "run": {"x": 1}}, {"text": 5, "go": "no"}, "x", None,
            {"text": "long " * 200, "go": {"view": "step"}}, {"text": "word " * 200},
        ], "text": "# T\n\nend"})
        for line, text in rows:
            self.assertTrue(re.sub(r"^\033\[[0-9;]*m|\033\[0m$", "", text).isprintable())
        self.assertEqual([line.does for line, _ in rows], ["", "", "go", "", "", "", "", "", ""])
        self.assertEqual(wicket.panel_rows({"rows": {"a": 1}, "text": 3}), [])
        self.assertEqual(len(wicket.panel_rows({"text": "x\n" * 9000})), wicket.PANEL_ROWS_MAX)

    def test_a_session_runs_a_program_of_wicket_with_the_words_as_a_message(self) -> None:
        asked = {"folder": str(self.repo), "name": "--Step 2",
                 "tasks": {"copilot": "- --allow\x1b[2J it\nnow", "sh": "rm -rf", "claude": 4, "pi": "  "}}
        with (mock.patch.object(wicket, "pick", autospec=True, return_value="copilot") as pick,
              mock.patch.object(wicket, "launch", autospec=True, return_value="t7") as launch):
            self.assertEqual(wicket.start_task(asked, self.place(), []), "t7")
        rows, _, header = pick.call_args.args
        self.assertEqual([key for key, _ in rows], ["copilot"])
        self.assertIn("allow", header)
        target, folder, argv, name, task = launch.call_args.args
        self.assertEqual((target.space, folder), ("s", self.repo))
        self.assertEqual(argv, [*wicket.PROGRAMS["copilot"], "-i"])
        self.assertEqual((name, task), ("Step 2", "allow [2J it\nnow"))

    def test_one_message_for_all_offers_each_agent(self) -> None:
        with (mock.patch.object(wicket, "pick", autospec=True, return_value="codex") as pick,
              mock.patch.object(wicket, "launch", autospec=True) as launch):
            wicket.start_task({"folder": str(self.repo), "task": "Do it"}, self.place(), [])
        self.assertEqual([key for key, _ in pick.call_args.args[0]], list(wicket.PROGRAMS))
        self.assertEqual(launch.call_args.args[4], "Do it")

    def test_messages_that_differ_are_shown_with_their_agent(self) -> None:
        asked = {"folder": str(self.repo), "tasks": {"claude": "/create-prd 1", "codex": "Use " + "x" * 30_000}}
        with (mock.patch.object(wicket, "pick", autospec=True, return_value="codex") as pick,
              mock.patch.object(wicket, "launch", autospec=True) as launch):
            wicket.start_task(asked, self.place(), [])
        self.assertEqual([text[:20] for _, text in pick.call_args.args[0]], ["claude: /create-prd ", "codex: Use xxxxxxxxx"])
        self.assertEqual(len(launch.call_args.args[4]), wicket.TASK_MAX)

    def test_a_folder_that_became_guarded_while_you_chose_starts_nothing(self) -> None:
        with (mock.patch.object(wicket, "pick", autospec=True, return_value="claude"),
              mock.patch.object(wicket, "is_guarded", autospec=True, side_effect=[False, True]),
              mock.patch.object(wicket, "launch", autospec=True) as launch, self.assertRaises(wicket.Failed)):
            wicket.start_task({"folder": str(self.repo), "tasks": {"claude": "x"}}, self.place(), [])
        launch.assert_not_called()

    def test_a_session_stays_in_the_project_and_out_of_the_guards(self) -> None:
        tree, other = self.root / "tree", self.root / "other"
        for folder in (tree, other):
            folder.mkdir()
        (tree / ".git").write_text(f"gitdir: {self.repo}/.git/worktrees/tree\n")
        (other / ".git").mkdir()
        places = [self.place(), self.place("t", tree)]
        found, _ = wicket.task_target(str(tree), self.place(), places)
        self.assertEqual((found.space, found.keep), ("t", ""))
        found, _ = wicket.task_target(str(self.repo), self.place("", self.repo), [places[1]])
        self.assertEqual((found.space, found.keep), (None, "f"))
        for folder in (other, Path.home() / "bin", self.root / "missing"):
            with self.subTest(folder), self.assertRaises(wicket.Failed):
                wicket.task_target(str(folder), self.place(), places)

    def browse(
        self, answers: list, said: object, terminals: list = (), place: object = None
    ) -> tuple[object, mock.Mock, mock.Mock]:
        """`answers`: the number of the row that Enter takes, or that with another key; None for Esc."""
        def enter(rows: list, *_: object, **__: object) -> object:
            at = answers.pop(0)
            if isinstance(at, str):  # typed
                return wicket.Answer(None, "", at)
            at, key, *early = at if isinstance(at, tuple) else (at, "")
            return None if at is None else wicket.Answer(next(v for v, _ in rows if v.number == at), key, "", *early)

        def spaces(live: list) -> list:
            return [space(sid, *(t["address"] for t in live if t["labels"]["herdr.space"] == sid)) for sid in ("s", "other")]

        with (mock.patch.object(wicket, "ask", autospec=True, side_effect=enter) as ask,
              mock.patch.object(wicket, "list_terminals", autospec=True, side_effect=lambda: list(terminals)),
              mock.patch.object(wicket, "list_spaces", autospec=True, side_effect=spaces),
              mock.patch.object(wicket, "ask_pocket", autospec=True, side_effect=said) as pocket,
              mock.patch("builtins.print")):
            made = wicket.browse(wicket.PANELS[0], place or self.place(), [])
        self.assertEqual(answers, [])
        return made, ask, pocket

    def test_an_action_goes_back_and_reads_the_panel_again(self) -> None:
        plan = {"title": "Plan", "rows": [{"text": "x"}, {"text": "1", "go": {"view": "step", "line": 0}}]}
        step = {"title": "Step 1", "rows": [{"text": "done", "act": {"view": "plan.toggle"}}]}
        _, ask, pocket = self.browse([0, 1, 0, None], [plan, step, {"said": "Marked", "back": 1}, plan])
        self.assertEqual([c.args[1]["view"] for c in pocket.call_args_list], ["plan", "step", "plan.toggle", "plan"])
        self.assertIn("Marked", ask.call_args.args[2])
        self.assertEqual(ask.call_args_list[0].kwargs["at"].number, 1)  # not on the text above it

    def test_escape_shows_the_screen_before_without_asking_again(self) -> None:
        plan = {"rows": [{"text": "x"}, {"text": "1", "go": {"view": "step"}}]}
        _, ask, pocket = self.browse([1, None, None], [plan, {"rows": []}])
        self.assertEqual(pocket.call_count, 2)
        self.assertEqual(ask.call_args.kwargs["at"].number, 1)

    def test_an_action_deep_inside_can_end_at_the_first_screen(self) -> None:
        plan, step = ({"rows": [{"text": "1", "go": {"view": v}}]} for v in ("step", "sub"))
        sub = {"rows": [{"text": "x", "act": {}}]}
        _, ask, _ = self.browse([0, 0, 0, None], [plan, step, sub, {"said": "Marked", "back": 99}, plan])
        self.assertIn("Marked", ask.call_args.args[2])

    def test_a_screen_that_fails_gives_the_one_before_with_the_reason(self) -> None:
        plan = {"title": "The plan", "rows": [{"text": "1", "go": {"view": "step"}}]}
        _, ask, _ = self.browse([0, None], [plan, wicket.Failed("panel: This step is gone"), plan])
        self.assertIn("The plan", ask.call_args.args[2])
        self.assertIn("This step is gone", ask.call_args.args[2])
        with self.assertRaises(wicket.Failed):
            self.browse([], [wicket.Failed("no")])

    def test_the_keys_of_a_row_tick_and_run_it_and_are_named_only_where_they_work(self) -> None:
        plan = {"rows": [{"text": "+", "ask": {}}, {"text": "1", "go": {"view": "step"}, "tab": {"view": "tick"}, "right": {"task": "x"}}]}
        with mock.patch.object(wicket, "start_task", autospec=True, return_value="t7") as start:
            made, ask, pocket = self.browse([(0, "tab"), (1, "tab"), (1, "right")], [plan, {"said": "Marked"}, plan])
        self.assertEqual((made, start.call_args.args[0]), ("t7", {"task": "x"}))
        self.assertEqual(pocket.call_args_list[1].args[1], {"view": "tick"})
        self.assertEqual(ask.call_args.args[3], ("tab", "right"))
        self.assertIn("Enter: open · Tab: done · →: run · Esc: back", ask.call_args.args[2])
        _, ask, _ = self.browse([None], [{"rows": [{"text": "1", "go": {}, "tab": 5, "right": []}]}])
        self.assertEqual(ask.call_args.args[3], ())
        self.assertNotIn("Tab", ask.call_args.args[2])

    def test_a_change_can_bring_the_screens_to_go_on_with(self) -> None:
        plan, step = {"rows": [{"text": "1", "go": {"view": "step"}}]}, {"rows": [{"text": "x", "act": {"view": "tick"}}]}
        fresh = {"said": "Marked", "way": [{"request": {"view": "plan"}}, 7, {"request": {"view": "step", "sum": "new"}, "screen": {**step, "title": "New"}}]}
        _, ask, pocket = self.browse([0, 0, None, None], [plan, step, fresh, plan])
        self.assertIn("New", ask.call_args_list[2].args[2])
        self.assertIn("Marked", ask.call_args_list[2].args[2])
        self.assertEqual([c.args[1]["view"] for c in pocket.call_args_list], ["plan", "step", "tick", "plan"])  # no second wait
        for wrong in ([], "x", [{"request": 1}], {"a": 1}):
            with self.subTest(wrong):
                self.browse([0, None], [{"rows": [{"text": "x", "act": {}}]}, {"said": "a", "way": wrong}, plan])

    def test_escape_leaves_a_line_to_type_at_once_and_a_tap_does_not_save_it(self) -> None:
        done = mock.Mock(returncode=130, stdout="")
        with mock.patch.object(wicket.subprocess, "run", autospec=True, return_value=done) as run:
            wicket.ask([], "text:", "", query="old")
            wicket.ask([(1, "row")], "›", "")
        line, rows = (call.args[0] for call in run.call_args_list)
        self.assertLess({"--bind=esc:abort", "--bind=left-click:ignore"}, set(line))
        self.assertLess({"--bind=esc:cancel", "--bind=left-click:accept"}, set(rows))

    def test_a_text_that_would_be_cut_or_lose_a_character_is_not_edited(self) -> None:
        full = "x" * wicket.TYPED_MAX
        for given, typed in ((full + "x", None), ("a\tb", None), ("\U0001f469\u200d\U0001f4bb", None), ("old", full + "x"), ("", full + "x")):
            answer = mock.Mock(query=typed)
            with (self.subTest((given[:9], typed)), mock.patch.object(wicket, "ask", autospec=True, return_value=answer) as ask,
                  self.assertRaises(wicket.Failed)):
                wicket.type_text(given, drop=True)
            self.assertEqual(ask.called, typed is not None)
        with mock.patch.object(wicket, "ask", autospec=True, return_value=mock.Mock(query=full)):
            self.assertEqual(wicket.type_text("", drop=False), full)
        plan = {"rows": [{"text": "long", "ask": {"given": full + "x"}}]}
        _, ask, pocket = self.browse([0, None], [plan, plan])
        self.assertIn("too long", ask.call_args.args[2])
        self.assertEqual({c.args[1]["view"] for c in pocket.call_args_list}, {"plan"})

    def test_a_row_says_what_it_gives_and_if_no_text_is_an_answer(self) -> None:
        for body, given, drop in (({"given": "old", "drop": True}, "old", True), ({"given": 5, "drop": 1}, "", False), ({}, "", False)):
            with self.subTest(body), mock.patch.object(wicket, "type_text", autospec=True, return_value=None) as typing:
                self.browse([0, None], [{"rows": [{"text": "x", "ask": body}]}])
            typing.assert_called_once_with(given, drop)

    def test_a_long_text_to_edit_can_be_read_and_every_part_of_it_edits_it(self) -> None:
        text = " ".join(f"w{n}" for n in range(300))
        rows = wicket.panel_rows({"rows": [{"text": text, "ask": {"given": text}}, {"text": text, "ask": {}}]})
        parts = [re.sub(r"\033\[[0-9;]*m", "", shown) for line, shown in rows if line.number == 0]
        self.assertEqual(" ".join(parts), text)
        self.assertEqual({line.does for line, _ in rows}, {"ask"})
        self.assertEqual(len([1 for line, _ in rows if line.number == 1]), 1)

    def test_the_helper_cannot_name_the_terminals_or_ask_for_them_by_accident(self) -> None:
        act = {"view": "x", "near": 1, "terminals": [{"cwd": "/", "own": True}]}
        _, _, pocket = self.browse([0, None], [{"rows": [{"text": "x", "act": act}]}, {"said": "a"}, {"rows": []}])
        self.assertEqual(pocket.call_args_list[1].args[1], {"view": "x", "near": 1})

    def test_the_way_of_an_answer_is_short_and_a_wrong_screen_is_read_again(self) -> None:
        way = wicket.way_of({"way": [{"request": {"n": n}, "screen": [n]} for n in range(50)]})
        self.assertEqual([o.screen for o in way], [None] * 10)

    def test_the_cursor_is_in_place_before_the_first_key(self) -> None:
        with mock.patch.object(wicket.subprocess, "run", autospec=True, return_value=mock.Mock(returncode=130, stdout="")) as run:
            wicket.ask([(1, "a"), (2, "b")], "›", "", at=2)
        self.assertLess({"--sync", "--bind=start:pos(2)"}, set(run.call_args.args[0]))

    def test_a_key_that_comes_before_the_list_is_seen_changes_and_starts_nothing(self) -> None:
        rows = [{"text": "a", "act": {"view": "x"}, "tab": {"view": "tick"}, "right": {"task": "x"}}, {"text": "b", "go": {"view": "step"}}]
        with mock.patch.object(wicket, "start_task", autospec=True) as start:
            answers = [(0, "", True), (0, "tab", True), (0, "right", True), (1, "", True), None, None]
            _, ask, pocket = self.browse(answers, [{"rows": rows}, {"rows": []}])
        start.assert_not_called()
        self.assertEqual([c.args[1]["view"] for c in pocket.call_args_list], ["plan", "step"])  # to look is harmless
        self.assertEqual(ask.call_args_list[1].kwargs["at"].number, 0)

    def test_an_agent_is_not_chosen_before_the_list_is_seen(self) -> None:
        for early, times in ((True, 2), (False, 1)):
            answers = [wicket.Answer("claude", "", "", early), wicket.Answer("claude", "", "")]
            with (self.subTest(early), mock.patch.object(wicket, "ask", autospec=True, side_effect=answers) as ask,
                  mock.patch.object(wicket, "launch", autospec=True)):
                wicket.start_task({"folder": str(self.repo), "task": "Do it"}, self.place(), [])
            self.assertEqual(ask.call_count, times)

    def test_an_answer_says_if_it_came_early(self) -> None:
        done = mock.Mock(returncode=0, stdout="\n0\ta\n")
        for later, early in ((0.1, True), (wicket.SETTLE_SEC, False)):
            with (self.subTest(later), mock.patch.object(wicket.subprocess, "run", autospec=True, return_value=done),
                  mock.patch.object(wicket.time, "monotonic", autospec=True, side_effect=[5.0, 5.0 + later + (0 if early else 0.01)])):
                self.assertEqual(wicket.ask([(1, "a")], "›", ""), wicket.Answer(1, "", "", early))

    def test_keys_typed_ahead_press_nothing_in_the_next_list(self) -> None:
        with mock.patch.object(wicket, "drop_keys", autospec=True) as drop:
            self.browse([None], [{"rows": []}])
            drop.assert_called_once_with()
            with mock.patch.object(wicket, "ask", autospec=True, return_value=None):
                wicket.type_text("", drop=False)
        self.assertEqual(drop.call_count, 2)

    def test_a_text_to_change_is_given_and_unchanged_sends_nothing(self) -> None:
        for given, drop, typed, sent in (("old", False, "new", "new"), ("old", False, "old", None), ("old", False, " ", None),
                                         ("", False, "", None), ("old", True, "", ""), ("old", True, None, None)):
            answer = None if typed is None else wicket.Answer(None, "", typed)
            with self.subTest((typed, drop)), mock.patch.object(wicket, "ask", autospec=True, return_value=answer) as ask:
                self.assertEqual(wicket.type_text(given, drop), sent)
            self.assertEqual(ask.call_args.kwargs, {"query": given})
            self.assertRegex(ask.call_args.args[2], r"never type your\sPIN")

    def test_a_failed_action_says_so_and_changes_nothing_on_the_way(self) -> None:
        plan = {"rows": [{"text": "fix", "act": {"view": "plan.fix"}}]}
        _, ask, _ = self.browse([0, None], [plan, wicket.Failed("panel: The plan changed"), plan])
        self.assertIn("The plan changed", ask.call_args.args[2])

    def test_a_text_is_asked_for_in_wickets_own_words_and_enter_alone_sends_nothing(self) -> None:
        plan = {"rows": [{"text": "add", "ask": {"view": "plan.add"}}]}
        for typed, count in (("", 1), ("New \x1bstep", 3)):
            with self.subTest(typed):
                _, ask, pocket = self.browse([0, typed, None], [plan, {"said": "Added"}, plan][:count])
            self.assertIn("never type", ask.call_args_list[1].args[2])
            if typed:
                self.assertEqual(pocket.call_args_list[1].args[1]["text"], "New  step")

    def test_a_space_closes_only_after_your_own_yes(self) -> None:
        own = terminal("t1", cwd="/tree")
        helper = {**terminal("t2", cwd="/x"), "labels": {"herdr.space": "other"}}
        ask = {"rows": [{"text": "Clean up", "act": {"view": "cleanup", "near": True, "terminals": "mine"}}]}
        for chosen in ("keep", None, "close"):
            with (self.subTest(chosen), mock.patch.object(wicket, "pick", autospec=True, return_value=chosen) as pick,
                  mock.patch.object(wicket, "call", autospec=True) as call):
                _, _, pocket = self.browse([0], [ask, {"said": "Removed", "close": True}], [own, helper])
            self.assertEqual(pocket.call_args.args[1]["terminals"], [{"cwd": "/tree", "own": True}, {"cwd": "/x", "own": False}])
            self.assertIn("1 terminals", pick.call_args.args[0][1][1])
            closed = [[wicket.HERDR, "do", "space.close", "--id", "s", "--confirmed", "true"]]
            self.assertEqual([c.args[0] for c in call.call_args_list], closed if chosen == "close" else [])
        with mock.patch.object(wicket, "pick", autospec=True) as pick:
            self.browse([0, None], [ask, {"said": "Removed", "close": True}, ask], [own], self.place(""))
        pick.assert_not_called()

    def test_the_terminals_are_read_at_the_moment_of_the_action(self) -> None:
        held = [terminal("t1", cwd="/tree")]
        screens = iter([{"rows": [{"text": "x"}, {"text": "Clean up", "act": {"view": "cleanup", "near": True}}]}, {"said": "no"}, {}])

        def answer(_: str, request: dict) -> dict:
            if request["view"] == "plan" and len(held) == 1:  # it comes while the screen is open
                held.append({**terminal("t2", cwd="/tree"), "labels": {"herdr.space": "other"}})
            return next(screens)

        _, _, pocket = self.browse([1, None], answer, held)
        self.assertEqual([t["own"] for t in pocket.call_args_list[1].args[1]["terminals"]], [True, False])

    def test_the_menus_offer_the_panels_only_where_an_agent_may_start(self) -> None:
        folders = wicket.Folders([], {}, {})
        for root, first in ((self.repo, wicket.PANELS[0]), (Path.home() / "bin", "pin")):
            with self.subTest(root), mock.patch.object(wicket, "pick", autospec=True, return_value=None) as pick:
                wicket.act_on(wicket.Item(terminal("t1", "idle"), self.place(root=root)), folders)
            self.assertEqual(pick.call_args.args[0][0][0], first)
        self.assertEqual(wicket.panels_of(self.place()._replace(automation=True)), [])

    def test_a_heading_stands_for_the_checkout_also_without_a_space_of_it(self) -> None:
        tree = self.place("t", self.root / "tree")._replace(linked=True, main=str(self.repo))
        self.assertEqual(wicket.lead_of([tree], "repo")[0:1] + (wicket.lead_of([tree], "repo").root,), ("", str(self.repo)))
        self.assertEqual(wicket.lead_of([self.place(), tree], "repo"), self.place())
        self.assertIsNone(wicket.lead_of([], "repo"))

    def test_a_helper_agent_belongs_to_the_space_of_its_parent(self) -> None:
        child = {**terminal("h", "working", parent="t1"), "labels": {}}
        self.assertEqual(wicket.homes_of([terminal("t1"), child], [space("s1", "t1")]), {"t1": "s1", "h": "s1"})

    def test_codex_and_copilot_start_as_the_desktop_starts_them(self) -> None:
        self.assertIn("--no-daemon", wicket.PROGRAMS["codex"])
        self.assertEqual(wicket.TASK_FLAG, {"copilot": ["-i"]})


if __name__ == "__main__":
    unittest.main()
