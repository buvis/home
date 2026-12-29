// The harness itself: it loads real mods and renders them once.
// Run: node --test tests/harness.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { installHost, expand, textOf, walk, hasSpinner, element, TASK_ERRORS } from "./harness.mjs";

const answers = {
  theme: () => new Proxy({}, { get: () => "#808080" }),
  window: () => ({ platform: "macos", active: true, visible: true }),
  layout: () => ({ id: "root", children: [] }),
  settings: () => ({ zoom: 1, font_size: 12 }),
  props: () => ({}), checking: () => false, focused: () => ({}),
  spaces: () => [], panes: () => [], agents: () => [], terminals: () => [], machines: () => [],
  shared: () => undefined, setShared() {}, notify() {}, home: () => "/home/u", appHome: () => "/home/u/.config/herdr-app",
  exec: async () => ({ code: 1, stdout: "", stderr: "" }), readTextFile: async () => null,
  knownAgents: async () => [], watchFolder: () => new Promise(() => {}),
};
globalThis.__herdr = new Proxy(answers, { get: (target, name) => target[name] ?? (() => undefined) });
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
const host = installHost();
const { default: Runway } = await import("../mods/runway/main.js");
const { default: Prs } = await import("../mods/ship-it-prs/main.js");
host.deregister();

const cx = { timer: { every() {}, after() {} }, spawn() {}, notify() {}, focus_handle: () => ({ focus() {} }) };

test("harness_renders_runway_once", () => {
  const view = new Runway();
  view.init({}, cx);
  const tree = expand(view.render(cx));
  assert.equal(tree.kind, "v_flex");
  assert.match(textOf(tree), /Runway/);
});

test("harness_renders_ship_it_prs_once", () => {
  const view = new Prs();
  view.init({}, cx);
  const tree = expand(view.render(cx));
  assert.ok(walk(tree).length > 1, "a tree with children");
});

test("harness_element_records_builders_and_branches", () => {
  const node = element("div").px(4).when(true, (e) => e.child("yes")).when(false, (e) => e.child("hidden")).on_click(() => 1);
  const tree = expand(node);
  assert.deepEqual(tree.kids, ["yes"]);
  assert.deepEqual(tree.calls, [["px", [4]]]);
  assert.equal(typeof tree.on.on_click, "function");
  // The host's `when` takes a condition and one branch (gpui-kit.d.ts) and drops the rest without a word.
  assert.throws(() => element("div").when(false, (e) => e, (e) => e.child("else")), /no else branch/);
});

test("harness_spinner_is_found_by_its_asset_path", () => {
  assert.equal(hasSpinner(expand(element("div").child(globalThis.__kit.svg("mods/workspace-chrome/spinner.svg")))), true);
  assert.equal(hasSpinner(expand(element("div").child(globalThis.__kit.svg("mods/x/other.svg")))), false);
});

test("harness_names_without_a_default_build_elements", () => {
  const tree = expand(globalThis.__kit.Scrollbar.horizontal());
  assert.equal(tree.kind, "Scrollbar.horizontal");
});

test("harness_task_errors_stay_empty_after_a_render", () => {
  assert.deepEqual(TASK_ERRORS, []);
});
