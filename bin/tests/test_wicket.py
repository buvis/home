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
        for folder in ("bin", "bin/tests", ".config", ".config/seatbelt", ".local/bin", "."):
            with self.subTest(folder):
                self.assertTrue(wicket.is_guarded((home / folder).resolve()))
        for folder in (".config/herdr-app", ".local", "git/src"):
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


if __name__ == "__main__":
    unittest.main()
