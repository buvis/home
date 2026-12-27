// node --test bin/plan-run.test.mjs: the command of the plan runner, in a throwaway checkout with a
// state folder of its own. No test starts a terminal or a model.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { live, openStore, slugOf } from "../lib/plan-runner/store.mjs";

const CLI = new URL("./plan-run.mjs", import.meta.url).pathname;
const temp = (name) => realpathSync(mkdtempSync(join(tmpdir(), name)));
const STATE = { version: 1, status: "running", line: "Step 1 works", paused: null, sessions: 1, judge_calls: 2, active: null, held: ["A new step"], log: [{ step: "1", action: "started", why: "small" }] };

// A checkout with a plan. `saved`: the state of a run there. `env`: more environment.
function checkout({ plan = "1. [ ] One\n", saved = null, env = {} } = {}) {
  const dir = temp("plan-run-"), states = temp("plan-state-");
  spawnSync("git", ["init", "-q", "-b", "feature/x"], { cwd: dir });
  const file = join(dir, "docs/dev/project-management/plans/next-feature-x.md");
  mkdirSync(join(file, ".."), { recursive: true });
  if (plan !== null) writeFileSync(file, plan);
  const store = openStore(dir, join(states, "herdr-plan-runner", slugOf(dir)));
  if (saved) store.save({ ...STATE, root: dir, pid: process.pid, beat: Date.now(), ...saved });
  const run = (...args) => spawnSync(process.execPath, [CLI, ...args], { cwd: dir, encoding: "utf8", env: { ...process.env, XDG_STATE_HOME: states, ...env } });
  return { dir, store, run };
}

test("the panel and the runner name the state folder of a checkout the same way", () => {
  const source = readFileSync(new URL("../mods/tab-notes/runner.js", import.meta.url), "utf8");
  const body = /export const slugOf = (.*);/.exec(source)?.[1];
  assert.ok(body, "the panel has slugOf");
  assert.match(slugOf.toString(), new RegExp(`^${body.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`));
  assert.equal(slugOf("/Users/x/.config/a b"), "-Users-x-config-a-b");
});

test("an unknown command prints the usage, and a checkout without a plan is refused", () => {
  assert.match(checkout().run("go").stderr, /plan-run start/);
  const r = checkout({ plan: null }).run("status");
  assert.equal(r.status, 1);
  assert.match(r.stderr, /no plan at .*next-feature-x\.md/);
});

test("status says what the runner does, what it holds and what it decided", () => {
  assert.equal(checkout().run("status").stdout, "no run yet\n");
  const r = checkout({ saved: {} }).run("status").stdout;
  assert.match(r, /^running: Step 1 works\nsessions: 1, calls to Dredd: 2/);
  assert.match(r, /held: A new step\n- step 1 started: small/);
  assert.equal(JSON.parse(checkout({ saved: {} }).run("status", "--json").stdout).live, true);
  // A usage limit: the route that is locked, with its reset. A lock that is over is not shown.
  const at = new Date(Date.now() + 86400000), locked = { claude: { until: at.getTime(), why: "You've hit your weekly limit" }, "codex gpt-6.3-astra": { until: Date.now() - 1000, why: "over" } };
  const two = (n) => String(n).padStart(2, "0"), day = `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())} ${two(at.getHours())}:${two(at.getMinutes())}`;
  assert.deepEqual(checkout({ saved: { locked } }).run("status").stdout.split("\n").filter((l) => l.startsWith("locked")), [`locked: claude until ${day} (You've hit your weekly limit)`]);
});

test("an order reaches a live runner once, and is refused when none works", () => {
  const c = checkout({ saved: {} });
  assert.equal(c.run("pause").stdout, "pause: sent\n");
  assert.equal(c.store.ordered(), true);
  assert.equal(c.store.take(), "pause");
  assert.equal(c.store.take(), null);
  const r = checkout({ saved: { status: "stopped" } }).run("pause");
  assert.equal(r.status, 1);
  assert.match(r.stderr, /no runner works for this checkout/);
});

test("a second runner does not start in the same checkout", () => {
  const r = checkout({ saved: { terminal: "t9" } }).run("start");
  assert.equal(r.status, 1);
  assert.match(r.stderr, /a runner works here already \(t9\)/);
});

// The runner has no way to Herdr from its sandbox: what "start" puts around it opens the shell.
test("however the runner ends, a shell takes its place when its tab is the last one of the space", () => {
  const home = temp("plan-home-"), bin = join(home, "bin"), words = join(home, "words"), list = join(home, "list"), sent = join(home, "sent");
  const program = (name, text) => writeFileSync(join(bin, name), `#!/bin/sh\n${text}\n`, { mode: 0o755 });
  mkdirSync(bin);
  program("hc", `printf '%s\\0' "$@" > '${sent}'\necho '{"address":"t7"}'`);
  program("herdr-app", `if [ "$1" = ls ]; then cat '${list}'; elif [ "$2" = tab.new ]; then echo "$@" > '${words}'; fi`);
  program("run-agent", "exit 7"); // the runner, which ends
  const env = { HOME: home, PATH: `${bin}:${process.env.PATH}`, HC_TERMINAL_ID: "t7" }, c = checkout({ env });
  assert.equal(c.run("start", "--space", "s2").stdout, "t7\n");
  const argv = readFileSync(sent, "utf8").split("\0").slice(0, -1), [shell, ...rest] = argv.slice(argv.indexOf("--") + 1);
  const opened = (...tabs) => {
    writeFileSync(words, "");
    writeFileSync(list, JSON.stringify({ spaces: [{ id: "s1", tabs: [["t1"]] }, { id: "s2", tabs }].map((s) => ({ ...s, tabs: s.tabs.map((x) => ({ terminals: x.map((terminal) => ({ terminal })) })) })) }));
    const r = spawnSync(shell, rest, { cwd: c.dir, encoding: "utf8", env: { ...process.env, ...env } });
    assert.equal(r.status, 7, `the exit code of the runner stays: ${r.stderr}`);
    return readFileSync(words, "utf8").trim();
  };
  assert.equal(opened(["t7"]), `do tab.new --space s2 --folder ${c.dir} --focus false`);
  assert.equal(opened(["t7"], ["t8"]), "", "another tab keeps the space");
  assert.equal(opened(["t7", "t8"]), "", "a second terminal keeps the tab");
  assert.equal(opened(["t8"]), "", "the person closed the tab of the runner");
});

test("outside the agent sandbox the runner itself refuses to work", () => {
  // A home folder that this process can write: the sign of a shell outside the sandbox.
  const r = checkout({ env: { HOME: temp("plan-home-") } }).run("run");
  assert.equal(r.status, 1);
  assert.match(r.stderr, /in the agent sandbox only/);
});

test("a run counts as live only while its process is there and it wrote lately", () => {
  const now = Date.now(), here = { status: "waiting", pid: 1, beat: now }, gone = () => { throw Object.assign(new Error(), { code: "ESRCH" }); };
  assert.equal(live(here, now, () => true), true);
  assert.equal(live(here, now, gone), false);
  assert.equal(live({ ...here, status: "finished" }, now, () => true), false);
  assert.equal(live({ ...here, beat: now - 3600000 }, now, () => true), false);
  assert.equal(live(null), false);
});
