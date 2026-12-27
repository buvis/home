// Dialogs are answered with buttons, not only keys.
// Run: node --test tests/dialog-buttons-local.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { expand, installHost, makeCx, norm, walk } from "./harness.mjs";

let props;
const host = { theme: () => ({}), props: () => props, spaces: () => [], panes: () => [] };
globalThis.__herdr = new Proxy({}, { get: (_t, name) => host[name] ?? (() => undefined) });
installHost();
const { default: Worktree } = await import("../mods/my-worktree/main.js");

function dialog(action, repo) {
  props = { action };
  const view = new Worktree();
  const calls = [];
  Object.assign(view, { repo, root: "/wt", userHome: "/home/u", unpushed: [], handle: {}, input: {} });
  view.go = () => calls.push("go");
  view.close = () => calls.push("close");
  const tree = expand(view.render(makeCx()));
  const click = (id) => walk(tree).find((n) => n.calls.some(([c, a]) => c === "id" && a[0] === id))?.on.on_click({}, makeCx());
  return { calls, tree, click };
}

for (const [action, label] of [["remove", "Remove"], ["new", "Create"]]) {
  test(`the_${action}_dialog_has_a_cancel_button_and_a_${label}_button`, () => {
    const { calls, tree, click } = dialog(action, { name: "repo", top: "/wt/repo/x", linked: true });
    click("wt-cancel");
    click("wt-ok");
    assert.deepEqual(calls, ["close", "go"]);
    assert.match(norm(tree), new RegExp(`Cancel ${label}`));
    assert.doesNotMatch(norm(tree), /esc cancel/);
  });
}

const clicker = (tree) => (id) => walk(tree).find((n) => n.calls.some(([c, a]) => c === "id" && a[0] === id))?.on.on_click({}, makeCx());

function picker({ text = "", at = 0 } = {}) {
  props = { action: "open" };
  const view = new Worktree();
  const calls = [];
  const list = [{ branch: "master", path: "/code/repo", main: true, at: 0 }];
  Object.assign(view, { opening: true, repo: { name: "repo" }, list, text, at, root: "/wt", handle: {}, input: {} });
  view.pick = () => calls.push("pick");
  view.close = () => calls.push("close");
  const tree = expand(view.render(makeCx()));
  return { calls, tree, click: clicker(tree) };
}

for (const [label, state] of [["Open", {}], ["Create", { text: "feature/x" }]]) {
  test(`the_worktree_picker_has_a_cancel_button_and_a_${label}_button`, () => {
    const { calls, tree, click } = picker(state);
    click("wt-cancel");
    click("wt-ok");
    assert.deepEqual(calls, ["close", "pick"]);
    assert.match(norm(tree), new RegExp(`Cancel ${label}`));
    assert.doesNotMatch(norm(tree), /esc close/);
  });
}

const { default: Harpoon } = await import("../mods/harpoon/main.js");

test("harpoon_offers_a_button_for_every_key_action", () => {
  props = {};
  const view = new Harpoon();
  const keys = [];
  Object.assign(view, { sel: 0, flash: null, handle: {} });
  view.key = (e) => keys.push(e.modifiers.shift ? `shift-${e.key}` : e.key);
  const tree = expand(view.render(makeCx()));
  const click = clicker(tree);
  for (const id of ["hp-add", "hp-remove", "hp-up", "hp-down", "hp-open", "hp-close"]) click(id);
  assert.deepEqual(keys, ["a", "d", "shift-k", "shift-j", "enter", "q"]);
  assert.match(norm(tree), /Add focused Remove Move up Move down Close Open/);
});

test("harpoon_fills_only_open_so_close_does_not_look_like_it", () => {
  props = {};
  const plain = host.theme;
  host.theme = () => new Proxy({}, { get: (_t, name) => String(name) });
  try {
    const view = new Harpoon();
    Object.assign(view, { sel: 0, flash: null, handle: {} });
    const tree = expand(view.render(makeCx()));
    const fill = (id) => walk(tree).find((n) => n.calls.some(([c, a]) => c === "id" && a[0] === id)).calls.find(([c]) => c === "bg")[1][0];
    assert.deepEqual(["hp-add", "hp-remove", "hp-up", "hp-down", "hp-close", "hp-open"].map(fill),
      ["raised", "raised", "raised", "raised", "raised", "solid"]);
  } finally {
    host.theme = plain;
  }
});

test("a_dialog_that_cannot_act_offers_only_close", () => {
  const { calls, tree, click } = dialog("remove", { name: "repo", top: "/code/repo", linked: false });
  click("wt-cancel");
  click("wt-ok");
  assert.deepEqual(calls, ["close"]);
  assert.match(norm(tree), /Close/);
});
