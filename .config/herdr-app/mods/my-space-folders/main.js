// Workspace spaces: stable colored avatars, worktrees under their checkout,
// grouped by machine when more than one is known. After a space's name, show
// its repo if the space name differs. Click to
// switch, right-click for its menu, drag to reorder.
//
// Agents show here too, in place of a second list: a space's one agent on the
// space's own row, several as rows under it, each with its helpers. The header
// has a search (only what has the typed words shows) and a filter row (by state;
// at first agents at work or waiting do not show; a right-click pins an agent,
// and it stays).
// "attend" goes to the next agent that needs you (agents.js has the order); an
// agent can be marked as waiting for something else, with a note.
//
// Folders (Herdr's own spaces mod, cloned): spaces dragged onto a folder's
// header go in it, dropped on a space they join its folder, dropped below the
// list they leave. A folder folds; right-click colors, edits or deletes it.
// A folder can start its new spaces in a folder, and collect the spaces
// working in folders matching its rules. A folder on this computer collects
// another machine too, with its header and spaces, when a rule matches the
// machine's name or the folder one of its spaces works in.

import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, ScrollHandle, Popover } from "gpui-base";
import { SIZES, stale, middle, lastMessage, topHead, byAge, byState, fade, isOld, outByAge } from "./comfort.js";
import { spaces, machines, panes, agents, terminals, focused, run, openOverlay, closeOverlay, props, exec, hc, theme, shared, setShared, setAgentOrder, watchFolder, window, layout, layoutOptions, pickFolder, pickFiles, home, nextCommand, notify, appHome, checking } from "herdr";
import { WAITING, NO_NOTE, QUIET, STATES, kind, agentLabel, agentText, attend as nextAgent, automationNames, duration, helperStatus, helpers, matches, needsYou, stays, tucksAway, urgent } from "./agents.js";
import { focusRows, gatherOrphans, remember, remembered, repoPath } from "./space-focus.js";

// A machine's folders live in a file in its home, so every screen showing its
// spaces shows the same folders: { list: [{ id, name, folded, icon }], of: { spaceId:
// folderId }, at }, with space ids as that machine knows them. While this runs,
// shared state holds them per machine ("" is this computer), so the sidebar, a
// folder's menu and its edit dialog see a change at once.
const FILE = "~/.config/herdr-space-folders.json";
const AUTOMATIONS = { id: "automations", name: "Automations" };
const key = (machine) => machine ?? "";
const all = () => shared("space-folders") ?? {};
function folders(machine) {
  const saved = all()[key(machine)] ?? { list: [], of: {} };
  if (machine || saved.list.some((folder) => folder.id === AUTOMATIONS.id)) return saved;
  // Use the previous fold state until the folder is first saved in the list.
  const automatic = { ...AUTOMATIONS, folded: localStorage.getItem("automations.folded") === "1" };
  return { ...saved, list: [automatic, ...saved.list] };
}
const localId = (s) => (s.machine ? s.id.slice(s.machine.length + 1) : s.id);
const URGENT = ["blocked", "done", "working"];
// Left padding of a row: 8 at the top, a step of 10 under a folder; a machine
// in a folder has its header at 18 and what's under it a step further, at 28.
const STEP = 10;
const indent = (folder, nested) => 8 + (nested ? 2 * STEP : 0) + (folder ? STEP : 0);

async function readFolders(machine) {
  const r = await exec("sh", ["-c", `cat ${FILE} 2>/dev/null`], { on: machine });

  try {
    const d = JSON.parse(r.stdout);

    return { list: d.list ?? [], of: d.of ?? {}, repos: d.repos ?? {}, at: d.at ?? 0 };

  } catch { return null; }
}

// A machine's home, asked once, for a start folder written with "~".
const homes = {};
async function expand(machine, path) {


  if (!path?.startsWith("~")) return path;
  homes[key(machine)] ??= (await exec("sh", ["-c", 'printf %s "$HOME"'], { on: machine })).stdout.trim();

  return homes[key(machine)] + path.slice(1);
}

// A new space for a folder, in its start folder; with no folder (id null), one
// in none, whichever space is in front. Herdr names no id back, so the sidebar
// gives the first space that appears (on that machine, for a folder) its place
// (see adopt).
async function newSpaceIn(machine, id) {
  setShared("space-folders.new", { machine, id, before: spaces().map((s) => s.id), until: Date.now() + 60000 });
  const path = id && folders(machine).list.find((f) => f.id === id)?.path;
  const folder = path ? await expand(machine, path).catch(() => null) : null;
  run("space.new", { ...(machine ? { machine } : {}), ...(folder ? { folder } : {}) });
}

// A rule of "Collect spaces from" takes a folder and everything in it. "~" is
// any home, "*" any one folder name, and a rule starting with neither "/" nor
// "~" is a folder name at any depth ("my-project").
export function rule(pattern) {
  const p = pattern.trim().replace(/\/+$/, "");


  if (!p) return null;
  const body = p.replace(/^~/, "\u0000").split("*").map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join("[^/]*")
    .replace("\u0000", "(?:/home/[^/]+|/Users/[^/]+|/root)");

  return new RegExp(`${/^[/~]/.test(p) ? "^" : "(?:^|/)"}${body}(?:/|$)`);
}

const collects = (f, path) => Boolean(path) && (f.match ?? "").split(",").some((p) => rule(p)?.test(path));

// How deep into the path a folder's rules reach: 0 when none match. A rule
// that takes ~/code/client wins over one that takes ~/code; a bare "*" reaches
// least (it matches the first slash) but still counts.
const reach = (f, path) => !path ? 0 : Math.max(0, ...(f.match ?? "").split(",").map((p) => {
  const m = rule(p)?.exec(path);

  return m ? 1 + m.index + m[0].replace(/\/$/, "").length : 0;
}));

// The folder whose rules reach deepest; the first one on a tie.
function deepest(list, score) {
  let best = null, most = 0;

  for (const f of list) { const n = score(f); if (n > most) { best = f; most = n; } }

  return best?.id ?? null;
}

// Where a space goes: where it was dragged (or "" for out of every folder), else
// the folder whose rules reach deepest into the folder it works in.
function folderOf(s, { list, of }, ps) {
  const id = of[localId(s)];


  if (id !== undefined) return list.some((f) => f.id === id) ? id : null;

  return deepest(list, (f) => reach(f, place(s, ps)));
}

// The folder on this computer that takes in another machine: the first whose
// rules match its name ("vm-*") or the folder one of its spaces works in. Not
// the deepest: a machine's name is no path, so its depth says nothing.
function machineFolder(m, rows, ps) {

  return folders(null).list.find((f) => collects(f, m) || rows.some((r) => collects(f, place(r.w, ps))))?.id ?? null;
}

function saveFolders(machine, data) {
  const next = { list: data.list, of: data.of, repos: data.repos ?? all()[key(machine)]?.repos ?? {}, at: Date.now() };
  setShared("space-folders", { ...all(), [key(machine)]: next });
  exec("sh", ["-c", `mkdir -p ~/.config && printf '%s\\n' "$1" > ${FILE}.tmp && mv ${FILE}.tmp ${FILE}`, "sh", JSON.stringify(next)], { on: machine })
    .catch(() => null);
}

function find(node, id) {


  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);


    if (found) return found;
  }

  return null;
}

// The sidebar's rail goes by its width, not a flag: dragging its edge narrows it too.
const narrow = () => (find(layout(), "sidebar")?.size?.px ?? Infinity) < 160;

// Where a space is now: its first terminal's live folder, else where it was made.
// `ps`: panes(), read once by the caller (each read copies every pane).
function place(s, ps) {
  const tabs = new Set((s.tabs ?? []).map((c) => c.id));

  return ps.find((p) => tabs.has(p.tab) && p.cwd)?.cwd || s.folder;
}
const rowHeight = ({ tree }) => (tree ? 28 : 30) + size().row;
const where = (s, ps) => JSON.stringify([s.machine ?? null, place(s, ps)]);
const base = (path) => path.replace(/\/+$/, "").split("/").pop();
// Changes made outside Herdr (an editor's save, a commit in another app): looked
// for this often, in repos the list shows, while the window is in front.
const FALLBACK = 60000;

// What a stored color name looks like on an avatar (the same in every mod
// that draws space avatars): one strong color per hue, light and dark alike.
const MARK = { ansi6: "#22a99a", ansi3: "#e3814f", ansi4: "#5b8def", ansi5: "#8b7cf6", ansi2: "#3fae6a", ansi1: "#d9649a" };
// An agent's name says its state: red asks for you, yellow runs, bright is freshly finished.
const nameInk = (a, t) => a.focused ? t.foreground
  : a.status === "blocked" ? t.blocked : a.status === "working" ? t.working
    : a.status === "done" && !stale(a, Date.now()) ? t.foreground : t.muted;
const size = () => SIZES[layoutOptions().sidebar_size] ?? SIZES.normal;

// A space speaks up only when something in it needs you.
export function glyph(status) {

  return status === "blocked" || status === "done" ? "●" : "·";
}

export function tone(t, status) {

  return t[status] ?? t.unknown;
}

const NEW_FOLDER = "New folder";

// A folder's icon is an emoji, or the path of a picture (png, svg, ico, jpg, gif, webp, bmp).
const PICTURE = /^[~/].*\.(png|svg|ico|jpe?g|gif|webp|bmp)$/i;
const isPicture = (icon) => typeof icon === "string" && PICTURE.test(icon.trim());

// A path's last folder name: "~/Projects/herdr/" gives "herdr"; "~" or "/" give "".
const lastPart = (p) => {
  const part = p.trim().replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? "";

  return part === "~" ? "" : part;
};

// A program's icon from the app's table: a one-color glyph or a picture.
function programIcon(p, size, color) {

  if (!p?.icon) return null;

  return p.tint ? svg(p.icon).size(size).flex_none().text_color(color) : image(p.icon).w(size).h(size).flex_none();
}


// Each agent's own choice to fold its helpers, kept across restarts.
function helperChoices() {
  try {
    const saved = JSON.parse(localStorage.getItem("helpers.folded") ?? "{}");

    if (saved && typeof saved === "object" && !Array.isArray(saved)) return saved;
  } catch { }

  return {};
}

// The decision inbox's dialog is my-agents'; its poller (the layout's unseen
// "agents" block) keeps the count in shared "decisions.pending".
const openDecisions = () => openOverlay({ mod: "my-agents", kind: "dialog", width: 660, height: 480, props: { decisions: true } });

// A dialog's button and its labelled input: the folder's dialog and the wait's.
const dialogButton = (t, key, label, primary, action) => h_flex().id(key).h(32).px(14).flex_none().items_center().rounded(8).border_1()
  .border_color(primary ? t.solid : t.input).bg(primary ? t.solid : t.raised).text_color(primary ? t.solid_foreground : t.foreground)
  .text_size(12.5).font_medium().cursor_pointer().hover((s) => s.opacity(0.88)).on_click(action).child(label);
const dialogField = (t, label, input, hint, extra = null) => v_flex().gap(6)
  .child(div().text_size(12).font_medium().text_color(t.muted).child(label))
  .child(h_flex().gap(8)
    .child(div().flex_1().min_w(0).h(34).px(10).flex().items_center().rounded(8).border_1().border_color(t.input).bg(t.background)
      .child(Input.new(input).w_full().text_size(13).text_color(t.foreground)))
    .when(Boolean(extra), (el) => el.child(extra)))
  .when(Boolean(hint), (el) => el.child(div().text_size(11.5).text_color(t.dim).child(hint)));

export default class Spaces extends View {
  init(_props, cx) {
    this.scroll = ScrollHandle.new(); // keeps the list's offset across re-renders (wheel scroll jumped to top without it)
    // As an overlay of the sidebar: a folder's menu, or the dialog editing one.
    const { folderMenu, edit, wait, runs, machine = null, fresh = false, overlay } = props() ?? {};

    if (runs) { this.popup = overlay; return; }


    if (folderMenu) { this.folderMenu = { id: folderMenu, machine, overlay }; return; }

    // The dialog that marks an agent as waiting for something else.
    if (wait) {
      this.waitFor = { address: wait, overlay };
      this.note = InputState.new({ value: "", placeholder: "e.g. the review of PR 252" });
      this.note.on("submit", () => this.saveWait());
      this.note.focus();
      cx.timer.after(300, () => this.note.focus());

      return;
    }

    if (edit) {
      const f = folders(machine).list.find((x) => x.id === edit) ?? { name: NEW_FOLDER };
      this.editing = { id: edit, machine, fresh, overlay };
      this.name = InputState.new({ value: f.name ?? "" });
      this.icon = InputState.new({ value: f.icon ?? "", placeholder: "Default" });
      this.path = InputState.new({ value: f.path ?? "", placeholder: "e.g. ~/Documents/github.com/owner/repo" });
      this.match = InputState.new({ value: f.match ?? "", placeholder: "e.g. my-project, ~/code/client-*" });
      // The rules follow the start folder until they're given rules of their own.
      this.mirror = !f.match || f.match === f.path;

      this.path.on("change", (_e, cx) => { if (this.mirror) { this.match.set_value(this.path.value()); cx.notify(); } });
      this.match.on("change", () => { this.mirror = this.match.value() === this.path.value(); });
      // The name follows the start folder's last part while it's still the default
      // (or already that part); typing a name of its own stops that.
      const named = (n) => !n || n === NEW_FOLDER || n === lastPart(this.path.value());
      this.nameMirror = named(this.name.value());
      this.path.on("change", (_e, cx) => { this.follow(); cx.notify(); });
      this.name.on("change", () => { this.nameMirror = named(this.name.value()); });
      for (const input of [this.name, this.icon, this.path, this.match]) input.on("submit", () => this.saveFolder());
      this.name.set_selected_range({ start: 0, end: this.name.value().length });
      this.name.focus();
      cx.timer.after(300, () => this.name.focus());

      return;
    }
    this.overFolder = null;
    this.moving = null; // a folder being dragged: { machine, id, index }
    this.overMove = null;
    this.git = {}; // where() -> { name, branch, repo, linked }, null: not a repo
    this.checked = {}; // where() -> when it was last looked at
    this.unsure = new Set(); // where()s git couldn't answer for (a machine away)
    this.pending = new Set(); // where()s to look at next
    this.busy = {}; // pane -> an agent working or a program in front of its shell
    this.ready = {}; // machine -> its layout was readable at the last look
    this.at = {}; // space -> its where() at the last look
    this.watching = new Set(); // local repos' git folders
    // A folder's own icon (.herdr/icon.svg|png), repo or not: undefined = not looked
    // yet, null = none, else an app-dir path to the copy we render. Keyed by [on, folder].
    this.folderIcon = {};
    this.folderIconBusy = new Set();
    this.pics = {}; // a folder icon's picture path -> the app-dir copy we render, or null
    this.picsBusy = new Set();
    // Spaces made while this runs wait (at most a moment) for their git, so a
    // worktree appears under its repo instead of jumping there.
    this.shown = new Set(spaces().map((s) => s.id));
    this.born = {};
    // The space in front at the last look and the folder it showed in, so a
    // space made from there (a key, the palette) can join it (see join).
    this.known = new Set(spaces().map((s) => s.id));
    this.front = null;
    this.coming = {}; // a new space -> { at, from: this.front then }
    this.pressed = null;
    this.over = null;
    this.machines = [];
    try {
      const folded = JSON.parse(localStorage.getItem("machines.folded") ?? "[]");
      this.folded = new Set(Array.isArray(folded) ? folded : []);
    } catch { this.folded = new Set(); }
    this.seen = [];
    this.focusSpace = null;
    this.focusFolder = null; // { machine, id }: only that folder shows
    this.hoveredFolder = null;
    this.hoveredSpace = null;
    this.ag = null; // the agents at the last render (see agentState)
    this.order = []; // their addresses as the list shows them, for agent.next and agent.prev
    this.hovered = null; // the agent whose row the pointer is on
    this.passed = new Set(); // agents gone to in this round of "next that needs you"
    this.clearing = new Set(); // waiting marks on their way off
    const off = localStorage.getItem("hide.states"); // the states it leaves out, "a,b"
    this.off = off === null || off === undefined ? QUIET : off.split(",").filter((s) => STATES.includes(s));
    this.flat = localStorage.getItem("agents.view") === "list"; // else the tree of spaces and tabs
    this.oldest = localStorage.getItem("agents.age") === "oldest"; // else youngest first, in both views
    this.old = ["hide", "only"].find((m) => m === localStorage.getItem("agents.old")) ?? ""; // the clock filter, see outByAge
    // Finished agents you are on stay "done" until you leave (see agentState).
    this.reading = new Set();
    this.was = new Map();
    this.noChips = localStorage.getItem("agents.filters") === "hidden"; // the filter row is put away; its filters still apply
    this.typed = ""; // the search box's text
    this.query = ""; // what the list is searched for: the text, but not on the rail (no box there)
    this.search = InputState.new({ placeholder: "Search" });
    this.search.on("change", (_e, cx) => { this.typed = this.search.value(); cx.notify(); });
    this.search.on("submit", (_e, cx) => { this.go(); cx.notify(); });
    this.peek = {}; // agent -> the last thing it said, read when the pointer rests on it
    this.width = 270; // the list's, in the px we write
    this.heights = new Map(); // row -> its height, this render
    this.heads = new Map(); // folder header row -> { f, machine }, this render
    this.scrolled = 0;
    if (checking()) return;
    // The sticky folder header follows the scroll position.
    cx.timer.every(150, (cx) => {
      const y = this.scroll.offset().y;

      if (y !== this.scrolled) { this.scrolled = y; cx.notify(); }
    });
    // "5h" turns "6h" with nothing else changing.
    cx.timer.every(60000, (cx) => { if (window()?.visible !== false) cx.notify(); });
    this.refreshMachines(cx);
    // No machine or folder reads while the window is hidden (minimized, covered, on another Space).
    cx.timer.every(15000, cx => { if (window()?.visible !== false) this.refreshMachines(cx); });
    // Another screen may have changed them: read every machine's file again now and then.
    this.loadFolders(cx);
    cx.timer.every(15000, cx => { if (window()?.visible !== false) this.loadFolders(cx); });
    // `git status` walks the whole tree, on another machine a process there:
    // only when its answer could have changed (see `due`).
    cx.timer.every(250, (cx) => this.checkNew(cx));
    // "space-folders.next" and ".prev" in keys.json: the next space down the
    // list as it shows, where Herdr's own space.next goes by its own order.
    cx.spawn(async (cx) => {

      for (; ;) {
        const c = String(await nextCommand()).split(".").pop();

        if (c === "next" || c === "prev") this.step(c === "next" ? 1 : -1);

        if (c === "attend") this.attend();

        if (c === "focus") this.toggleFocus(this.focusSpace ?? spaces().find((s) => s.active)?.id);

        if (c === "search") this.focusSearch(cx);

        if (c === "solo") this.solo();

        if (c === "view") this.toggleView();

        if (c === "decisions") openDecisions();
        cx.notify();
      }
    });
  }

  // The tree of spaces and tabs, or the plain list of agents.
  toggleView() {
    this.flat = !this.flat;
    localStorage.setItem("agents.view", this.flat ? "list" : "tree");
  }

  toggleFilterRow() {
    this.noChips = !this.noChips;
    localStorage.setItem("agents.filters", this.noChips ? "hidden" : "shown");
  }

  // Youngest or oldest agents first: within a group of the list, within a space of the tree.
  toggleAge() {
    this.oldest = !this.oldest;
    localStorage.setItem("agents.age", this.oldest ? "oldest" : "youngest");
  }

  // What the plain list draws from, before the state filter: automation runs
  // tuck away as in the tree, and a focused folder holds its own spaces only.
  listable(seen) {
    const ids = this.focusFolder && new Set(seen.map((s) => s.id));
    const runs = new Set(this.query ? [] : this.runs().map((r) => r.w.id));

    return this.ag.scoped.filter((a) => (!ids || ids.has(a.space)) && !(runs.has(a.space) && tucksAway(a)));
  }

  // The plain list: every agent the filter and the search leave, grouped by
  // state, by age, each group parted and headed as a folder of the tree is.
  flatList(t, seen) {
    // Stricter than the tree: the agent in front goes too when its state is off. A pin still holds.
    const now = Date.now();
    const list = this.listable(seen).filter((a) => !this.ag.out.has(a.address) && (a.pinned || (!this.off.includes(kind(a)) && !outByAge(a, this.old, now))));

    const groups = byState(list, this.oldest);
    // Two lines a row, so no name is cut short, while the whole list fits without scrolling.
    const two = list.length * (42 + size().row) + groups.length * 40 + 5 <= this.scroll.viewport_size().height;

    return groups.flatMap(({ state, agents: group }, i) => {
      const color = t[state] ?? t.muted;

      // The state's mark, in white on a tile of its color, where a folder has its icon.
      const glyph = state === "blocked" ? div().text_size(11).font_bold().text_color("#ffffff").child("!")
        : state === "done" ? div().size(9).rounded(5).bg("#ffffff")
        : state === "idle" ? div().size(10).rounded(5).border(2).border_color("#ffffff")
        : state === "working" ? svg("mods/workspace-chrome/spinner.svg").size(11).text_color("#ffffff").spin(900)
        : svg("mods/my-space-folders/hourglass.svg").size(11).text_color("#ffffff");

      return [
        ...(i > 0 ? [div().h(9).flex_none().flex().items_center().px(4).child(div().w_full().h(1).bg(t.border))] : []),
        h_flex().id(`group-${state}`).h(31).flex_none().px(8).gap(9).items_center()
          .child(h_flex().size(20).flex_none().rounded(5).items_center().justify_center().bg(color).child(glyph))
          .child(div().flex_1().min_w(0).truncate().font_bold().text_size(12 + size().text).text_color(color).child(`${state[0].toUpperCase()}${state.slice(1)}`))
          .child(div().flex_none().text_size(11).text_color(t.dim).child(String(group.length))),
        ...group.map((a) => this.flatRow(a, t, two)),
      ];
    });
  }

  // A row of the plain list: the agent, its space, its time in this state.
  flatRow(a, t, two) {
    this.order.push(a.address);
    // The space in its own color, as in the tree; the session in a monospace face under it, so the two read apart.
    const hue = (shared("space.colors") ?? {})[a.space] ?? "ansi6";
    const space = div().font_semibold().text_color(hue.startsWith("#") ? hue : (MARK[hue] ?? t[hue])),
      session = div().min_w(0).truncate().font_family("JetBrains Mono").text_size(10.5 + size().text).text_color(a.focused ? t.foreground : t.muted);
    // Space first, then the session, as the "Needs you" rows read.
    const names = two
      ? [v_flex().flex_1().min_w(0).child(space.min_w(0).truncate().child(a.space_name ?? ""))
        .child(session.child(middle(agentLabel(a), Math.max(8, Math.floor((this.width - 112 - STEP) / 6.4)))))]
      : [space.flex_none().max_w(120).truncate().child(a.space_name ?? ""),
        session.flex_1().child(middle(agentLabel(a), Math.max(8, Math.floor((this.width - 112 - STEP - Math.min(120, (a.space_name?.length ?? 0) * 6.8)) / 6.4))))];

    return h_flex().id(`agent-${a.address}`).h((two ? 42 : 26) + size().row).flex_none().pl(8 + STEP).pr(8).gap(8).items_center().rounded(8).text_size(12.5 + size().text).cursor_pointer()
      .when(a.focused, (el) => el.bg(t.hover))
      .hover((s) => s.bg(t.hover))
      .on_hover((over, cx) => this.hover(a.address, over, cx))
      .on_click(() => run("pane.focus", a.ask ? { terminal: a.ask } : { pane: a.pane }))
      .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); this.pin(a); })
      // As wide with no icon, so the names stay in one column.
      .child(div().w(14).flex_none().flex().justify_center().when(Boolean(a.program?.icon), (el) => el.child(programIcon(a.program, 14, t.foreground))))
      .children(names)
      .child(this.card(a, t))
      .child(div().w(28).flex_none().text_size(11).text_color(t.dim).child(a.at ? duration(Date.now() - a.at) : ""));
  }

  // Folds every folder but the one of the space in front; again unfolds them all.
  solo() {
    const front = spaces().find((s) => s.active);

    if (!front) return;
    const machine = front.machine ?? null, f = folders(machine);
    const mine = this.seen.find((s) => s.id === front.id)?.folder ?? folderOf(front, f, panes());
    const done = f.list.every((x) => Boolean(x.folded) === (x.id !== mine));
    saveFolders(machine, { list: f.list.map((x) => ({ ...x, folded: done ? false : x.id !== mine })), of: f.of });
  }

  // A row and its height, which the sticky header is found by.
  tall(height, el) {
    this.heights.set(el, height);

    return el;
  }

  // One space down (1) or up (-1) from the one in front, past the spaces in
  // folded folders and machines, round from the end to the top.
  step(dir) {
    const seen = this.seen, len = seen.length;


    if (!len) return;
    const at = seen.findIndex((s) => s.id === spaces().find((w) => w.active)?.id);
    const from = at >= 0 ? at : dir > 0 ? -1 : len;

    for (let n = 1; n <= len; n++) {
      const s = seen[(((from + dir * n) % len) + len) % len];


      if (s.shown) { run("space.select", { id: s.id }); return; }
    }
  }

  checkNew(cx) {
    const now = Date.now();
    const sp = spaces();
    const ps = panes();

    for (const s of sp) if (!this.shown.has(s.id)) this.born[s.id] ??= now;
    this.closed(sp);
    this.join(sp, now, this.adopt(sp, now));
    // A folder's own icon, independent of git: probe every local folder a space's
    // panes sit in (plus its home fallback), and its git working-tree root.
    for (const s of sp) {

      if ((s.machine ?? null) !== null) continue;
      for (const dir of this.spaceFolders(s, ps)) this.findFolderIcon(dir, cx);
      for (const top of this.spaceTops(s, ps)) this.findFolderIcon(top, cx);
    }
    for (const f of folders(null).list) if (isPicture(f.icon)) this.loadPic(f.icon.trim(), cx);
    const due = this.due(now, sp, ps);

    if (due.size) this.refreshGit(due, cx);

    if (sp.some((s) => !this.shown.has(s.id))) cx.notify();
  }

  // Places whose git could have changed: new ones (a new space, a cd), where a
  // command or an agent's turn just ended (a checkout, a commit, edits), those on
  // a machine that is back, and repos in view whose fallback is due.
  due(now, sp, ps) {
    // Moved there: what it knew of that place may be old.
    const at = {};
    for (const s of sp) at[s.id] = where(s, ps);
    const keys = new Set(Object.values(at).filter((k) => JSON.parse(k)[1]));
    const due = new Set([...keys].filter((k) => !(k in this.git)));

    for (const [id, k] of Object.entries(at)) if (this.at[id] && this.at[id] !== k && keys.has(k)) due.add(k);
    this.at = at;
    const spaceOf = {};
    for (const s of sp) for (const t of s.tabs ?? []) spaceOf[t.id] = s;
    const busy = {};
    for (const p of ps) {

      if (!p.terminal || !spaceOf[p.tab]) continue;
      busy[p.pane] = p.status === "working" || !(p.program?.shell || p.program?.agent);

      if (this.busy[p.pane] && !busy[p.pane]) this.sameRepo(at[spaceOf[p.tab].id], keys).forEach((k) => due.add(k));
    }
    this.busy = busy;
    for (const m of machines()) {
      const ready = m.layout === "ready";


      if (ready && this.ready[m.name] === false) for (const k of keys) if (JSON.parse(k)[0] === m.name) due.add(k);
      this.ready[m.name] = ready;
    }

    if (window().active) {
      for (const k of keys) {
        const asks = this.git[k] || this.unsure.has(k);

        if (asks && !this.folded.has(JSON.parse(k)[0]) && now - (this.checked[k] ?? 0) > FALLBACK) due.add(k);
      }
    }

    return due;
  }

  // `key` and the other places in its repo.
  sameRepo(key, keys) {
    const repo = this.git[key]?.repo;

    return [key, ...(repo ? [...keys].filter((k) => this.git[k]?.repo === repo) : [])];
  }

  refreshMachines(cx) {
    cx.spawn(async cx => {


      try { const r = await hc(["machine", "ls", "--json"]); if (r.code === 0) this.machines = (JSON.parse(r.stdout).machines ?? []).filter((m) => !m.temporary); } catch { }
      cx.notify();
    });
  }

  // One look at a time, each place once however often it was asked for meanwhile.
  refreshGit(keys, cx) {
    for (const k of keys) this.pending.add(k);


    if (this.refreshing) return;
    this.refreshing = true;
    cx.spawn(async (cx) => {

      while (this.pending.size) {
        const keys = [...this.pending];
        this.pending.clear();
        for (const key of keys) await this.check(key, cx);
      }
      const used = new Set(Object.values(this.git).filter(Boolean).map((g) => JSON.parse(g.repo)).filter(([on]) => !on).map(([, repo]) => repo));

      for (const repo of this.watching) if (!used.has(repo)) this.watching.delete(repo);
      this.refreshing = false;
      cx.notify();
    });
  }

  // One place's git: its branch and repo.
  async check(key, cx) {
    const [on, cwd] = JSON.parse(key);
    this.checked[key] = Date.now();
    this.unsure.delete(key);

    try {
      // No optional locks: a status that touched the index would wake the watch again.
      // Writes nothing under .git (index lock, fsmonitor cookie): watch() would wake on it.
      const r = await exec("git", ["--no-optional-locks", "-c", "core.fsmonitor=false", "status", "--porcelain=v2", "--branch", "--no-ahead-behind"], { cwd, on });

      if (r.code !== 0) {
        // Only git's own "no" is remembered as no repo; anything else is asked again.

        if (!/not a git repository/i.test(r.stderr)) this.unsure.add(key);
        this.git[key] = null;

        return;
      }
      // The repo's own .git folder names it; a worktree's top differs from it.
      const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd, on });
      const common = await exec("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd, on });
      const repo = common.stdout.trim();
      const name = repo.endsWith("/.git") ? base(repo.slice(0, -5)) : base(repo).replace(/\.git$/, "");
      const info = { name, branch: null, repo: JSON.stringify([on, repo]), top: on ? null : top.stdout.trim(), linked: repo !== `${top.stdout.trim()}/.git` };
      for (const line of r.stdout.split("\n")) {
        if (line.startsWith("# branch.head ")) info.branch = line.slice(14);
      }
      this.git[key] = info;

      if (!on) this.watch(repo, cx);
    } catch {
      // Couldn't ask (the machine is away): keep what it showed, look again later.
      this.git[key] ??= null;
      this.unsure.add(key);
    }
  }

  watch(repo, cx) {


    if (this.watching.has(repo)) return;
    this.watching.add(repo);
    cx.spawn(async (cx) => {

      try {

        while (this.watching.has(repo)) {
          await watchFolder(repo);
          const mine = JSON.stringify([null, repo]);

          if (this.watching.has(repo)) this.refreshGit(Object.keys(this.git).filter((k) => this.git[k]?.repo === mine), cx);
        }
      } catch { this.watching.delete(repo); }
    });
  }

  // The distinct local folders a space touches: each pane's live cwd, then its
  // recorded folder as a fallback. Order preserved (panes first) so a terminal's
  // own folder wins over the space's home fallback.
  spaceFolders(s, ps) {
    const tabs = new Set((s.tabs ?? []).map((c) => c.id));
    const dirs = [];

    for (const p of ps) if (tabs.has(p.tab) && p.cwd && !dirs.includes(p.cwd)) dirs.push(p.cwd);

    if (s.folder && !dirs.includes(s.folder)) dirs.push(s.folder);

    return dirs;
  }

  // The git working-tree roots a space is in: for each of its folders, the toplevel
  // git resolved there (see check()). This finds the repo root even when a pane's
  // reported cwd is a parent of it. Keyed through the same where()/git cache.
  spaceTops(s, ps) {
    const tops = [];
    for (const dir of this.spaceFolders(s, ps)) {
      const top = this.git[JSON.stringify([s.machine ?? null, dir])]?.top;

      if (top && !tops.includes(top)) tops.push(top);
    }

    return tops;
  }

  // A space's folder icon: the first of its folders (or its git root) that has one.
  spaceIcon(s, ps) {


    if ((s.machine ?? null) !== null) return null;
    for (const dir of this.spaceFolders(s, ps)) {
      const found = this.folderIcon[dir];


      if (found) return found;
    }
    for (const top of this.spaceTops(s, ps)) {
      const found = this.folderIcon[top];


      if (found) return found;
    }

    return null;
  }


  // or `.herdr/icon.png` (full color), whether or not it is a git repo. svg()/image()
  // only resolve paths under the app's own folder, so a found file is copied there once
  // and rendered from the copy. The copy goes OUTSIDE mods/ (into .icon-cache/): writing
  // under the mod's own folder would trip the mod hot-reload on every copy and flicker.
  // Local folders only; the mtime is part of the copy name, so an edit lands as a new asset.
  // A folder icon given as a picture file: copied (ico and bmp turned into png with sips)
  // into .icon-cache/, because image() only reads under the app's own folder. The mtime is
  // part of the copy's name, so an edited picture shows as a new asset.
  loadPic(src, cx) {
    if (this.picsBusy.has(src)) return;
    const at = (this.picsAt ??= {});
    if (src in this.pics && Date.now() - (at[src] ?? 0) < 10000) return;
    at[src] = Date.now();
    this.picsBusy.add(src);
    cx.spawn(async (cx) => {
      let found = null;

      try {
        const abs = src.startsWith("~") ? home() + src.slice(1) : src;
        const stat = await exec("stat", ["-f", "%m", abs]);

        if (stat.code === 0 && /^\d+$/.test(stat.stdout.trim())) {
          const ext = abs.split(".").pop().toLowerCase();
          const convert = ext === "ico" || ext === "bmp";
          const out = convert ? "png" : ext === "jpeg" ? "jpg" : ext;
          const safe = `${abs}@${stat.stdout.trim()}`.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
          const rel = `.icon-cache/pic-${safe}.${out}`;
          await exec("mkdir", ["-p", `${appHome()}/.icon-cache`]);
          const done = convert
            ? await exec("sips", ["-s", "format", "png", abs, "--out", `${appHome()}/${rel}`])
            : await exec("cp", [abs, `${appHome()}/${rel}`]);

          if (done.code === 0) found = rel;
        }
      } catch { found = null; }
      const changed = this.pics[src] !== found;
      this.pics[src] = found;
      this.picsBusy.delete(src);

      if (changed) cx.notify();
    });
  }

  findFolderIcon(dir, cx) {


    if (!dir) return;


    if (this.folderIconBusy.has(dir)) return;
    // A found icon stays cached (its mtime versions the copy, so an edit is a new file
    // name the copy below would miss anyway — a mod reload re-reads it). A *miss* is
    // re-probed after a cooldown, so dropping a .herdr/icon.svg into a folder the list
    // already showed makes the icon appear without restarting the app.
    const prev = this.folderIcon[dir];


    if (prev) return;
    const RETRY = 10000;


    if (dir in this.folderIcon && Date.now() - (this.folderIconAt?.[dir] ?? 0) < RETRY) return;
    (this.folderIconAt ??= {})[dir] = Date.now();
    this.folderIconBusy.add(dir);
    cx.spawn(async (cx) => {
      let found = null;

      try {
        for (const ext of ["svg", "png"]) {
          const src = `${dir}/.herdr/icon.${ext}`;
          // One stat: mtime proves it exists and versions the copy for live edits.
          // BSD stat uses -f %m; GNU/coreutils stat uses -c %Y. Try both.
          let stat = await exec("stat", ["-f", "%m", src]);

          if (stat.code !== 0 || !/^\d+$/.test(stat.stdout.trim())) stat = await exec("stat", ["-c", "%Y", src]);

          if (stat.code !== 0 || !/^\d+$/.test(stat.stdout.trim())) continue;
          const mtime = stat.stdout.trim();
          const safe = `${dir}@${mtime}`.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "folder";
          const destRel = `.icon-cache/${safe}.${ext}`;
          const destAbs = `${appHome()}/${destRel}`;
          await exec("mkdir", ["-p", `${appHome()}/.icon-cache`]);
          const copy = await exec("cp", [src, destAbs]);

          if (copy.code === 0) { found = { path: destRel, tint: ext === "svg" }; break; }
        }
      } catch { found = null; }
      this.folderIcon[dir] = found;
      this.folderIconAt[dir] = Date.now();
      this.folderIconBusy.delete(dir);
      cx.notify();
    });
  }

  menu(w) {
    // A popup is as tall as its items; height is only the most.
    openOverlay({ mod: "my-menu", kind: "popup", width: 200, height: 260, props: { tab: "space", target: { id: w.id } } });
  }

  // A hover button on a space's row. The press stays off the row's drag and select.
  rowButton(id, icon, tip, t, action) {
    return div().id(id).size(16).flex_none().flex().items_center().justify_center().rounded(4).cursor_pointer()
      .text_color(t.dim)
      .hover((s) => s.bg(t.raised).text_color(t.foreground))
      .tooltip(tip)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => { cx.stop_propagation(); action(); })
      .child(svg(`mods/workspace-chrome/${icon}.svg`).size(14));
  }

  worktrees(w) {
    openOverlay({ mod: "my-worktree", kind: "dialog", width: 560, height: 480, props: { space: w.id, action: "open" } });
  }

  // ---- agents ----

  // The agents the list shows, each with what agents.js asks for (see there),
  // and by space. A kept helper (one with a pane) is in agents() too: it shows
  // under its parent, not as an agent of its own. `rows`: ordered()'s, for the
  // repo each space is in.
  agentState(rows, all) {
    const raw = agents();
    const listed = new Map(raw.map((a) => [a.address, a.status]));
    const since = new Map(raw.map((a) => [a.address, a.since ?? 0]));
    // In front: an agent, or a helper's pane whose program is no agent.
    const front = new Set([focused()?.terminal, ...raw.filter((a) => a.focused).map((a) => a.address)]);
    const notes = new Map(all.map((k) => [k.address, k.labels?.[WAITING] ?? null]));
    const kids = new Map(raw.map((a) => [a.address, helpers(all, a.address)]));
    const nested = new Set([...kids.values()].flat().map((h) => h.t.address));
    const project = new Map(rows.map((r) => [r.w.id, r.g?.repo ?? r.w.id]));
    const tabs = new Map(spaces().flatMap((s) => s.tabs ?? []).map((tab) => [tab.id, tab]));
    // Herdr calls a finished agent idle the moment you look at it. Here it stays
    // done while you are on it: leaving makes it idle, a new prompt makes it working.
    for (const a of raw) {
      const on = a.status === "idle" && front.has(a.address) && (this.was.get(a.address) === "done" || this.reading.has(a.address));
      if (on) this.reading.add(a.address);
      else this.reading.delete(a.address);
    }
    this.was = listed;
    const list = raw.filter((a) => !nested.has(a.address)).map((a) => {
      const mine = kids.get(a.address), own = a.status === "blocked" || a.status === "done";
      // Its helpers with a pane that need you (only such a helper is "done": finished,
      // not looked at). The finished ones first, a look ends that; then the longest wait.
      const asks = mine.map((h) => h.t.address).filter((k) => ["blocked", "done"].includes(listed.get(k)))
        .sort((x, y) => (listed.get(x) === "blocked") - (listed.get(y) === "blocked") || since.get(x) - since.get(y));
      // The helper's pane the walk goes to, when the agent needs you only through it.
      const ask = own ? null : asks[0] ?? null;

      return {
        ...a,
        status: this.reading.has(a.address) ? "done" : a.status,
        named: tabs.get(a.tab)?.named ?? true,
        // Work again ends the wait (the mark comes off below).
        waiting: a.status === "working" ? null : notes.get(a.address) ?? null,
        // ponytail: the core's time only; unknown (0, an older core) counts as the longest wait.
        // Needing you only through a helper: since that helper did, not since its own work began.
        at: ask ? since.get(ask) : a.since ?? 0,
        project: project.get(a.space) ?? a.space,
        helpers: mine,
        stuck: mine.some((h) => ["blocked", "done"].includes(helperStatus(h.t, listed))),
        ask,
        // "In front" for the walk: the pane it would go to.
        facing: ask ? front.has(ask) : a.focused,
        held: mine.some((h) => front.has(h.t.address)),
      };
    });
    const bySpace = new Map();
    for (const a of list) bySpace.set(a.space, [...(bySpace.get(a.space) ?? []), a]);
    // Each mark is taken off once in a turn of work: a failed try is not made
    // again on every render, but the next turn of work tries again.
    for (const address of this.clearing) if (!notes.get(address) || listed.get(address) !== "working") this.clearing.delete(address);
    for (const a of raw) {

      if (a.status !== "working" || !notes.get(a.address) || this.clearing.has(a.address)) continue;
      this.clearing.add(a.address);
      this.wait(a.address, "");
    }

    return { list, bySpace, listed, project };
  }

  // What the filter and the search leave out (`this.ag.out`: agents; `gone`:
  // spaces). With the filter on, agents in a state that is off go (stays in
  // agents.js). The search keeps what has every typed word: a space by its own
  // words (`hit`: its name, repo, branch, machine, folder), with all its
  // agents; an agent by its own words and its space's. A space with no agent
  // left to show goes, but not one the search hits, nor, with the filter on,
  // any but the one in front. A checkout stays while a worktree of it shows.
  sift(rows, all) {
    this.ag = this.agentState(rows, all);
    const query = this.query, ps = panes();
    this.ag.scoped = this.ag.list;
    if (this.focusSpace) {
      const ids = new Set(rows.map((r) => r.w.id));
      this.ag.scoped = this.ag.list.filter((a) => ids.has(a.space));
    }
    // The clock filter works on top of the states, with the same exceptions.
    const now = Date.now();
    const quiet = this.ag.scoped.filter((a) => !stays(a, this.off) || (outByAge(a, this.old, now) && !(a.held || a.focused || a.pinned)));
    this.ag.out = new Set(quiet.map((a) => a.address));
    this.ag.missed = new Set(); // what the search leaves out
    let folder = "", main = null;
    const automationFolder = folders(null).list.find((item) => item.id === AUTOMATIONS.id);
    const housing = new Map(); // another machine -> the name of the folder here that takes it in
    const out = rows.map((r) => {
      const mine = this.ag.bySpace.get(r.w.id) ?? [], m = r.w.machine;

      // A worktree is in its checkout's folder (see foldered).
      if (r.automation) folder = automationFolder.name;
      else if (query && (!r.tree || r.lead)) { const f = folders(m ?? null); folder = f.list.find((x) => x.id === folderOf(r.w, f, ps))?.name ?? ""; }

      if (query && m && !r.automation && !housing.has(m)) housing.set(m, folders(null).list.find((x) => x.id === machineFolder(m, rows.filter((k) => !k.automation && k.w.machine === m), ps))?.name ?? "");
      const words = [r.w.name, r.automation, r.g?.name, r.g?.branch, m, folder, r.automation ? null : housing.get(m)].filter(Boolean).join(" ");
      const hit = matches(query, words);
      for (const a of mine) if (!matches(query, `${words} ${agentText(a)}`)) { this.ag.out.add(a.address); this.ag.missed.add(a.address); }

      // Automation runs stay out of the tree (the folder's popup lists them),
      // but for one that is blocked, pinned or in front, and a search.
      const away = Boolean(r.automation) && !r.w.active && mine.every(tucksAway) && !query && !this.focusSpace
        && this.focusFolder?.id !== AUTOMATIONS.id;

      return { ...r, hit, gone: away || (!this.showing(mine).length && !(hit && (this.focusSpace || r.w.active || !this.filtering))) };
    });
    for (const r of out) {

      // A repo heading's first worktree has no checkout row to keep.
      if (!r.tree || r.lead) main = r.lead ? null : r;

      else if (!r.gone && main) main.gone = false;
    }

    return out;
  }

  // The agents of a space that show: all of them, less those the filter and the search leave out,
  // by age. Spaces stay where the person put them.
  showing(mine) {
    return byAge(mine.filter((a) => !this.ag.out.has(a.address)), this.oldest);
  }

  // With the filter or a search on, a folder or a machine whose spaces all went
  // goes too. One with no spaces stays under the filter (a new folder must
  // show, to put spaces in); a search has no match in it.
  // ponytail: with the filter on, a folder that went is no place to drop a space; switch the filter off to sort spaces.
  bare(rows) {
    return rows.length ? Boolean(this.filtering || this.query) && rows.every((r) => r.gone) : Boolean(this.query);
  }

  // Enter in the search: to the first space it found, or to the first agent it
  // found when the space's own words do not match. Not to a checkout that only
  // stays above its worktree.
  go() {
    const shows = (s) => this.showing(this.ag?.bySpace.get(s.id) ?? []);
    const first = this.query && this.seen.find((s) => s.shown && (s.hit || shows(s).length));

    if (!first) return;
    this.search.blur();

    if (first.hit) run("space.select", { id: first.id });

    else run("pane.focus", { pane: shows(first)[0].pane });
  }

  clearSearch() {
    this.typed = "";
    this.search.set_value("");
    this.search.blur();
  }

  // The search box takes the keyboard. The rail has no box: the sidebar unfolds
  // first, to the width that its button (workspace-chrome) unfolds it to.
  focusSearch(cx) {
    if (narrow()) run("layout.resize", { id: "sidebar", px: shared("sidebar.width") ?? 268 });
    this.search.focus();
    // Again, twice. Soon: a sidebar that unfolds draws its box a frame later, and
    // the call above is lost there (measured 2026-12-12; a shown or a hidden
    // sidebar keeps it). Later, as the dialogs do: the popup that sent this may
    // take the keyboard back as it closes.
    for (const ms of [60, 300]) cx.timer.after(ms, () => this.search.focus());
  }

  // Pinned, an agent stays in view with the filter on. On its terminal (Herdr's own pin).
  pin(a) {
    run("terminal.pin", { terminal: a.address, pinned: !a.pinned });
  }

  // A filter set by hand: nothing left to go back to from a right-click.
  setOff(off) {
    this.off = off;
    localStorage.setItem("hide.states", off.join(","));
    localStorage.removeItem("hide.before");
  }

  toggleState(state) {
    this.setOff(this.off.includes(state) ? this.off.filter((s) => s !== state) : [...this.off, state]);
  }

  resetStates() {
    this.setOff([]);
    this.setOld("");
  }

  setOld(old) {
    this.old = old;
    localStorage.setItem("agents.old", old);
  }

  // While one folder or space is in focus: says which, and a click anywhere on it shows all.
  focusBar(t, collapsed) {
    const folder = this.focusFolder;
    const name = folder ? folders(folder.machine).list.find((f) => f.id === folder.id)?.name : spaces().find((s) => s.id === this.focusSpace)?.name;

    return h_flex().id("focus-exit").flex_none().mx(collapsed ? 4 : 10).mb(4).h(24).px(collapsed ? 0 : 8).gap(6).items_center().justify_center().rounded(6).cursor_pointer()
      .bg(t.accent + "26").text_size(12).text_color(t.foreground).hover((s) => s.bg(t.accent + "40")).tooltip("Show all spaces")
      .on_click((_e, cx) => { folder ? this.toggleFolderFocus(folder.machine, folder.id) : this.toggleFocus(this.focusSpace); cx.notify(); })
      .when(!collapsed, (el) => el.child(div().flex_1().min_w(0).truncate().child(`Focusing ${name}`)).child(div().flex_none().text_color(t.accent).child("Show all")))
      .child(div().flex_none().text_size(13).text_color(t.accent).child("×"));
  }

  // Right-click on a toggle: only this state, until Back (the bar, or a second
  // right-click). "hide.before" keeps the filter to go back to, also across
  // right-clicks on other states.
  soloState(state) {
    const others = STATES.filter((s) => s !== state);

    if (!this.off.includes(state) && others.every((s) => this.off.includes(s))) return this.back();
    const keep = localStorage.getItem("hide.before") ?? this.off.join(",");
    this.setOff(others);
    localStorage.setItem("hide.before", keep);
  }

  back() {
    const before = localStorage.getItem("hide.before") ?? null;
    this.setOff(before === null ? QUIET : before.split(",").filter((s) => STATES.includes(s)));
  }

  // While only one state shows after a right-click: says which, and the way back.
  onlyBar(t) {
    const state = STATES.find((s) => !this.off.includes(s));

    return h_flex().id("states-back").flex_none().mx(10).mb(4).h(24).px(8).gap(6).items_center().rounded(6).cursor_pointer()
      .bg(t.accent + "26").text_size(12).text_color(t.foreground).hover((s) => s.bg(t.accent + "40")).tooltip("Back to your filter")
      .on_click((_e, cx) => { this.back(); cx.notify(); })
      .child(div().flex_1().min_w(0).truncate().child(`Only ${state}`))
      .child(div().flex_none().text_color(t.accent).child("Back ↩"));
  }

  // With every state and age on, nothing is filtered: all spaces and folders show.
  get filtering() {
    return this.off.length > 0 || this.old !== "";
  }

  // Under the header: a toggle for each state, with its
  // row mark and how many agents are in it.
  stateToggles(t) {
    // Counts are of what the focus and the search leave in view. A focused folder's spaces are the ones just listed.
    const ids = this.focusFolder && new Set(this.seen.map((s) => s.id));
    // Over the plain list the counts are of what it holds.
    const from = this.flat ? this.listable(this.seen) : this.ag.scoped;
    const counted = from.filter((a) => (!ids || ids.has(a.space)) && !this.ag.missed.has(a.address));

    const olds = counted.filter((a) => isOld(a, Date.now())).length;
    // The age filter, on top of the states, and clicked like them; lit in the accent color while only the old show.
    const only = this.old === "only", hidden = this.old === "hide";
    const clock = div().id("agents-old").flex_none().w(24).h(22).flex().items_center().justify_center().rounded(6).cursor_pointer()
      .border_1().border_color(only ? t.accent : t.border).text_color(only ? t.accent : hidden ? t.dim : t.foreground)
      .when(only, (el) => el.bg(t.accent + "26"))
      .when(hidden, (el) => el.opacity(0.5))
      .hover((s) => s.bg(t.hover))
      .tooltip(`Older than 4 hours (${olds}): ${only ? "only these. Click to show all." : hidden ? "hidden. Click to show." : "shown. Click to hide."} Right-click: only these.`)
      .on_click((_e, cx) => { this.setOld(this.old ? "" : "hide"); cx.notify(); })
      .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); this.setOld(only ? "" : "only"); cx.notify(); })
      .child(svg("mods/workspace-chrome/clock.svg").size(12).flex_none());

    return h_flex().id("agents-states").flex_none().px(10).pb(4).gap(4).children(STATES.map((state) => {
      const on = !this.off.includes(state), count = counted.filter((a) => kind(a) === state).length;

      // Lit like the clock when it is the only one shown.
      const solo = on && this.off.length === STATES.length - 1;

      return h_flex().id(`show-${state}`).flex_1().h(22).gap(4).items_center().justify_center().rounded(6).cursor_pointer()
        .text_size(11).border_1().border_color(solo ? t.accent : t.border).text_color(solo ? t.accent : on ? t.foreground : t.dim)
        .when(solo, (el) => el.bg(t.accent + "26"))
        .when(!on, (el) => el.opacity(0.5))
        .hover((s) => s.bg(t.hover))
        .tooltip(`${state[0].toUpperCase()}${state.slice(1)}: ${on ? "shown. Click to hide." : "hidden. Click to show."} Right-click: only this.`)
        .on_click((_e, cx) => { this.toggleState(state); cx.notify(); })
        .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); this.soloState(state); cx.notify(); })
        .child(state === "waiting" ? svg("mods/my-space-folders/hourglass.svg").size(12).flex_none() : state === "working" && !count ? svg("mods/workspace-chrome/spinner.svg").size(12).mx(1).flex_none().text_color(t.working) // none at work: it stands still
          : this.mark({ status: state }, t))
        .child(String(count));
    }))
      .child(clock)
      // Only while something is off: one click shows all again.
      .when(this.filtering, (el) => el.child(div().id("states-reset").flex_none().w(18).h(22).flex().items_center().justify_center().rounded(6).cursor_pointer()
        .text_size(13).text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip("Show all states")
        .on_click((_e, cx) => { this.resetStates(); cx.notify(); }).child("×")));
  }

  // Only one folder of spaces shows, open; again to show all.
  toggleFolderFocus(machine, id) {
    const same = this.focusFolder?.id === id && (this.focusFolder.machine ?? null) === (machine ?? null);
    this.focusFolder = same ? null : { machine: machine ?? null, id };
    this.focusSpace = null;
  }

  toggleFocus(id) {
    this.focusFolder = null;
    this.focusSpace = this.focusSpace === id ? null : id ?? null;
    if (this.focusSpace && !spaces().some((s) => s.id === id && s.active)) run("space.select", { id });
  }

  // To the agent that has needed you longest, the project in front first
  // (queue in agents.js): "my-space-folders.attend".
  attend() {

    if (!this.ag) return;
    const front = spaces().find((s) => s.active);
    const next = nextAgent(this.ag.scoped, this.ag.project.get(front?.id) ?? front?.id ?? null, this.passed);

    // To its helper's pane when that is what needs you: looking at it there ends its "done".
    if (next) run("pane.focus", next.ask ? { terminal: next.ask } : { pane: next.pane });
    else notify({ title: "No other agent needs you" });
  }

  // Marks an agent as waiting for something else (`note`), or ends that (""):
  // a label on its terminal, so it stays through restarts and goes with it.
  wait(address, note) {

    if (checking()) return Promise.resolve();

    return hc(["label", address, `${WAITING}=${note}`])
      .then((r) => { if (r.code !== 0) throw new Error(r.stderr.trim()); })
      .catch((e) => notify({ title: "Could not change the waiting mark", body: e?.message || "hc label failed.", level: "error",
        action: { name: "pane.focus", args: { terminal: address } } }));
  }

  saveWait() {
    const { address, overlay } = this.waitFor;
    this.wait(address, this.note.value().trim() || NO_NOTE).finally(() => closeOverlay(overlay));
  }

  waitView(t) {
    const { address, overlay } = this.waitFor, a = agents().find((x) => x.address === address);

    return v_flex().id("agent-wait").w_full().p(20).gap(16).bg(t.popover).text_color(t.foreground)

      .on_key_down((e, cx) => { if (e.key === "escape") { closeOverlay(overlay); cx.stop_propagation(); } })
      .child(div().text_size(15).font_semibold().child(a ? `${a.space_name} · ${a.tab_name} waits` : "The agent waits"))
      .child(dialogField(t, "Waiting for", this.note, "Until it works again, it does not count as needing you and the walk passes it."))
      .child(h_flex().pt(4).gap(8).justify_end()
        .child(dialogButton(t, "wait-cancel", "Cancel", false, () => closeOverlay(overlay)))
        .child(dialogButton(t, "wait-save", "Wait", true, () => this.saveWait())));
  }

  hover(address, over, cx) {

    if (over) this.hovered = address;

    else if (this.hovered === address) this.hovered = null;
    cx.notify();
  }

  // Reads the last thing an agent said, for its card.
  look(address, cx) {

    if (checking()) return;
    cx.spawn(async (cx) => {
      const r = await hc(["read", address, "--lines", "80"]).catch(() => null);

      if (r?.code === 0) this.peek[address] = lastMessage(r.stdout);
      cx.notify();
    });
  }

  // The "i" on an agent's row, seen under the pointer; a press opens the card with
  // all the row has no room for. It stays in place unseen, so an open card stays.
  card(a, t) {
    const pane = this.ps.find((p) => p.pane === a.pane);
    const space = spaces().find((s) => s.id === a.space);
    const branch = space ? this.git[where(space, this.ps)]?.branch : null;
    const line = (text, color) => text ? div().w_full().text_size(11.5).text_color(color).child(text) : null;
    const age = a.since ? ` · ${duration(Date.now() - a.since)}` : "";

    const shown = this.hovered === a.address;
    const icon = div().id(`info-${a.address}`).size(14).flex_none().flex().items_center().justify_center().cursor_pointer()
      .child(svg("mods/my-space-folders/info.svg").size(13).text_color(shown ? t.muted : "#00000000"));
    const pop = Popover.new(`card-${a.address}`).anchor("top_left")
      .trigger(icon)
      .content(v_flex().w(340).p(10).gap(4).rounded(8).border_1().border_color(t.border).bg(t.popover).text_color(t.foreground)
        .children([
          div().w_full().font_semibold().text_size(12.5).child(agentLabel(a)),
          line([a.space_name, a.tab_name, a.pane_name].filter(Boolean).join(" · "), t.muted),
          line(pane?.cwd, t.dim),
          line(branch ? `branch ${branch}` : null, t.dim),
          line(`${a.waiting ? "waiting" : a.status}${age}`, t.muted),
          line(this.peek[a.address], t.foreground),
        ].filter(Boolean)));

    // The press stops here: the row under it goes to the pane.
    return div().id(`card-press-${a.address}`).flex_none()
      .on_mouse_down("left", (_e, cx) => { cx.stop_propagation(); this.look(a.address, cx); })
      .on_click((_e, cx) => cx.stop_propagation())
      .child(pop);
  }

  // An agent's state, last on its row so names start at the indent, in one width
  // for every state, so the ages stay in one column.
  stateSlot(a, t) {
    // A waiting agent shows the hourglass instead.
    return div().w(14).flex_none().flex().justify_center().opacity(fade(a, Date.now())).when(!a.waiting, (el) => el.child(this.mark(a, t)));
  }

  // The characters a name has room for, after `used` px of everything else.
  room(used) {
    return Math.max(8, Math.floor((this.width - used) / (6.3 + size().text / 2)));
  }

  // Agents stuck on a question, over the list, so none hides below the fold.
  needs(t) {
    const list = this.ag.scoped.filter((a) => kind(a) === "blocked");

    if (!list.length) return null;

    return v_flex().id("needs-you").flex_none().mx(8).mb(6).py(3).rounded(8).bg(t.blocked + "1a")
      .child(div().px(8).py(2).text_size(11).font_bold().text_color(t.blocked).child(`Needs you (${list.length})`))
      .children(list.slice(0, 5).map((a) => h_flex().id(`needs-${a.address}`).h(20 + size().row).px(8).gap(6).items_center().rounded(6).cursor_pointer()
        .hover((s) => s.bg(t.hover))
        .on_click(() => run("pane.focus", a.ask ? { terminal: a.ask } : { pane: a.pane }))
        .child(div().flex_none().max_w(120).truncate().text_color(t.foreground).child(a.space_name))
        .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim)
          // Characters that fit beside the space name, at this smaller size; truncate() backs it up.
          .child(middle(agentLabel(a), Math.max(8, Math.floor((this.width - 38 - Math.min(120, (a.space_name?.length ?? 0) * 6.4)) / 5.5)))))))
      .when(list.length > 5, (el) => el.child(div().px(8).text_size(11).text_color(t.dim).child(`+${list.length - 5} more`)));
  }

  // An agent's helpers fold by its own saved choice, else the layout's; never
  // while one of them needs you (`stuck`).
  tucked(a) {

    if (!a.helpers.length || a.stuck) return false;
    const saved = helperChoices()[a.address];

    return typeof saved === "boolean" ? saved : layoutOptions().helpers === "folded";
  }

  // The fold chevron; folded, the count too, colored by the most urgent helper.
  helperFold(a, t) {
    const open = !this.tucked(a);
    const top = urgent(a.helpers.map((h) => helperStatus(h.t, this.ag.listed)));

    return div().id(`fold-${a.address}`).h(18).px(3).gap(3).flex().flex_none().items_center().rounded(4).text_size(11)
      .text_color(open ? t.dim : (t[top] ?? t.dim)).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => {
        cx.stop_propagation();

        if (a.stuck) return;
        localStorage.setItem("helpers.folded", JSON.stringify({ ...helperChoices(), [a.address]: open }));
        cx.notify();
      })
      .child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(11).flex_none())
      .when(!open, (el) => el.child(String(a.helpers.length)));
  }

  // An agent's state: the one busy ring at work, "!" when blocked, a dot when
  // it finished, a ring when idle.
  mark(a, t) {

    if (a.status === "working") return svg("mods/workspace-chrome/spinner.svg").size(12).mx(1).flex_none().text_color(t.working).spin(900);

    if (a.status === "blocked") return div().size(14).flex_none().rounded(4).bg(t.blocked + "26").text_size(10.5).font_bold().text_color(t.blocked).flex().items_center().justify_center().child("!");

    if (a.status === "idle") return div().size(7).mx(3).flex_none().rounded(4).border(1.5).border_color(t.idle ?? t.dim);

    return div().size(7).mx(3).flex_none().rounded(4).bg(t[a.status] ?? t.dim);
  }

  // What ends an agent's row: its helpers' fold, time at work or waiting for you
  // (under the pointer, the button that makes it wait), its state. A waiting
  // agent shows the hourglass in place of its state: a click ends the wait.
  agentEnd(a, t, inline = false, led = false) {
    const wait = div().id(`wait-${a.address}`).flex_none().p(2).rounded(4).cursor_pointer()
      .text_color(a.waiting ? t.muted : t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground))
      .tooltip(a.waiting ? `Waiting${a.waiting === NO_NOTE ? "" : `: ${a.waiting}`}. Click to end the wait.` : "Wait for something else")
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => {
        cx.stop_propagation();

        if (a.waiting) this.wait(a.address, "");

        else openOverlay({ mod: "my-space-folders", kind: "dialog", width: 420, props: { wait: a.address } });
      })
      .child(svg("mods/my-space-folders/hourglass.svg").size(13));
    const working = a.status === "working";
    // Every row has an age, as in the plain list, which also sorts by it.
    const since = (working ? a.since : a.at) || null;
    const age = since ? div().flex_none().text_size(11).text_color(t.dim)
      .when(working, (el) => el.tooltip("Time since the agent reported working"))
      .child(duration(Date.now() - since)) : null;
    // On a space's own row the state goes to the agent: the row goes to the space.
    const state = !inline ? this.mark(a, t) : div().id(`state-${a.address}`).flex_none().cursor_pointer()
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click(() => run("pane.focus", { pane: a.pane })).child(this.mark(a, t));

    // An agent at work gets no button: work ends a wait at once.
    return [
      a.pinned ? div().id(`pin-${a.address}`).flex_none().text_color(t.dim).tooltip("Pinned: it stays in view with the filter on. Right-click to unpin.")
        .child(svg("mods/workspace-chrome/pin.svg").size(11)) : null,
      a.helpers.length ? this.helperFold(a, t) : null,
      a.waiting || (this.hovered === a.address && a.status !== "working") ? wait : age,
      a.waiting || led ? null : state,
    ].filter(Boolean);
  }

  // Under a space's row: its agents when it has several (one shows on the
  // space's own row), and each agent's helpers.
  agentRows({ w, i, tree, folder, nested }, t, mine) {
    // A short step in from the space's avatar, or from a worktree's branch mark.
    const inset = indent(this.focusSpace ? null : folder, nested) + (tree ? 12 : 0) + STEP;
    // A space dragged onto these rows lands as on their space's own row, not out of its folder.
    const owned = (el) => el.on_mouse_move((_e, cx) => this.dragOver(i, w, cx)).on_mouse_up("left", (_e, cx) => this.dragEnd(i, w, folder, cx));

    return this.showing(mine).flatMap((a) => [
      ...(mine.length > 0 ? [this.tall(26 + size().row, owned(this.agentRow(a, inset, mine.filter((b) => b.tab === a.tab).length > 1, t)))] : []),
      ...(this.tucked(a) ? [] : a.helpers.map((h) => this.tall(26 + size().row, owned(this.helperRow(h, inset, t))))),
    ]);
  }

  // An automation's run on one line: the automation's name, how long ago, its
  // state. A click goes to it; a right-click is the space's menu (close it there).
  runRows({ w, folder, nested }, t, a) {
    const inset = indent(this.focusSpace ? null : folder, nested);
    const line = h_flex().id(`run-${w.id}`).h(28 + size().row).flex_none().pl(inset).pr(8).gap(9).items_center().rounded(8).cursor_pointer()
      .when(a.focused, (el) => el.bg(t.selected))
      .hover((s) => s.bg(t.hover))
      .on_hover((over, cx) => this.hover(a.address, over, cx))
      .on_click(() => run("pane.focus", { pane: a.pane }))
      .on_mouse_down("right", () => this.menu(w))
      .child(div().flex_1().min_w(0).truncate().text_color(nameInk(a, t)).child(middle(w.name, this.room(inset + 102))))
      .child(this.card(a, t))
      .children(this.agentEnd(a, t, false, true))
      .child(this.stateSlot(a, t));

    return [this.tall(28 + size().row, line),
      ...(this.tucked(a) ? [] : a.helpers.map((h) => this.tall(26 + size().row, this.helperRow(h, inset + STEP, t))))];
  }

  // A pressed space over space `w` (place `i`), or over its agents' rows: where it would land.
  dragOver(i, w, cx) {
    const source = spaces()[this.pressed];
    const over = source && (source.machine ?? null) === (w.machine ?? null) ? i : null;

    if (this.pressed !== null && (this.over !== over || this.overFolder !== null)) {
      this.over = over;
      this.overFolder = null;
      cx.notify();
    }
  }

  // The button let go on space `w`, or on its agents' rows.
  dragEnd(i, w, folder, cx) {
    const from = this.pressed;
    const over = this.over;
    this.pressed = null;
    this.over = null;
    // Dropped on a space: it goes to that place, and into that space's folder.

    if (from !== null && over === i && from !== i) { this.drop(from, folder); run("space.move", { id: spaces()[from].id, index: i + 1 }); }

    else if (from === i) run("space.select", { id: w.id });
    cx.notify();
  }

  // Called as the tab bar calls its tab (agentLabel); `crowded`: its tab holds
  // more of the space's agents.
  agentRow(a, inset, crowded, t) {
    const label = agentLabel(a, crowded);
    const more = a.pane_name && a.pane_name !== label ? a.pane_name : "";
    const used = inset + 106 + (more ? Math.min(84, more.length * 6) + 8 : 0);

    return h_flex().id(`agent-${a.address}`).h(26 + size().row).flex_none().pl(inset).pr(8).gap(8).items_center().rounded(8).text_size(12.5 + size().text).cursor_pointer()
      .when(a.focused, (el) => el.bg(t.hover))
      .hover((s) => s.bg(t.hover))
      .on_hover((over, cx) => this.hover(a.address, over, cx))
      .on_click(() => run("pane.focus", { pane: a.pane }))
      .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); this.pin(a); })
      .child(div().flex_1().min_w(0).truncate().text_color(nameInk(a, t)).child(middle(label, this.room(used))))
      .when(Boolean(more), (el) => el.child(div().flex_shrink(0).max_w(84).truncate().text_size(11).text_color(t.dim).child(more)))
      .child(this.card(a, t))
      .children(this.agentEnd(a, t, false, true))
      .child(this.stateSlot(a, t));
  }

  // A helper: a click goes to its pane when it has one, else peeks at it.
  helperRow({ t: k, lines }, inset, t) {
    const status = helperStatus(k, this.ag.listed);

    return h_flex().id(`sub-${k.address}`).h(26 + size().row).flex_none().pl(inset).pr(8).gap(0).items_center().rounded(8).text_size(12.5 + size().text).cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .on_click(() => run(this.ag.listed.has(k.address) ? "pane.focus" : "terminal.peek", { terminal: k.address }))
      .children(lines.map((l) => div().self_start().mt(-4).w(9).h(17).mr(4).flex_none()
        .when(Boolean(l), (el) => el.border_l(1.5).border_color(t.input))
        .when(l === "└" || l === "├", (el) => el.border_b(1.5).rounded_bl(6))))
      .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(k.name || k.template || k.program?.name || k.address))
      .child(this.stateSlot({ status }, t));
  }

  // ---- folders ----

  // Each machine's file, read again; a newer copy here (a save on its way) wins.
  loadFolders(cx) {
    const names = [null, ...this.machines.filter((m) => m.state === "connected").map((m) => m.name)];
    cx.spawn(async (cx) => {
      for (const m of names) {
        const read = await readFolders(m).catch(() => null), now = all()[key(m)];

        if (read && (!now || read.at > now.at)) setShared("space-folders", { ...all(), [key(m)]: read });
      }
      cx.notify();
    });
  }

  // A new folder is only made when its dialog is saved; cancelled, nothing's left.
  newFolder(machine) {
    const id = `f${Date.now().toString(36)}`;
    openOverlay({ mod: "my-space-folders", kind: "dialog", width: 460, props: { edit: id, machine, fresh: true } });
  }

  reorder(machine, from, to) {
    const f = folders(machine), list = [...f.list], i = list.findIndex((x) => x.id === from), j = list.findIndex((x) => x.id === to);


    if (i < 0 || j < 0) return;
    list.splice(j, 0, ...list.splice(i, 1));
    saveFolders(machine, { ...f, list });
  }

  // One of the spaces' avatar colors, or null for grey.
  paint(machine, id, color) {
    const f = folders(machine);
    saveFolders(machine, { ...f, list: f.list.map((x) => x.id === id ? { ...x, color } : x) });
  }

  toggleFolder(machine, id) {
    const f = folders(machine);
    saveFolders(machine, { ...f, list: f.list.map((x) => x.id === id ? { ...x, folded: !x.folded } : x) });
  }

  // A space dropped into a folder (or out of one, with null): only one of its own
  // machine's. Out of a folder its rules would put it in, it stays out ("").
  drop(index, id) {
    const s = spaces()[index], machine = s?.machine ?? null, f = folders(machine);


    if (!s || (id && !f.list.some((x) => x.id === id)) || automationNames(terminals()).has(s.id)) return;
    const of = { ...f.of };

    if (id) of[localId(s)] = id;

    else if (folderOf(s, f, panes())) of[localId(s)] = "";
    else delete of[localId(s)];
    // Its repo goes along: this is how a heading's worktrees are moved (see foldered).
    const repo = this.git[where(s, panes())]?.repo;
    saveFolders(machine, { ...f, of, repos: repo ? { ...f.repos, [repoPath(repo)]: id ?? "" } : f.repos });
  }

  // A space made from a folder (its + or its menu) goes in it: the first new space
  // on that machine, once Herdr has made it. Returns that space's id, also for
  // one made in no folder (a machine's +), so join leaves it alone.
  adopt(sp, now) {
    const want = shared("space-folders.new");


    if (!want) return null;
    // In no folder, Herdr picks the machine (the one in front): any will do.
    const on = (s) => !want.id || (s.machine ?? null) === (want.machine ?? null);
    const before = new Set(want.before), fresh = sp.find((s) => !before.has(s.id) && on(s));

    if (fresh || now > want.until) setShared("space-folders.new", null);


    if (!fresh) return null;
    const f = folders(want.machine);

    if (f.list.some((x) => x.id === want.id)) saveFolders(want.machine, { ...f, of: { ...f.of, [localId(fresh)]: want.id } });

    return fresh.id;
  }

  // A space made from the one in front (Herdr's new-space keys, the palette)
  // goes right under it (see settle): a new space that comes up in front
  // within a few seconds, on the same machine, the only one that appeared then.
  // Not one a + made (`made`), nor the spaces of a machine coming in.
  join(sp, now, made) {
    const fresh = sp.filter((s) => !this.known.has(s.id));
    for (const s of fresh) {
      this.known.add(s.id);

      if (fresh.length === 1 && s.id !== made && this.front) this.coming[s.id] = { at: now, from: this.front };
    }

    for (const [id, c] of Object.entries(this.coming)) if (now - c.at > 3000) delete this.coming[id];
    const front = sp.find((s) => s.active), c = front && this.coming[front.id];

    if (c) {
      delete this.coming[front.id];

      if ((front.machine ?? null) === c.from.machine) this.settle(sp, front, c.from);
    }
    // A space just made isn't where the next one comes from until it shows.

    if (front && !fresh.some((s) => s.id === front.id)) {
      const machine = front.machine ?? null, shown = this.seen.find((e) => e.id === front.id);
      this.front = { id: front.id, machine, folder: shown ? shown.folder : folderOf(front, folders(machine), panes()), near: this.near(front.id) };
    }
  }

  // A new space `s` under the space it was made from: in that one's folder, and
  // after it in Herdr's order, which the list keeps inside a folder (a checkout's
  // worktrees stay between them). space.move's index is where it ends up, from 1.
  settle(sp, s, from) {
    const f = folders(from.machine);

    if (from.folder && f.of[localId(s)] === undefined && f.list.some((x) => x.id === from.folder)) {
      saveFolders(from.machine, { ...f, of: { ...f.of, [localId(s)]: from.folder } });
    }
    const i = sp.findIndex((w) => w.id === from.id), j = sp.findIndex((w) => w.id === s.id);

    if (i >= 0 && j >= 0 && j !== i + 1) run("space.move", { id: s.id, index: j > i ? i + 2 : i + 1 });
  }

  // Where to go when this space closes: the space shown above it in the list,
  // else the one below. Spaces in folded folders don't count.
  near(id) {
    const list = this.seen.filter((e) => e.shown || e.id === id), i = list.findIndex((e) => e.id === id);

    return i < 0 ? null : (list[i - 1] ?? list[i + 1])?.id ?? null;
  }

  // The space in front is gone (closed): show the one above it in the list,
  // where Herdr picks by its own order, which folders don't change.
  closed(sp) {
    const was = this.front;


    if (!was?.id || sp.some((s) => s.id === was.id)) return;
    this.front = null;

    if (was.near && sp.some((s) => s.id === was.near)) run("space.select", { id: was.near });
  }

  saveFolder() {
    const { id, machine, fresh, overlay } = this.editing, f = folders(machine);
    const icon = this.icon.value().trim() || null;
    const name = this.name.value().trim(), path = this.path.value().trim() || null, match = this.match.value().trim() || null;
    // A folder deleted while its dialog was open isn't made again; a new one is made now.
    const list = fresh && !f.list.some((x) => x.id === id) ? [...f.list, { id, name: NEW_FOLDER, folded: false }] : f.list;
    saveFolders(machine, { ...f, list: list.map((x) => x.id === id ? { ...x, name: name || x.name, icon, path, match } : x) });
    closeOverlay(overlay);
  }

  // The system's file picker for an icon picture: home written as "~".
  chooseIcon(cx) {
    cx.spawn(async (cx) => {
      const picked = (await pickFiles({ prompt: "Use as icon" }))?.[0];

      if (!picked) return;
      this.icon.set_value(picked.startsWith(home()) ? `~${picked.slice(home().length)}` : picked);
      cx.notify();
    });
  }

  // The name, while it follows the start folder, set to that folder's last part.
  follow() {
    const part = lastPart(this.path.value());

    if (this.nameMirror && part && part !== this.name.value()) this.name.set_value(part);
  }

  // The system's folder picker, for this computer: home written as "~".
  choose(cx) {
    cx.spawn(async (cx) => {
      const picked = await pickFolder({ prompt: "Start new spaces in" });


      if (!picked) return;
      this.path.set_value(picked.startsWith(home()) ? `~${picked.slice(home().length)}` : picked);

      if (this.mirror) this.match.set_value(this.path.value());
      this.follow();
      cx.notify();
    });
  }

  // A machine's folders, each with its spaces and the machines it takes in,
  // then the spaces in none. A worktree goes where its checkout's space goes.
  // Every space goes in `seen` in this order, folded away (`hidden`) or not,
  // for the keys that step through the list.
  foldered(rows, machine, t, collapsed, { guests = [], nested = false, hidden = false, seen = [] } = {}) {
    const headed = new Set(); // repos whose heading is out (see gatherOrphans)
    // The heading goes above the first of its worktrees that shows.
    const under = (r) => {
      if (!r.under || collapsed || headed.has(r.g.repo)) return [];
      headed.add(r.g.repo);

      // Drawn as a space row: the repo's icon (read in a worktree; no tabs, so no
      // program icon), else its letter, in a color that stays the repo's.
      const hues = Object.values(MARK), fill = hues[[...r.g.repo].reduce((sum, c) => sum + c.charCodeAt(0), 0) % hues.length];

      return [this.tall(rowHeight({}), h_flex().id(`repo-${r.g.repo}`).h(rowHeight({})).flex_none().pl(indent(this.focusSpace ? null : r.folder, r.nested)).pr(8).gap(9).items_center().rounded(8).text_color(fill)
        .hover((s) => s.bg(t.hover))
        // A handle for the whole group, and the same target as its spaces.
        .on_mouse_down("left", () => { this.pressed = r.i; this.over = r.i; })
        .on_mouse_up("left", (_e, cx) => {
          if (this.pressed !== null && this.pressed !== r.i) this.drop(this.pressed, r.folder);
          this.pressed = null; this.over = null; this.overFolder = null;
          cx.stop_propagation();
          cx.notify();
        })
        .child(this.avatar({ ...r.w, tabs: [], name: r.under }, r.g, t, fill))
        .child(div().flex_1().min_w(0).truncate().child(r.under)))];
    };
    const draw = (r, folded) => {
      const away = folded || r.gone, mine = this.ag.bySpace.get(r.w.id) ?? [];
      seen.push({ id: r.w.id, shown: !away, folder: r.folder, hit: r.hit });
      // agent.next and agent.prev go to the agents that show first; Herdr adds the rest after them.

      if (!away) this.order.push(...this.showing(mine).map((a) => a.address));

      if (away) return [];

      if (collapsed) return [this.compact(r, t)];
      // An automation with its one agent takes one line, not two.
      const [only, more] = this.showing(mine);

      return r.automation && only && !more ? this.runRows(r, t, only) : [...under(r), this.tall(rowHeight(r), this.row(r, t, mine)), ...this.agentRows(r, t, mine)];
    };
    const f = folders(machine);
    const ps = panes();
    const list = this.focusFolder ? f.list.filter((x) => x.id === this.focusFolder.id) : f.list;
    let parent = null;
    const placed = rows.map((r) => {

      if (!r.tree || r.lead) {
        const kept = r.lead ? remembered(f, r.g.repo) : undefined;
        parent = r.automation ? AUTOMATIONS.id : kept !== undefined ? kept : folderOf(r.w, f, ps);
      }

      return { ...r, folder: parent, nested };
    });
    // Not in focus: it may show another of a repo's checkout spaces first.
    const repos = this.focusSpace ? null : remember(f.repos, placed);

    if (repos) saveFolders(machine, { ...f, repos });

    if (this.focusSpace) return placed.flatMap((r) => draw(r, false));

    return [
      ...list.flatMap((f, n) => {
        const inside = placed.filter((r) => r.folder === f.id);
        const visitors = guests.filter((g) => g.folder === f.id);
        const counted = [...inside, ...visitors.flatMap((g) => g.rows)];
        if (f.id === AUTOMATIONS.id && !counted.length) return [];
        // A search looks into a folded folder.
        const open = this.query || this.focusFolder ? { ...f, folded: false } : f, away = hidden || (open.folded && f.id !== AUTOMATIONS.id);

        return [
          ...(hidden || (f.id === AUTOMATIONS.id ? this.bare(counted) && Boolean(this.query) : this.bare(counted)) ? [] : [
            // A gap and a thin line show where the folder above ends.
            ...(n > 0 && !collapsed ? [this.tall(9, div().h(9).flex_none().flex().items_center().px(4).child(div().w_full().h(1).bg(t.border)))] : []),
            this.folderHead(open, n, machine, counted, t, collapsed, nested),
          ]),
          ...inside.flatMap((r) => draw(r, away)),
          ...visitors.flatMap((g) => this.machineSection(g.m, g.rows, t, collapsed, { nested: true, hidden: away, seen })),
        ];
      }),
      ...(this.focusFolder ? [] : placed.filter((r) => !r.folder).flatMap((r) => draw(r, hidden))),
    ];
  }

  folderHead(f, n, machine, inside, t, collapsed, nested = false) {
    const status = URGENT.find((s) => inside.some((r) => r.w.status === s));
    const target = this.pressed !== null && this.overFolder === f.id;
    const inFocus = this.focusFolder?.id === f.id && (this.focusFolder.machine ?? null) === (machine ?? null);
    // A folder dragged over this one: a line where it would go, as for spaces.
    const moving = this.moving, aimed = moving && moving.id !== f.id && this.overMove === f.id;
    // As tall as a space's row, with an 18px tile where a space has its avatar.
    const head = h_flex().relative().id(`folder-${f.id}`).h(collapsed ? 36 : 31).flex_none().px(collapsed ? 5 : 8).when(!collapsed, (el) => el.pl(indent(null, nested))).gap(9).items_center().rounded(8)
      .text_color(t.foreground).cursor_pointer()
      .when(target, (el) => el.bg(t.selected).border_1().border_color(t.accent))
      .when(!target, (el) => el.hover((s) => s.bg(t.hover)))
      .when(Boolean(moving) && moving.id === f.id && this.overMove !== f.id, (el) => el.opacity(0.5))
      .when(Boolean(aimed), (el) => el.child(div().absolute().left(0).right(0).h(2).bg(t.accent)
        .when(moving.index < n, (line) => line.bottom(0)).when(moving.index > n, (line) => line.top(0))))
      .on_mouse_down("left", () => { this.moving = { machine, id: f.id, index: n }; this.overMove = f.id; })
      .on_hover((over, cx) => {
        if (over) this.hoveredFolder = f.id;
        else if (this.hoveredFolder === f.id) this.hoveredFolder = null;
        cx.notify();
      })
      .on_mouse_move((_e, cx) => {

        if (this.pressed !== null && this.overFolder !== f.id) { this.overFolder = f.id; this.over = null; cx.notify(); }
        const over = this.moving && (this.moving.machine ?? null) === (machine ?? null) ? f.id : null;

        if (this.moving && this.overMove !== over) { this.overMove = over; cx.notify(); }
      })
      .on_mouse_up("left", (_e, cx) => {

        if (this.pressed !== null) this.drop(this.pressed, f.id);

        else if (this.moving && this.moving.id !== f.id && this.overMove === f.id) this.reorder(machine, this.moving.id, f.id);
        this.pressed = null; this.over = null; this.overFolder = null; this.moving = null; this.overMove = null;
        cx.notify();
      })
      // In a search every folder shows open: a fold would change nothing in view.
      .on_click(() => {
        if (f.id === AUTOMATIONS.id) this.openRuns();
        else if (!this.query) this.toggleFolder(machine, f.id);
      })
      .on_mouse_down("right", () => openOverlay({ mod: "my-space-folders", kind: "popup", width: 210,
        height: f.id === AUTOMATIONS.id ? 130 : 160, props: { folderMenu: f.id, machine } }));
    this.tall(collapsed ? 36 : 31, head);
    this.heads.set(head, { f, machine });
    // Built like a space's avatar, with the folder's emoji or the standard mark.
    const tile = h_flex().size(20).flex_none().rounded(5).items_center().justify_center().bg(f.color ? (MARK[f.color] ?? f.color) : f.icon && !isPicture(f.icon) ? "#073642" : t.dim)
      .child(isPicture(f.icon) ? (this.pics[f.icon.trim()] ? image(this.pics[f.icon.trim()]).size(14) : null)
        : f.icon ? div().max_w(19).overflow_hidden().text_size(11).text_color("#ffffff").child(f.icon)
        : svg("mods/workspace-chrome/folder.svg").size(11).text_color("#ffffff"));


    if (collapsed) return head.justify_center().child(tile);
    // The inbox counts its runs that wait to be read, folded or not.
    const inbox = f.id === AUTOMATIONS.id;
    const news = inbox ? inside.filter((r) => (this.ag.bySpace.get(r.w.id) ?? []).some(needsYou)).length : 0;

    return head
      .child(tile)
      .child(div().flex_1().min_w(0).truncate().font_bold().text_size(12 + size().text).text_color(f.color ? (MARK[f.color] ?? f.color) : t.foreground).child(f.name))
      // Folded, it still says when something in it is running (not with the filter on) or needs you.
      .when((f.folded || inbox) && status === "working" && !this.off.includes("working"), (el) => el.child(svg("mods/workspace-chrome/spinner.svg").size(11).flex_none().text_color(t.working).spin(900)))
      .when(!inbox && f.folded && Boolean(status) && status !== "working", (el) => el.child(div().flex_none().text_color(tone(t, status)).child(glyph(status))))
      .when(news > 0, (el) => el.child(div().id("automations-new").flex_none().text_size(11.5).text_color(tone(t, status === "blocked" ? "blocked" : "done")).child(`${news} new`)))
      .when(inFocus || this.hoveredFolder === f.id, (el) => el.child(div().id(`folder-focus-${f.id}`).size(16).flex_none().flex().items_center().justify_center().rounded(4).cursor_pointer()
        .text_color(inFocus ? t.accent : t.dim)
        .hover((s) => s.bg(t.raised).text_color(t.foreground))
        .tooltip(inFocus ? "Show all folders" : `Focus ${f.name}`)
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click((_e, cx) => { cx.stop_propagation(); this.toggleFolderFocus(machine, f.id); cx.notify(); })
        .child(svg("mods/my-space-folders/focus.svg").size(14))))
      .child(div().id(`folder-add-${f.id}`).flex_none().px(4).rounded(4).text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_click((_e, cx) => { cx.stop_propagation(); newSpaceIn(machine, f.id); }).child("+"))
      .when(!inbox, (el) => el.child(svg(`mods/workspace-chrome/chevron-${f.folded ? "right" : "down"}.svg`).size(11).flex_none().text_color(t.dim)));
  }

  // The automations' runs: each space the scheduler made, with its agent.
  runs() {
    const names = automationNames(terminals()), list = agents();

    return spaces().filter((w) => names.has(w.id))
      .map((w) => ({ w, name: w.named ? w.name : names.get(w.id), a: list.find((a) => a.space === w.id) ?? null }));
  }

  openRuns() {
    openOverlay({ mod: "my-space-folders", kind: "popup", width: 340, height: Math.min(480, Math.max(1, this.runs().length) * 30 + 10),
      props: { runs: true } });
  }

  // The popup: a click goes to the run, the x closes its session (Herdr asks first).
  runsView(t) {
    const runs = this.runs();

    return v_flex().id("runs").size_full().p(5).bg(t.popover).text_color(t.foreground).text_size(12.5).overflow_y_scrollbar()
      .when(!runs.length, (el) => el.child(div().h(30).px(8).flex().items_center().text_color(t.dim).child("No open runs")))
      .children(runs.map(({ w, name, a }) => h_flex().id(`popup-run-${w.id}`).h(30).flex_none().px(8).gap(9).items_center().rounded(6).cursor_pointer()
        .hover((s) => s.bg(t.hover))
        .on_click(() => {
          closeOverlay(this.popup);

          if (a) run("pane.focus", { pane: a.pane });
          else run("space.select", { id: w.id });
        })
        .child(div().flex_1().min_w(0).truncate().text_color(a && needsYou(a) ? t.foreground : t.muted).child(name))
        .when(Boolean(a?.since), (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child(duration(Date.now() - a.since))))
        .when(Boolean(a), (el) => el.child(div().flex_none().w(10).text_color(tone(t, a.status)).child(glyph(a.status))))
        .child(div().id(`popup-close-${w.id}`).flex_none().px(4).rounded(4).text_color(t.dim).tooltip("Close the session")
          .hover((s) => s.bg(t.raised).text_color(t.foreground))
          .on_click((_e, cx) => { cx.stop_propagation(); closeOverlay(this.popup); run("space.close", { id: w.id }); })
          .child("\u00d7"))));  }

  folderMenuView(t) {
    const { id, machine, overlay } = this.folderMenu;
    const item = (key, label, action) => div().id(key).h(30).px(10).flex().items_center().rounded(6).cursor_pointer()
      .hover((s) => s.bg(t.hover)).on_click(() => { closeOverlay(overlay); action(); }).child(label);
    const current = folders(machine).list.find((x) => x.id === id)?.color ?? null;
    const swatch = (color) => div().id(`folder-color-${color ?? "grey"}`).size(20).flex_none().rounded(10).cursor_pointer()
      .bg(color ? MARK[color] : t.dim).border_2().border_color(color === current ? t.foreground : t.popover)
      .hover((s) => s.border_color(t.muted)).on_click(() => { this.paint(machine, id, color); closeOverlay(overlay); });

    return v_flex().id("folder-menu").size_full().p(5).gap(1).bg(t.popover).text_color(t.foreground).text_size(12.5)
      .child(h_flex().px(8).pt(6).pb(8).gap(6).items_center().children([null, ...Object.keys(MARK)].map(swatch)))
      .child(item("folder-space", "New space here", () => newSpaceIn(machine, id)))
      .child(item("folder-edit", "Edit folder…", () => openOverlay({ mod: "my-space-folders", kind: "dialog", width: 460, props: { edit: id, machine } })))
      .when(id !== AUTOMATIONS.id, (menu) => menu.child(item("folder-delete", "Delete folder", () => {
        const f = folders(machine);
        saveFolders(machine, { list: f.list.filter((x) => x.id !== id), of: Object.fromEntries(Object.entries(f.of).filter(([, v]) => v !== id)) });
      })));
  }

  editView(t) {
    const { machine, overlay } = this.editing;
    const button = (...args) => dialogButton(t, ...args), field = (...args) => dialogField(t, ...args);

    return v_flex().id("folder-edit").w_full().p(20).gap(16).bg(t.popover).text_color(t.foreground)

      .on_key_down((e, cx) => { if (e.key === "escape") { closeOverlay(overlay); cx.stop_propagation(); } })
      .child(div().text_size(15).font_semibold().child("Edit folder"))
      .child(h_flex().gap(12)
        .child(div().flex_1().min_w(0).child(field("Name", this.name, null)))
        .child(div().w(210).flex_none().child(field("Icon (emoji or image)", this.icon, null,
          machine ? null : button("icon-choose", "Image…", false, (_e, cx) => this.chooseIcon(cx))))))
      .child(field("Start new spaces in", this.path, "Its + and New space here open a space there.",
        machine ? null : button("folder-choose", "Choose…", false, (_e, cx) => this.choose(cx))))
      .child(field("Collect spaces from", this.match,
        "Spaces working in these folders join this one. Comma-separated: a folder name like my-project, or a path like ~/code/client-*."))
      .child(h_flex().pt(4).gap(8).justify_end()
        .child(button("folder-cancel", "Cancel", false, () => closeOverlay(overlay)))
        .child(button("folder-save", "Save", true, () => this.saveFolder())));
  }

  // Spaces in order, each worktree space moved under its main checkout's.
  ordered(names) {
    const sp = spaces(), ps = panes();
    const ready = (w) => this.shown.has(w.id) || where(w, ps) in this.git || Date.now() - (this.born[w.id] ??= Date.now()) > 1500;

    for (const w of sp) if (!this.shown.has(w.id) && ready(w)) this.shown.add(w.id);
    const list = sp.map((w, i) => {
      const automation = names.get(w.id);
      return { w: automation && !w.named ? { ...w, name: automation } : w, i, automation, g: this.git[where(w, ps)] ?? null };
    }).filter((r) => this.shown.has(r.w.id));
    const mains = new Set(list.filter((r) => !r.automation && r.g && !r.g.linked).map((r) => r.g.repo));
    // Share the same parent names with the agent panel, including remote worktrees.
    const parentNames = new Map(list.filter(r => !r.automation && r.g && !r.g.linked).map(r => [r.g.repo, r.w.name]));
    const agentNames = Object.fromEntries(list.map(r => [r.w.id, !r.automation && r.g?.linked ? (parentNames.get(r.g.repo) || r.g.name) : r.w.name]));
    if (JSON.stringify(shared("workspace.agent-space-names")) !== JSON.stringify(agentNames)) {
      setShared("workspace.agent-space-names", agentNames);
    }
    const nested = (r) => !r.automation && r.g?.linked && mains.has(r.g.repo);
    const out = [];
    const placed = new Set(); // repos whose worktrees are listed (under the first of its spaces)
    for (const r of list) {

      if (nested(r)) continue;
      out.push({ ...r, tree: null });

      if (r.automation || !r.g || r.g.linked || placed.has(r.g.repo)) continue;
      placed.add(r.g.repo);
      const kids = list.filter((k) => nested(k) && k.g.repo === r.g.repo);
      kids.forEach((k, n) => out.push({ ...k, tree: n === kids.length - 1 ? "└─" : "├─" }));
    }

    return gatherOrphans(out);
  }

  // Whether a machine's spaces are still coming in.
  machineLoading(m) {
    const layout = machines().find(k => k.name === m)?.layout;

    return layout === "loading" || (!layout && this.machines.some(k => k.name === m && k.state === "connected"))
      || spaces().some(s => (s.machine ?? null) === m && !this.shown.has(s.id));
  }

  loadingRow(m, t, collapsed) {

    // The one busy indicator: the same ring as the tab bar, agents list and Ship bar.
    return h_flex().id(`machine-loading-${m ?? "local"}`).h(28).flex_none().px(8).gap(6).items_center().text_size(12).text_color(t.dim)
      .child(svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900))
      .when(!collapsed, (e) => e.child("Loading…"));
  }

  // A machine's header and, unless it's folded, its folders and spaces. In a
  // folder on this computer (`nested`) the header is indented like the
  // folder's spaces, and the machine's folders and spaces a step further (see indent).
  machineSection(m, mine, t, collapsed, { nested = false, guests = [], hidden = false, seen = [] } = {}) {
    const machine = this.machines.find(k => k.name === m);
    const connected = !m || machine?.state === "connected";
    // A search looks into a folded machine.
    const folded = this.folded.has(m) && !this.query;
    const head = h_flex().id(`machine-${m ?? "local"}`).h(26).flex_none().pl(collapsed ? 2 : nested ? 8 + STEP : 8).pr(collapsed ? 2 : 8).gap(7).items_center().text_size(11).text_color(t.dim)
      .cursor_pointer().hover(s => s.bg(t.hover))
      .on_click((_e, cx) => {

        if (this.query) return;
        folded ? this.folded.delete(m) : this.folded.add(m);
        localStorage.setItem("machines.folded", JSON.stringify([...this.folded]));
        cx.notify();
      })
      .child(svg(`mods/workspace-chrome/${m ? "server" : "monitor"}.svg`).size(13).flex_none())
      .when(!collapsed, el => el.child(div().flex_1().truncate().child(m ?? "This computer"))
        .when(!connected, el => el.child(div().flex_none().child((machine?.state ?? "asleep").replace(/_/g, " "))))
        .when(connected, el => el.child(div().id(`machine-folder-${m ?? "local"}`).flex_none().px(3).rounded(4).hover(s => s.bg(t.hover).text_color(t.foreground))
          .on_click((_e, cx) => { cx.stop_propagation(); this.newFolder(m); }).child(svg("mods/workspace-chrome/folder-plus.svg").size(12))))
        .when(connected, el => el.child(div().id(`machine-add-${m ?? "local"}`).flex_none().px(4).rounded(4).hover(s => s.bg(t.hover).text_color(t.foreground))
          .on_click((_e, cx) => { cx.stop_propagation(); newSpaceIn(m, null); }).child("+")))
        .child(div().size(6).rounded(3).flex_none().bg(connected ? t.ansi2 : t.dim))
        .child(svg(`mods/workspace-chrome/chevron-${folded ? "right" : "down"}.svg`).size(11).flex_none()));
    const empty = h_flex().id(`machine-new-${m ?? "local"}`).h(28).flex_none().pl(indent(null, nested)).pr(8).gap(7).items_center().rounded(7)
      .text_size(12).text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground))
      .on_click(() => newSpaceIn(m, null))
      .child(svg("mods/workspace-chrome/plus.svg").size(12)).when(!collapsed, el => el.child("New space there"));
    const body = mine.length || guests.length ? this.foldered(mine, m, t, collapsed, { guests, nested, hidden: hidden || folded, seen })
      : [this.machineLoading(m) ? this.loadingRow(m, t, collapsed) : empty];

    this.tall(26, head);
    // The one row under a machine with no spaces.
    if (!mine.length && !guests.length) this.tall(28, body[0]);

    return hidden || this.bare([...mine, ...guests.flatMap((g) => g.rows)]) ? [] : [head, ...(folded ? [] : body)];
  }

  // The rows, under a header per machine once one isn't this computer. A
  // machine a folder here takes in shows in that folder instead. `seen`
  // collects the spaces in this order (see foldered).
  grouped(t, collapsed, seen = []) {
    const all = terminals(), rowsInOrder = this.ordered(automationNames(all));
    const ordered = this.sift(focusRows(rowsInOrder, this.focusSpace), all);
    if (this.focusFolder) {
      const { machine } = this.focusFolder;

      return this.foldered(ordered.filter((r) => (r.w.machine ?? null) === machine), machine, t, collapsed, { seen });
    }
    if (this.focusSpace) {
      const anchor = ordered.find((r) => r.w.id === this.focusSpace);
      return anchor ? this.foldered(ordered, anchor.w.machine ?? null, t, collapsed, { seen }) : [];
    }

    const ps = panes();
    const automation = ordered.filter((r) => r.automation);
    const rows = ordered.filter((r) => !r.automation);
    // Decluttered: only show a machine header when that machine has spaces here.
    const remote = [...new Set(rows.map(r => r.w.machine).filter(Boolean))].sort();
    const guests = remote.map((m) => {
      const mine = rows.filter((r) => r.w.machine === m);

      return { m, rows: mine, folder: machineFolder(m, mine, ps) };
    });
    const housed = guests.filter((g) => g.folder);
    const loose = guests.filter((g) => !g.folder);
    const local = [...automation, ...rows.filter((r) => !r.w.machine)];

    if (!loose.length) {
      return this.machineLoading(null) && !local.length && !housed.length
        ? [this.loadingRow(null, t, collapsed)]
        : this.foldered(local, null, t, collapsed, { guests: housed, seen });
    }

    return [
      ...this.machineSection(null, local, t, collapsed, { guests: housed, seen }),
      ...loose.flatMap((g) => this.machineSection(g.m, g.rows, t, collapsed, { seen })),
    ];
  }

  // The folder-derived avatar: a folder's own icon (.herdr/icon.svg|png) first,
  // else the icon of the program running in the space, else the repo name's
  // first letter (falling back to the space name) on the color tile.
  avatar(w, g, t, fill) {
    const ps = panes();
    const committed = this.spaceIcon(w, ps);

    if (committed) {

      if (committed.tint) {

        return h_flex().size(18).flex_none().rounded(5).bg(fill).items_center().justify_center()
          .child(svg(committed.path).size(14).text_color("#ffffff"));
      }

      return h_flex().size(18).flex_none().rounded(5).items_center().justify_center()
        .child(image(committed.path).size(16));
    }
    const tabs = new Set((w.tabs ?? []).map((c) => c.id));
    const inSpace = ps.filter((p) => tabs.has(p.tab));
    const program = (inSpace.find((p) => p.program?.agent && p.program?.icon) ?? inSpace.find((p) => p.program?.icon))?.program;

    if (program?.icon) {

      if (program.tint) {

        return h_flex().size(18).flex_none().rounded(5).bg(fill).items_center().justify_center()
          .child(svg(program.icon).size(14).text_color("#ffffff"));
      }

      return h_flex().size(18).flex_none().rounded(5).items_center().justify_center()
        .child(image(program.icon).size(16));
    }
    const label = (g?.name?.[0] ?? w.name?.[0] ?? "?").toUpperCase();

    return h_flex().size(18).flex_none().rounded(5).bg(fill).items_center().justify_center().text_size(10.5).font_bold().text_color("#ffffff").child(label);
  }

  row({ w, i, g, tree, folder, nested, automation }, t, mine = []) {
    // With agent rows below, the selected one carries the highlight, not the space.
    const on = w.active && this.showing(mine).length === 0;
    const inFocus = this.focusSpace === w.id;
    const colors = shared("space.colors") ?? {};
    const color = colors[w.id] ?? "ansi6";
    const fill = color.startsWith("#") ? color : (MARK[color] ?? t[color]);
    // Every agent gets a row of its own (see agentRows), so this row never says "no agent".
    const repo = g && !tree && g.name.toLowerCase() !== w.name.toLowerCase() ? g.name : "";
    // Under its checkout a worktree's "feature-" says nothing, and the row is short.
    const label = tree ? w.name.replace(/^(feature|bugfix|hotfix|release|support)-/, "") : w.name;

    return v_flex()
      .relative()
      .id(`space-${w.id}`)
      .pl(indent(this.focusSpace ? null : folder, nested))
      .pr(8)
      .h(rowHeight({ tree }))
      .flex_none()
      .justify_center()
      .rounded(8)
      .when(on, (el) => el.bg(t.selected))
      .when(!on, (el) => el.hover((s) => s.bg(t.hover)))
      .when(this.pressed === i && this.over !== i, (el) => el.opacity(0.5))
      .when(this.pressed !== null && this.over === i && this.pressed !== i, (el) => el.child(
        div().absolute().left(0).right(0).h(2).bg(t.accent)
          .when(this.pressed < i, line => line.bottom(0))
          .when(this.pressed > i, line => line.top(0)),
      ))
      .on_mouse_down("left", () => {
        this.pressed = i;
        this.over = i;
      })
      .on_mouse_move((_e, cx) => this.dragOver(i, w, cx))
      .on_mouse_up("left", (_e, cx) => this.dragEnd(i, w, folder, cx))
      .on_mouse_down("right", () => this.menu(w))
      .on_hover((over, cx) => {
        if (over) this.hoveredSpace = w.id;
        else if (this.hoveredSpace === w.id) this.hoveredSpace = null;

        cx.notify();
      })
      .child(
        h_flex()
          .gap(9)
          .items_center()
          .when(Boolean(tree), el => el.pl(12).child(svg("mods/workspace-chrome/branch.svg").size(13).flex_none().text_color(t.dim)))
          .when(!tree, el => el.child(this.avatar(w, g, t, fill)))
          // The name takes the room left by the agent's state and the extra words.
          .child(div().min_w(0).truncate().text_color(fill)
            .when(!repo, (el) => el.flex_1())
            .when(Boolean(automation) || label !== w.name, (el) => el.tooltip(w.name)).child(label))
          .when(Boolean(repo), (el) => el.child(div().flex_1().min_w(0).truncate().text_right().text_size(11.5).text_color(t.dim).child(repo)))
          .when(this.hoveredSpace === w.id, (el) => el
            .child(this.rowButton(`tab-${w.id}`, "plus", "New tab", t, () => run("tab.new", { space: w.id })))
            .when(Boolean(g && !g.linked), (el) => el.child(this.rowButton(`worktree-${w.id}`, "branch", "Open or create a worktree", t, () => this.worktrees(w)))))
          .when(inFocus || this.hoveredSpace === w.id, (el) => el.child(div().id(`focus-${w.id}`).size(16).flex_none().flex().items_center().justify_center().rounded(4).cursor_pointer()
            .text_color(inFocus ? t.accent : t.dim)
            .hover((s) => s.bg(t.raised).text_color(t.foreground))
            .tooltip(inFocus ? "Show all spaces" : `Focus ${w.name} and its worktrees`)
            .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
            .on_click((_e, cx) => { cx.stop_propagation(); this.toggleFocus(w.id); cx.notify(); })
            .child(svg("mods/my-space-folders/focus.svg").size(14)))),
      );
  }

  compact({ w, i, automation }, t) {
    // With work filtered out, it is not news.
    const status = this.off.includes("working") && w.status === "working" ? null : w.status;

    return h_flex()
      .id(`space-${w.id}`)
      .h(26)
      .flex_none()
      .justify_center()
      .gap(4)
      .when(Boolean(automation), (el) => el.tooltip(w.name))
      .when(w.active, (el) => el.bg(t.raised))
      .hover((s) => s.bg(t.hover))
      .on_click(() => run("space.select", { id: w.id }))
      .child(div().text_color(w.active ? t.foreground : t.muted).child(String(i + 1)))
      .child(div().text_color(tone(t, status)).child(glyph(status)));
  }

  render() {
    // Dim text is too faint to read on this list: it takes the muted color.
    const base = theme(), t = { ...base, dim: base.muted };


    if (this.folderMenu) return this.folderMenuView(t);

    if (this.popup !== undefined) return this.runsView(t);


    if (this.editing) return this.editView(t);


    if (this.waitFor) return this.waitView(t);
    const collapsed = narrow();
    const palette = ["ansi6", "ansi3", "ansi4", "ansi5", "ansi2", "ansi1"];
    const sp = spaces();
    const ids = new Set(sp.map(p => p.id));
    if (this.focusSpace && !ids.has(this.focusSpace)) this.focusSpace = null;
    if (this.focusFolder && !folders(this.focusFolder.machine).list.some((x) => x.id === this.focusFolder.id)) this.focusFolder = null;
    const kept = Object.fromEntries(Object.entries(shared("space.colors") ?? {}).filter(([id]) => ids.has(id)));
    let changed = Object.keys(kept).length !== Object.keys(shared("space.colors") ?? {}).length;
    for (const p of sp) {

      if (kept[p.id] || p.name === "~") continue;
      const uses = c => Object.values(kept).filter(v => v === c).length;
      kept[p.id] = palette.reduce((best, c) => uses(c) < uses(best) ? c : best);
      changed = true;
    }

    if (changed) setShared("space.colors", kept);
    // While a space in a folder is dragged, a place to drop it out of the folder.
    const dragged = this.pressed !== null ? spaces()[this.pressed] : null;
    const leaving = Boolean(dragged && folderOf(dragged, folders(dragged.machine ?? null), panes()));
    const button = (id, icon, action) => div().id(id).size(26).flex_none().flex().items_center().justify_center().rounded(6)
      .hover(s => s.bg(t.hover).text_color(t.foreground)).on_click(action).child(svg(`mods/workspace-chrome/${icon}.svg`).size(14));
    const seen = [];
    this.order = [];
    this.query = collapsed ? "" : this.typed.trim();
    this.ps = panes();
    this.heights = new Map();
    this.heads = new Map();
    const tree = this.grouped(t, collapsed, seen);
    const flat = this.flat && !collapsed; // the rail keeps the tree

    if (flat) this.order = [];
    const rows = flat ? this.flatList(t, seen) : tree;
    const sticky = collapsed || flat ? null : topHead(rows.map((r) => ({ h: this.heights.get(r) ?? 0, head: this.heads.get(r) })), this.scroll.offset().y);
    this.seen = seen;
    setAgentOrder(this.order);    // A row that went while the pointer was on it (the filter, a fold) gets no leave.

    if (this.hoveredSpace && (collapsed || !seen.some((s) => s.id === this.hoveredSpace && s.shown))) this.hoveredSpace = null;
    if (this.hovered && !this.order.includes(this.hovered)) this.hovered = null;
    const pending = shared("decisions.pending") ?? 0;
    // Escape empties the search and gives the keyboard back; Enter goes to the first row (go).
    const search = h_flex().id("agents-search").flex_1().min_w(0).h(22).px(6).gap(5).items_center().rounded(6).bg(t.canvas ?? t.background)
      .border_1().border_color(this.query ? t.accent : t.input ?? t.border).cursor_text()
      .on_key_down((e, cx) => { if (e.key === "escape") { this.clearSearch(); cx.stop_propagation(); cx.notify(); } })
      .child(svg("mods/workspace-chrome/search.svg").size(12).flex_none().text_color(t.dim))
      .child(Input.new(this.search).flex_1().h_full().text_size(12).text_color(t.foreground))
      .when(Boolean(this.typed), el => el.child(div().id("agents-search-clear").flex_none().px(2).text_size(13).cursor_pointer()
        .hover(s => s.text_color(t.foreground)).on_click((_e, cx) => { this.clearSearch(); cx.notify(); }).child("×")));
    const toggle = (id, icon, tip, flip) => h_flex().id(id).flex_none().h(22).px(5).items_center().rounded(6).cursor_pointer()
      .border_1().border_color(t.border).text_color(t.dim)
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .tooltip(tip)
      .on_click((_e, cx) => { flip(); cx.notify(); })
      .child(svg(`mods/my-space-folders/${icon}.svg`).size(13).flex_none());
    // Puts the filter row away or back; lit while something is filtered, so a hidden row is not forgotten.
    const chips = toggle("agents-filters", "filter", `${this.noChips ? "Show" : "Hide"} the filters${this.filtering ? " (filtering now). Right-click: reset." : "."}`, () => this.toggleFilterRow())
      .when(this.filtering, (el) => el.border_color(t.accent).text_color(t.accent).bg(t.accent + "26"))
      .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); this.resetStates(); cx.notify(); });
    // The view's icon is where a click goes; the order's is the order now.
    const view = toggle("agents-view", this.flat ? "view-tabs" : "view-list", this.flat ? "Switch to spaces and tabs" : "Switch to the agent list", () => this.toggleView());
    const age = toggle("agents-age", this.oldest ? "sort-oldest" : "sort-youngest",
      this.oldest ? "Oldest first. Click for youngest first." : "Youngest first. Click for oldest first.", () => this.toggleAge());

    return v_flex().size_full().min_h(0).bg(t.chrome).font_family(".SystemUIFont").text_size(13 + size().text)
      .child(h_flex().h(31).pl(collapsed ? 6 : 10).pr(collapsed ? 6 : 10).gap(8).items_center().text_size(11.5).text_color(t.dim)
        .when(!collapsed, el => el.child(h_flex().flex_none().gap(3).child(view).child(age).child(chips)).child(search))
        .child(h_flex().gap(2)
          .when(!collapsed && !this.focusSpace, el => el.child(button("folder-new", "folder-plus", () => this.newFolder(null))))
          .when(!collapsed || !this.focusSpace, el => el.child(button("space-new", "plus", () => newSpaceIn(null, null))))
          // The rail has no header button (traffic lights), so it unfolds from here.
          .when(collapsed, el => el.child(button("sidebar-expand", "sidebar", () => run("layout.resize", { id: "sidebar", px: shared("sidebar.width") ?? 268 }))))))
      .when(!collapsed && !this.noChips, el => el.child(this.stateToggles(t)))
      .when(!collapsed && (localStorage.getItem("hide.before") ?? null) !== null, el => el.child(this.onlyBar(t)))
      .when(Boolean(this.focusSpace || this.focusFolder), el => el.child(this.focusBar(t, collapsed)))
      .when(pending > 0, el => el.child(h_flex().flex_none().px(collapsed ? 0 : 9).pb(2).when(collapsed, row => row.justify_center())
        .child(div().id("agent-decisions").px(7).py(3).flex_none().rounded(5).text_size(11).text_color(t.blocked).cursor_pointer()
          .tooltip(`Decisions (${pending})`).hover(s => s.bg(t.hover)).on_click(openDecisions)
          .child(collapsed ? `! ${pending}` : `Decisions (${pending})`))))
      // The plain list starts with its blocked group, so it needs no block over it.
      .when(!collapsed && !flat, el => { const block = this.needs(t); return block ? el.child(block) : el; })
      .child(v_flex().flex_1().min_h(0).relative()
        .child(v_flex().id("space-list").flex_1().min_h(0).px(collapsed ? 4 : 8).gap(collapsed ? 2 : 0).pb(14).overflow_y_scrollbar().mode("always").track_scroll(this.scroll)
        .on_size_change((s, cx) => { const width = s.width - 16; if (width !== this.width || s.height !== this.height) { this.width = width; this.height = s.height; cx.notify(); } })
        // Released anywhere but on a space or a folder: out of its folder.
        .on_mouse_up("left", (_e, cx) => {

          if (this.pressed !== null) this.drop(this.pressed, null);
          this.pressed = null; this.over = null; this.overFolder = null; this.moving = null; this.overMove = null;
          cx.notify();
        })
        .children(rows)
        .when(!rows.length && Boolean(this.query), el => el.child(div().id("agents-none").px(8).py(6).text_size(12).text_color(t.dim).child("No matches")))
        .when(leaving && !collapsed, el => el.child(div().id("folder-out").mt(6).h(34).flex_none().flex().items_center().justify_center()
          .rounded(8).border_1().border_dashed().border_color(this.overFolder === "out" ? t.accent : t.border)
          .text_size(12).text_color(this.overFolder === "out" ? t.foreground : t.dim)

          .on_mouse_move((_e, cx) => { if (this.overFolder !== "out") { this.overFolder = "out"; this.over = null; cx.notify(); } })
          .child("Drop here to take it out of its folder"))))
        // The folder whose rows are at the top keeps its name in view.
        .when(Boolean(sticky), el => el.child(h_flex().id("sticky-head").absolute().top(0).left(0).right(12).h(28).px(16).gap(9).items_center()
          .bg(t.chrome).border_b(1).border_color(t.border).font_bold().text_size(12 + size().text).cursor_pointer()
          .text_color(sticky.f.color ? (MARK[sticky.f.color] ?? sticky.f.color) : t.foreground)
          .on_click(() => { if (!this.query) this.toggleFolder(sticky.machine, sticky.f.id); })
          .child(div().flex_1().min_w(0).truncate().child(sticky.f.name)))));
  }
}
