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

function checkClose(tree, id) {
  const close = tree.kids[0].kids.at(-1);
  const props = Object.fromEntries(close.calls);
  assert.deepEqual(props.id, [id]);
  assert.deepEqual(props.role, ["button"]);
  assert.deepEqual(props.accessibility_label, ["Close"]);
  assert.deepEqual(props.size, [28]);
  assert.doesNotMatch(norm(tree), /\b(Close|Cancel)\b/);
}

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
  test(`the_${action}_dialog_has_a_header_close_button_and_a_${label}_button`, () => {
    const { calls, tree, click } = dialog(action, { name: "repo", top: "/wt/repo/x", linked: true });
    checkClose(tree, "wt-cancel");
    click("wt-cancel");
    click("wt-ok");
    assert.deepEqual(calls, ["close", "go"]);
    assert.match(norm(tree), new RegExp(label));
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
  test(`the_worktree_picker_has_a_header_close_button_and_a_${label}_button`, () => {
    const { calls, tree, click } = picker(state);
    checkClose(tree, "wt-cancel");
    click("wt-cancel");
    click("wt-ok");
    assert.deepEqual(calls, ["close", "pick"]);
    assert.match(norm(tree), new RegExp(label));
    assert.doesNotMatch(norm(tree), /esc close/);
  });
}

const { default: Harpoon } = await import("../mods/harpoon/main.js");

test("an empty Harpoon list offers only add and close", () => {
  props = {};
  const view = Object.assign(new Harpoon(), { sel: 0, handle: {} });
  const tree = expand(view.render(makeCx()));
  const active = walk(tree).filter(n => n.on.on_click).map(n => Object.fromEntries(n.calls).id[0]);
  assert.deepEqual(active, ["hp-close", "hp-add"]);
});

test("harpoon_offers_a_button_for_every_key_action", t => {
  host.shared = () => ["a", "b", "c"].map(pane => ({ pane, title: pane }));
  t.after(() => { delete host.shared; });
  props = {};
  const view = new Harpoon();
  const keys = [];
  Object.assign(view, { sel: 1, flash: null, handle: {} });
  view.key = (e) => keys.push(e.modifiers.shift ? `shift-${e.key}` : e.key);
  const tree = expand(view.render(makeCx()));
  checkClose(tree, "hp-close");
  const click = clicker(tree);
  for (const id of ["hp-add", "hp-remove", "hp-up", "hp-down", "hp-open", "hp-close"]) click(id);
  assert.deepEqual(keys, ["a", "d", "shift-k", "shift-j", "enter", "q"]);
  assert.match(norm(tree), /Add focused Remove Move up Move down Open/);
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
    assert.deepEqual(["hp-add", "hp-remove", "hp-up", "hp-down", "hp-open"].map(fill),
      ["raised", "raised", "raised", "raised", "solid"]);
  } finally {
    host.theme = plain;
  }
});

test("a_dialog_that_cannot_act_offers_only_close", () => {
  const { calls, tree, click } = dialog("remove", { name: "repo", top: "/code/repo", linked: false });
  checkClose(tree, "wt-cancel");
  click("wt-cancel");
  click("wt-ok");
  assert.deepEqual(calls, ["close"]);
  assert.equal(walk(tree).some(n => n.calls.some(([k, a]) => k === "id" && a[0] === "wt-ok")), false);
});

test("dialog headers end with one close control that only dismisses the overlay", async t => {
  props = { overlay: "dialog", log: true };
  const calls = [];
  host.closeOverlay = id => calls.push(id);
  host.run = name => calls.push(name);
  host.keys = () => [];
  host.agents = () => [];
  t.after(() => { delete host.closeOverlay; delete host.run; delete host.keys; delete host.agents; });
  const dismiss = () => host.closeOverlay("dialog");
  const check = (id, row) => {
    const button = row.kids.at(-1);
    const attributes = Object.fromEntries(button.calls);
    assert.deepEqual(attributes.id, [id]);
    assert.deepEqual(attributes.role, ["button"]);
    assert.match(attributes.accessibility_label[0], /^Close/);
    assert.deepEqual(attributes.size, [28]);
    button.on.on_click({}, makeCx());
    assert.deepEqual(calls.splice(0), ["dialog"], id);
  };
  const render = async (name, state) => {
    const { default: View } = await import(`../mods/${name}/main.js`);
    return expand(Object.assign(new View(), state).render(makeCx()));
  };
  check("launcher-close", (await render("launcher", { apps: [] })).kids[0]);
  check("close", (await render("worktreeinclude", {})).kids[0].kids.at(-1));
  const { Search } = await import("../mods/obsidian/search.js");
  const search = Object.assign(new Search(), { query: "+draft", rows: [], at: 0 });
  check("notes-close", expand(search.render()).kids[0]);
  const { default: Changes } = await import("../mods/reviewer/main.js");
  const changes = Object.assign(new Changes(), { composer: { path: "review" }, closeComposer: dismiss });
  check("comment-close", expand(changes.box({}, null, false)).kids[0]);
  check("switch-close", (await render("space-switch", { overlay: "dialog", ids: [] })).kids[0]);
  check("summary-close", (await render("agent-summary", { view: { phase: "reading", items: [] } })).kids[0].kids[0]);
  check("close", (await render("my-toast", {})).kids[0]);
  check("mp-close", (await render("move-pane", { filter: "", at: 0, scroll: 0 })).kids[0]);
  check("guide-close", (await render("guide", { prefix: [], query: "", docs: {} })).kids[1].kids[0]);
  const { Dialog } = await import("../mods/reviewer/dialog.js");
  const ask = Object.assign(new Dialog(), { context: "", candidates: () => [], target: () => null });
  check("ask-close", expand(ask.render(makeCx())).kids[0]);
  const { default: Revive } = await import("../mods/revive/main.js");
  const revive = Object.assign(new Revive(), { entries: [] });
  check("close", expand(revive.header({})));
  revive.page = "messages";
  check("close", expand(revive.header({})));
  globalThis.window = { paint_path: globalThis.__kit.div };
  t.after(() => { delete globalThis.window; });
  const { folderActions } = await import("../mods/my-space-folders/folder-actions.js");
  check("folder-cancel", expand(folderActions.editView.call({ editing: props }, {})).kids[0]);
  const { attention } = await import("../mods/my-space-folders/attention.js");
  check("wait-cancel", expand(attention.waitView.call({ waitFor: props }, {})).kids[0]);
  const { renderHelp } = await import("../mods/runway/help.js");
  const color = () => "#abcdef";
  check("runway-help-close", expand(renderHelp({}, { kind: color, stage: color, chip: color }, dismiss)).kids[0]);
  const { Walkthrough } = await import("../mods/walkthrough/view.js");
  const view = Object.assign(new Walkthrough(), { job: {} });
  check("close", expand(view.header({}, true)));
  assert.equal(walk(expand(view.header({}, false))).some(n => Object.fromEntries(n.calls).id?.[0] === "close"), false);
  const { navigator } = await import("../mods/recall/ui.js");
  const nav = { scale: 1, category: "all", categories: [], query: "", rows: [], keys: {}, widths: {}, dismiss };
  check("recall-close", expand(navigator(nav, { view: { count: 0 } })).kids[0]);
});
