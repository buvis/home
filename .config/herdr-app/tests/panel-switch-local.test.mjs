// Switching spaces and back must leave the side panel as it was, with its data.
// Run: node --test tests/panel-switch-local.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { installHost, makeCx, settle } from "./harness.mjs";

let space, active, execs, pending, runs, saved;
const tree = () => ({ id: "root", children: [{ id: "panel", hidden: false }, { id: "panel-body", active }] });
const host = {
  checking: () => true,
  spaces: () => [{ id: space, active: true, folder: `/code/${space}`, machine: null, tabs: [] }],
  panes: () => [],
  terminals: () => [],
  focused: () => null,
  machines: () => [],
  layout: tree,
  window: () => ({ visible: true }),
  settings: () => ({ zoom: 1 }),
  theme: () => ({}),
  shared: () => null,
  setShared() {},
  notify() {},
  home: () => "/home/u",
  appHome: () => "/app",
  run: (name, args) => runs.push([name, args]),
  exec: (...args) => { execs.push(args); return new Promise((resolve, reject) => pending.push(Object.assign(resolve, { reject }))); },
};
globalThis.__herdr = new Proxy({}, { get: (_t, name) => host[name] ?? (() => undefined) });
globalThis.localStorage = { getItem: () => saved, setItem() {} };
installHost();

for (const panel of ["ship-it-prs", "ship-it-issues"]) {
  const { default: View } = await import(`../mods/${panel}/main.js`);

  for (const [ending, end] of [["landed", (load) => load({ code: 0, stdout: "/code/a", stderr: "" })], ["failed", (load) => load.reject(new Error("timeout"))]]) {
    test(`${panel}_reloads_a_list_that_${ending}_while_another_space_showed`, async () => {
      space = "a"; active = panel; execs = []; pending = [];
      const view = new View();
      view.init({}, makeCx());
      view.refresh(makeCx());
      await settle();
      space = "b"; active = "files";
      end(pending.shift());
      await settle();
      space = "a"; active = panel;
      const before = execs.length;
      view.render(makeCx());
      await settle();
      assert.ok(execs.length > before, "the panel did not ask again");
    });
  }
}

const { default: Tabs } = await import("../mods/my-tabs/main.js");

for (const panel of ["ship-it-prs", "ship-it-issues", "ship-it-review"]) {
  test(`switching_back_to_a_space_reopens_${panel}`, () => {
    saved = JSON.stringify({ a: panel });
    space = "b"; active = "files"; runs = [];
    const view = new Tabs();
    view.init();
    view.render(makeCx());
    space = "a"; runs = [];
    view.render(makeCx());
    assert.deepEqual(runs[0], ["layout.select", { stack: "panel-body", child: panel }]);
  });
}
