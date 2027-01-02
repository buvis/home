import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { paneTitle } from "../mods/my-pane/task-title.js";
import { contextRemaining } from "../mods/my-agents/context.js";
import { MARK } from "../lib/finished-sessions.mjs";
import { closedItems, loadClosed, openName, rememberClosed, tabSnapshot } from "../mods/recall/lib/closed.js";
import { listView } from "../mods/recall/lib/listview.js";
import { queueTargets, readQueue, repositoryOf } from "../mods/ship-it-prs/pr-queue.js";
import { installHost } from "./harness.mjs";

const file = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));
const local = { name: null, layout: "ready" };
const remote = { name: "work", layout: "ready" };

test("agent pane titles show the task and preserve explicit pane names", () => {
  const pane = { program: { agent: true, name: "Claude Code", key: "claude" }, terminal: "t12x", title: "⠐ Test checkout" };
  assert.equal(paneTitle(pane), "Test checkout");
  assert.equal(paneTitle({ ...pane, name: "Manual pane name" }), "Manual pane name");
  for (const title of ["/tmp", "dev@mac:~/code", "t12x", "bash -l", "Claude Code"]) {
    assert.equal(paneTitle({ ...pane, title }), "Claude Code");
  }
  assert.equal(paneTitle({ title: "A shell title", program: { shell: true, name: "Bash" } }), "Bash");
});

test("context requires a fresh reading for the same live Claude session", () => {
  const labels = { "revive.agent": "claude", "revive.session": "a", "herdr.context": "a|0|1000" };
  assert.equal(contextRemaining(labels, 1_000_001), 0);
  assert.equal(contextRemaining(labels, 1_600_000), null);
  assert.equal(contextRemaining({ ...labels, "revive.session": "b" }, 1_000_001), null);
  assert.equal(contextRemaining({ ...labels, "revive.agent": "codex" }, 1_000_001), null);
  for (const reading of ["a|101|1000", "a|1|1001", "a|1", "a|1|1000|extra"]) {
    assert.equal(contextRemaining({ ...labels, "herdr.context": reading }, 1_000_001), null);
  }
});

test("status line keeps Ponytail output and publishes only valid Herdr readings", () => {
  const scratch = mkdtempSync(join(tmpdir(), "herdr-context-"));
  try {
    const hooks = join(scratch, ".claude/plugins/cache/ponytail/ponytail/4.7.0/hooks");
    mkdirSync(hooks, { recursive: true });
    writeFileSync(join(hooks, "ponytail-statusline.sh"), "printf ponytail\n");
    writeFileSync(join(scratch, "hc"), '#!/bin/sh\nprintf "%s\\n" "$@" > "$HOME/labels"\n', { mode: 0o755 });
    const run = (session_id, remaining_percentage, terminal) => spawnSync("bash", [file("mods/my-agents/claude-statusline.sh")], {
      input: JSON.stringify({ session_id, context_window: { remaining_percentage } }), encoding: "utf8",
      env: { ...process.env, HOME: scratch, HC_TERMINAL_ID: terminal, PATH: `${scratch}:${process.env.PATH}` },
    });
    assert.equal(run("test-session", 71.2, "t42").stdout, "ponytail");
    const recorded = readFileSync(join(scratch, "labels"), "utf8");
    assert.match(recorded, /^label\nt42\nherdr\.context=test-session\|71\|\d+\n$/);
    assert.equal(run("another", 77, "").stdout, "ponytail");
    assert.equal(run("another", null, "t42").stdout, "ponytail");
    assert.equal(readFileSync(join(scratch, "labels"), "utf8"), recorded);
  } finally { rmSync(scratch, { recursive: true, force: true }); }
});

test("recently closed preserves an exact session and excludes an offline machine", () => {
  const spaces = [{ id: "space", name: "Work", named: true, machine: "work", tabs: [{ id: "tab", name: "My task", named: true }] }];
  const panes = [{ tab: "tab", terminal: "work/t1", cwd: "/repos/checkout", program: { agent: true } }];
  const labels = { "revive.agent": "claude", "revive.session": "my-session", "revive.transcript": "/private", "unrelated": "secret" };
  const before = tabSnapshot(spaces, panes, [{ address: "work/t1", labels }], [remote]);
  const offline = tabSnapshot([], [], [], [{ ...remote, layout: "unavailable" }], before.tabs);
  assert.deepEqual(rememberClosed(before.tabs, offline, [], 10), []);
  const paneGone = tabSnapshot(spaces, [], [], [remote], before.tabs);
  assert.deepEqual(rememberClosed(before.tabs, paneGone, [], 11), []);
  const after = tabSnapshot([], [], [], [remote], paneGone.tabs);
  const history = rememberClosed(paneGone.tabs, after, [], 12);
  assert.deepEqual(loadClosed([null, { title: "Incomplete" }, history[0]]), history);
  assert.deepEqual(history[0].reviveLabels, { "revive.agent": "claude", "revive.session": "my-session" });
  assert.equal(closedItems(history, "/repos")[0].path, "~/checkout");
  assert.equal(listView("closed", { closed: history, home: "/repos" }, "task").rows[0].item.tab.id, "tab");
});

test("a plan step that the person reopens is their own tab: Herdr does not close it again", () => {
  assert.equal(openName({ tabNamed: true, title: `${MARK} step-7` }), "step-7");
  assert.equal(openName({ tabNamed: true, title: "My task" }), "My task");
  assert.equal(openName({ tabNamed: false, title: "Claude Code" }), undefined, "a title that Herdr made is no name");
});

test("reopen uses Revive's exact session and drops unattended permission flags", () => {
  const labels = { "revive.agent": "claude", "revive.session": "exact-id", "revive.flags": '["--dangerously-skip-permissions","--model","haiku"]' };
  const claude = (record) => reopenAgent(record, [["run-agent", "claude"]]);
  assert.deepEqual(JSON.parse(claude(labels).stdout), ["run-agent", "claude", "--model", "haiku", "--resume", "exact-id"]);
  assert.equal(claude({ ...labels, "revive.session": "" }).status, 1);
  assert.equal(claude({ ...labels, "revive.needs": '["CLAUDE_CONFIG_DIR"]' }).status, 1);
  const kiro = { "revive.agent": "kiro", "revive.session": "sess_01234567-89ab-cdef-0123-456789abcdef" };
  const kiroLaunch = (record) => reopenAgent(record, [["run-agent", "kiro-cli", "chat", "--trust-all-tools"]]);
  assert.deepEqual(JSON.parse(kiroLaunch(kiro).stdout), ["run-agent", "kiro-cli", "chat", "--trust-all-tools", "--resume-id", kiro["revive.session"]]);
  assert.equal(kiroLaunch({ ...kiro, "revive.session": "../../other" }).status, 1);
});

function reopenAgent(labels, launchers, { machine = null, home = "/nonexistent" } = {}) {
  return spawnSync(process.execPath, [file("mods/recall/reopen-agent.mjs"), JSON.stringify({ labels, launchers, machine })], {
    encoding: "utf8", env: { ...process.env, HOME: home },
  });
}

test("Recall uses run-agent's managed Codex home only when it holds the exact conversation", (t) => {
  const home = mkdtempSync(join(tmpdir(), "recall-codex-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const session = "01234567-89ab-cdef-0123-456789abcdef", cwd = join(home, "checkout");
  const labels = { "revive.agent": "codex", "revive.session": session, "revive.cwd": cwd,
    "revive.flags": '["--no-daemon","--yolo"]', "revive.needs": '["CODEX_HOME"]' };
  const launcher = ["run-agent", "codex", "--sandbox", "danger-full-access", "--ask-for-approval", "on-request"];
  const day = join(home, ".local/state/run-agent/codex/sessions/2027/01/02");
  mkdirSync(day, { recursive: true });
  mkdirSync(cwd);
  const rollout = (folder) => writeFileSync(join(day, `rollout-2027-01-02T00-00-00-${session}.jsonl`),
    JSON.stringify({ type: "session_meta", payload: { id: session, cwd: folder } }) + "\n");

  rollout(home);
  assert.equal(reopenAgent(labels, [launcher], { home }).status, 1);
  rollout(cwd);
  const exact = reopenAgent(labels, [launcher], { home });
  assert.equal(exact.status, 0, exact.stderr);
  assert.deepEqual(JSON.parse(exact.stdout), ["env", "-u", "CODEX_HOME", ...launcher, "resume", "--no-daemon", session]);
  assert.equal(reopenAgent(labels, [["codex"]], { home }).status, 1);
  assert.equal(reopenAgent(labels, [launcher], { home, machine: "work" }).status, 1);
});

test("an unresolved agent stays in Closed while a shell tab reopens", async (t) => {
  const agent = { id: "old-agent", title: "Agent", at: 1, agent: true, machine: null, folder: "/checkout", reviveLabels: {} };
  const shell = { ...agent, id: "old-shell", title: "Shell", agent: false };
  let history = [agent, shell];
  const calls = [], notices = [];
  const host = installHost({ herdr: {
    machines: () => [local], spaces: () => [], focused: () => null,
    exec: async (bin, argv) => { calls.push([bin, argv]); return { code: 0, stdout: '{"tab":"new-shell"}' }; },
    shared: () => history, setShared: (_, rows) => { history = rows; },
    notify: (notice) => notices.push(notice),
  } });
  t.after(() => host.deregister());
  const { default: Recall } = await import("../mods/recall/main.js");
  const recall = new Recall();
  await recall.reopenTab(agent);
  assert.deepEqual(calls, []);
  assert.deepEqual(history, [agent, shell]);
  assert.match(notices[0].body, /No session ID/);
  assert.equal(recall.reopenError, notices[0].body);

  await recall.reopenTab(shell);
  assert.equal(calls[0][1][1], "space.new");
  assert.deepEqual(JSON.parse(calls[0][1][2]), { machine: "", folder: "/checkout" });
  assert.deepEqual(history, [agent]);
});

test("the PR queue deduplicates worktrees on the same machine and keeps other machines distinct", async () => {
  const spaces = [{ id: "s1", machine: null, tabs: [{ id: "a" }, { id: "b" }] }, { id: "s2", machine: "work", tabs: [{ id: "c" }] }];
  const panes = ["a", "b", "c"].map((tab) => ({ tab, terminal: `t${tab}`, cwd: `/checkout/${tab}` }));
  const targets = queueTargets(spaces, panes, [local, remote]);
  assert.deepEqual(repositoryOf("git@github.com:buvis/gems.git"), repositoryOf("https://github.com/buvis/gems"));
  const calls = [];
  const exec = async (cmd, args, { cwd, on }) => {
    if (cmd === "git") return { code: 0, stdout: cwd.endsWith("a") ? "git@github.com:buvis/gems.git" : "https://github.com/buvis/gems" };
    calls.push({ cmd, args, cwd, on });
    if (on) return { code: 1 };
    return { code: 0, stdout: JSON.stringify([{ number: 7, updatedAt: "2026-11-23", statusCheckRollup: "fail" }, { number: 8, updatedAt: "2026-11-24", statusCheckRollup: "pass" }]) };
  };
  const options = { exec, ghx: "/herdr/bin/ghx", fields: "number", checkState: (status) => status, isCurrent: () => true };
  const failed = await readQueue(targets, "failed", options);
  assert.deepEqual(calls.map(({ cmd, cwd, on }) => [cmd, cwd, on]), [["/herdr/bin/ghx", "/checkout/a", null], ["gh", "/checkout/c", "work"]]);
  assert.deepEqual(failed.rows.map((pr) => pr.number), [7]);
  assert.deepEqual(failed.errors, ["buvis/gems · work"]);
  calls.length = 0;
  const review = await readQueue(targets, "review", options);
  assert.ok(calls.every(({ args }) => args.includes("review-requested:@me sort:updated-desc")));
  assert.deepEqual(review.rows.map((pr) => pr.number), [8, 7]);
  assert.equal(await readQueue(targets, "review", { ...options, isCurrent: () => false }), null);
});

test("the PR queue reads Bitbucket checks on each exact head and reports partial results", async () => {
  const calls = [];
  const exec = async (command, args) => {
    calls.push([command, ...args]);
    if (command === "git") return { code: 0, stdout: "git@bitbucket.org:work/build.git" };
    if (args[1] === "list") return { code: 0, stdout: JSON.stringify([
      { number: 1, headRefOid: "abc1234" }, { number: 2, headRefOid: "abc1235" }, { number: 3, headRefOid: "abc1236" },
    ]) };
    if (args[3] === "abc1234") return { code: 0, stdout: '[{"bucket":"fail"}]' };
    if (args[3] === "abc1235") return { code: 0, stdout: '[{"bucket":"pass"}]' };
    return { code: 1 };
  };
  const results = await readQueue([{ cwd: "/repo", on: null, space: "s" }], "failed", {
    exec, ghx: "local-ghx", fields: "number,headRefOid", checkState: () => assert.fail("Bitbucket list has no check rollup"), isCurrent: () => true,
  });
  assert.deepEqual(results.rows.map(({ number }) => number), [1]);
  assert.deepEqual(results.errors, ["work/build"]);
  assert.deepEqual(calls.slice(2).map(([, , , option, sha]) => [option, sha]), [["--commit", "abc1234"], ["--commit", "abc1235"], ["--commit", "abc1236"]]);
});

test("the open PR queue uses the exact GitHub repo and excludes GitLab remotes", async () => {
  const calls = [];
  const exec = async (command, args, { cwd }) => {
    if (command === "git") return { code: 0, stdout: cwd === "/notes" ? "https://gitlab.com/org/notes.git" : "git@github.com:org/code.git" };
    calls.push(args);
    if (cwd === "/notes") return { code: 1, stderr: "unknown GitHub host" };
    return { code: 0, stdout: '[{"number":42,"statusCheckRollup":[]}]' };
  };
  const targets = ["/notes", "/code"].map((cwd) => ({ cwd, on: null }));
  const result = await readQueue(targets, "open", { exec, ghx: "ghx", fields: "number", checkState: () => null, isCurrent: () => true });
  assert.equal(calls.length, 1);
  assert.equal(calls[0][calls[0].indexOf("--repo") + 1], "github.com/org/code");
  assert.deepEqual(result.rows.map((pr) => pr.number), [42]);
  assert.deepEqual(result.errors, []);
  assert.equal(result.gitLabSkipped, 1);
});
