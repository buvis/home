// Rules for the Ship dialog, a local edit to the `ship-it` fork (GALLERY.md).
// Run: node --test tests/ship-confirm-local.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { expand, installHost, walk } from "./harness.mjs";

globalThis.__herdr = {
  props: () => globalThis.ship.props, theme: () => ({}),
  run: (...a) => globalThis.ship.calls.push(["run", ...a]),
  closeOverlay: (id) => globalThis.ship.calls.push(["close", id]),
  openOverlay: (spec) => globalThis.ship.calls.push(["open", spec]),
};
installHost();

// The rendered tree's handlers: click handlers keyed by id, the key handler.
let buttons, keyDown;
function collect(tree) {
  buttons = {};
  for (const node of walk(tree)) {
    const id = node.calls.find(([name]) => name === "id")?.[1][0];
    if (node.on.on_click) buttons[id] = node.on.on_click;
    if (node.on.on_key_down) keyDown = node.on.on_key_down;
  }
}

const { default: ShipConfirm } = await import("../mods/ship-confirm/main.js");

function open(extra = {}) {
  globalThis.ship = { calls: [], props: { overlay: "o1", title: "Ship #7?", detail: "d", ...extra } };
  collect(expand(new ShipConfirm().render()));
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
