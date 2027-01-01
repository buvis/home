// node --test lib/plan-runner/host.test.mjs: what the runner does with git and with the files of a
// project, for real in throwaway repositories. No test starts a terminal or a model.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { STEP, finishedWork } from "../finished-sessions.mjs";
import { openHost } from "./host.mjs";
import { openStore } from "./store.mjs";

const PM = "docs/dev/project-management", CONFIG = { refuse_repos: [], worktrees: "/none" };
const temp = (name) => realpathSync(mkdtempSync(join(tmpdir(), name)));
function repo(branch = "feature/x") {
  const root = temp("plan-host-");
  const git = (...args) => { const r = spawnSync("git", args, { cwd: root, encoding: "utf8" }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
  const put = (path, text) => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text); };
  git("init", "-q", "-b", branch);
  for (const [k, v] of [["user.name", "Test"], ["user.email", "test@example.com"], ["commit.gpgsign", "false"]]) git("config", k, v);
  put("a.txt", "a\n");
  git("add", ".");
  git("commit", "-q", "--no-verify", "-m", "first");
  return { root, git, put };
}
function hosted(more = {}) {
  const r = repo(), file = join(r.root, PM, "plans/next-feature-x.md"), plan = { root: r.root, branch: "feature/x", git: true, on: null, file, ...more };
  r.put(`${PM}/plans/next-feature-x.md`, "1. [ ] One\n");
  return { ...r, plan, host: openHost({ plan, config: CONFIG, route: { direct: true }, space: null, store: openStore(r.root, temp("plan-state-")) }) };
}

test("the plan is committed alone: the staged work of a session stays staged", async () => {
  const { host, git, put } = hosted();
  put("work.txt", "half done\n");
  git("add", "work.txt");
  assert.deepEqual(await host.writePlan("1. [x] One\n", "1. [ ] One\n"), { saved: true });
  assert.equal(git("show", "--name-only", "--format=", "HEAD"), `${PM}/plans/next-feature-x.md`);
  assert.equal(git("diff", "--cached", "--name-only"), "work.txt");
});

test("an excluded parent permits updates only to an already tracked plan", async () => {
  const { host, git, put } = hosted(), file = `${PM}/plans/next-feature-x.md`;
  await host.writePlan("tracked\n", "1. [ ] One\n");
  put(".git/info/exclude", `/${PM}/\n`);
  assert.deepEqual(await host.writePlan("updated\n", "tracked\n"), { saved: true });
  assert.equal(git("show", `HEAD:${file}`), "updated");
  const other = hosted();
  other.put(".git/info/exclude", `/${PM}/\n`);
  assert.match((await other.host.writePlan("private\n", "1. [ ] One\n")).error, /ignored/);
});

test("a plan that changed after the read is not written over", async () => {
  const { host, plan } = hosted();
  writeFileSync(plan.file, "1. [ ] One, edited by the person\n");
  assert.deepEqual(await host.writePlan("1. [x] One\n", "1. [ ] One\n"), { saved: false });
  assert.equal(readFileSync(plan.file, "utf8"), "1. [ ] One, edited by the person\n");
});

test("on another branch the plan is written and not committed, and a refused commit is reported", async () => {
  const other = hosted({ branch: "feature/y" }), was = other.git("rev-parse", "HEAD");
  assert.deepEqual(await other.host.writePlan("1. [x] One\n", "1. [ ] One\n"), { saved: true });
  assert.equal(other.git("rev-parse", "HEAD"), was);
  const locked = hosted();
  locked.put(".git/index.lock", "");
  const r = await locked.host.writePlan("1. [x] One\n", "1. [ ] One\n");
  assert.equal(r.saved, true);
  assert.match(r.error, /index\.lock/);
});

test("a PRD is found by number or file name, with its bucket and its model", async () => {
  const { host, put } = hosted();
  assert.equal(host.prd("00009"), null);
  put(`${PM}/prds/backlog/00009-build.md`, "---\nsession_model: opus\n---\n# Build\n");
  put(`${PM}/prds/done/00008-old.md`, "# Old\n");
  assert.deepEqual(host.prd("00009"), { bucket: "backlog", file: "00009-build.md", hard: true });
  assert.deepEqual(host.prd("00008-old.md"), { bucket: "done", file: "00008-old.md", hard: false });
  assert.match(host.prds(), /^wip: none\nbacklog: 00009-build\.md\nhold: none$/);
});

test("a review pause explains the limit and the number of open findings", () => {
  const { host, put } = hosted();
  put(`${PM}/autopilot/state.json`, JSON.stringify({
    phase: "paused", cap_pause_reason: { cycle: 4, cap: 4, unresolved_findings: [{}, {}] },
  }));
  assert.equal(host.autopilot().pause, "Review 4 of 4 ended with 2 open findings. Resume or abandon the review");
});

test("the hand-off of autopilot gives the next phase, and why it paused", async () => {
  const { host, put } = hosted(), file = `${PM}/autopilot/state.json`;
  assert.equal(host.autopilot(), null);
  put(file, JSON.stringify({ prd: "00009-build.md", phase: "build", next_phase: "review", cycle: 1 }));
  assert.deepEqual({ ...host.autopilot(), stamp: null }, { prd: "00009-build.md", phase: "review", pause: null, stamp: null });
  put(file, JSON.stringify({ prd: "00009-build.md", phase: "paused", pause_reason: "needs a key" }));
  assert.equal(host.autopilot().pause, "needs a key");
  put(file, "{ half");
  assert.throws(() => host.autopilot(), /state\.json/);
});

test("the evidence of a session holds only what came after its start", async () => {
  const { host, git, put, root } = hosted(), since = await host.head(root);
  put("b.txt", "b\n");
  git("add", "b.txt");
  git("commit", "-q", "--no-verify", "-m", "add b");
  const seen = await host.evidence(root, since);
  assert.match(seen, /add b/);
  assert.match(seen, /b\.txt/);
  assert.doesNotMatch(seen, /first/);
});

test("a step for another repository gets a worktree from its default branch, and gets it again", async () => {
  const source = repo("master"), clone = join(temp("plan-clone-"), "gems"), trees = temp("plan-trees-");
  assert.equal(spawnSync("git", ["clone", "-q", source.root, clone]).status, 0);
  source.git("commit", "-q", "--no-verify", "--allow-empty", "-m", "newer");
  const host = openHost({ plan: { root: "/x", file: "/x/p" }, config: { ...CONFIG, worktrees: trees }, route: {}, space: null, store: null });
  host.repos = () => new Map([["gems", clone]]);
  const made = await host.worktree("gems", "step-3");
  assert.deepEqual(made, { cwd: join(trees, "gems/feature-step-3"), branch: "feature/step-3" });
  assert.equal(await host.head(made.cwd), source.git("rev-parse", "HEAD"), "from the newest state of the remote");
  assert.deepEqual(await host.worktree("gems", "step-3"), made);
  await assert.rejects(host.worktree("other", "step-3"), /not a registered repository/);
  assert.ok(existsSync(join(made.cwd, "a.txt")));
});

// The relay of the sandbox makes the runner the parent of each session, also with --no-parent.
test("a session starts so that it lives on when the runner stops", async (t) => {
  const bin = temp("plan-bin-"), words = join(bin, "words"), path = process.env.PATH;
  writeFileSync(join(bin, "hc"), `#!/bin/sh\nprintf '%s\\n' "$@" > '${words}'\necho '{"address":"t7"}'\n`, { mode: 0o755 });
  t.after(() => { process.env.PATH = path; });
  process.env.PATH = `${bin}:${path}`;
  assert.equal(await hosted().host.launch({ name: "plan-1", cwd: bin, title: "step-1", argv: ["claude", "do it"] }), "t7");
  const sent = readFileSync(words, "utf8").split("\n"), own = sent.slice(0, sent.indexOf("--"));
  assert.ok(own.includes("--outlive-parent"), own.join(" "));
});

test("the tab of a session has the mark of a plan step, and a label has the step for when the tab cannot be named", async (t) => {
  const bin = temp("plan-bin-"), words = (name) => join(bin, `${name}.words`), path = process.env.PATH;
  for (const name of ["hc", "herdr-app"]) writeFileSync(join(bin, name), `#!/bin/sh\nprintf '%s\\n' "$@" > '${words(name)}'\necho '{"address":"t7"}'\n`, { mode: 0o755 });
  t.after(() => { process.env.PATH = path; });
  process.env.PATH = `${bin}:${path}`;
  await openHost({ plan: { root: bin, file: "/x/p" }, config: CONFIG, route: {}, space: "sp1", store: null }).launch({ name: "plan-1", cwd: bin, title: "step-1", phase: "review 2", argv: ["claude", "do it"] });
  assert.ok(readFileSync(words("hc"), "utf8").split("\n").includes(`${STEP}=step-1`));
  assert.ok(readFileSync(words("hc"), "utf8").split("\n").includes(`buvis.plan-root=${bin}`));
  assert.ok(readFileSync(words("hc"), "utf8").includes("buvis.keep-open=1"), "automatic closure was not enabled");
  const name = readFileSync(words("herdr-app"), "utf8").trim().split("\n").at(-1);
  assert.equal(name, "☰ step-1 · review 2");
  assert.ok(readFileSync(words("hc"), "utf8").split("\n").includes("buvis.phase=review 2"));
  assert.equal(finishedWork(name, { steps: [{ label: "1", done: true }], prds: {} }), "step 1", name);
});

test("only a terminal still at a recorded limit in the same turn can be left out of busy writers", async (t) => {
  const { root, host } = hosted(), path = process.env.PATH, bin = temp("plan-bin-");
  const limited = { t7: { name: "plan-a", cwd: root, session: "s1", turn: 4, agent: "claude" } };
  const entry = { address: "t7", state: "live", status: "working", cwd: root, turn: 4 };
  const show = (x) => writeFileSync(join(bin, "hc"), `#!/bin/sh\necho '${JSON.stringify({ terminals: [x] })}'\n`, { mode: 0o755 });
  t.after(() => { process.env.PATH = path; });
  process.env.PATH = `${bin}:${path}`;
  show(entry);
  host.look = async () => ({ name: "plan-a", turn: 4 });
  host.stopped = (agent, dir, id) => agent === "claude" && dir === root && id === "s1";
  assert.deepEqual(await host.others(root, [], false, limited), []);
  assert.deepEqual(await host.others(root, []), ["t7"]);
  assert.deepEqual(await host.others(root, [], true, limited), ["t7"], "protect even stopped sessions during cleanup");
  show({ ...entry, turn: 5 });
  assert.deepEqual(await host.others(root, [], false, limited), ["t7"]);
  show(entry);
  host.look = async () => ({ name: "other", turn: 4 });
  assert.deepEqual(await host.others(root, [], false, limited), ["t7"]);
  host.look = async () => ({ name: "plan-a", turn: 4 });
  host.stopped = () => null;
  assert.deepEqual(await host.others(root, [], false, limited), ["t7"]);
});

test("an error of hc shows its message, not its JSON", async (t) => {
  const bin = temp("plan-bin-"), path = process.env.PATH;
  writeFileSync(join(bin, "hc"), `#!/bin/sh\necho '{"error":{"hint":"See x.md","kind":"forbidden","message":"hc-relay: t1 is a kept terminal"}}' >&2\nexit 1\n`, { mode: 0o755 });
  t.after(() => { process.env.PATH = path; });
  process.env.PATH = `${bin}:${path}`;
  await assert.rejects(hosted().host.reply("t1", "go on", false), { message: "hc send: hc-relay: t1 is a kept terminal" });
});

// The answers of `pi auth check --json` on this machine, 2026-12-27: exit 0 "ready", exit 1 "not_ready", exit 2 "invalid".
test("Pi says for each model whether its provider is ready, and the reason goes on when it is not", async (t) => {
  const bin = temp("plan-bin-"), words = join(bin, "words"), path = process.env.PATH;
  writeFileSync(join(bin, "pi"), `#!/bin/sh\nprintf '%s\\n' "$@" > '${words}'\ncase "$4" in\n  github-copilot/*) echo '{"status":"ready","provider":"github-copilot","authType":"oauth"}';;\n  openrouter/*) echo '{"status":"not_ready","provider":"openrouter","reason":"credentials_not_configured"}'; exit 1;;\n  broken/*) exit 3;;\n  *) echo '{"status":"invalid","provider":"'"$4"'","reason":"invalid_state"}'; exit 2;;\nesac\n`, { mode: 0o755 });
  t.after(() => { process.env.PATH = path; });
  process.env.PATH = `${bin}:${path}`;
  const { host } = hosted(), said = [];
  for (const model of ["github-copilot/claude-opus-5.5", "openrouter/anthropic/claude-opus-5.6", "nosuch/model", "broken/model"]) said.push(await host.unready(model));
  assert.deepEqual(said, [null, "credentials_not_configured", "invalid_state", "exit code 3"]);
  assert.deepEqual(readFileSync(words, "utf8").trim().split("\n"), ["auth", "check", "--model", "broken/model", "--json"], "it asks for the state only, never for a credential");
});

test("the probe of the settings names the model of this machine that is ready, or gives the reason", async () => {
  const bin = temp("plan-bin-"), probe = join(bin, "probe"), { host } = hosted();
  writeFileSync(probe, `#!/bin/sh\ncase "$1" in\n  up) echo "pi-llama: probing"; echo "preflight: healthy (provider 'llamacpp8002', model 'unsloth/Qwen4-35B-A3B-GGUF:UD-Q4_K_XL')";;\n  down) echo "ERROR: preflight failed (endpoint_unreachable): no llama-server responding" >&2; exit 1;;\n  *) exit 4;;\nesac\n`, { mode: 0o755 });
  assert.deepEqual(await host.local([probe, "up"]), { model: "llamacpp8002/unsloth/Qwen4-35B-A3B-GGUF:UD-Q4_K_XL" }, "the provider in front, as Pi names a model");
  assert.deepEqual(await host.local([probe, "down"]), { why: "ERROR: preflight failed (endpoint_unreachable): no llama-server responding" });
  assert.deepEqual(await host.local([probe, "odd"]), { why: "the probe ended with exit code 4" });
  assert.match((await host.local([join(bin, "nosuch")])).why, /ENOENT/, "a probe that is not there is a reason, and no fault of the run");
  const none = ".no-such-probe-of-the-plan-runner-test";
  assert.ok((await host.local([`~/${none}`])).why.includes(join(homedir(), none)), "the settings write the path from the home folder");
});

test("a question that needs no answer any more is closed in the inbox, and an answer that came first is not lost", async (t) => {
  const was = process.env.XDG_STATE_HOME, { host } = hosted();
  t.after(() => { if (was === undefined) delete process.env.XDG_STATE_HOME; else process.env.XDG_STATE_HOME = was; });
  process.env.XDG_STATE_HOME = temp("plan-inbox-");
  const one = await host.ask("Step 1", "Look at the page"), two = await host.ask("Step 2", "Look at the other page"), { state, revision } = await host.answer(one);
  assert.equal(state, "pending");
  await host.withdraw(one, revision);
  assert.equal((await host.answer(one)).state, "dismissed");
  const inbox = new URL("../../bin/decision-inbox.mjs", import.meta.url).pathname;
  assert.equal(spawnSync(process.execPath, [inbox, "reply", two, "1", "Succeeded"]).status, 0);
  await assert.rejects(host.withdraw(two, 1), /The request changed/);
  assert.equal((await host.answer(two)).reply, "Succeeded");
});

test("no check runs without a sandbox", async () => {
  const { plan } = hosted(), mark = join(temp("plan-mark-"), "ran");
  const host = openHost({ plan, config: CONFIG, route: { why: "no launcher" }, space: null, store: null });
  assert.deepEqual(await host.probe(`touch ${mark}`), { over: false, text: "not run: no launcher" });
  assert.equal(existsSync(mark), false);
});

test("the usage limit of a Claude session is read from the end of its own record", () => {
  const { host } = hosted(), home = temp("plan-records-"), dir = join(home, ".claude/projects/-repo-my-app");
  const row = (more) => JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: "x".repeat(2000) }] }, ...more });
  const stop = row({ message: { content: [{ type: "text", text: "You've hit your weekly limit · resets 10am (Europe/Prague)" }] }, error: "rate_limit", isApiErrorMessage: true, apiErrorParams: { rate_limit_info: { resetsAt: 1798362000 } } });
  const put = (name, lines) => writeFileSync(join(dir, name), `${lines.join("\n")}\n`);
  mkdirSync(dir, { recursive: true });
  assert.equal(host.stopped("claude", "/repo/my.app", "mine", home), null, "no record yet");
  put("other.jsonl", [stop]);
  assert.equal(host.stopped("claude", "/repo/my.app", "mine", home), null, "the limit of another session in this folder is not its limit");
  assert.equal(host.stopped("claude", "/repo/my.app", null, home), null, "a session of an earlier runner has no id");
  put("mine.jsonl", [row({}), row({})]);
  assert.equal(host.stopped("claude", "/repo/my.app", "mine", home), null, "the session works");
  // A long record: 400 KB before the refused turn.
  put("mine.jsonl", [...Array.from({ length: 200 }, () => row({})), stop, '{"type":"turn_duration"}']);
  assert.deepEqual(host.stopped("claude", "/repo/my.app", "mine", home), { line: "You've hit your weekly limit · resets 10am (Europe/Prague)", model: false, until: 1798362000000 });
  assert.equal(host.stopped("claude", "/repo/other", "mine", home), null, "another folder has other records");
  assert.equal(host.stopped("kiro", "/repo/my.app", "mine", home), null, "an agent that keeps no record has no limit there");
});

test("the usage limit of a Copilot session is read from the record that has its id", () => {
  const { host } = hosted(), home = temp("plan-records-"), dir = join(home, ".copilot/session-state/mine");
  const event = (type, data) => JSON.stringify({ type, timestamp: "2026-12-27T17:16:53.479Z", data });
  // The entries of a real record of this machine (2026-12-27), with the long ones before the stop.
  const stop = [...Array.from({ length: 200 }, () => event("instruction.update", { content: "x".repeat(2000) })), event("user.message", { content: "Work on step 1" }),
    event("session.error", { errorType: "quota", errorCode: "quota_exceeded", statusCode: 402, message: "You have exceeded your monthly quota (Request ID: C3B2:1D6787:7AB63E:83533C:6B314805)" }), event("session.usage_checkpoint", { totalPremiumRequests: 0 }), event("session.shutdown", { shutdownType: "routine" })];
  assert.equal(host.stopped("copilot", "/repo/my.app", "mine", home), null, "no record yet");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "events.jsonl"), `${stop.join("\n")}\n`);
  assert.deepEqual(host.stopped("copilot", "/repo/my.app", "mine", home), { line: "You have exceeded your monthly quota", model: false, until: Date.UTC(2027, 0, 1) });
  assert.equal(host.stopped("copilot", "/repo/my.app", "other", home), null, "another session has another record");
});

test("a sleep ends early for an order and for a change of the plan", async () => {
  const { host, plan } = hosted(), from = Date.now();
  setTimeout(() => writeFileSync(plan.file, "1. [ ] Other\n"), 50);
  await host.sleep(20000);
  assert.ok(Date.now() - from < 10000);
});
