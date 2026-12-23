// Rules for the Ship dialog, a local edit to the `ship-it` fork (GALLERY.md).
// Run: node --test tests/ship-confirm-local.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { registerHooks } from "node:module";

const stubs = {
  "gpui-kit": `export class View {}; export const div = () => globalThis.el();`,
  "gpui-base": `export const v_flex = () => globalThis.el(); export const h_flex = () => globalThis.el();`,
  herdr: `export const props = () => globalThis.ship.props; export const theme = () => ({});
export const run = (...a) => globalThis.ship.calls.push(["run", ...a]);
export const closeOverlay = (id) => globalThis.ship.calls.push(["close", id]);
export const openOverlay = (spec) => globalThis.ship.calls.push(["open", spec]);`,
};
registerHooks({
  resolve: (name, context, next) => (name in stubs ? { url: `stub:${name}`, shortCircuit: true } : next(name, context)),
  load: (url, context, next) => (url.startsWith("stub:") ? { format: "module", source: stubs[url.slice(5)], shortCircuit: true } : next(url, context)),
});

// An element that takes any builder call and keeps its handlers by id.
let buttons, keyDown;
globalThis.el = () => {
  let id;
  const element = new Proxy({}, {
    get: (_t, key) => (...args) => {
      if (key === "id") id = args[0];
      if (key === "on_click") buttons[id] = args[0];
      if (key === "on_key_down") keyDown = args[0];
      return element;
    },
  });
  return element;
};

const { default: ShipConfirm } = await import("../mods/ship-confirm/main.js");

function open(extra = {}) {
  buttons = {};
  globalThis.ship = { calls: [], props: { overlay: "o1", title: "Ship #7?", detail: "d", ...extra } };
  new ShipConfirm().render();
}

test("the Ship dialog offers a walkthrough of this pull request and merges nothing", () => {
  open({ folder: "/repo" });
  buttons.walkthrough();
  const [close, opened] = globalThis.ship.calls;
  assert.deepEqual(close, ["close", "o1"]);
  assert.equal(opened[1].mod, "walkthrough");
  assert.deepEqual(opened[1].props, { folder: "/repo", scope: "pr" });
  assert.equal(globalThis.ship.calls.length, 2);
});

test("Enter and Ship merge, Escape does not", () => {
  const merged = [["close", "o1"], ["run", "ship-it.merge", {}]];
  open();
  keyDown({ key: "enter" }, { stop_propagation() {} });
  assert.deepEqual(globalThis.ship.calls, merged);
  open();
  buttons.ship();
  assert.deepEqual(globalThis.ship.calls, merged);
  open();
  keyDown({ key: "escape" }, { stop_propagation() {} });
  assert.deepEqual(globalThis.ship.calls, [["close", "o1"]]);
});

test("a pull request on another machine gets no walkthrough button", () => {
  open({ folder: null });
  assert.equal(buttons.walkthrough, undefined);
});

test("Ship opens this dialog, with a folder only for this computer", () => {
  const main = readFileSync(new URL("../mods/ship-it/main.js", import.meta.url), "utf8");
  assert.match(main, /mod: "ship-confirm"/);
  assert.match(main, /folder: g\.on \? null : g\.root/);
});
