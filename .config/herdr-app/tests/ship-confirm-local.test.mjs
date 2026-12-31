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

// On 2026-12-27 the walkthrough that this dialog opened while it closed itself got no answer
// to its first commands, twice. ship-it opens it now: a panel that stays.
test("Read walkthrough asks ship-it to open it, merges nothing, and leaves this dialog open for ship-it to close", () => {
  open({ folder: "/repo" });
  buttons.walkthrough();
  assert.deepEqual(globalThis.ship.calls, [["run", "ship-it.walkthrough", {}]]);
});

// All three walkthroughs that stalled on 2026-12-27 were opened in the same callback that closed the Ship dialog.
// The opening now waits for a later moment, when no dialog closes.
test("ship-it closes the Ship dialog and opens the walkthrough of that pull request a moment later, with the writing started", async () => {
  const { default: ShipIt } = await import("../mods/ship-it/main.js");
  globalThis.ship = { calls: [] };
  const later = [];
  const cx = { timer: { after: (ms, fn) => later.push({ ms, fn }) } };
  const panel = { pendingMerge: { root: "/repo", on: null, number: 7, sha: "abc", method: "squash", at: Date.now() }, confirmOverlay: "o1" };
  ShipIt.prototype.readWalkthrough.call(panel, cx);
  assert.deepEqual(globalThis.ship.calls, [["close", "o1"]], "the walkthrough does not open in the callback that closes the Ship dialog");
  assert.equal(later.length, 1);
  assert.ok(later[0].ms >= 200, "the Ship dialog is gone before the walkthrough opens");
  later[0].fn(cx);
  const [close, opened] = globalThis.ship.calls;
  assert.deepEqual(close, ["close", "o1"]);
  assert.equal(opened[0], "open");
  assert.equal(opened[1].mod, "walkthrough");
  assert.equal(opened[1].kind, "dialog");
  assert.deepEqual(opened[1].props, { folder: "/repo", scope: "pr", pr: 7, generate: true });
  assert.equal(globalThis.ship.calls.length, 2);
  assert.equal(panel.pendingMerge, null, "the pending merge is dropped: Ship asks again after the reading");
  // A second command (or one with no Ship dialog before it) does nothing.
  ShipIt.prototype.readWalkthrough.call(panel, cx);
  assert.equal(globalThis.ship.calls.length, 2);
  assert.equal(later.length, 1);
  // A repository on another machine has no walkthrough.
  globalThis.ship = { calls: [] };
  ShipIt.prototype.readWalkthrough.call({ pendingMerge: { root: "/repo", on: "vps", number: 7 }, confirmOverlay: "o1" }, cx);
  assert.deepEqual(globalThis.ship.calls, []);
  assert.equal(later.length, 1);
});

test("ship-it listens for the walkthrough command and remembers the Ship dialog that it opened", () => {
  const main = readFileSync(new URL("../mods/ship-it/main.js", import.meta.url), "utf8");
  assert.match(main, /c === "ship-it\.walkthrough"\) this\.readWalkthrough\(cx\)/);
  assert.match(main, /this\.confirmOverlay = openOverlay\(\{ mod: "ship-confirm"/);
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

test("closing either confirmation never merges or deletes a worktree", () => {
  for (const cleanup of [false, true]) {
    open({ cleanup });
    buttons["ship-close"]();
    assert.deepEqual(globalThis.ship.calls, [["close", "o1"]]);
  }
  open({ cleanup: true });
  buttons.ship();
  assert.deepEqual(globalThis.ship.calls, [["close", "o1"], ["run", "ship-it.cleanup", {}]]);
});
