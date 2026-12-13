// Run: node --test mods/pager/step.test.mjs
// The pager's plan reminder, against a real git in a scratch repo. No message is sent.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, test } from "node:test";

// The scratch repo's own config only: no signing and no hooks of the person.
Object.assign(process.env, { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null",
  GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" });

let sends, sendCode, options, stored, pages, warnings;
globalThis.pagerTest = {
  // hc and the sender of pages are recorded, never run; everything else is real.
  exec: async (cmd, args, { cwd } = {}) => {
    if (cmd === "hc") { sends.push(args); return { code: sendCode, stdout: "", stderr: "" }; }
    if (cmd === "python3") { pages.push(args.at(-1)); return { code: 0, stdout: "{}", stderr: "" }; }
    const r = spawnSync(cmd, args, { cwd, encoding: "utf8" });
    if (r.error) throw r.error;
    return { code: r.status, stdout: r.stdout, stderr: r.stderr };
  },
  readTextFile: async (path) => { try { return readFileSync(path, "utf8"); } catch { return null; } },
  layoutOptions: () => options,
  notify: (alert) => { warnings.push(alert); },
};
globalThis.localStorage = { getItem: (key) => stored[key] ?? null, setItem: (key, value) => { stored[key] = value; } };
const modules = {
  "gpui-kit": "export class View {} export const div = null;",
  herdr: `const t = globalThis.pagerTest;
    export const exec = (...a) => t.exec(...a), readTextFile = (...a) => t.readTextFile(...a), layoutOptions = () => t.layoutOptions(), notify = (a) => t.notify(a);
    export const agents = () => [], terminals = () => [], panes = () => [], theme = () => ({}), appHome = () => "/nowhere";`,
};
const hooks = registerHooks({
  resolve: (name, context, next) => (Object.hasOwn(modules, name)
    ? { url: `data:text/javascript,${encodeURIComponent(modules[name])}`, shortCircuit: true } : next(name, context)),
});
const { default: Pager } = await import("./main.js");
hooks.deregister();

beforeEach(() => { sends = []; sendCode = 0; options = {}; stored = {}; pages = []; warnings = []; });

// A repo whose plan is one commit behind HEAD, and the terminal of an agent that finished there.
function finished({ stale = true, text = "1. a DONE 2026-12-11.\n>>> 2. Drain the backlog\n" } = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "pager-test-")));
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
  pager.init();
  return { pager, terminal: { address: "t7", cwd: root }, plan, root, git };
}

test("an agent that finished over a stale plan is asked to update it, and the page waits for its next finish", async () => {
  const { pager, terminal, plan } = finished();
  assert.equal(await pager.step(terminal), true);
  assert.equal(sends.length, 1);
  assert.deepEqual(sends[0].slice(0, 2), ["send", "t7"]);
  assert.ok(sends[0][2].includes(plan), "the request names the plan file");
});

test("the agent is asked once per HEAD: its next finish pages with the current step", async () => {
  const { pager, terminal, root, git } = finished();
  await pager.step(terminal);
  assert.equal(await pager.step(terminal), "2. Drain the backlog");
  assert.equal(sends.length, 1, "an agent that answered 'still correct' is not asked again");

  const again = new Pager();
  again.init();
  assert.equal(await again.step(terminal), "2. Drain the backlog", "the record survives a restart of the app");
  assert.equal(sends.length, 1);

  writeFileSync(join(root, "code.txt"), "2\n");
  git("commit", "-q", "-am", "more work");
  assert.equal(await pager.step(terminal), true, "new commits make the plan stale again");
  assert.equal(sends.length, 2);
});

test("a plan that is current pages with its step, and nobody is asked", async () => {
  const { pager, terminal } = finished({ stale: false });
  assert.equal(await pager.step(terminal), "2. Drain the backlog");
  assert.deepEqual(sends, []);
});

test("an agent that finished with plan edits that no commit holds is asked to commit, once per HEAD", async () => {
  const { pager, terminal, plan } = finished({ stale: false });
  writeFileSync(plan, "1. a DONE 2026-12-11.\n2. b DONE 2026-12-13.\n>>> 3. c\n");
  assert.equal(await pager.step(terminal), true);
  assert.equal(sends.length, 1);
  assert.ok(sends[0][2].includes("no commit holds") && sends[0][2].includes(plan));
  assert.equal(await pager.step(terminal), "3. c", "the next finish pages, as for any reminder");
  assert.equal(sends.length, 1);
});

test("with plan reminders switched off in the layout, nobody is asked", async () => {
  const { pager, terminal } = finished();
  options = { plan_reminders: false };
  assert.equal(await pager.step(terminal), "2. Drain the backlog");
  assert.deepEqual(sends, []);
});

test("a request that cannot be delivered does not hold back the page, and it is reported", async () => {
  const { pager, terminal } = finished();
  sendCode = 9; // hc: the agent is blocked
  assert.equal(await pager.step(terminal), "2. Drain the backlog");
  assert.deepEqual(warnings.map((w) => [w.title, w.level]), [["Plan reminder not sent", "warning"]]);
});

// Review 2026-12-11: each reminder can make the agent commit something else, which made the plan
// stale again: asked without end, and never paged.
test("an agent that answers each reminder with other commits is asked twice, then its finishes page; a changed plan starts the count again", async () => {
  const { pager, terminal, plan, root, git } = finished();
  const work = (n) => { writeFileSync(join(root, "code.txt"), `${n}\n`); git("commit", "-q", "-am", `work ${n}`); };
  assert.equal(await pager.step(terminal), true);
  work(2);
  assert.equal(await pager.step(terminal), true);
  work(3);
  assert.equal(await pager.step(terminal), "2. Drain the backlog");
  assert.equal(sends.length, 2);

  writeFileSync(plan, "1. a DONE 2026-12-11.\n2. Drain the backlog DONE 2026-12-12.\n>>> 3. Ship\n");
  git("commit", "-q", "-am", "plan");
  assert.equal(await pager.step(terminal), "3. Ship");
  work(4);
  assert.equal(await pager.step(terminal), true, "the plan changed, so the agent is asked again");
  assert.equal(sends.length, 3);
});

// The person, 2026-12-13: agents must write `>>> 2. text`. Two plans of that week had `2. >>> text`,
// and nobody told their agents.
test("an agent that finished over a plan that breaks the format is told the line and what to write, with no commit after the plan", async () => {
  const { pager, terminal, plan, git } = finished({ stale: false, text: "1. a DONE 2026-12-11.\n2. >>> Drain the backlog\n" });
  assert.equal(await pager.step(terminal), true);
  assert.equal(sends.length, 1);
  assert.ok(sends[0][2].includes('line 2: write ">>> 2. text", not "2. >>> text"'), sends[0][2]);
  assert.ok(!sends[0][2].includes("older than HEAD"), "the plan is not old");

  writeFileSync(plan, "1. a DONE 2026-12-11.\n>>> 2. Drain the backlog\n");
  git("commit", "-q", "-am", "plan");
  assert.equal(await pager.step(terminal), "2. Drain the backlog", "the fixed plan pages");
  assert.equal(sends.length, 1);
});

test("an agent that leaves the format broken is asked twice, then its finishes page: a commit of the plan alone does not start the count again", async () => {
  const { pager, terminal, plan, git } = finished({ stale: false, text: "1. >>> a\n2. b\n" });
  const rewrite = (text) => { writeFileSync(plan, text); git("commit", "-q", "-am", "plan"); };
  assert.equal(await pager.step(terminal), true);
  assert.equal(await pager.step(terminal), "1. >>> a", "the same HEAD is not asked about twice");
  rewrite("1. a\n2. >>> b\n");
  assert.equal(await pager.step(terminal), true);
  rewrite("- [ ] >>> a\n- [ ] b\n");
  assert.equal(await pager.step(terminal), "1. >>> a");
  assert.equal(sends.length, 2);

  rewrite(">>> 1. a\n2. b\n");
  assert.equal(await pager.step(terminal), "1. a");
  rewrite("1. a\n2. >>> b\n");
  assert.equal(await pager.step(terminal), true, "a sound plan started the count again");
  assert.equal(sends.length, 3);
});

// Review 2026-12-11: the reminded finish was marked as paged. An agent that started no new turn
// (a usage limit, a hang) left the person without any page.
test("a reminded finish is not marked as paged: it pages after the wait if the agent starts no new turn", async () => {
  const { pager, terminal } = finished();
  const jobs = [], cx = { spawn: (task) => { jobs.push(task(cx)); }, notify() {} };
  const delivery = { attempts: 0, sent: false, next: 0 };
  pager.deliver("t7:1", delivery, "Claude finished", cx, false, terminal);
  await Promise.all(jobs);
  assert.deepEqual([sends.length, pages.length, delivery.sent, delivery.attempts], [1, 0, false, 0]);
  assert.ok(delivery.next > Date.now() + 60000, "the page waits minutes, not the 30 seconds of a retry");
  pager.deliver("t7:1", delivery, "Claude finished", cx, false, terminal);
  assert.equal(jobs.length, 1, "nothing is sent during the wait");

  delivery.next = 0; // the wait is over, and the agent is still done
  pager.deliver("t7:1", delivery, "Claude finished", cx, false, terminal);
  await Promise.all(jobs);
  assert.deepEqual(pages, ["Claude finished\nCurrent step: 2. Drain the backlog"]);
  assert.deepEqual([sends.length, delivery.sent], [1, true]);
});

test("a folder without a plan adds nothing to the page", async () => {
  const pager = new Pager();
  pager.init();
  assert.equal(await pager.step({ address: "t7", cwd: realpathSync(mkdtempSync(join(tmpdir(), "pager-test-"))) }), null);
  assert.deepEqual(sends, []);
});
