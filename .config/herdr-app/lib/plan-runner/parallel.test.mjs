import assert from "node:assert/strict";
import { test } from "node:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Runner } from "./engine.mjs";
import { openHost } from "./host.mjs";
import { openStore } from "./store.mjs";
import { checkSettings } from "./settings.mjs";
import { P, changedSteps, faultsOf, snapshot } from "./plan.mjs";

const step = (n, path) => `${n}. [ ] Build ${path}
   parallel: panels ${path}
   run: session
   check: test -f ${path}/ok
`;
const pair = step(1, "left") + step(2, "right");

test("only adjacent, checked sessions with disjoint paths can run together", () => {
  assert.deepEqual(faultsOf(pair), []);
  for (const bad of [step(1, "left"), pair.replace("panels right", "panels Left/child"),
    pair + ">>> 3. Use both results\n", pair.replace("2. [ ]", ">>> 2. [ ]"),
    pair.replace("panels right", "panels ../escape"), pair.replace("panels right", "panels"),
    pair.replace("panels left", "panels docs"), pair.replace("run: session", "run: prd 00014"),
    pair.replace("run: session", "parallel: more ok"), pair.replace("check:", "Check:"),
    pair.replace("2. ", "2. Other\n3. "), P.setWait(pair, 0, "CI", "true")]) {
    assert.match(P.lint(bad).join("\n"), /parallel/, bad);
  }
  assert.deepEqual(P.lint("1. Note\n   ```\n   parallel: demo\n   ```"), []);
  assert.deepEqual(changedSteps(snapshot(pair), pair.replace("panels left", "panels elsewhere")), ["Build left"]);
  assert.deepEqual(changedSteps(snapshot(pair), pair.replace("panels left", "panels left\n   More work")), ["Build left"]);
});

const config = JSON.parse(readFileSync(new URL("../../plan-runner.json", import.meta.url)));
const named = (text) => text.replaceAll("run: session", "run: session\n   agent: codex sample high");
const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
function commit(cwd, path, body = "ok") {
  mkdirSync(dirname(join(cwd, path)), { recursive: true });
  writeFileSync(join(cwd, path), body);
  git(cwd, "add", "--", path);
  git(cwd, "commit", "-q", "--message", "test(plan): exercise group checks");
}

// Real Git, plan checks, saved state and runner. Only the terminals and clock are stand-ins.
function project(t, text = pair) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "plan-parallel-"))), root = join(dir, "repo");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  git(dir, "init", "-q", "-b", "feature/test", root);
  for (const [k, v] of [["user.name", "Test"], ["user.email", "test@example.com"], ["commit.gpgsign", "false"]]) git(root, "config", k, v);
  const file = P.planPath(root, "feature/test"), plan = { root, file, branch: "feature/test", git: true };
  commit(root, file.slice(root.length + 1), named(text));
  const store = openStore(root, join(dir, "store")), options = { ...config, worktrees: join(dir, "trees") };
  const host = openHost({ plan, store, config: options, route: { direct: true } });
  const sessions = [], checked = [], probe = host.probe;
  Object.assign(host, {
    sleep: async () => {}, off: () => ({}), others: async () => [], stopped: () => null, screen: async () => "", entry() {}, status() {},
    judge: async () => { throw new Error("unexpected model call"); },
    launch: async (spec) => {
      const address = "t" + (sessions.length + 1);
      sessions.push({ ...spec, address, alive: true, state: "working" });
      return address;
    },
    look: async (id) => sessions.find((a) => [a.address, a.name].includes(id)) ?? { alive: false },
    end: async (id) => { sessions.find((s) => s.address === id).alive = false; },
    probe: async (command, opts) => { checked.push(opts.cwd); return probe(command, opts); },
  });
  const start = () => {
    const r = new Runner({ plan, store, config: options, host });
    r.begin({ pid: process.pid, terminal: "t0" });
    return r;
  };
  return { root, file, host, store, options, start, r: start(), sessions, checked };
}
async function turns(r, n = 2) {
  for (let i = 0; i < n && !r.over; i++) await r.turn();
  return r.state;
}
function finish(session, path) {
  commit(session.cwd, path + "/ok");
  session.state = "idle";
}

test("parallel workers start together in separate spaces, then land only after combined checks", async (t) => {
  const { root, r, host, sessions, checked } = project(t);
  const before = git(root, "rev-parse", "HEAD");
  const s = await turns(r);
  assert.equal(sessions.length, 2, s.line);
  const [left, right] = sessions;
  assert.notEqual(left.space, right.space);
  assert.notEqual(left.cwd, right.cwd);
  assert.match(left.argv.at(-1), /Sign and commit locally/);
  assert.match(left.argv.at(-1), /\/close/);
  for (const a of sessions) assert.equal(git(a.cwd, "rev-parse", "HEAD"), before);
  finish(right, "right");
  await turns(r, 3);
  assert.deepEqual(checked, [right.cwd]);
  assert.equal(git(root, "rev-parse", "HEAD"), before);
  assert.equal(host.readPlan(), named(pair));
  finish(left, "left");
  await turns(r, 6);
  assert.equal(s.status, "finished", s.line);
  assert.ok(sessions.every((a) => a.alive), "integration never ends a session");
  assert.equal(checked.length, 4);
  assert.equal(checked[2], checked[3]);
  assert.ok(!checked.includes(root));
  assert.match(host.readPlan(), /\[x\] Build left[^]*\[x\] Build right/);
  for (const side of ["left", "right"]) assert.equal(git(root, "show", "HEAD:" + side + "/ok"), "ok");
  assert.equal(git(root, "status", "--short"), "");
  assert.equal(git(root, "branch", "--list"), "* feature/test");
  assert.ok(checked.every((cwd) => !existsSync(cwd)));
});

test("a failure only in combination leaves the plan and source untouched", async (t) => {
  const { r, root, sessions } = project(t, pair.replace("-f left/ok", "-f left/ok && test ! -f right/ok"));
  const s = await turns(r);
  finish(sessions[0], "left");
  finish(sessions[1], "right");
  await turns(r, 6);
  assert.match(s.paused, /Combined check failed for step 1/);
  assert.equal(git(root, "rev-parse", "HEAD"), s.batch.base);
  assert.ok(sessions.every((a) => existsSync(a.cwd)));
});

test("a committed edit outside a step's declared paths pauses before integration", async (t) => {
  const { r, sessions, root } = project(t);
  const s = await turns(r);
  commit(sessions[0].cwd, "right/unexpected");
  finish(sessions[0], "left");
  await turns(r, 4);
  assert.match(s.paused, /right\/unexpected outside its paths/);
  assert.equal(git(root, "rev-parse", "HEAD"), s.batch.base);
  assert.ok(sessions[0].alive);
});

test("pause, stop and restart keep ownership and the cap, stop-session leaves workers open", async (t) => {
  const { r, start, store, sessions, options } = project(t, pair + step(3, "more"));
  for (const parallel of [0, 5, 1.5, "2"]) assert.match(checkSettings({ ...options, limits: { ...options.limits, parallel } })[0], /parallel/);
  await turns(r);
  assert.equal(sessions.length, 2);
  store.order("pause");
  await turns(r);
  assert.equal(r.state.status, "paused");
  store.order("stop");
  await turns(r);
  assert.ok(sessions.every((a) => a.alive));
  const next = start();
  finish(sessions[1], "right");
  await turns(next, 4);
  assert.equal(sessions.length, 3);
  assert.equal(sessions[2].title, "step-3");
  store.order("stop-session");
  await turns(next);
  assert.ok(sessions.every((a) => a.alive && existsSync(a.cwd)));
});

test("a changed plan freezes the group and detaching preserves both sessions", async (t) => {
  const { r, file, store, sessions, checked } = project(t);
  const s = await turns(r);
  writeFileSync(file, named(pair.replace("check:", "check: false &&")));
  sessions[0].state = "idle";
  await turns(r, 4);
  assert.match(s.paused, /plan changed/);
  assert.deepEqual(checked, []);
  store.order("detach-group");
  await turns(r);
  assert.equal(s.status, "stopped");
  assert.equal(s.batch, null);
  assert.ok(sessions.every((a) => a.alive && existsSync(a.cwd)));
});

test("a running serial session cannot be converted into a parallel worker by editing the plan", async (t) => {
  const { r, file, sessions, checked } = project(t, pair.replace(/^   parallel:.*\n/gm, ""));
  await turns(r);
  assert.equal(sessions.length, 1);
  writeFileSync(file, named(pair));
  finish(sessions[0], "left");
  await turns(r, 4);
  assert.match(r.state.paused, /serial session/);
  assert.deepEqual(checked, []);
  assert.equal(r.host.readPlan(), named(pair));
});

test("an out-of-scope change in the history is rejected even when later reverted", async (t) => {
  const { r, sessions } = project(t);
  const s = await turns(r), [left] = sessions;
  commit(left.cwd, "outside");
  git(left.cwd, "revert", "--no-edit", "HEAD");
  finish(left, "left");
  await turns(r, 4);
  assert.match(s.paused, /outside outside its paths/);
});

test("a moving source cannot be overwritten after checks, even on restart", async (t) => {
  const { r, root, start, store, sessions, host } = project(t);
  const s = await turns(r);
  finish(sessions[0], "left");
  finish(sessions[1], "right");
  const combine = host.combine.bind(host);
  host.combine = async (...args) => { await combine(...args); store.order("stop"); };
  await turns(r, 6);
  assert.ok(s.batch.checked);
  commit(root, "independent");
  const after = git(root, "rev-parse", "HEAD");
  const resumed = await turns(start());
  assert.match(resumed.paused, /branch moved/);
  assert.equal(git(root, "rev-parse", "HEAD"), after);
  assert.equal(host.readPlan(), named(pair));
  assert.ok(sessions.every((a) => existsSync(a.cwd)));
});

test("cleanup keeps a tree with ignored files and a tree with a live terminal", async (t) => {
  const { r, sessions, host } = project(t);
  const s = await turns(r), [left, right] = sessions;
  commit(left.cwd, "left/.gitignore", "cache\n");
  writeFileSync(join(left.cwd, "left/cache"), "keep");
  host.others = async (cwd) => cwd === right.cwd ? ["t100"] : [];
  finish(left, "left");
  finish(right, "right");
  await turns(r, 6);
  assert.equal(s.status, "finished", s.line);
  assert.equal(readFileSync(join(left.cwd, "left/cache"), "utf8"), "keep");
  assert.ok(existsSync(right.cwd));
  assert.equal(s.log.filter((e) => e.action === "kept").length, 2);
});
