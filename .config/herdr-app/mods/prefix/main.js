// tmux-style prefix: keys.json binds "ctrl-q": "mod.open:prefix". This popup takes the
// keyboard and shows the shortcuts. "m" opens the mods menu; "r" enters resize mode.
import { View, div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { closeOverlay, layout, openOverlay, props, run, setShared, shared, theme } from "herdr";

const open = (name) => ["mod.open", { name }];
// An action that opens a mod with props, which mod.open cannot pass.
const OVERLAY = "overlay";
const KEEP_AWAKE = [OVERLAY, { mod: "jig-keep-awake", kind: "popup", width: 320, height: 236, props: { menu: true } }];
const BROWSE = ["pane.split", { direction: "right", argv: ["sh", "-c", 'exec "$HOME/.config/herdr-app/bin/browse"'] }];
// Commands in a row: the sidebar shows when it is hidden, then its search box
// takes the keyboard (the box unfolds the sidebar from its rail itself).
const SIDEBAR_SEARCH = [["layout.show", { id: "sidebar" }], ["my-space-folders.search"]];
const MODS = "mods";
const RESIZE = "resize";
const FOCUS = "focus";
// Tab and Shift-Tab never reach on_key_down (Herdr's focus traversal takes
// them), so they are bound as actions in this key context.
const CONTEXT = "Prefix";
const PREVIOUS_SPACE = ["space-switch.back"];
const RECENT_SPACES = [OVERLAY, { mod: "space-switch", kind: "dialog", width: 920 }];
// Focus mode: only the terminals stay (the tab bar stays: it keeps the window buttons clear). Blocks hidden by it are shown again on exit;
// blocks that were already hidden stay hidden.
const FOCUS_BLOCKS = ["sidebar", "ship-it", "status-row", "panel"];
const findNode = (node, id) => {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) { const f = findNode(child, id); if (f) return f; }
  return null;
};
function toggleFocus() {
  const saved = shared("focus.hidden");
  if (Array.isArray(saved)) {
    for (const id of saved) run("layout.show", { id });
    setShared("focus.hidden", null);
    return;
  }
  const tree = layout();
  const shown = FOCUS_BLOCKS.filter((id) => findNode(tree, id) && !findNode(tree, id).hidden);
  setShared("focus.hidden", shown);
  for (const id of shown) run("layout.hide", { id });
}
const DIRECTIONS = { h: "left", j: "down", k: "up", l: "right" };
const RESIZE_KEYS = new Map(Object.entries(DIRECTIONS).flatMap(([key, direction]) =>
  [[key, direction], [direction, direction]]));

// ponytail: edit here, no config file. item = [keys (first is shown first), label, action];
// an action is one command, [name, args], or a list of them.
const COLUMNS = [
  [
    ["Tabs", [
      [["c", "t"], "new", ["tab.new"]],
      [["n", "right"], "next", ["tab.next"]],
      [["p", "left"], "previous", ["tab.prev"]],
      [["#"], "rename", ["tab.rename"]],
      [["&"], "close", ["tab.close"]],
      [["1-9"], "select", null],
    ]],
    ["Spaces", [
      [[")"], "next", ["space.next"]],
      [["("], "previous", ["space.prev"]],
      [["@"], "rename", ["space.rename"]],
      [["/"], "search", SIDEBAR_SEARCH],
      [["tab"], "last used", PREVIOUS_SPACE],
      [["shift-tab"], "recent …", RECENT_SPACES],
    ]],
  ],
  [
    ["Panes", [
      [["s", '"'], "split down", ["pane.split", { direction: "down" }]],
      [["v", "%"], "split right", ["pane.split", { direction: "right" }]],
      [["x", "q"], "close", ["pane.close"]],
      [["z"], "zoom", ["pane.zoom"]],
      [["h", "j", "k", "l"], "focus", null],
      [["r"], "resize", RESIZE],
      [["$"], "rename", ["pane.rename"]],
      [[";"], "last pane", ["last-pane.go"]],
    ]],
    ["View", [
      [["b"], "sidebar", ["layout.toggle", { id: "sidebar" }]],
      [["f"], "focus mode", FOCUS],
      [["F"], "panel", ["layout.toggle", { id: "panel" }]],
      [["L"], "layout", ["layout.switch"]],
      [["."], "settings", ["app.settings"]],
    ]],
  ],
  [
    ["Launch", [
      [["space"], "launcher", open("launcher")],
      [["w"], "picker", open("picker")],
      [[":"], "palette", ["app.palette"]],
      [["e"], "recall", open("recall")],
      [["o"], "files", open("file-picker")],
      [["y", "O"], "on-screen", open("on-screen")],
      [["a"], "attention", open("attn-next")],
      [["A"], "agent summary", open("agent-summary")],
      [["g"], "harpoon", open("harpoon")],
    ]],
    ["Other", [
      [["["], "search", ["terminal.search"]],
      [["?"], "guide", open("guide")],
      [["K"], "keep awake", KEEP_AWAKE],
      [["m"], "mods …", MODS],
    ]],
  ],
];

// Mirrored in mod.json "palette", so the command palette finds these by name
// (palette.test.mjs fails when the two lists drift).
export const MOD_ITEMS = [
  [["o"], "obsidian", open("obsidian")],
  [["O"], "obsidian panel", ["pane.split", { direction: "right", mod: "obsidian", props: { view: "panel" } }]],
  [["m"], "markdown", open("markdown-panel")],
  [["t"], "ciupaga", open("ciupaga")],
  [["b"], "browse", BROWSE],
  [["p"], "projects", ["tab.new", { name: "projects", mod: "bim-projects" }]],
  [["r"], "revive", open("revive")],
  [["u"], "updater", open("mod-updater")],
  [["i"], "worktree include", open("worktreeinclude")],
  [["x"], "copy mode", open("copy-mode")],
  [["w"], "walkthrough", open("walkthrough")],
];

const lookup = (items) => {
  const m = {};
  for (const [keys, , act] of items) if (act) for (const k of keys) m[k] = act;
  return m;
};
const KEYS = lookup(COLUMNS.flat().flatMap(([, items]) => items));
for (let i = 1; i <= 9; i++) KEYS[i] = ["tab.select", { index: i }];
for (const [key, direction] of Object.entries(DIRECTIONS)) KEYS[key] = ["pane.go", { direction }];
const SUB = lookup(MOD_ITEMS);

const SHOWN = { space: "␣", left: "←", right: "→" };
const keyLabel = (keys) => keys.map((k) => SHOWN[k] ?? k).join(" ");

export default class Prefix extends View {
  init(_props, cx) {
    this.sub = null;
    this.handle = cx.focus_handle();
    this.handle.focus();
    cx.timer.after(600, () => this.handle.focus());
    // Optional call: the node tests run this with a bare cx.
    cx.bind_keys?.([
      { keystroke: "tab", action: "prefix::tab", context: CONTEXT },
      { keystroke: "shift-tab", action: "prefix::shift_tab", context: CONTEXT },
    ]);
  }

  act(hit) {
    closeOverlay(props().overlay);
    if (hit === FOCUS) toggleFocus();
    else if (hit?.[0] === OVERLAY) openOverlay(hit[1]);
    else if (hit) for (const [name, args] of Array.isArray(hit[0]) ? hit : [hit]) run(name, args ?? {});
  }

  key(e, cx) {
    cx.stop_propagation();
    if (this.sub === RESIZE) {
      const direction = RESIZE_KEYS.get(e.keystroke);
      if (direction) run("pane.resize", { direction });
      else if (e.keystroke === "escape" || e.keystroke === "enter") closeOverlay(props().overlay);
      return;
    }
    const table = this.sub === MODS ? SUB : KEYS;
    const k = e.key_char && e.key_char !== " " ? e.key_char : e.key;
    const hit = table[k] ?? table[e.key];
    if (hit === MODS || hit === RESIZE) {
      this.sub = hit;
      cx.notify();
      return;
    }
    this.act(hit);
  }

  group(t, title, items) {
    return v_flex().gap(2).mb(10)
      .child(div().text_size(11).font_semibold().text_color(t.dim).mb(2).child(title.toUpperCase()))
      .children(items.map(([keys, label]) =>
        h_flex().gap(8)
          .child(div().w(62).text_color(t.accent).child(keyLabel(keys)))
          .child(div().text_color(t.muted).child(label))));
  }

  render() {
    const t = theme();
    const body = this.sub === RESIZE
      ? div().text_color(t.muted).child("Use h j k l or the arrow keys to move the pane border.")
      : this.sub === MODS
      ? h_flex().child(v_flex().flex_1().child(this.group(t, "Mods", MOD_ITEMS)))
      : h_flex().gap(20).children(COLUMNS.map((col) =>
          v_flex().flex_1().children(col.map(([title, items]) => this.group(t, title, items)))));
    return v_flex()
      .id("prefix")
      .track_focus(this.handle)
      .key_context(CONTEXT)
      .on_action("prefix::tab", () => this.sub || this.act(PREVIOUS_SPACE))
      .on_action("prefix::shift_tab", () => this.sub || this.act(RECENT_SPACES))
      .on_key_down((e, cx) => this.key(e, cx))
      .w_full()
      .p(14)
      .bg(t.popover)
      .text_size(12)
      .child(h_flex().justify_between().mb(10)
        .child(div().font_semibold().text_color(t.foreground).child(
          this.sub === RESIZE ? "Resize pane" : this.sub === MODS ? "ctrl-q  m …" : "ctrl-q …"))
        .child(div().text_size(11).text_color(t.dim).child(this.sub === RESIZE ? "Enter or Esc to exit" : "Esc")))
      .child(body);
  }
}
