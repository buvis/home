// Run: node --test mods/pager/step.test.mjs
// The pager's plan reminder, against a real git in a scratch repo. No message is sent.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempDisposableSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { installHost } from "../../tests/harness.mjs";

// The scratch repo's own config only: no signing and no hooks of the person.
Object.assign(process.env, { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null",
  GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" });

let sends, options, stored, pages, warnings, scratch, terminals, pageCode, retry;
const timer = { every(ms, run) { retry = { ms, run }; } };
globalThis.__herdr = {
  // hc and the sender of pages are recorded, never run; everything else is real.
  exec: async (cmd, args, { cwd } = {}) => {
    if (cmd === "hc") { sends.push(args); return { code: 0, stdout: "", stderr: "" }; }
    if (cmd === "python3") { pages.push(args.at(-1)); return { code: pageCode, stdout: "{}", stderr: "" }; }
    const r = spawnSync(cmd, args, { cwd, encoding: "utf8" });
    if (r.error) throw r.error;
    return { code: r.status, stdout: r.stdout, stderr: r.stderr };
  },
  readTextFile: async (path) => { try { return readFileSync(path, "utf8"); } catch { return null; } },
  terminals: () => terminals,
  layoutOptions: () => options,
  notify: (alert) => { warnings.push(alert); },
  checking: () => false, agents: () => [], panes: () => [], theme: () => ({}), appHome: () => "/nowhere",
};
globalThis.localStorage = { getItem: (key) => stored[key] ?? null, setItem: (key, value) => { stored[key] = value; } };
const hooks = installHost();
const { default: Pager } = await import("./main.js");
hooks.deregister();

beforeEach(() => {
  scratch = mkdtempDisposableSync(join(tmpdir(), "pager-test-"));
  sends = [];
  options = {};
  stored = {};
  pages = [];
  warnings = [];
  terminals = [];
  pageCode = 0;
  retry = null;
});

afterEach(() => {
  scratch.remove();
  assert.deepEqual(sends, [], "the pager never types into a terminal");
  assert.deepEqual(warnings, [], "plan notices use the existing page");
});

// A repo whose plan is one commit behind HEAD, and the terminal of an agent that finished there.
function finished({ stale = true, text = "1. a DONE 2026-12-11.\n>>> 2. Drain the backlog\n" } = {}) {
  const root = realpathSync(scratch.path);
  const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" });
  const plan = join(root, "docs/dev/project-management/plans/next-master.md");
  git("init", "-q", "-b", "master");
  mkdirSync(join(root, "docs/dev/project-management/plans"), { recursive: true });
  writeFileSync(plan, text);
  git("add", "-A");
  git("commit", "-q", "-m", "plan");
  if (stale) {
    writeFileSync(join(root, "code.txt"), "1\n");
    git("add", "-A");
    git("commit", "-q", "-m", "work");
  }
  const pager = new Pager();
  pager.init({}, { timer });
  terminals = [{ address: "t7", cwd: root, state: "live", status: "done", turn: 1,
    labels: { "herdr.space": "s1", where: "gems" }, program: { name: "Claude" } }];
  return { pager, plan };
}

async function observe(pager, run = cx => pager.observe(cx)) {
  const jobs = [];
  const cx = { spawn: (task) => { jobs.push(task(cx)); }, notify() {} };
  run(cx);
  await Promise.all(jobs);
}

const finish = "Claude finished in gems (t7).";
const step = "Current step: 2. Drain the backlog";

test("a stale plan appears in the first completion notice with no second alert or agent turn", async () => {
  const { pager } = finished();
  await observe(pager);
  assert.deepEqual(pages, [[finish, "Plan: 1 commit behind HEAD", step].join("\n")]);
  await observe(pager);
  const reopened = new Pager();
  reopened.init({}, { timer });
  await observe(reopened);
  assert.equal(pages.length, 1);
});

test("each new turn reports the current plan state even at the same HEAD", async () => {
  const { pager, plan } = finished();
  await observe(pager);
  writeFileSync(plan, ">>> 1. Ship\n");
  terminals = [{ ...terminals[0], turn: 2 }];
  await observe(pager);
  assert.equal(pages.length, 2);
  assert.equal(pages[1], [finish, "Plan: uncommitted changes", "Current step: 1. Ship"].join("\n"));
});

test("format errors and stale status share one notice", async () => {
  const { pager } = finished({ text: "1. >>> Ship\n" });
  await observe(pager);
  assert.deepEqual(pages, [[finish, "Plan: 1 commit behind HEAD, 1 format problem", "Current step: 1. >>> Ship"].join("\n")]);
});

test("format problems appear even with no open step", async () => {
  const { pager } = finished({ stale: false, text: "[ ] Missing marker\n[x] Also missing\n" });
  await observe(pager);
  assert.deepEqual(pages, [finish + "\nPlan: 2 format problems"]);
});

test("turning off reminders keeps the current step", async () => {
  const { pager } = finished();
  options = { plan_reminders: false };
  await observe(pager);
  assert.deepEqual(pages, [finish + "\n" + step]);
});

test("a current plan adds only the step", async () => {
  const { pager } = finished({ stale: false });
  await observe(pager);
  assert.deepEqual(pages, [finish + "\n" + step]);
});

test("a missing plan adds nothing to the notice", async () => {
  const { pager } = finished();
  execFileSync("git", ["switch", "-q", "-c", "feature/no-plan"], { cwd: terminals[0].cwd });
  await observe(pager);
  assert.deepEqual(pages, [finish]);
});

test("blocked agents still request attention without plan details", async () => {
  const { pager } = finished();
  terminals = [{ ...terminals[0], status: "blocked" }];
  await observe(pager);
  assert.deepEqual(pages, ["Claude needs you in gems (t7). Open Herdr to respond."]);
});

test("a blocked helper of an agent at work pages only after five minutes", async () => {
  const { pager } = finished();
  terminals = [{ ...terminals[0], status: "working" }, { address: "t8", parent: "t7", state: "live", status: "blocked", turn: 1 }];
  await observe(pager);
  assert.equal(pages.length, 0);
  pager.episodes["t8:"].updated -= 5 * 60000;
  await observe(pager);
  assert.equal(pages.length, 1);
});

test("failed delivery retries the full notice automatically", async () => {
  const { pager } = finished();
  pageCode = 1;
  await observe(pager);
  pageCode = 0;
  pager.episodes["t7:"].delivery.next = 0;
  assert.equal(retry.ms, 30000);
  await observe(pager, retry.run);
  const notice = [finish, "Plan: 1 commit behind HEAD", step].join("\n");
  assert.deepEqual(pages, [notice, notice]);
});
