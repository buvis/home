// Rule: the loops button is one more filter; the state filters apply with it.
// Run: node --test tests/sidebar-loops.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { installHost } from "./harness.mjs";

globalThis.__herdr = { shared: () => null, panes: () => [], terminals: () => [] };
const saved = new Map();
globalThis.localStorage = {
  getItem: (key) => saved.get(key) ?? null,
  setItem: (key, value) => saved.set(key, value),
  removeItem: (key) => saved.delete(key),
};
const element = () => new Proxy({}, { get: () => element });
const hooks = installHost({ kit: {
  div: element, svg: element, image: element, v_flex: element, h_flex: element,
  InputState: null, Input: null, ScrollHandle: null, Popover: null,
} });
const { default: Spaces } = await import("../mods/my-space-folders/main.js");
const { hiddenLoops } = await import("../mods/my-space-folders/agents.js");
hooks.deregister();

test("a state toggle changes the filter and keeps the loops view", () => {
  const sidebar = Object.assign(new Spaces(), { off: ["working"], loopsOnly: true });
  sidebar.toggleState("blocked");
  assert.deepEqual([sidebar.loopsOnly, sidebar.off], [true, ["working", "blocked"]]);
  sidebar.resetStates();
  assert.deepEqual([sidebar.loopsOnly, sidebar.off], [false, []]);
});

test("loops the filter hides are named, not read as none", () => {
  assert.equal(hiddenLoops([{ status: "working" }, { status: "working" }]), "2 loops hidden by your filter: working");
  assert.equal(hiddenLoops([]), null);
});
