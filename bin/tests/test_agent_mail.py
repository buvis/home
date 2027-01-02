"""Integration with the relay's real Unix socket, a fake core and two unrelated agent processes."""

import contextlib
import importlib.util
import io
import json
import os
import threading
import unittest
from importlib.machinery import SourceFileLoader
from unittest import mock

from test_hc_relay import RELAY, RelayCase, relay, terminal

loader = SourceFileLoader("client", str(RELAY.with_name("message-agent")))
client = importlib.util.module_from_spec(
    importlib.util.spec_from_loader("client", loader)
)
loader.exec_module(client)

A, B = 900001, 900002
ONE = "aa101010-1010-1010-1010-101010101010"
TWO = "bb202020-2020-2020-2020-202020202020"


def agent(address, pid, name, session):
    return terminal(
        address,
        pid=pid + 10,
        keep=True,
        foreground={"pid": pid},
        status={"state": "idle", "app": relay.APPS[name]},
        labels={"revive.agent": name, "revive.session": session},
    )


class MailTests(RelayCase):
    def setUp(self):
        super().setUp()
        self.core.terminals = [
            agent("t1", A, "codex", ONE),
            agent("t2", B, "claude", TWO),
        ]
        self.current = A
        self.starts = {A: (111, 12), B: (222, 34)}
        self.sandbox = {A, B, os.getpid()}
        self.patch(relay, "process", self.process)
        self.patch(relay, "is_sandboxed", self.sandbox.__contains__)
        self.patch(relay, "agent_executable", lambda pid, app: pid in self.starts)
        self.patch(client, "RELAY", self.relay.server_address)
        self.dest = self.address("t2")
        self.source = self.address("t1")

    def patch(self, obj, name, value):
        patch = mock.patch.object(obj, name, value)
        patch.start()
        self.addCleanup(patch.stop)

    def process(self, pid):
        if pid == os.getpid():
            return relay.Process(self.current, (333, 56))
        if pid in self.starts:
            return relay.Process(pid + 10, self.starts[pid])
        return None

    def address(self, terminal):
        return client.request("address", terminal=terminal)["address"]

    def post(self, text="hello"):
        return client.request("send", to=self.dest, text=text)

    def test_sandboxed_siblings_exchange_text_without_terminal_input(self):
        text = "Private message\n$HOME; /help"
        self.assertTrue(self.post(text)["queued"])
        self.assertEqual(client.request("read", address=self.source)["messages"], [])
        self.current = B
        self.assertEqual(client.request("pending", session=TWO)["pending"], 1)
        self.assertEqual(
            client.request("read", address=self.dest)["messages"],
            [{"from": self.source, "text": text}],
        )
        self.assertEqual(client.request("read", address=self.dest)["messages"], [])
        self.assertEqual(self.core.seen, [])
        log = self.log.getvalue()
        self.assertIn(f"{self.source} to {self.dest} queued", log)
        self.assertIn(f"{self.source} to {self.dest} collected", log)
        self.assertNotIn("Private message", log)

    def test_hook_announces_mail_without_elevating_it_to_developer_instructions(self):
        self.post("private note")
        self.current = B
        event = {"session_id": TWO, "hook_event_name": "UserPromptSubmit"}
        with contextlib.redirect_stdout(io.StringIO()) as output:
            client.notify(event | {"agent_id": "subagent"})
            client.notify(event | {"hook_event_name": "SessionStart"})
            self.assertEqual(output.getvalue(), "")
            client.notify(event)
        notice = json.loads(output.getvalue())["hookSpecificOutput"]
        self.assertEqual(notice["additionalContext"], client.NOTICE)
        self.assertNotIn("private note", output.getvalue())
        with contextlib.redirect_stdout(io.StringIO()) as output:
            client.read(0)
        self.assertEqual(
            json.loads(output.getvalue())["messages"][0]["text"], "private note"
        )

    def test_a_codex_prompt_marks_only_its_own_warrant_without_changing_the_block(self):
        event = {"session_id": ONE, "turn_id": "turn", "hook_event_name": "UserPromptSubmit",
                 "prompt": "private text"}
        key = "buvis.warrant." + "a" * 32
        labels = {"revive.session": ONE, key: "review:1798880000000:1798880000000"}
        state = {"app": "codex", "state": "blocked"}
        live = {"labels": labels, "status": state, "state": "live"}
        with mock.patch.dict(os.environ, HC_TERMINAL_ID="t1"), mock.patch("subprocess.run") as run, \
                mock.patch.object(client.time, "time", return_value=1798880010):
            client.notify(event | {"agent_id": "helper"})
            run.assert_not_called()
            for other in ({"labels": {}}, {"labels": labels | {"revive.session": TWO}},
                          {"labels": labels | {key: "check:1798880000000:1798880000000"}},
                          {"labels": labels | {key: "review:1798879900000:1798879900000"}},
                          {"status": state | {"kind": "permission"}}, {"state": "exited"},
                          {"status": {"state": "working", "app": "codex"}}):
                run.return_value.stdout = json.dumps(live | other)
                client.notify(event)
                self.assertEqual([c.args[0] for c in run.call_args_list], [["hc", "get", "t1", "--json"]])
                run.reset_mock()
            run.return_value.stdout = json.dumps(live)
            self.core.terminals[0] |= {"status": state}
            with self.assertRaises(ValueError):  # The mail relay still refuses blocked sessions.
                client.notify(event)
            self.assertEqual([c.args[0] for c in run.call_args_list], [
                ["hc", "get", "t1", "--json"], ["hc", "label", "t1", f"buvis.warrant-prompt={ONE}:1798880010000"]
            ])

    def test_an_approval_or_unknown_state_blocks_queue_and_collection(self):
        self.post()
        target = self.core.terminals[1]
        for status in (
            None,
            {"state": "blocked"},
            {"app": "claude-code", "state": "blocked"},
            {"app": "claude-code", "state": "idle", "kind": "permission"},
            {"app": "claude-code", "state": "error"},
            {"app": "codex", "state": "idle"},
        ):
            with self.subTest(status=status):
                self.core.terminals[1] = target | {"status": status}
                self.current = A
                self.refused("agent.send", to=self.dest, text="hello")
                self.current = B
                self.refused("agent.read", address=self.dest)
        self.assertIn("t1 to t2 refused", self.log.getvalue())

    def test_replacement_does_not_inherit_mail_or_accept_old_address(self):
        self.post()
        self.starts[B] = (222, 35)
        self.refused("agent.send", to=self.dest, text="stale")
        self.current = B
        self.refused("agent.read", address=self.dest)
        self.assertEqual(
            client.request("read", address=self.address("t2"))["messages"], []
        )
        self.current = A
        self.core.terminals[1] = agent("t2", B, "claude", ONE)
        self.refused("agent.send", to=self.dest, text="bad session")
        self.core.terminals[1] = self.core.terminals[1] | {"state": "finished"}
        self.refused("agent.address", terminal="t2")

    def test_switching_threads_in_the_same_process_does_not_carry_mail(self):
        self.post()
        self.core.terminals[1] = agent("t2", B, "claude", ONE)
        self.refused("agent.send", to=self.dest, text="changed")
        self.current = B
        self.refused("agent.pending", session=TWO)
        self.assertEqual(
            client.request("read", address=self.address("t2"))["messages"], []
        )

    def test_shell_or_missing_peer_is_never_an_agent(self):
        for pid in (os.getpid(), A, B):
            self.sandbox.remove(pid)
            self.refused("agent.send", to=self.dest, text="bad")
            self.sandbox.add(pid)
        self.current = A + 10
        self.refused("agent.send", to=self.dest, text="login shell")
        self.current = A
        with mock.patch.object(relay, "agent_executable", return_value=False):
            self.refused("agent.send", to=self.dest, text="wrong binary")
        self.starts.pop(B)
        self.refused("agent.send", to=self.dest, text="exited")

    def test_no_spoofing_remote_address_or_terminal_controls(self):
        for word in ("t2", "remote/t2", "boss", self.source, None, "t2\nforged log"):
            self.refused("agent.send", to=word, text="bad")
        for extra in ({"caller": "t2"}, {"force": True}, {"keys": ["enter"]}):
            self.refused("agent.send", to=self.dest, text="bad", **extra)
        self.refused("agent.read", address=self.dest)
        self.refused("agent.pending", session=TWO)
        self.refused("terminal.send", terminal="t2", text="bad")
        self.assertNotIn("forged log", self.log.getvalue())

    def test_message_size_expiry_and_backpressure(self):
        for text in ("", " ", "é" * 2049, "\033[31m", ["foo"]):
            self.refused("agent.send", to=self.dest, text=text)
        with mock.patch.object(relay, "INBOX_LIMIT", 1):
            self.post()
            self.refused("agent.send", to=self.dest, text="full")
        with mock.patch.object(
            relay.time, "monotonic", return_value=relay.time.monotonic() + 1801
        ):
            self.current = B
            self.assertEqual(client.request("read", address=self.dest)["messages"], [])
        self.assertIn("expired", self.log.getvalue())

    def test_cli_sends_from_stdin_and_a_listener_collects_the_note(self):
        with (
            mock.patch("sys.argv", ["message-agent", "send", self.dest, "-"]),
            mock.patch("sys.stdin", io.StringIO("hello there")),
            contextlib.redirect_stdout(io.StringIO()) as output,
        ):
            client.main()
        self.assertTrue(json.loads(output.getvalue())["queued"])
        self.current = B
        with (
            mock.patch("sys.argv", ["message-agent", "read", "--wait", "2"]),
            contextlib.redirect_stdout(io.StringIO()) as output,
        ):
            client.main()
        self.assertEqual(
            json.loads(output.getvalue())["messages"][0]["text"], "hello there"
        )
        with contextlib.redirect_stdout(io.StringIO()) as output:
            client.notify({"hook_event_name": "UserPromptSubmit", "session_id": TWO})
        self.assertEqual(output.getvalue(), "")

    def test_receiver_can_reply_only_to_the_original_sender(self):
        self.post()
        self.current = B
        source = client.request("read", address=self.dest)["messages"][0]["from"]
        self.assertTrue(client.request("send", to=source, text="reply")["queued"])
        self.current = A
        self.assertEqual(
            client.request("read", address=self.source)["messages"],
            [{"from": self.dest, "text": "reply"}],
        )
        self.assertEqual(self.core.seen, [])

    def test_caller_must_be_in_the_live_footprint_of_the_agent(self):
        self.current = A + 10
        self.refused("agent.read", address=self.source)
        self.current = A
        self.core.terminals[0] = self.core.terminals[0] | {"foreground": {"pid": B}}
        self.refused("agent.send", to=self.dest, text="mismatched parent")

    def test_only_one_reader_collects_a_message(self):
        self.post()
        self.current = B
        results = []

        def read():
            results.append(client.request("read", address=self.dest)["messages"])

        threads = [threading.Thread(target=read) for _ in range(2)]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        self.assertEqual(sorted(map(len, results)), [0, 1])


if __name__ == "__main__":
    unittest.main()
