import assert from "node:assert/strict";
import { test } from "node:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { loadModels } from "../load-models.mjs";
import { Runner } from "./engine.mjs";
import { treeSessions } from "./peers.mjs";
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

const config = loadModels();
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
    treeSessions: async () => [], limits: () => ({}),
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

test("long worker titles use the group and the named subject in Git and on disk", async t => {
  const text = pair.replaceAll("parallel: panels", "parallel: links")
    .replace("Build left", "Stop reporting a working [[note#section]] link as broken")
    .replace("Build right", "Add an e2e test: `exclude_docs` with a link to an excluded page builds under `--strict`");
  const { r, sessions } = project(t, text);
  const s = await turns(r);
  assert.equal(sessions.length, 2, s.line);
  for (const [i, slug] of ["links-note-section", "links-exclude-docs"].entries()) {
    const cwd = sessions[i].cwd;
    assert.equal(git(cwd, "branch", "--show-current"), "feature/" + slug);
    assert.equal(cwd, join(dirname(cwd), "feature-" + slug));
    assert.ok(sessions[i].argv.at(-1).includes("feature/" + slug));
  }
});

test("existing branches, worktree folders and duplicate slugs get distinct readable names", async t => {
  const { root, options, r, sessions } = project(t, pair.replace("Build right", "Build LEFT!"));
  git(root, "branch", "feature/panels-build-left");
  const folder = join(options.worktrees, "repo", "feature-panels-build-left-2");
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "mine"), "untouched");
  const s = await turns(r);
  assert.equal(sessions.length, 2, s.line);
  assert.deepEqual(s.batch.jobs.map(j => j.branch), ["feature/panels-build-left-3", "feature/panels-build-left-4"]);
  assert.equal(readFileSync(join(folder, "mine"), "utf8"), "untouched");
  assert.equal(git(root, "rev-parse", "feature/panels-build-left"), s.batch.base);
});

test("a long sentence falls back to the file and a short title keeps its words", async t => {
  const text = pair.replace("Build left", "Handle the case where a file has no heading at all")
    .replace("panels left", "panels src/parse_heading.js").replace("Build right", "Café: Check / Déjà vu!");
  const { r } = project(t, text);
  await r.turn();
  assert.deepEqual(r.state.batch.jobs.map(j => j.branch), ["feature/panels-parse-heading", "feature/panels-cafe-check-deja-vu"]);
});

test("parallel workers start together in separate spaces, then land only after combined checks", async (t) => {
  const { root, r, host, sessions, checked } = project(t);
  const before = git(root, "rev-parse", "HEAD");
  const s = await turns(r);
  assert.equal(sessions.length, 2, s.line);
  const [left, right] = sessions;
  assert.equal(git(left.cwd, "branch", "--show-current"), "feature/panels-build-left");
  assert.equal(git(right.cwd, "branch", "--show-current"), "feature/panels-build-right");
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
  assert.deepEqual(next.state.batch.jobs.map(j => j.branch), r.state.batch.jobs.map(j => j.branch));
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

function sibling(root, branch, text) {
  const cwd = join(dirname(root), branch.replaceAll("/", " "));
  git(root, "worktree", "add", "-q", "-b", branch, cwd);
  const file = P.planPath(cwd, branch);
  if (text) writeFileSync(file, text);
  return { cwd, file };
}

test("a pinned step already assigned to a sibling waits and the independent step runs", async t => {
  const { root, r, host, sessions } = project(t, "1. Fix toolbar\n   run: session\n2. Test export\n   run: session\n");
  const { file } = sibling(root, "feature/bar", "1. Fix toolbar\n   run: session\n");
  const prompts = [];
  host.judge = async (_, prompt) => {
    prompts.push(prompt);
    return { steps: [1], why: "separate paths" };
  };
  await r.turn();
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0].title, "step-2");
  assert.match(prompts[0], /feature\/bar/);
  assert.match(sessions[0].argv.at(-1), /feature\/bar/);
  assert.equal(readFileSync(file, "utf8"), "1. Fix toolbar\n   run: session\n");
  assert.match(readFileSync(r.plan.file, "utf8"), /1\. Fix toolbar/);
});

test("a sibling PRD prevents a second start even with a different title, until reassigned", async t => {
  const { root, r, host, sessions } = project(t, "1. Run converter\n   run: prd 00014\n");
  const { file } = sibling(root, "bugfix/links", "1. Convert links\n   run: prd 00014-convert-v1.md\n");
  host.prd = () => ({ bucket: "backlog", file: "00014-convert-v1.md" });
  await r.turn();
  assert.equal(sessions.length, 0);
  assert.match(r.state.line, /bugfix\/links/);
  writeFileSync(file, "1. Another task\n");
  await r.turn();
  assert.equal(sessions.length, 1);
  assert.match(sessions[0].argv.join(" "), /run-autopilot 00014/);
});

test("a parallel group runs the disjoint member while a sibling edits the other path", async t => {
  const { root, r, sessions } = project(t);
  const { cwd } = sibling(root, "feature/unplanned");
  mkdirSync(join(cwd, "left"));
  writeFileSync(join(cwd, "left/new"), "work");
  await turns(r);
  assert.deepEqual(sessions.map(s => s.title), ["step-2"]);
  assert.match(r.state.batch.jobs[0].line, /feature\/unplanned/);
  assert.match(sessions[0].argv.at(-1), /left\/new/);
  commit(cwd, "left/new");
  await r.turn();
  assert.equal(sessions.length, 2);
});

test("a completed PRD on another branch still needs delivery in this checkout", async t => {
  const { root, r, host, sessions } = project(t, "1. Run converter\n   run: prd 00014\n");
  const { cwd, file } = sibling(root, "feature/converter");
  commit(cwd, file.slice(cwd.length + 1), "1. [x] Convert links\n   run: prd 00014\n");
  host.prd = () => ({ bucket: "backlog", file: "00014-convert-v1.md" });
  await r.turn();
  assert.match(r.state.line, /feature\/converter/);
  assert.match(host.readPlan(), /1. Run converter/);
  host.prd = () => ({ bucket: "done", file: "00014-convert-v1.md" });
  await r.turn();
  assert.equal(sessions.length, 0);
  assert.match(host.readPlan(), /\[x\]|DONE/);
});

test("even without a plan, a newly started PRD belongs to its branch", async t => {
  const { root, r, host, sessions } = project(t, "1. Implement logging\n   run: prd 00076\n");
  const { cwd } = sibling(root, "feature/logging");
  commit(cwd, P.PM + "/prds/wip/00076-log-v1.md");
  host.prd = () => ({ bucket: "backlog", file: "00076-log-v1.md" });
  await r.turn();
  assert.equal(sessions.length, 0);
  assert.match(r.state.line, /feature\/logging/);
});

test("the runner checks again after the judge and never executes a sibling's checks", async t => {
  const { root, host, r, sessions } = project(t, "1. Add keyboard support\n");
  const { file, cwd } = sibling(root, "feature/keys", "1. Check menu (waiting for CI)\n   Wait check: `touch danger`\n");
  host.treeSessions = roots => treeSessions(roots, async (_, args) => {
    const terminals = [cwd, root].map((path, i) => ({ state: "live", status: "working", cwd: path, address: "t" + i }));
    if (args[0] === "ls") return { code: 0, stdout: JSON.stringify({ terminals }) };
    assert.deepEqual(args, ["get", "t0", "--json"]);
    return { code: 0, stdout: JSON.stringify({ labels: { "buvis.step": "step-1" }, screen: "private-screen" }) };
  });
  let facts;
  host.judge = async (_, prompt) => {
    facts = prompt;
    writeFileSync(file, "1. Add keyboard support\n");
    return { action: "run", kind: "session", agent: "claude", profile: "standard", prd: null, repo: null, note: null, minutes: null,
      question: null, irreversible: false, direction_change: false, why: "ready" };
  };
  await r.turn();
  assert.match(facts, /feature\/keys.*step-1.*Check menu.*waiting for CI/);
  assert.doesNotMatch(facts, /touch danger|private-screen/);
  assert.equal(existsSync(join(cwd, "danger")), false);
  assert.equal(sessions.length, 0);
  assert.match(r.state.line, /feature\/keys/);
});

test("a live folder reads assigned worktrees without importing the inherited parent plan", async t => {
  const { root, options, host } = project(t, "1. Parent task\n");
  const { cwd, file } = sibling(root, "feature/logs", "1. Log events\n");
  const plan = { root: dirname(root), file: "next.md", branch: null, git: false };
  const h = openHost({ plan, config: { ...options, worktrees: dirname(root) }, route: { direct: true } });
  h.treeSessions = host.treeSessions;
  const peers = await h.peers("1. Confirm merge\n   Plan: " + file + "\n   " + file + "\n   Plan: /elsewhere/" + P.PM + "/plans/next-feature-b.md");
  assert.deepEqual(peers.map(p => p.root), [cwd]);
  assert.deepEqual(peers[0].steps.map(s => s.title), ["Log events"]);
});

test("an assigned PRD still belongs to the branch while it waits on a prerequisite", async t => {
  const { root, r, host, sessions } = project(t, "1. Implement logging\n   run: prd 00076\n");
  sibling(root, "feature/logging", "1. Run PRD 00076 logging (waiting for CI)\n   Wait check: `check-ci`\n");
  host.prd = () => ({ bucket: "backlog", file: "00076-log-v1.md" });
  await r.turn();
  assert.equal(sessions.length, 0);
  assert.match(r.state.line, /feature\/logging/);
});

test("inherited plans and PRDs left behind by a merged branch never reserve new work", async t => {
  const { root, r, host, sessions } = project(t, "1. Run converter\n   run: prd 00014\n");
  const path = P.PM + "/prds/wip/00014-convert-v1.md";
  commit(root, path);
  sibling(root, "feature/older");
  git(root, "mv", path, "archive.md");
  commit(root, "archive.md");
  host.prd = () => ({ bucket: "backlog", file: "00014-convert-v1.md" });
  await r.turn();
  assert.equal(sessions.length, 1, r.state.line);
});

test("the assigned branch can run when both plans list a task, unless the parent already started it", async t => {
  const { root, options } = project(t, "1. Add filter\n   run: session\n");
  const branch = "feature/filter";
  const { cwd, file } = sibling(root, branch, named("1. Add filter\n   run: session\n"));
  const plan = { root: cwd, file, branch, git: true };
  const host = openHost({ plan, config: options, route: { direct: true } });
  const store = openStore(cwd, join(dirname(root), "child"));
  const r = new Runner({ plan, store, config: options, host });
  let launches = 0;
  Object.assign(host, {
    treeSessions: async () => [{ cwd: root, step: "step-1" }],
    limits: () => ({}), off: () => ({}), sleep: async () => {}, others: async () => [], entry() {}, status() {},
    launch: async () => { launches++; return "t1"; },
  });
  r.begin({ pid: process.pid, terminal: "t0" });
  await r.turn();
  assert.match(r.state.line, /feature\/test/);
  assert.equal(launches, 0);
  host.treeSessions = async () => [{ cwd: root, step: "working" }];
  await r.turn();
  assert.equal(launches, 1, r.state.line);
});
