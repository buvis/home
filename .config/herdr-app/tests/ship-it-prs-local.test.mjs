// Local edits to ship-it-prs (a gallery mod), kept through merges by sysup.
// Run: node --test tests/ship-it-prs-local.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { installHost } from "./harness.mjs";

let settings, execs;
globalThis.__herdr = new Proxy({}, {
  get: (_t, name) => (...args) => {
    if (name === "exec") {
      execs.push(args);
      const stdout = args[1].includes("--git-common-dir") ? "/code/repo/.git" : args[0] === "sh" ? "/home/u" : "";
      return Promise.resolve({ code: 0, stdout, stderr: "" });
    }
    if (name === "readTextFile") return Promise.resolve(settings);
    if (name === "appHome") return "/app";
    if (name === "home") return "/home/u";
  },
});
installHost();
const { addWorktree } = await import("../mods/ship-it-prs/prs.js");
const worktreeAdd = () => execs.map(([, args]) => args).find((args) => args[0] === "worktree" && args[1] === "add");

test("pr_worktree_uses_configured_directory", async () => {
  execs = [];
  settings = JSON.stringify({ worktrees: { directory: "/wt" } });
  const path = await addWorktree("/code/repo", null, { number: 7, headRefName: "feature/x" });
  assert.equal(path, "/wt/repo/feature-x");
  assert.ok(worktreeAdd().includes("/wt/repo/feature-x"), `git worktree add got ${worktreeAdd()}`);
});

test("pr_worktree_falls_back_to_the_herdr_directory_and_expands_the_home", async () => {
  execs = [];
  settings = null;
  assert.equal(await addWorktree("/code/repo", null, { number: 7, headRefName: "feature/x" }), "/home/u/.herdr/worktrees/repo/feature-x");
  settings = JSON.stringify({ worktrees: { directory: "~/trees/" } });
  assert.equal(await addWorktree("/code/repo", null, { number: 7, headRefName: "fix" }), "/home/u/trees/repo/fix");
});
