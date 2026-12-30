"""Reproduce the hc template protocol without launching an agent or a scheduled job."""
import json
import os
import pty
import select
import shlex
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
TEMPLATES = ROOT / "docs/dev/project-management/discovery/maintenance-automations"
NODE = subprocess.check_output(["node", "-p", "process.execPath"], text=True).strip()


class TemplateInput(unittest.TestCase):
    def setUp(self):
        self.home = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        self.bin = self.home / ".local/bin"
        self.bin.mkdir(parents=True)
        self.templates = self.home / ".config/herdr-core/templates"
        self.templates.mkdir(parents=True)
        self.state = self.home / ".local/state/herdr-automations"
        self.master, self.slave = pty.openpty()
        self.addCleanup(os.close, self.master)
        self.addCleanup(os.close, self.slave)

    def program(self, name, body):
        path = self.bin / name
        path.write_text("#!/bin/sh\n" + body + "\n")
        path.chmod(0o700)

    def read_until(self, marker):
        output = b""
        while marker not in output:
            self.assertTrue(select.select([self.master], [], [], 3)[0], output)
            output += os.read(self.master, 65536)
        return output

    def launch(self, name, changed=False):
        job = json.loads((TEMPLATES / f"jobs/{name}.json").read_text())
        template = job["template"]
        source = (TEMPLATES / f"{template}.md").read_text()
        (self.templates / f"{template}.md").write_text(source)
        prompt = job["prompt"].replace("/Users/bob", str(self.home)) + "\nCheck č. 2"
        config = dict(job, prompt=prompt, repo=str(self.home))
        (self.home / "list").write_text(json.dumps(dict(automations=[config])))
        self.program("herdr-automations", 'case "$1" in list) cat "$HOME/list";; history) echo "[]";; *) exit 1;; esac')
        terminal = dict(template=template, labels=dict(automation=name), address="t1", state="live")
        self.program("hc", "echo '" + json.dumps(terminal) + "'")
        self.program("claude", 'printf "%s\\n" "$HERDR_REPORT_NAME" "$@" > "$HOME/args"')
        self.program("python3", 'echo "## Verdict **HOLD**"')
        command = shlex.split(source.split("shims/node ", 1)[1].split("'", 1)[0])
        script = ROOT / "bin" / Path(command[0]).name
        args = [a.replace("/Users/bob", str(self.home)) for a in command[1:]]
        env = dict(HOME=str(self.home), PATH=f"{self.bin}:/bin:/usr/bin", HC_TERMINAL_ID="t1")
        proc = subprocess.Popen([NODE, script, *args], cwd=self.home, env=env,
                                stdin=self.slave, stdout=self.slave, stderr=self.slave)
        self.addCleanup(proc.wait)
        self.addCleanup(proc.kill)
        self.read_until(b"state=idle")
        task = source.split("---", 2)[2].strip() + "\n\n" + prompt
        data = (task + (" extra" if changed else "")).encode()
        os.write(self.master, b"\x1b[200~" + data[:20])
        os.write(self.master, data[20:] + b"\x1b[201~")
        os.write(self.master, b"\r")
        return proc, task

    def test_brush_gets_the_whole_task_once_with_original_controls(self):
        proc, task = self.launch("repos-brush-gems")
        self.assertEqual(proc.wait(timeout=4), 0)
        args = (self.home / "args").read_text()
        self.assertTrue(args.startswith("repos-brush-gems\n"))
        self.assertIn("--model\nsonnet\n--effort\nmedium\n--permission-mode\nauto\n--strict-mcp-config", args)
        self.assertIn('--mcp-config\n{"mcpServers":{}}\n', args)
        self.assertTrue(args.endswith(task + "\n"))
        self.assertEqual(args.count(task), 1)

    def test_changed_task_never_reaches_claude(self):
        proc, _ = self.launch("repos-brush-gems", changed=True)
        self.assertNotEqual(proc.wait(timeout=4), 0)
        self.assertFalse((self.home / "args").exists())

    def test_local_job_waits_for_dismissal_after_one_report(self):
        proc, _ = self.launch("agents-qwen")
        self.assertIn(b"state=done", self.read_until(b"Press Enter"))
        self.assertIn("HOLD", (self.state / "briefings/agents-qwen.md").read_text())
        os.write(self.master, b"\r")
        self.assertEqual(proc.wait(timeout=4), 0)

    def test_saturday_review_receives_a_role_and_publishes_only_checked_output(self):
        events = [
            {"data": {"update": {"configOptions": [
                {"id": "mode", "currentValue": "herdr-report"},
                {"id": "model", "currentValue": "claude-sonnet-5.5"},
                {"id": "effortLevel", "currentValue": "medium"}]}}},
            {"type": "metadata", "data": {"meteringUsage": [{"unit": "credit", "value": 0.125}]}},
            {"type": "runFinished", "data": {"status": "success", "stopReason": "end_turn", "finalText": "[]"}},
        ]
        self.program("kiro-cli", """case "$2" in
            --list-models) echo '{"models":[{"model_id":"claude-sonnet-5.5"}]}' ;;
            --v3) cat "$HOME/events" ;;
            *) exit 1 ;;
        esac""")
        (self.home / "events").write_text("\n".join(map(json.dumps, events)))
        proc, _ = self.launch("agents-model-review")
        self.assertIn(b"state=done", self.read_until(b"Press Enter"))
        row = json.loads((self.state / "kiro-usage.jsonl").read_text())
        self.assertEqual((row["terminal"], row["credits"], row["issues"]), ("t1", 0.125, []))
        self.assertIn("1 jobs", (self.state / "briefings/agents-model-review.md").read_text())
        os.write(self.master, b"\r")
        self.assertEqual(proc.wait(timeout=4), 0)
