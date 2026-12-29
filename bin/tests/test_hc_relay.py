"""~/bin/hc-relay: an agent reaches only its own helpers, and a helper starts only in the sandbox.

A fake core on a socket in a short temp folder records each request that gets through. The live
socket is never named. This process is the caller: the fake core lists a terminal with its pid.
Run: python3 -m unittest discover -s ~/bin/tests -t ~/bin/tests -p test_hc_relay.py
"""

from __future__ import annotations

import errno
import importlib.util
import io
import json
import os
import shutil
import socket
import socketserver
import subprocess
import sys
import tempfile
import threading
import unittest
from contextlib import closing
from importlib.machinery import SourceFileLoader
from pathlib import Path
from unittest import mock

RELAY = Path(__file__).resolve().parent.parent / "hc-relay"
_spec = importlib.util.spec_from_loader(
    "hc_relay",
    SourceFileLoader("hc_relay", str(RELAY)),
)
relay = importlib.util.module_from_spec(_spec)
sys.modules["hc_relay"] = relay
_spec.loader.exec_module(relay)

GUIDE = "~/.claude/agent-docs/hc-in-the-sandbox.md"
IN_SANDBOX, OUTSIDE = 900_001, 900_002  # first processes of terminals, no real pids
# Every method of `hc schema` 0.1.23 that the relay does not forward.
CLOSED = (
    "hello",
    "rpc.discover",
    "server.stop",
    "server.restart",
    "terminal.keep",
    "terminal.attach",
    "terminal.put",
    "terminal.put_begin",
    "terminal.put_chunk",
    "terminal.put_finish",
    "terminal.put_abort",
    "machine.exec",
    "machine.add",
    "machine.list",
    "machine.connect",
    "machine.rename",
    "machine.rm",
    "file.read",
    "file.write",
    "file.edit",
    "doc.get",
    "doc.set",
    "events.subscribe",
)
# What a client asks of a helper, for each method that names one.
ON_A_HELPER = {
    "terminal.read": {"lines": 20},
    "terminal.wait": {"output": "ready", "timeout": 5},
    "terminal.kill": {},
    "terminal.rm": {},
    "terminal.label": {"labels": {"k": "v"}},
    "terminal.send": {
        "text": "go on",
        "force": False,
        "if": None,
        "timeout": 5,
        "wait": True,
    },
    "terminal.keys": {"keys": ["ctrl+c"]},
    "terminal.interrupt": {"timeout": 5},
}
TYPING = ("terminal.send", "terminal.keys", "terminal.interrupt")
SAYS_NO_CALLER = ("terminal.label", "terminal.interrupt")


def terminal(address: str, **facts: object) -> dict:
    return {
        "address": address,
        "name": None,
        "parent": None,
        "pid": IN_SANDBOX,
        "state": "live",
        "keep": False,
        "created_ms": 1,
    } | facts


class FakeCore(socketserver.ThreadingUnixStreamServer):
    """Lists `terminals`, records every other request in `seen`, and answers it with an empty result."""

    daemon_threads = True

    def __init__(self, path: Path, terminals: list[dict]) -> None:
        self.terminals = terminals
        self.seen: list[dict] = []
        self.answers = True  # False: a request stays without a reply, in `held`
        self.held: list[socket.socket] = []
        self.asked, self.left = threading.Event(), threading.Event()
        core = self

        class Handler(socketserver.StreamRequestHandler):
            def handle(self) -> None:
                request = json.loads(self.rfile.readline())
                if request["method"] == "terminal.list" and request["params"] == {
                    "all": True,
                }:
                    self.reply(request, {"terminals": core.terminals})
                    return
                if request["method"] == "terminal.get" and "caller" not in request["params"]:
                    address = request["params"]["terminal"]
                    self.reply(request, next((t for t in core.terminals if t["address"] == address), {}))
                    return
                core.seen.append(request)
                if core.answers:
                    self.reply(request, {})
                    return
                core.held.append(self.connection)
                core.asked.set()
                self.rfile.read()  # returns when the relay closes its end
                core.left.set()

            def reply(self, request: dict, result: dict) -> None:
                line = json.dumps(
                    {"jsonrpc": "2.0", "id": request["id"], "result": result},
                )
                self.wfile.write(line.encode() + b"\n")

        super().__init__(str(path), Handler)


class RelayCase(unittest.TestCase):
    def setUp(self) -> None:
        # A socket path has at most 104 bytes on macOS, so keep the folder short.
        self.tmp = Path(tempfile.mkdtemp(prefix="hc-", dir="/tmp")).resolve()
        self.addCleanup(shutil.rmtree, self.tmp, True)
        self.core = FakeCore(
            self.tmp / "core.sock",
            [
                terminal("t0", name="boss", pid=OUTSIDE),
                terminal("t1", name="me", pid=os.getpid(), parent="t0"),
                terminal("t2", name="kid", parent="t1"),
                terminal("t3", name="grandkid", parent="t2"),
                terminal("t4", name="user", pid=OUTSIDE),
                terminal("hall/t2", name="far", pid=os.getpid(), parent="t1"),
            ],
        )
        self.relay = relay.Relay(self.tmp / "r/hc.sock", self.tmp / "core.sock")
        for server in (self.core, self.relay):
            self.serve(server)
        # The kernel's answers. KernelTests has the real ones.
        self.closed_folders: set[str] = set()
        self.log = io.StringIO()
        for name, stand_in in (
            ("is_sandboxed", lambda pid: pid == IN_SANDBOX),
            ("may_write", lambda pid, folder: folder not in self.closed_folders),
            ("log", lambda *words: print(*words, file=self.log)),
        ):
            patch = mock.patch.object(relay, name, stand_in)
            patch.start()
            self.addCleanup(patch.stop)

    def serve(self, server: socketserver.BaseServer) -> None:
        threading.Thread(target=server.serve_forever, args=(0.02,), daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)

    def connect(self) -> socket.socket:
        conn = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        conn.settimeout(10)
        conn.connect(self.relay.server_address)
        return conn

    def send(self, payload: bytes) -> list[dict]:
        with closing(self.connect()) as conn:
            conn.sendall(payload)
            conn.shutdown(socket.SHUT_WR)
            with conn.makefile("rb") as replies:
                return [json.loads(line) for line in replies]

    def ask(self, method: str, **params: object) -> dict:
        request = {"jsonrpc": "2.0", "id": 7, "method": method, "params": params}
        (reply,) = self.send(json.dumps(request).encode() + b"\n")
        self.assertEqual(reply["id"], 7)
        return reply

    def forwarded(self, method: str, **params: object) -> dict:
        """The parameters that reached the core for one allowed request."""
        self.core.seen.clear()
        self.assertEqual(
            self.ask(method, **params),
            {"jsonrpc": "2.0", "id": 7, "result": {}},
        )
        (request,) = self.core.seen
        self.assertEqual((request["method"], request["id"]), (method, 7))
        return request["params"]

    def assert_refusal(self, reply: dict, kind: str = "forbidden") -> dict:
        error = reply["error"]
        self.assertEqual((error["code"], error["data"]["kind"]), (-32000, kind), error)
        self.assertIn(GUIDE, error["data"]["hint"])
        self.assertEqual(self.core.seen, [])
        return error

    def refused(self, method: str, kind: str = "forbidden", **params: object) -> dict:
        self.core.seen.clear()
        return self.assert_refusal(self.ask(method, **params), kind)


class MethodTests(RelayCase):
    def test_what_names_no_terminal_goes_through(self) -> None:
        for method, params in (
            ("server.status", {}),
            ("templates.list", {}),
            ("terminal.list", {"all": False, "labels": {"k": "v"}}),
        ):
            with self.subTest(method=method):
                self.assertEqual(
                    self.forwarded(method, **params, caller="t4", extra=1),
                    params,
                )

    def test_every_terminal_of_this_machine_can_be_looked_at(self) -> None:
        for word, address in (("t4", "t4"), ("user", "t4"), ("t0", "t0"), ("t1", "t1")):
            with self.subTest(word=word):
                self.assertEqual(
                    self.forwarded("terminal.get", terminal=word, caller="t4"),
                    {"terminal": address, "caller": "t1"},
                )

    def test_a_helper_and_its_helpers_can_be_used_by_address_and_by_name(self) -> None:
        for method, params in ON_A_HELPER.items():
            for word, address in (
                ("t2", "t2"),
                ("kid", "t2"),
                ("t3", "t3"),
                ("grandkid", "t3"),
            ):
                with self.subTest(method=method, word=word):
                    caller = {} if method in SAYS_NO_CALLER else {"caller": "t1"}
                    sent = self.forwarded(
                        method,
                        terminal=word,
                        caller="t4",
                        extra=1,
                        **params,
                    )
                    self.assertEqual(sent, {"terminal": address, **params, **caller})

    def test_a_terminal_that_is_not_a_helper_is_refused(self) -> None:
        for method, params in ON_A_HELPER.items():
            own = () if method == "terminal.label" else ("t1", "me")
            for word in ("t0", "boss", "t4", "user", *own):
                with self.subTest(method=method, word=word):
                    self.refused(method, terminal=word, caller=word, **params)

    def test_the_callers_own_terminal_can_be_labelled_and_waited_on_for_children(
        self,
    ) -> None:
        self.assertEqual(
            self.forwarded("terminal.label", terminal="t1", labels={"k": "v"}),
            {"terminal": "t1", "labels": {"k": "v"}},
        )
        for named in ({}, {"terminal": None}, {"terminal": "t1"}, {"terminal": "me"}):
            with self.subTest(named=named):
                self.assertEqual(
                    self.forwarded("terminal.wait", children="all", **named),
                    {"terminal": "t1", "children": "all", "caller": "t1"},
                )
        self.refused("terminal.wait", terminal="t4", children="all")

    def test_children_opens_the_callers_own_terminal_for_nothing_but_the_wait(
        self,
    ) -> None:
        for method, params in ON_A_HELPER.items():
            if method in ("terminal.wait", "terminal.label"):
                continue
            for children in (True, "all", "any"):
                for named in ({"terminal": "t1"}, {"terminal": "me"}, {}):
                    with self.subTest(method=method, children=children, named=named):
                        self.refused(method, children=children, **named, **params)

    def test_every_other_method_is_closed(self) -> None:
        for method in (*CLOSED, "no.such", "", None, 5, ["terminal.get"]):
            with self.subTest(method=method):
                self.refused(method, terminal="t2", framed=True, argv=["/bin/echo"])

    def test_the_table_and_the_closed_methods_are_the_whole_api(self) -> None:
        self.assertEqual(set(relay.RULES) & set(CLOSED), set())
        self.assertEqual(len(relay.RULES) + len(CLOSED), 36)

    def test_other_machines_are_closed(self) -> None:
        for method in ("terminal.get", *ON_A_HELPER):
            with self.subTest(method=method):
                self.refused(
                    method,
                    terminal="hall/t2",
                    **ON_A_HELPER.get(method, {}),
                )
        self.refused("terminal.get", kind="not_found", terminal="far")

    def test_a_request_that_names_no_terminal_is_refused(self) -> None:
        for named in ({}, {"terminal": None}, {"terminal": 2}, {"terminal": ["t2"]}):
            with self.subTest(named=named):
                self.refused("terminal.read", **named)
        for word in ("t99", "nobody", ""):
            with self.subTest(word=word):
                self.refused("terminal.read", kind="not_found", terminal=word)

    def test_a_name_means_the_live_terminal_then_the_newest_finished_one(self) -> None:
        ended = {"name": "job", "parent": "t1", "state": "finished", "pid": None}
        self.core.terminals += [
            terminal("t5", created_ms=5, **ended),
            terminal("t6", created_ms=9, **ended),
            terminal("t7", created_ms=7, **ended),
        ]
        self.assertEqual(
            self.forwarded("terminal.read", terminal="job")["terminal"],
            "t6",
        )
        self.core.terminals.append(
            terminal("t8", name="job", parent="t1", created_ms=2),
        )
        self.assertEqual(
            self.forwarded("terminal.read", terminal="job")["terminal"],
            "t8",
        )

    def test_a_name_that_looks_like_an_address_does_not_stand_in_for_it(self) -> None:
        self.core.terminals.insert(0, terminal("t9", name="t4", parent="t1"))
        self.refused("terminal.read", terminal="t4")

    def test_a_loop_of_parents_ends(self) -> None:
        self.core.terminals += [
            terminal("t5", parent="t6"),
            terminal("t6", parent="t5"),
        ]
        self.refused("terminal.read", terminal="t5")


class TypingTests(RelayCase):
    def refuse_typing(self, address: str) -> None:
        for method in TYPING:
            with self.subTest(method=method):
                self.refused(method, terminal=address, **ON_A_HELPER[method])

    def test_a_helper_outside_the_sandbox_gets_no_text(self) -> None:
        self.core.terminals.append(terminal("t5", parent="t1", pid=OUTSIDE))
        self.refuse_typing("t5")
        self.assertEqual(
            self.forwarded("terminal.read", terminal="t5")["terminal"],
            "t5",
        )

    def test_a_kept_helper_gets_no_text(self) -> None:
        # The core puts a shell of the user in the place of its program when that is lost.
        self.core.terminals.append(terminal("t5", parent="t1", keep=True))
        self.refuse_typing("t5")
        error = self.refused("terminal.keys", terminal="t5", keys=["enter"])
        self.assertIn("kept terminal", error["message"])

    def test_a_helper_without_a_process_gets_no_text(self) -> None:
        self.core.terminals.append(terminal("t5", parent="t1", pid=None))
        self.refuse_typing("t5")

    def test_a_helper_that_has_ended_is_not_one_to_try_again(self) -> None:
        # The core still names the old pid: it can belong to another sandboxed program by now.
        self.core.terminals.append(terminal("t5", parent="t1", state="finished"))
        for method in TYPING:
            with self.subTest(method=method):
                error = self.refused(
                    method,
                    "finished",
                    terminal="t5",
                    **ON_A_HELPER[method],
                )
                self.assertIn("t5 has ended", error["message"])

    def test_a_report_to_the_parent_is_refused_with_the_way_that_works(self) -> None:
        hint = self.refused("terminal.send", terminal="t0", text="done")["data"]["hint"]
        self.assertIn(
            "Write your result to a file or leave it on your screen. "
            "Your parent reads it with hc wait and hc read.",
            hint,
        )


class HelperTests(RelayCase):
    def setUp(self) -> None:
        super().setUp()
        self.repo = self.tmp / "repo"
        (self.repo / "deep").mkdir(parents=True)
        (self.repo / ".git").mkdir()
        self.plain = self.tmp / "plain"
        self.plain.mkdir()

    def run_helper(self, **params: object) -> dict:
        return self.forwarded(
            "terminal.run",
            **({"cwd": str(self.repo), "argv": ["claude"]} | params),
        )

    def refuse_helper(self, **params: object) -> dict:
        return self.refused(
            "terminal.run",
            **({"cwd": str(self.repo), "argv": ["claude"]} | params),
        )

    def launcher(self, project: Path) -> list[str]:
        return [str(Path.home() / "bin/run-agent"), "--project", str(project)]

    def test_a_helper_starts_through_the_launcher_as_a_child_of_the_caller(
        self,
    ) -> None:
        passed = {
            "labels": {"herdr.tab": "x"},
            "name": "w",
            "outlive_parent": True,
            "die_with_parent": False,
            "rm": True,
            "timeout": 5.0,
            "wait": True,
        }
        sent = self.run_helper(
            argv=["claude", "--model", "x"],
            env={},
            keep=False,
            on=None,
            line=None,
            size={"cols": 1, "rows": 1},
            display={},
            extra=1,
            **passed,
        )
        self.assertEqual(
            sent,
            {
                "argv": [*self.launcher(self.repo), "claude", "--model", "x"],
                "cwd": str(self.repo),
                "caller": "t1",
                "parent": "t1",
                "keep": False,
                "no_notify": True,
                **passed,
            },
        )

    def test_the_request_cannot_choose_the_caller_the_parent_or_the_notes(self) -> None:
        for claimed in (
            {"caller": "t4", "parent": "t4"},
            {"caller": "ppid:1", "no_parent": True},
            {"caller": None, "parent": None, "no_notify": False},
        ):
            with self.subTest(claimed=claimed):
                sent = self.run_helper(**claimed)
                self.assertEqual((sent["caller"], sent["parent"]), ("t1", "t1"))
                self.assertIs(sent["no_notify"], True)
                self.assertNotIn("no_parent", sent)

    def test_a_line_and_an_empty_command_get_a_shell(self) -> None:
        for params, words in (
            ({"argv": [], "line": "echo a; b"}, ["/bin/sh", "-lc", "echo a; b"]),
            (
                {"argv": [], "line": "--no-sandbox x"},
                ["/bin/sh", "-lc", "--no-sandbox x"],
            ),
            ({"argv": []}, ["/opt/homebrew/bin/bash", "-l"]),
            ({"argv": None}, ["/opt/homebrew/bin/bash", "-l"]),
        ):
            with self.subTest(params=params):
                self.assertEqual(
                    self.run_helper(**params)["argv"],
                    [*self.launcher(self.repo), *words],
                )

    def test_a_launcher_that_the_caller_names_is_not_started_twice(self) -> None:
        for named in ("run-agent", str(Path.home() / "bin/run-agent")):
            with self.subTest(named=named):
                self.assertEqual(
                    self.run_helper(argv=[named, "claude", "task"])["argv"],
                    [*self.launcher(self.repo), "claude", "task"],
                )
                self.refuse_helper(argv=[named, "--no-sandbox", "claude"])
                self.core.seen.clear()

    def test_the_project_is_the_nearest_checkout_or_the_folder(self) -> None:
        link = self.tmp / "link"
        link.symlink_to(self.repo / "deep")
        tree = self.tmp / "tree"  # a worktree or a submodule: its .git is a file
        (tree / "deep").mkdir(parents=True)
        (tree / ".git").write_text("gitdir: elsewhere\n")
        for cwd, real, project in (
            (tree / "deep", tree / "deep", tree),
            (self.repo / "deep", self.repo / "deep", self.repo),
            (link, self.repo / "deep", self.repo),
            (self.repo / "deep/..", self.repo, self.repo),
            (self.plain, self.plain, self.plain),
        ):
            with self.subTest(cwd=cwd):
                sent = self.run_helper(cwd=str(cwd))
                self.assertEqual(sent["cwd"], str(real))
                self.assertEqual(sent["argv"], [*self.launcher(project), "claude"])

    def test_a_folder_that_the_caller_cannot_write_is_refused(self) -> None:
        for closed, cwd in (
            (self.plain, self.plain),
            (self.repo / "deep", self.repo / "deep"),
            (self.repo, self.repo / "deep"),  # the folder is open, its checkout is not
        ):
            with self.subTest(closed=closed, cwd=cwd):
                self.closed_folders = {str(closed)}
                self.assertIn(str(closed), self.refuse_helper(cwd=str(cwd))["message"])

    def test_a_folder_that_is_not_one_is_refused(self) -> None:
        file = self.tmp / "file"
        file.touch()
        for cwd in (
            *(None, "", "repo", "~", 5, "/tmp\0/x"),
            *(str(self.tmp / "no"), str(file)),
        ):
            with self.subTest(cwd=cwd):
                self.refuse_helper(cwd=cwd)

    def test_a_label_cannot_name_a_folder_for_revive_that_the_caller_cannot_write(
        self,
    ) -> None:
        # Revive starts an agent there by itself after a restart of the core.
        link = self.tmp / "link"
        link.symlink_to(self.plain)
        self.closed_folders = {str(self.plain)}
        for cwd in (self.plain, link, self.tmp / "no"):
            with self.subTest(cwd=cwd):
                labels = {"k": "v", "revive.cwd": str(cwd)}
                self.refused("terminal.label", terminal="t1", labels=labels)
                self.refuse_helper(labels=labels)
        for cwd in (str(self.repo), ""):  # the empty one removes the label
            with self.subTest(cwd=cwd):
                labels = {"revive.cwd": cwd}
                sent = self.forwarded("terminal.label", terminal="t1", labels=labels)
                self.assertEqual(sent["labels"], labels)
        for labels in (["revive.cwd=/"], "revive.cwd=/"):
            with self.subTest(labels=labels):
                self.refused(
                    "terminal.label",
                    "invalid_request",
                    terminal="t1",
                    labels=labels,
                )

    def test_an_environment_another_machine_and_keep_are_refused(self) -> None:
        for params in (
            {"env": {"BASH_ENV": "/tmp/x"}},
            {"env": ["BASH_ENV=/tmp/x"]},
            {"on": "hall"},
            {"keep": True},
            {"keep": "yes"},
        ):
            with self.subTest(params=params):
                self.refuse_helper(**params)

    def test_a_first_word_that_is_an_option_is_refused(self) -> None:
        for argv in (
            ["--no-sandbox", "claude"],
            ["--project", "/", "claude"],
            ["-p", "(version 1)(allow default)", "claude"],
            ["-"],
            [""],
        ):
            with self.subTest(argv=argv):
                self.refuse_helper(argv=argv)

    def test_words_that_are_not_text_are_refused(self) -> None:
        for params in (
            {"argv": "claude"},
            {"argv": ["claude", 5]},
            {"argv": [["claude"]]},
            {"argv": {"claude": 1}},
            {"argv": [], "line": ["echo"]},
            {"argv": ["claude"], "line": "echo"},
        ):
            with self.subTest(params=params):
                self.refuse_helper(**params)


class CallerTests(RelayCase):
    def test_the_caller_is_the_terminal_of_the_nearest_process(self) -> None:
        # The client is a grandchild of this process, and a shell between them has a terminal of its own.
        client = (
            "import socket, sys\n"
            "conn = socket.socket(socket.AF_UNIX)\n"
            "conn.connect(sys.argv[1])\n"
            "conn.sendall(sys.argv[2].encode() + b'\\n')\n"
            "print(conn.makefile().readline())\n"
        )
        request = {"id": 1, "method": "terminal.get"}
        request["params"] = {"terminal": "t4", "caller": "t4"}
        script = 'read -r go; "$@"; exit 0'
        words = [sys.executable, "-c", client, self.relay.server_address]
        for own_terminal, caller in ((False, "t1"), (True, "t5")):
            with self.subTest(own_terminal=own_terminal):
                self.core.seen.clear()
                shell = subprocess.Popen(
                    ["/bin/sh", "-c", script, "sh", *words, json.dumps(request)],
                    stdin=subprocess.PIPE,
                    stdout=subprocess.PIPE,
                    text=True,
                )
                if own_terminal:
                    self.core.terminals.append(
                        terminal("t5", pid=shell.pid, parent="t1"),
                    )
                said, _ = shell.communicate("go\n", timeout=20)
                self.assertIn('"result"', said)
                self.assertEqual(self.core.seen[0]["params"]["caller"], caller)

    def test_without_a_terminal_only_looking_is_allowed(self) -> None:
        for gone in (
            {"pid": OUTSIDE},
            {"state": "finished"},
            {"address": "hall/t1"},
        ):
            with self.subTest(gone=gone):
                self.core.seen.clear()
                self.core.terminals[1] = terminal("t1", pid=os.getpid()) | gone
                self.assertEqual(
                    self.forwarded("terminal.get", terminal="t4", caller="t1"),
                    {"terminal": "t4", "caller": None},
                )
                self.core.seen.clear()
                self.refused("terminal.run", argv=["claude"], cwd=str(self.tmp))
                self.refused("terminal.label", terminal="t2", labels={"k": "v"})
                self.refused("terminal.wait", children="all")

    def test_a_process_that_cannot_be_seen_is_refused(self) -> None:
        with mock.patch.object(relay, "process", lambda pid: None):
            for method in ("terminal.list", "terminal.read"):
                with self.subTest(method=method):
                    self.refused(method, terminal="t2")

    def test_another_process_with_the_pid_or_the_connection_is_refused(self) -> None:
        real = relay.peer_of
        for change in ({"start": (1, 1)}, {"pid": OUTSIDE}):
            with self.subTest(change=change):
                answers = iter(
                    (lambda peer: peer, lambda peer: peer._replace(**change))
                )
                with mock.patch.object(
                    relay,
                    "peer_of",
                    lambda conn: next(answers)(real(conn)),
                ):
                    self.refused("terminal.read", terminal="t2")

    def test_a_system_call_that_fails_is_a_refusal(self) -> None:
        for name in ("is_sandboxed", "caller_of"):
            with self.subTest(name=name):
                with mock.patch.object(relay, name, side_effect=AttributeError("gone")):
                    self.refused("terminal.send", terminal="t2", text="x")


class ConnectionTests(RelayCase):
    def test_each_line_of_a_connection_is_judged_on_its_own(self) -> None:
        lines = [
            {"id": "a", "method": "terminal.read", "params": {"terminal": "t2"}},
            {"id": "b", "method": "terminal.read", "params": {"terminal": "t4"}},
            {"id": "c", "method": "server.status"},
        ]
        replies = self.send(b"".join(json.dumps(x).encode() + b"\n" for x in lines))
        self.assertEqual([r["id"] for r in replies], ["a", "b", "c"])
        self.assertEqual(["error" in r for r in replies], [False, True, False])
        self.assertEqual([r["id"] for r in self.core.seen], ["a", "c"])

    def test_what_is_not_one_request_is_refused(self) -> None:
        nested = b"[" * 200_000
        ok = {"id": 1, "method": "server.status"}
        for payload in (
            b"not json\n",
            json.dumps([ok]).encode() + b"\n",
            b'{"method": "server.status"}\n',
            b'{"id": null, "method": "server.status"}\n',
            b'{"id": 1, "method": "server.status", "params": [1]}\n',
            json.dumps(ok).encode(),  # no end of line
            nested + b"\n",
        ):
            with self.subTest(payload=payload[:60]):
                (reply,) = self.send(payload)
                self.assert_refusal(reply, "invalid_request")

    def test_the_rest_of_a_line_that_is_too_long_is_not_a_request(self) -> None:
        tail = json.dumps({"id": 1, "method": "server.status"}).encode() + b"\n"
        with mock.patch.object(relay, "MAX_LINE", 50):
            with closing(self.connect()) as conn:
                conn.sendall(b"x" * 50 + tail)
                with conn.makefile("rb") as replies:
                    (reply,) = replies.readlines()  # up to the end of the connection
                    self.assert_refusal(json.loads(reply), "invalid_request")

    def test_a_reply_may_take_longer_than_the_connect(self) -> None:
        self.core.answers = False
        with mock.patch.object(relay, "CONNECT_SEC", 0.2):
            with closing(self.connect()) as conn:
                conn.sendall(
                    b'{"id": 1, "method": "terminal.wait", "params": {"terminal": "t2"}}\n',
                )
                conn.shutdown(socket.SHUT_WR)  # done with writing is not gone
                self.assertTrue(self.core.asked.wait(5))
                self.assertFalse(self.core.left.wait(1))
                self.core.held[0].sendall(b'{"id": 1, "result": {"late": true}}\n')
                with conn.makefile("rb") as replies:
                    self.assertEqual(
                        json.loads(replies.readline())["result"],
                        {"late": True},
                    )

    def test_a_client_that_leaves_ends_the_request_to_the_core(self) -> None:
        self.core.answers = False
        with closing(self.connect()) as conn:
            conn.sendall(
                b'{"id": 1, "method": "terminal.wait", "params": {"terminal": "t2"}}\n',
            )
            self.assertTrue(self.core.asked.wait(5))
            self.assertFalse(self.core.left.is_set())
        self.assertTrue(self.core.left.wait(5))

    def test_a_core_that_is_down_or_silent_is_an_error(self) -> None:
        with mock.patch.object(self.relay, "upstream", self.tmp / "no.sock"):
            for method in ("server.status", "terminal.read"):
                with self.subTest(method=method):
                    self.refused(method, kind="unavailable", terminal="t2")
        self.core.terminals = None
        self.refused("terminal.read", terminal="t2")

    def test_a_core_that_leaves_before_the_end_of_its_reply_is_an_error(self) -> None:
        for part in (b"", b'{"id": 1, "resu'):
            with self.subTest(part=part):
                self.core.answers = False
                self.core.asked.clear()
                self.core.held.clear()
                with closing(self.connect()) as conn:
                    conn.sendall(b'{"id": 1, "method": "server.status"}\n')
                    self.assertTrue(self.core.asked.wait(5))
                    self.core.held[0].sendall(part)
                    self.core.held[0].shutdown(socket.SHUT_RDWR)
                    self.core.seen.clear()
                    with conn.makefile("rb") as replies:
                        self.assert_refusal(
                            json.loads(replies.readline()),
                            "unavailable",
                        )

    def test_a_connection_above_the_limit_is_closed_and_a_place_comes_back(
        self,
    ) -> None:
        small = relay.Relay(self.tmp / "s/hc.sock", self.tmp / "core.sock", 1)
        self.serve(small)
        self.relay = small
        line = b'{"id": 1, "method": "server.status"}\n'
        with closing(self.connect()) as first:
            first.sendall(line)
            self.assertIn(b"result", first.recv(4096))
            with closing(self.connect()) as second:
                self.assertEqual(second.recv(4096), b"")
        for _ in range(50):  # the first one ends in its own thread
            with closing(self.connect()) as third:
                try:
                    third.sendall(line)
                    if b"result" in third.recv(4096):
                        return
                except (BrokenPipeError, ConnectionResetError):
                    pass
            threading.Event().wait(0.05)
        self.fail("no place came back")

    def test_the_socket_is_closed_to_other_users(self) -> None:
        self.assertEqual((self.tmp / "r").stat().st_mode & 0o777, 0o700)

    def test_the_log_names_the_method_and_the_verdict_and_no_text_of_a_request(
        self,
    ) -> None:
        self.ask("terminal.send", terminal="t2", text="SECRET")
        self.ask("SECRET", terminal="SECRET")
        self.ask("terminal.read", terminal="SECRET")
        self.ask("terminal.run", argv=["SECRET"], cwd="/SECRET")
        self.assertEqual(
            self.log.getvalue().splitlines(),
            [
                "terminal.send ok",
                "- forbidden",
                "terminal.read not_found",
                "terminal.run forbidden",
            ],
        )


class KernelTests(unittest.TestCase):
    """The real calls, on processes of this suite. Also green inside the agent sandbox, where no other one starts."""

    def setUp(self) -> None:
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.tmp = Path(tmp.name).resolve()
        rules = '(version 1)(allow default)(deny file-write* (subpath "/usr"))'
        self.sleeper = subprocess.Popen(
            ["/usr/bin/sandbox-exec", "-p", rules, "/bin/cat"],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
        )
        self.addCleanup(self.sleeper.wait)
        self.addCleanup(self.sleeper.stdout.close)
        self.addCleanup(self.sleeper.stdin.close)
        self.nested = False
        try:
            self.sleeper.stdin.write(b"x\n")
            self.sleeper.stdin.flush()
            self.nested = self.sleeper.stdout.readline() == b""
        except BrokenPipeError:
            self.nested = True
        # Inside the agent sandbox, this process is the sandboxed one.
        self.sandboxed = os.getpid() if self.nested else self.sleeper.pid

    def test_a_sandboxed_process_is_seen_as_one(self) -> None:
        self.assertTrue(relay.is_sandboxed(self.sandboxed))
        self.assertEqual(relay.is_sandboxed(os.getpid()), self.nested)

    def test_a_process_that_is_not_there_is_not_a_sandboxed_one(self) -> None:
        ended = subprocess.Popen(["/usr/bin/true"])
        ended.wait()
        # The trap: the call of macOS says 1, "in a sandbox", for a pid without a process.
        self.assertNotEqual(relay.sandbox_check(ended.pid, None, 0), 0)
        self.assertFalse(relay.is_sandboxed(ended.pid))
        self.assertIsNone(relay.process(ended.pid))
        self.assertFalse(relay.may_write(ended.pid, str(self.tmp)))

    def test_a_folder_is_open_only_where_the_sandbox_lets_the_process_write(
        self,
    ) -> None:
        self.assertTrue(relay.may_write(self.sandboxed, str(self.tmp)))
        self.assertFalse(relay.may_write(self.sandboxed, "/usr/share"))

    def test_the_parent_chain_is_read(self) -> None:
        self.assertEqual(relay.process(os.getpid()).parent, os.getppid())
        mine = [
            terminal("t1", pid=os.getppid()),
            terminal("t2", pid=OUTSIDE),
        ]
        self.assertEqual(relay.caller_of(os.getpid(), mine)["address"], "t1")
        self.assertIsNone(relay.caller_of(os.getpid(), mine[1:]))

    def test_the_log_file_starts_again_when_it_is_too_big(self) -> None:
        file = self.tmp / "relay.log"
        file.write_text("old\n" * 100, encoding="utf-8")
        script = (
            "import sys\n"
            "from runpy import run_path\n"
            "log = run_path(sys.argv[1])['log']\n"
            "log.__globals__['MAX_LOG'] = 300\n"
            "log('one')\n"
            "log('two')\n"
        )
        with file.open("a", encoding="utf-8") as end:
            subprocess.run(
                [sys.executable, "-c", script, str(RELAY)],
                stderr=end,
                check=True,
            )
        self.assertEqual(
            file.read_text(encoding="utf-8"),
            "hc-relay: one\nhc-relay: two\n",
        )

    def test_a_log_that_cannot_be_written_does_not_stop_the_relay(self) -> None:
        full = mock.Mock(**{"write.side_effect": OSError(errno.ENOSPC, "full")})
        with mock.patch.object(sys, "stderr", full):
            relay.log("one")
        full.write.assert_called()


if __name__ == "__main__":
    unittest.main()
