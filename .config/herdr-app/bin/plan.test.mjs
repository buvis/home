// node --test bin/plan.test.mjs: the plan command, run for real in a throwaway git checkout.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { constants, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { route } from "./sandbox.mjs";
import { openStore, slugOf } from "../lib/plan-runner/store.mjs";

const CLI = new URL("./plan.mjs", import.meta.url).pathname;
const today = new Date().toISOString().slice(0, 10);

// `env`: more environment for each run of the command.
function checkout(plan, env = {}) {
  const dir = mkdtempSync(join(tmpdir(), "plan-cli-"));
  spawnSync("git", ["init", "-q", "-b", "feature/x"], { cwd: dir });
  const file = join(dir, "docs/dev/project-management/plans/next-feature-x.md");
  if (plan !== null) {
    mkdirSync(join(file, ".."), { recursive: true });
    writeFileSync(file, plan);
  }
  // The node of this test, by its path: a shim on the PATH can need the real home folder.
  const run = (...args) => spawnSync(process.execPath, [CLI, ...args], { cwd: dir, encoding: "utf8", env: { ...process.env, ...env } });
  return { run, dir, read: () => readFileSync(file, "utf8") };
}

// A home folder that this process can write, so the command sees a shell outside the agent
// sandbox. `launcher`: with a stand-in for run-agent that notes each start in `started`.
function home(launcher) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "plan-home-"))), started = join(dir, "started");
  if (launcher) {
    mkdirSync(join(dir, "bin"));
    writeFileSync(join(dir, "bin/run-agent"), `#!/bin/sh\nprintf '%s\\n' "$PWD" >> '${started}'\nexec "$@"\n`, { mode: 0o755 });
  }
  return { dir, starts: () => (existsSync(started) ? readFileSync(started, "utf8").split("\n").filter(Boolean) : []) };
}

const PLAN = "1. [x] One\n>>> 2. [ ] Two\n   detail of two\n3. [ ] Three\n";

test("even after Stop a saved parallel group owns writes but leaves the plan readable", () => {
  const state = home(false).dir, c = checkout(PLAN, { XDG_STATE_HOME: state });
  const root = realpathSync(c.dir);
  openStore(root, join(state, "herdr-plan-runner", slugOf(root))).save({ status: "stopped", batch: { name: "panels" } });
  assert.equal(c.run("check").status, 0);
  assert.match(c.run("done").stderr, /parallel group panels/);
  assert.equal(c.read(), PLAN);
});

test("show prints the current step with its details and the plan file", () => {
  const r = checkout(PLAN).run("show");
  assert.equal(r.status, 0);
  assert.match(r.stdout, /^Two\n\ndetail of two\nfile: .*next-feature-x\.md\n$/);
});

test("done ticks the current step and moves >>> to the next open one", () => {
  const c = checkout(PLAN);
  const r = c.run("done");
  assert.equal(r.status, 0);
  assert.equal(c.read(), "1. [x] One\n2. [x] Two\n   detail of two\n>>> 3. [ ] Three\n");
  assert.equal(r.stdout, "3. Three\n");
});

test("done N ticks a step without a box with DONE and the date", () => {
  const c = checkout("1. One\n2. Two\n");
  assert.equal(c.run("done", "1").status, 0);
  assert.equal(c.read(), `1. One DONE ${today}.\n>>> 2. Two\n`);
});

test("point moves the pointer to a step, and nowhere else", () => {
  const c = checkout(PLAN);
  c.run("point", "3");
  assert.equal(c.read(), "1. [x] One\n2. [ ] Two\n   detail of two\n>>> 3. [ ] Three\n");
});

test("add writes the next step with the next number", () => {
  const c = checkout(PLAN);
  c.run("add", "Four");
  assert.match(c.read(), /\n4\. \[ \] Four\n?$/);
});

test("check reports a pointer behind the marker and fix moves it", () => {
  const c = checkout("1. [ ] One\n2. >>> [ ] Two\n");
  const r = c.run("check");
  assert.equal(r.status, 1);
  assert.match(r.stdout, /line 2: write ">>> 2\. text"/);
  assert.equal(c.run("fix").status, 0);
  assert.equal(c.read(), "1. [ ] One\n>>> 2. [ ] Two\n");
  assert.equal(c.run("check").status, 0);
});

test("a missing plan is an error: the command never creates one", () => {
  const r = checkout(null).run("show");
  assert.equal(r.status, 1);
  assert.match(r.stderr, /no plan at .*do not create one unasked/);
});

test("an unknown step or command fails", () => {
  const c = checkout(PLAN);
  assert.match(c.run("done", "9").stderr, /no step 9/);
  assert.equal(c.run("nope").status, 1);
});

// The person, 2026-12-25: each step that waits names what it waits for and a command that checks it.
test("wait writes who a step waits for with its check, and wait --end removes both", () => {
  const c = checkout(PLAN);
  const r = c.run("wait", "3", "the review of Two", "--check", "test -f review.md");
  assert.equal(r.status, 0, r.stderr);
  assert.equal(c.read(), "1. [x] One\n>>> 2. [ ] Two\n   detail of two\n3. [ ] Three (waiting for the review of Two)\n   Wait check: `test -f review.md`\n");
  assert.equal(c.run("check").status, 0, "a wait with its check is a sound plan");
  assert.equal(c.run("wait", "3", "the user", "--ask", "Open the page; the token must not show.").status, 0);
  assert.match(c.read(), /3\. \[ \] Three \(waiting for the user\)\n   Wait check: ask: Open the page; the token must not show\.\n$/, "a second wait replaces the first");
  assert.equal(c.run("check").status, 0, "a check that a person makes is a sound plan");
  assert.equal(c.run("wait", "3", "--end").status, 0);
  assert.equal(c.read(), PLAN);
  // A wait needs its two parts, and a finished step cannot wait.
  for (const args of [["wait", "3", "the user"], ["wait", "3", "the user", "--check", " "], ["wait", "3", " ", "--check", "true"], ["wait"], ["wait", "3", "--end", "x"]]) {
    const bad = c.run(...args);
    assert.equal(bad.status, 1, args.join(" "));
    assert.match(bad.stderr, /plan wait N "who or what" --check "command"/);
  }
  assert.match(c.run("wait", "1", "the user", "--check", "true").stderr, /a finished step cannot wait/);
  // Words that hold DONE with a date would tick the step: the plan stays as it is.
  assert.match(c.run("wait", "3", "the build DONE 2026-12-25", "--check", "true").stderr, /these words would finish the step/);
  assert.match(c.run("wait", "2", "--end").stderr, /nothing changed/);
  // Words that would not be read back as the wait, a check that would never run, a mistyped option.
  assert.match(c.run("wait", "3", "the user)", "--check", "true").stderr, /would not be read as a wait: close each "\(" with a "\)"/);
  assert.match(c.run("wait", "3", "the user", "--check", "test -f a\tb").stderr, /the check holds a character that is not printable ASCII, so it would never run\. Write one short command in printable ASCII characters/);
  assert.match(c.run("wait", "3", "the user", "--check", `test -f caf${String.fromCharCode(0xe9)}`).stderr, /the check holds a character that is not printable ASCII, so it would never run/);
  assert.match(c.run("wait", "3", "the user", "--check", `test -f ${"a".repeat(300)}`).stderr, /the check is longer than 300 characters, so it would never run/);
  assert.match(c.run("wait", "3", "the user", "--chek", "true").stderr, /plan wait N "who or what" --check "command"/);
  assert.equal(c.read(), PLAN);
  // A name with a pair of parentheses is one wait.
  assert.equal(c.run("wait", "3", "B (the second one)", "--check", "true").status, 0);
  assert.match(c.read(), /3\. \[ \] Three \(waiting for B \(the second one\)\)\n   Wait check: `true`\n$/);
});

// The person, 2026-12-27: a manual check gives instructions to the person, as a command goes to the shell.
test("a check that a person makes needs instructions, and waits prints them and runs nothing", () => {
  const user = home(true), c = checkout(PLAN, { HOME: user.dir });
  for (const args of [["--check", "false"], ["--check", "ask:"]]) {
    const bad = c.run("wait", "3", "the user", ...args);
    assert.deepEqual([bad.status, c.read()], [1, PLAN], args.join(" "));
    assert.match(bad.stderr, /gives the person no instructions\. .* --ask "instructions"/);
  }
  assert.equal(c.run("wait", "3", "the user", "--ask", "Zavolej Jiřímu; touch ran.txt").status, 0);
  assert.match(c.run("waits").stdout, /^3\. Three\n  waits for: the user\n  check: ask: Zavolej Jiřímu; touch ran\.txt\n  result: ends by hand \(no command can see it: look for the result yourself; if you find none, the wait stays and your report names it\)\n$/);
  assert.equal(user.starts().length, 0, "no shell reads the instructions");
  // A plan from before has a check with no instructions: the agent that revises the plan writes them.
  assert.match(checkout("1. [ ] One (waiting for the user)\n   Wait check: false\n", { HOME: user.dir }).run("waits").stdout, /The plan has no instructions for the person, so write them: plan wait L1 "<who or what>" --ask "<instructions>"\)\n$/);
});

test("check fails for a step that waits without a check, with the line to write", () => {
  const r = checkout("1. [ ] One (waiting for the user)\n2. [ ] Two\n").run("check");
  assert.equal(r.status, 1);
  assert.match(r.stdout, /^line 1: a step that waits needs the line "Wait check: <command>" in its details/);
});

// Review 2026-12-25: `waits` ran each check with the rights of its caller. An agent in the sandbox
// writes the plan, and a shell outside the sandbox ran its commands with no person who read them.
test("waits from a shell outside the agent sandbox runs each check through the sandbox launcher, in the checkout, and says which wait is over", () => {
  const plan = "1. [ ] One (waiting for the build)\n   Wait check: `test -f built.txt`\n2. [ ] Two (waiting for the user)\n   Wait check: false\n3. [ ] Three (waiting for a tool)\n   Wait check: `no-such-program-of-the-plan`\n4. [ ] Four (waiting for nobody yet)\n5. [x] Five (waiting for the past)\n";
  const user = home(true), c = checkout(plan, { HOME: user.dir, PLAN_TEST_TOKEN: "secret" });
  const before = c.run("waits");
  assert.equal(before.status, 0, before.stderr);
  assert.equal(before.stderr, `plan: this shell is outside the agent sandbox: each check runs through ${join(user.dir, "bin/run-agent")}\n`);
  assert.equal(before.stdout.split("\n").filter((l) => l.startsWith("  result: ")).length, 4, "a finished step is not listed");
  assert.match(before.stdout, /^1\. One\n  waits for: the build\n  check: test -f built\.txt\n  result: still waiting \(exit 1\)\n/);
  assert.match(before.stdout, /\n2\. Two\n  waits for: the user\n  check: false\n  result: ends by hand \(no command can see it: look for the result yourself[^\n]*\)\n/);
  // 2026-12-25: no agent asks the person to report that something finished, so `waits` does not say it.
  assert.doesNotMatch(before.stdout.split("\n").find((l) => l.startsWith("  result: ends by hand")), /\bask (?:the|if|them)\b/);
  assert.match(before.stdout, /\n3\. Three\n  waits for: a tool\n  check: no-such-program-of-the-plan\n  result: still waiting \(exit 127: /);
  assert.match(before.stdout, /\n4\. Four\n  waits for: nobody yet\n  check: none\n  result: no check \(write one: plan wait L7 /);
  // One start of the launcher for each check that runs, where no repo is.
  assert.equal(user.starts().length, 2);
  for (const folder of user.starts()) assert.match(folder, /^(?:\/private)?\/var\/empty$/);
  c.run("wait", "4", "--end"); // the file changes: the checks read no file of the plan
  writeFileSync(join(c.dir, "built.txt"), "");
  assert.match(c.run("waits").stdout, /^1\. One\n  waits for: the build\n  check: test -f built\.txt\n  result: the wait is over\n/);
  assert.equal(c.read(), plan.replace(" (waiting for nobody yet)", ""), "waits changes nothing in the plan");
  const none = checkout(PLAN, { HOME: user.dir }).run("waits");
  assert.deepEqual([none.stdout, none.stderr], ["no step waits\n", ""]);
  // No variable of the caller that is not on the list reaches a check.
  const clean = checkout('1. [ ] One (waiting for a)\n   Wait check: `test -z "$PLAN_TEST_TOKEN" && test -n "$HOME"`\n', { HOME: user.dir, PLAN_TEST_TOKEN: "secret" }).run("waits");
  assert.match(clean.stdout, /\n  result: the wait is over\n$/, clean.stdout);
});

test("waits runs no check from a shell outside the agent sandbox when the launcher is not there, and never a check that a person cannot read", () => {
  const plan = `1. [ ] One (waiting for a)\n   Wait check: \`touch ran.txt\`\n2. [ ] Two (waiting for b)\n   Wait check: \`touch ran.txt; : ${"x".repeat(300)}\`\n`;
  const bare = home(false), c = checkout(plan, { HOME: bare.dir });
  const r = c.run("waits");
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, new RegExp(`^1\\. One\\n  waits for: a\\n  check: touch ran\\.txt\\n  result: not run \\(this shell is outside the agent sandbox, and the sandbox launcher ${join(bare.dir, "bin/run-agent")} is not here: read the command, and run it yourself only if you would run it as your own command\\)\\n`));
  assert.match(r.stdout, /\n2\. Two\n  waits for: b\n  check: touch ran\.txt; : x{283} \.\.\.\n  result: not run \(the check is longer than 300 characters\)\n$/);
  // With the launcher the short check runs, and the long one still does not.
  const user = home(true), again = checkout(plan, { HOME: user.dir }), seen = again.run("waits");
  assert.match(seen.stdout, /^1\. One\n  waits for: a\n  check: touch ran\.txt\n  result: the wait is over\n2\. Two\n[^]*  result: not run \(the check is longer than 300 characters\)\n$/);
  assert.deepEqual([existsSync(join(c.dir, "ran.txt")), existsSync(join(again.dir, "ran.txt")), user.starts().length], [false, true, 1]);
});

// Review 2026-12-25, second pass: from a shell with a terminal, each check kept it as its
// controlling terminal, so `/dev/tty` was the terminal of the person for a check.
test("waits in a terminal gives no check that terminal as its controlling terminal: each check runs in a session of its own", { skip: process.platform !== "darwin" && "script of macOS makes the terminal of this test" }, () => {
  const plan = "1. [ ] One (waiting for a)\n   Wait check: `true`\n2. [ ] Two (waiting for b)\n   Wait check: `: </dev/tty`\n";
  const user = home(true), c = checkout(plan);
  // The command in a terminal of its own, which script makes: no real terminal is used.
  // script reads no key: its input is the null device (it refuses the socket that node gives).
  const r = spawnSync("/usr/bin/script", ["-q", "/dev/null", process.execPath, CLI, "waits"], { cwd: c.dir, encoding: "utf8", env: { ...process.env, HOME: user.dir }, stdio: ["ignore", "pipe", "pipe"] });
  const out = r.stdout.replaceAll("\r", "");
  assert.match(out, /(?:^|\n)1\. One\n  waits for: a\n  check: true\n  result: the wait is over\n/, out);
  assert.match(out, /\n2\. Two\n  waits for: b\n  check: : <\/dev\/tty\n  result: still waiting \(exit \d+: [^\n]*\/dev\/tty[^\n]*\)\n/, out);
  assert.equal(user.starts().length, 2, "both checks ran, through the launcher");
});

// Review 2026-12-25, second pass: the words of the plan, and what a check wrote, went to the
// terminal as they were. An escape sequence there moves the cursor or hides text.
test("waits shows each hidden character as its code: no escape sequence of a plan or of a check reaches the terminal", () => {
  const esc = String.fromCharCode(0x1b);
  const plan = `1. [ ] One${esc}[2J (waiting for the${esc}[1A build)\n   Wait check: \`echo "${esc}[2J"\`\n2. [ ] Two (waiting for b)\n   Wait check: \`printf '\\033[2Jgone' >&2; exit 3\`\n`;
  const user = home(true), r = checkout(plan, { HOME: user.dir }).run("waits");
  assert.equal(r.stdout, [
    "1. One<U+001B>[2J", "  waits for: the<U+001B>[1A build", '  check: echo "<U+001B>[2J"', "  result: not run (the check holds a character that is not printable ASCII)",
    "2. Two", "  waits for: b", "  check: printf '\\033[2Jgone' >&2; exit 3", "  result: still waiting (exit 3: <U+001B>[2Jgone)", ""].join("\n"));
  assert.equal((r.stdout + r.stderr).includes(esc), false);
});

test("a process is in the agent sandbox only when its home folder and the folder of the launcher both refuse a write with EPERM", () => {
  // access() of node, with the answer for each path and mode: w (write) or x (run).
  const answers = (codes) => (path, mode) => {
    const code = codes[`${path} ${mode === constants.X_OK ? "x" : "w"}`];
    if (code) throw Object.assign(new Error(code), { code });
  };
  const ask = (codes) => route({ home: "/h", access: answers(codes) }), through = { through: "/h/bin/run-agent" };
  assert.deepEqual(ask({ "/h w": "EPERM", "/h/bin w": "EPERM" }), { direct: true });
  assert.deepEqual(ask({}), through, "a home that can be written: outside the sandbox");
  // One sign alone is no proof, and neither is another refusal.
  assert.deepEqual(ask({ "/h/bin w": "EPERM" }), through);
  assert.deepEqual(ask({ "/h w": "EPERM" }), through);
  assert.deepEqual(ask({ "/h w": "EACCES", "/h/bin w": "EACCES" }), through);
  assert.deepEqual(ask({ "/h w": "EPERM", "/h/bin w": "ENOENT" }), through);
  // Outside the sandbox with no launcher to run: no way, and the words say why.
  for (const code of ["ENOENT", "EACCES"]) {
    assert.deepEqual(ask({ "/h/bin/run-agent x": code }), { why: "this shell is outside the agent sandbox, and the sandbox launcher /h/bin/run-agent is not here" });
  }
  assert.deepEqual(route({ home: "/h", launcher: "/opt/run", access: answers({ "/h w": "EPERM", "/opt w": "EPERM" }) }), { direct: true });
  // The real file system: a home that this process can write.
  const user = home(true), bare = home(false);
  assert.deepEqual(route({ home: user.dir }), { through: join(user.dir, "bin/run-agent") });
  assert.match(route({ home: bare.dir }).why, /is not here$/);
});
