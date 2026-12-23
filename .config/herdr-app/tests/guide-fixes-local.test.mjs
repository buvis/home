// Local fixes to gallery mods (2026-12-23), kept through merges by sysup.
// Run: node --test tests/guide-fixes-local.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { test } from "node:test";

const mods = new URL("../mods/", import.meta.url);
const source = (file) => readFileSync(new URL(file, mods), "utf8");
const host = (globalThis.__fixes = { flags: "0", runs: [], settings: null });
const stubs = {
  "gpui-kit": "export class View {} export const div = null, svg = null;",
  "gpui-base": "export const h_flex = null, v_flex = null;",
  herdr: `const h = globalThis.__fixes;
    export const exec = async (cmd, args) => {
      if (cmd === "osascript") return { code: 0, stdout: h.flags };
      if (args.includes("--git-common-dir")) return { code: 0, stdout: "/repo/.git" };
      return { code: 0, stdout: "" }; };
    export const run = (...a) => h.runs.push(a);
    export const agents = () => [{ address: "t1", status: "blocked", seq: 1 }];
    export const readTextFile = async () => h.settings;
    export const appHome = () => "/app", nextCommand = () => new Promise(() => {});
    export const props = () => ({}), closeOverlay = () => {}, theme = null, fonts = () => [], settings = () => ({});
    export const spaces = () => [], panes = () => [], home = () => "/home/u";
    export const focused = null, layout = null, shared = null, setShared = null, notify = null, knownAgents = null, hc = null, window = null;`,
};
registerHooks({
  resolve(name, context, next) {
    return Object.hasOwn(stubs, name) ? { url: `data:text/javascript,${encodeURIComponent(stubs[name])}`, shortCircuit: true } : next(name, context);
  },
});

const { default: AttnNext } = await import("../mods/attn-next/main.js");
const { addWorktree } = await import("../mods/ship-it-prs/prs.js");

async function openSwitcher(flags) {
  host.flags = flags;
  host.runs = [];
  const view = new AttnNext();
  const cx = { focus_handle: () => ({ focus() {}, is_focused: () => true }), spawn: (task) => void task(cx), notify() {} };
  view.init({}, cx);
  await new Promise((done) => setImmediate(done));
  return view;
}
const released = { modifiers: { platform: false } };

test("the agent switcher stays open when it was opened without Cmd", async () => {
  const view = await openSwitcher("0");
  view.observe(released);
  assert.deepEqual(host.runs, []);
});

test("the agent switcher jumps when a held Cmd is released", async () => {
  const view = await openSwitcher(String(1 << 20));
  view.observe(released);
  assert.deepEqual(host.runs, [["agent.focus", { terminal: "t1" }]]);
});

test("a PR worktree goes to the configured worktree directory", async () => {
  host.settings = JSON.stringify({ worktrees: { directory: "/trees" } });
  const path = await addWorktree("/repo", null, { number: 7, headRefName: "feature/x" });
  assert.equal(path, "/trees/repo/feature-x");
});

test("walkthrough keeps comments when the dialog closes and does not type into a blocked agent", () => {
  const view = source("walkthrough/view.js");
  assert.match(view, /localStorage\.getItem\("comments"\)/);
  assert.match(view, /localStorage\.setItem\("comments"/);
  assert.match(view, /agent\.status === "blocked"/);
});

test("the Obsidian note viewer has its Edit button", () => {
  assert.match(source("obsidian/note.js"), /this\.button\("edit", "pencil"/);
});

test("the Markdown panel does not promise a Cmd-click that folio takes", () => {
  assert.doesNotMatch(source("markdown-panel/main.js"), /Cmd-click a \.md path/);
});

test("the Browse entry holds no personal path", () => {
  for (const file of ["prefix/main.js", "prefix/mod.json"]) assert.doesNotMatch(source(file), /\/Users\//);
});
