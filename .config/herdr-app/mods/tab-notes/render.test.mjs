// Run: node --test mods/tab-notes/render.test.mjs
// `herdr-app check` draws the panel without a tab, so it never reaches the rows of a plan. This
// draws every state against stand-ins that take any builder, then looks each builder up in the
// type file: a misspelled one would blank the panel in the app.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { test } from "node:test";

const used = new Set();
const el = () => new Proxy(() => {}, {
  get: (_target, name) => (typeof name === "symbol" || name === "then" ? undefined : (...args) => {
    used.add(name);
    if (name === "when" && args[0]) args[1](el());
    if (name === "hover") args[0](el());
    return el();
  }),
});
globalThis.renderTest = { el };
const modules = {
  "gpui-kit": "const { el } = globalThis.renderTest; export class View {} export const div = el, svg = el;",
  "gpui-base": `const { el } = globalThis.renderTest;
    export const v_flex = el, h_flex = el, Editor = { new: el }, Input = { new: el }, Textarea = { new: el }, TextView = { markdown: el };
    export const InputState = { new: () => ({ on() {} }) }, TextareaState = null, EditorState = { new: () => ({ on() {} }) };`,
  herdr: `export const theme = () => new Proxy({}, { get: () => "#112233" }), settings = () => ({}), appHome = () => "/home";
    export const spaces = () => [{ active: true, machine: null, tabs: [{ id: "tab1", name: "1", active: true }] }], machines = () => [];
    export const panes = () => [{ pane: "p1", tab: "tab1", terminal: "t1", cwd: "/repo", branch: "master", status: "idle" }];
    export const agents = () => [], focused = () => ({ pane: "p1", terminal: "t1" }), window = () => ({ visible: true });
    export const exec = async () => ({ code: 0, stdout: "", stderr: "" }), notify = () => {}, readTextFile = async () => null, writeTextFile = async () => null;`,
};
const hooks = registerHooks({
  resolve: (name, context, next) => (Object.hasOwn(modules, name)
    ? { url: `data:text/javascript,${encodeURIComponent(modules[name])}`, shortCircuit: true } : next(name, context)),
});
const { default: Notes } = await import("./main.js");
hooks.deregister();

const TEXT = "## Phase\n- [x] done step\n>>> - [ ] current step\n  - [ ] sub-step\n1. numbered DONE 2026-12-11.\n\nA note.\n";

test("the panel draws every state of a plan, and every builder it calls is in the type file", () => {
  const view = new Notes(), cx = { spawn() {}, notify() {} };
  view.init();
  view.render(cx); // no file found yet
  Object.assign(view, { at: { file: "/repo/plan.md", tab: "tab1", label: "master", plan: { root: "/repo", file: "/repo/plan.md", on: null, git: true } }, loaded: true });
  view.render(cx); // no plan yet: the hint and the Add field
  Object.assign(view, { text: TEXT, old: "- old note", info: { prds: { backlog: 2, done: 1 }, behind: 2, stale: true, dirty: true } });
  view.render(cx); // rows, chips and their buttons
  view.open.add("current step");
  view.copied = "notes-row-2";
  view.render(cx); // a step shows its details, and its text was copied a moment ago
  view.draft = { line: 2, input: {}, body: {} };
  view.render(cx); // a step in its edit, with its details
  view.draft = { line: 6, input: {} };
  view.render(cx); // a note line in its edit
  Object.assign(view, { draft: null, busy: "Saving", jobs: 1 });
  view.render(cx); // a write runs
  Object.assign(view, { busy: null, jobs: 0, editor: {} });
  view.render(cx); // the whole text in the editor

  const types = readFileSync(new URL("../../gpui-kit.d.ts", import.meta.url), "utf8");
  const missing = [...used].filter((name) => !new RegExp(`\\b${name}[<(]`).test(types));
  assert.deepEqual(missing, []);
  for (const name of ["on_click", "tooltip", "on_key_down", "raw_html", "border_l", "ml"]) assert.ok(used.has(name), `${name} was drawn`);
});
