// node --test bin/plan.test.mjs: the plan command, run for real in a throwaway git checkout.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const CLI = new URL("./plan.mjs", import.meta.url).pathname;
const today = new Date().toISOString().slice(0, 10);

function checkout(plan) {
  const dir = mkdtempSync(join(tmpdir(), "plan-cli-"));
  spawnSync("git", ["init", "-q", "-b", "feature/x"], { cwd: dir });
  const file = join(dir, "docs/dev/project-management/plans/next-feature-x.md");
  if (plan !== null) {
    mkdirSync(join(file, ".."), { recursive: true });
    writeFileSync(file, plan);
  }
  const run = (...args) => spawnSync("node", [CLI, ...args], { cwd: dir, encoding: "utf8" });
  return { run, read: () => readFileSync(file, "utf8") };
}

const PLAN = "1. [x] One\n>>> 2. [ ] Two\n   detail of two\n3. [ ] Three\n";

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
