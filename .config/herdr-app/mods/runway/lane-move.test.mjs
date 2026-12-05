import assert from "node:assert/strict";
import {test} from "node:test";
import {spawnSync} from "node:child_process";
import {existsSync, mkdtempSync, readFileSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {inspectMove, moveLane, planMove} from "./lane.js";

// Real git: the move must hold on the real stash and reset, not on a fake.
const io = {git: async (args, cwd) => {
  const r = spawnSync("git", ["-C", cwd, ...args], {encoding: "utf8"});
  return {code: r.status, stdout: r.stdout, stderr: r.stderr};
}};
const git = (cwd, ...args) => {
  const r = spawnSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@t", ...args], {encoding: "utf8"});
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
};

function repo() {
  const dir = mkdtempSync(join(tmpdir(), "runway-move-"));
  git(dir, "init", "--bare", "-b", "master", "remote.git");
  git(dir, "clone", "remote.git", "main");
  const main = join(dir, "main");
  writeFileSync(join(main, "a.txt"), "one\n");
  git(main, "add", ".");
  git(main, "commit", "-m", "pushed");
  git(main, "push", "-u", "origin", "master");
  return {dir, main, repo: {name: "app", main, branches: ["master"], worktrees: [{path: main}]}};
}

test("unpushed commits and uncommitted changes move to the new worktree; pushed history stays", async () => {
  const {dir, main, repo: r} = repo();
  const pushed = git(main, "rev-parse", "HEAD");
  writeFileSync(join(main, "a.txt"), "two\n");
  git(main, "commit", "-am", "local only");
  writeFileSync(join(main, "a.txt"), "three\n");
  writeFileSync(join(main, "new.txt"), "fresh\n");
  const seen = await inspectMove(main, io);
  assert.deepEqual([seen.commits.length, seen.changes.length], [1, 2], "the confirm step lists one commit and two files");
  const plan = planMove(r, "feature/moved", join(dir, "wt"));
  const {path} = await moveLane(plan, seen, io);
  assert.equal(git(main, "rev-parse", "HEAD"), pushed, "master is back at what was pushed");
  assert.equal(git(main, "status", "--porcelain"), "", "the main checkout is clean");
  assert.equal(git(main, "stash", "list"), "", "nothing is left in the stash");
  assert.match(git(path, "log", "--oneline", "-1"), /local only/, "the branch holds the unpushed commit");
  assert.equal(readFileSync(join(path, "a.txt"), "utf8"), "three\n", "the edit moved");
  assert.ok(existsSync(join(path, "new.txt")), "the new file moved");
  assert.equal(git(join(dir, "remote.git"), "rev-parse", "master"), pushed, "the remote is untouched");
});

test("a move refuses when the checkout changed after the person looked, and nothing moves", async () => {
  const {dir, main, repo: r} = repo();
  writeFileSync(join(main, "a.txt"), "edited\n");
  const seen = await inspectMove(main, io);
  writeFileSync(join(main, "late.txt"), "late\n");
  await assert.rejects(moveLane(planMove(r, "feature/x", join(dir, "wt")), seen, io), /changed since you looked/);
  assert.ok(!existsSync(join(dir, "wt")), "no worktree was made");
  assert.equal(readFileSync(join(main, "a.txt"), "utf8"), "edited\n");
});

test("with nothing unpushed or uncommitted there is nothing to move", async () => {
  const {dir, main, repo: r} = repo();
  const seen = await inspectMove(main, io);
  await assert.rejects(moveLane(planMove(r, "feature/x", join(dir, "wt")), seen, io), /Nothing to move/);
});
