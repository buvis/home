import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { beforeEach, test } from "node:test";

const state = new Map(), overlays = [], saves = [];
function element() {
  const node = {
    handlers: {},
    id(id) { this.id_ = id; return this; },
    when(condition, draw) { return condition ? draw(this) : this; },
    on_mouse_down(button, handler) { this.handlers[button] = handler; return this; },
    on_mouse_move(handler) { this.handlers.move = handler; return this; },
    on_mouse_up(_button, handler) { this.handlers.up = handler; return this; },
  };
  return new Proxy(node, { get: (target, key, receiver) => Reflect.get(target, key, receiver) ?? (() => receiver) });
}

globalThis.automationFolderTest = {
  element,
  shared: (key) => state.get(key),
  setShared: (key, value) => state.set(key, value),
  openOverlay: (overlay) => overlays.push(overlay),
  exec: async (_command, args) => { saves.push(JSON.parse(args.at(-1))); },
  panes: () => [],
  terminals: () => [],
  layoutOptions: () => ({}),
};
globalThis.localStorage = { getItem: () => "1" };
const hooks = registerHooks({
  resolve(name, context, next) {
    const mock = "globalThis.automationFolderTest";
    let stub;
    if (name === "gpui-kit") stub = `export class View {}; export const div = ${mock}.element, svg = div, image = div;`;
    else if (name === "gpui-base") stub = `export const v_flex = ${mock}.element, h_flex = v_flex, InputState = null, Input = null, ScrollHandle = null, Popover = null;`;
    else if (name === "herdr") {
      const names = "spaces machines panes agents terminals focused run openOverlay closeOverlay props exec hc theme shared setShared setAgentOrder watchFolder window layout layoutOptions pickFolder pickFiles home nextCommand notify appHome checking settings";
      stub = names.split(" ").map((name) => `export const ${name} = ${mock}.${name};`).join("\n");
    } else return next(name, context);
    return { url: `data:text/javascript,${encodeURIComponent(stub)}`, shortCircuit: true };
  },
});
const { default: Spaces } = await import("../mods/my-space-folders/main.js");
hooks.deregister();

let sidebar;
const cx = { notify() {} };
const schedulerSpace = { w: { id: "remote/job", machine: "remote", name: "job" }, automation: "Morning job" };
const heads = (seen) => sidebar.grouped({}, false, seen).filter((row) => typeof row.id_ === "string" && row.id_.startsWith("folder-"));
beforeEach(() => {
  saves.length = overlays.length = 0;
  state.clear();
  state.set("space-folders", { "": { list: [{ id: "daily", name: "Daily work" }], of: {} } });
  sidebar = Object.assign(new Spaces(), {
    ordered: () => [schedulerSpace], sift: (rows) => rows,
    machineLoading: () => false, ag: { bySpace: new Map() }, order: [],
    pressed: null, moving: null, off: [], heights: new Map(), heads: new Map(),
  });
});

test("dragging either folder across the other persists the new order", () => {
  const [automations, daily] = heads();
  assert.equal(automations.id_, "folder-automations");
  automations.handlers.left();
  daily.handlers.move(null, cx);
  daily.handlers.up(null, cx);
  assert.deepEqual(saves.at(-1).list.map((folder) => folder.id), ["daily", "automations"]);
  const seen = [];
  const [first, second] = heads(seen);
  assert.deepEqual([first.id_, second.id_], ["folder-daily", "folder-automations"]);
  assert.deepEqual(seen.map(({ id, folder }) => [id, folder]), [["remote/job", "automations"]]);
  first.handlers.left();
  second.handlers.move(null, cx);
  second.handlers.up(null, cx);
  assert.deepEqual(saves.at(-1).list.map((folder) => folder.id), ["automations", "daily"]);
});

test("right-click opens the shared folder menu and color edits keep the old fold state", () => {
  const [automations] = heads();
  automations.handlers.right();
  assert.deepEqual(overlays.at(-1).props, { folderMenu: "automations", machine: null });
  sidebar.paint(null, "automations", "blue");
  assert.deepEqual(saves.at(-1).list[0], { id: "automations", name: "Automations", folded: true, color: "blue" });
});
