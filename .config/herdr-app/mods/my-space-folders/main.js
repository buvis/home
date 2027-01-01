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

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, ScrollHandle } from "gpui-base";
import { topHead } from "./comfort.js";
import { spaces, panes, focused, run, openOverlay, props, theme, shared, setShared, setAgentOrder, window, nextCommand, checking, settings } from "herdr";
import { QUIET, STATES } from "./agents.js";
import { remembered } from "./space-focus.js";
import { startReview, showReview, watchApproval, approvalHeader } from "./warrant-review.js";
import { expireWarrants } from "./warrant-waits.js";
import { MARK, size } from "./look.js";
import { listView } from "./list.js";
import { filterRow } from "./filters.js";
import { appFilter } from "./app-filter.js";
import { loopViews } from "./loops.js";
import { treeViews } from "./tree.js";
import { repoState } from "./repos.js";
import { attention } from "./attention.js";
import { agentRowViews } from "./agent-rows.js";
import { folderActions } from "./folder-actions.js";
import { AUTOMATIONS, folders, newSpaceIn, folderOf, saveFolders, narrow, where, NEW_FOLDER, lastPart, openDecisions } from "./model.js";

export { rule, glyph, tone } from "./model.js";

const STICKY_HEIGHT = 28;

export default class Spaces extends View {
  init(_props, cx) {
    this.scroll = ScrollHandle.new(); // keeps the list's offset across re-renders (wheel scroll jumped to top without it)
    // As an overlay of the sidebar: a folder's menu, or the dialog editing one.
    const { folderMenu, edit, wait, machine = null, fresh = false, overlay } = props() ?? {};

    if (props()?.approvalTerminal) return watchApproval(this, cx);
    if (props()?.warrant) return startReview(this, cx);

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
    this.focusBlock = null;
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
    this.hideApps = (localStorage.getItem("hide.apps") ?? "").split(",").filter(Boolean); // agent programs left out (app-filter.js)
    this.marked = []; // agents marked unavailable (the file that lib/agent-availability.mjs reads)
    this.flat = localStorage.getItem("agents.view") === "list"; // else the tree of spaces and tabs
    this.oldest = localStorage.getItem("agents.age") === "oldest"; // else youngest first, in both views
    this.needsOldest = localStorage.getItem("needs.age") !== "youngest"; // "Needs you": the longest wait first, until a click on the age button
    this.old = ["hide", "only"].find((m) => m === localStorage.getItem("agents.old")) ?? ""; // the clock filter, see outByAge
    this.filtersPaused = false;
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
      // Where you are, for the loops that stop (loops.js): a hidden sidebar does not render.
      this.loopMarks();
    });
    // "5h" turns "6h" with nothing else changing.
    cx.timer.every(60000, (cx) => { if (window()?.visible !== false) cx.notify(); });
    // The loops (loops.js): a read now, then the tick, which polls nothing while the window is hidden.
    this.refreshLoops(cx);
    this.loadMarks(cx);
    cx.timer.every(5000, (cx) => this.loadMarks(cx));
    cx.timer.every(10000, cx => this.loopTick(cx));
    this.refreshMachines(cx);
    // No machine or folder reads while the window is hidden (minimized, covered, on another Space).
    cx.timer.every(15000, cx => { if (window()?.visible !== false) this.refreshMachines(cx); });
    // Another screen may have changed them: read every machine's file again now and then.
    this.loadFolders(cx);
    cx.timer.every(15000, cx => { if (window()?.visible !== false) this.loadFolders(cx); });
    // What the Automations panel lists under Needs you (tree.js automationsBadge): a read now,
    // then each minute, and at once when the panel says that the list changed.
    this.autoHeard = shared("automations.needs");
    this.refreshAutomations(cx);
    cx.timer.every(60000, cx => { if (window()?.visible !== false) this.refreshAutomations(cx); });
    cx.timer.every(2000, cx => {
      const said = shared("automations.needs");

      // While the window is hidden the change waits, and the first look reads it.
      if (said !== this.autoHeard && window()?.visible !== false) { this.autoHeard = said; this.refreshAutomations(cx); }
    });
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
  // Youngest or oldest agents first: within a group of the list, within a space of the tree, and in "Needs you".
  toggleAge() {
    this.oldest = this.needsOldest = !this.oldest;
    for (const key of ["agents.age", "needs.age"]) localStorage.setItem(key, this.oldest ? "oldest" : "youngest");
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

  highlight(el, color, id) {
    this.highlighted = { el, id };
    return el.bg(color);
  }

  // Follow a jump, then keep a visible row in view as worktrees load above it.
  revealJump(rows, items) {
    const at = rows.indexOf(this.highlighted?.el);
    if (at < 0) { this.revealed = null; return; }
    const { id } = this.highlighted, tab = focused()?.tab, last = this.revealed;
    const y = this.scroll.offset().y;
    let top = 0;
    if (items) for (let i = 0; i < at; i++) top += items[i].h;
    this.revealed = { id, tab, top };
    if (last?.id === id && last.tab === tab) {
      if (last.top === top) return;
      // The person scrolled away from the previous position.
      if (last.top < y || last.top >= y + this.scroll.viewport_size().height) return;
    }

    // On the way up the sticky header would cover a row at the top edge.
    let start = at;
    if (items && top < y + STICKY_HEIGHT && topHead(items, top)) {
      let room = 0;
      while (start > 0 && room < STICKY_HEIGHT) room += items[--start].h;
    }
    this.scroll.scroll_to_item(start);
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

  render(cx) {
    // Dim text is too faint to read on this list: it takes the muted color.
    const base = theme(), t = { ...base, dim: base.muted };

    if (this.approvalTerminal) return approvalHeader(t);
    if (this.review) return showReview(this, cx, t);
    if (this.folderMenu) return this.folderMenuView(t);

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
    const out = dragged && folders(dragged.machine ?? null), repo = dragged && this.git[where(dragged, panes())]?.repo;
    const leaving = Boolean(dragged && (folderOf(dragged, out, panes()) || (repo && remembered(out, repo))));
    const button = (id, icon, action) => div().id(id).size(26).flex_none().flex().items_center().justify_center().rounded(6)
      .hover(s => s.bg(t.hover).text_color(t.foreground)).on_click(action).child(svg(`mods/workspace-chrome/${icon}.svg`).size(14));
    const seen = [];
    this.order = [];
    this.query = collapsed ? "" : this.typed.trim();
    this.ps = panes();
    this.heights = new Map();
    this.heads = new Map();
    this.highlighted = null;
    const tree = this.grouped(t, collapsed, seen);
    this.loadPreviews(cx, this.ag.list);
    this.checkIntents(cx);
    expireWarrants(this, cx, this.ag.list.flatMap(a => a.warrants));
    const sidebar = v_flex().size_full().min_h(0).bg(t.chrome).font_family(".SystemUIFont").text_size(13 + size().text);
    const pending = shared("decisions.pending") ?? 0;
    const divider = () => div().h(9).flex_none().flex().items_center().px(12).child(div().w_full().h(1).bg(t.border));
    const showBlocks = !collapsed && this.focusFolder?.id !== AUTOMATIONS.id;
    if (this.focusBlock) {
      const block = !collapsed && (this.focusBlock === "Loops" ? this.loopBlock(t) :
        this.focusBlock === "Warrants" ? this.warrants(t) : this.needs(t, pending));
      if (block) {
        this.order = this.ag.scoped.map(a => a.ask ?? a.address);
        setAgentOrder(this.order);
        this.seen = [...new Set(this.ag.scoped.map(a => a.space))].map(id => ({ id, shown: true }));
        return sidebar.pt(6)
          .child(this.focusBar(t, false))
          .child(v_flex().id("focused-block").flex_1().min_h(0).overflow_y_scrollbar().child(block));
      }
      this.focusBlock = null;
    }
    const flat = this.flat && !collapsed; // the rail keeps the tree

    if (flat) this.order = [];
    // Pin the Automations heading above the scroll area. Only the heading moves, before we measure the rows.
    const automations = !collapsed && tree.find((row) => this.heads.get(row)?.f.id === AUTOMATIONS.id);
    const automationHead = automations && this.heads.get(automations);
    const rows = flat ? [
      ...(automationHead && !automationHead.machine && !automationHead.f.folded
        ? this.automationAttentionRows(this.visibleAutomationNeeds(automationHead.f.name), t, false) : []),
      ...this.flatList(t, seen),
    ] : automations ? tree.filter((row) => row !== automations) : tree;
    const items = collapsed || flat ? null : rows.map((r) => ({ h: this.heights.get(r) ?? 0, head: this.heads.get(r) }));
    this.revealJump(rows, items);
    const sticky = items && topHead(items, this.scroll.offset().y);
    this.seen = seen;
    setAgentOrder(this.order);    // A row that went while the pointer was on it (the filter, a fold) gets no leave.

    if (this.hoveredSpace && (collapsed || !seen.some((s) => s.id === this.hoveredSpace && s.shown))) this.hoveredSpace = null;
    if (this.hovered && !this.order.includes(this.hovered)) this.hovered = null;
    // Escape empties the search and gives the keyboard back; Enter goes to the first row (go).
    const search = h_flex().id("agents-search").flex_1().min_w(72).h(22).px(6).gap(5).items_center().rounded(6).bg(t.canvas ?? t.background)
      .border_1().border_color(this.query ? t.accent : t.input ?? t.border).cursor_text()
      .on_key_down((e, cx) => { if (e.key === "escape") { this.clearSearch(); cx.stop_propagation(); cx.notify(); } })
      .child(svg("mods/workspace-chrome/search.svg").size(12).flex_none().text_color(t.dim))
      .child(Input.new(this.search).flex_1().h_full().text_size(12).text_color(t.foreground))
      .when(Boolean(this.typed), el => el.child(div().id("agents-search-clear").flex_none().px(2).text_size(13).cursor_pointer()
        .hover(s => s.text_color(t.foreground)).on_click((_e, cx) => { this.clearSearch(); cx.notify(); }).child("×")));
    const toggle = (id, icon, tip, flip) => h_flex().id(id).flex_none().h(22).px(5).items_center().rounded(6).cursor_pointer()
      .border_1().border_color(t.border).text_color(t.dim)
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .tooltip(tip).accessibility_label(tip).role("button")
      .on_click((_e, cx) => { flip(); cx.notify(); })
      .child(svg(icon).size(13).flex_none());
    const filterTip = this.filtersPaused ? "Resume filters. Right-click to reset." :
      this.filtering ? "Pause filters. Right-click to reset." : "No filters set";
    const filters = toggle("agents-filters", "mods/my-space-folders/filter.svg", filterTip, () => this.toggleFilters())
      .disabled(!this.hasFilters)
      .when(this.filtering, (el) => el.border_color(t.accent).text_color(t.accent).bg(t.accent + "26"))
      .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); this.resetStates(); cx.notify(); });
    const chips = toggle("agents-filter-row", `mods/workspace-chrome/chevron-${this.filterRowHidden ? "right" : "down"}.svg`,
      this.filterRowHidden ? "Show filter controls" : "Hide filter controls", () => this.toggleFilterRow());
    // The view's icon is where a click goes; the order's is the order now.
    const view = toggle("agents-view", `mods/my-space-folders/${this.flat ? "view-tabs" : "view-list"}.svg`, this.flat ? "Switch to spaces and tabs" : "Switch to the agent list", () => this.toggleView());
    const age = toggle("agents-age", `mods/my-space-folders/${this.oldest ? "sort-oldest" : "sort-youngest"}.svg`,
      this.oldest ? "Oldest first. Click for youngest first." : "Youngest first. Click for oldest first.", () => this.toggleAge());

    return sidebar
      .child(h_flex().flex_none().min_h(31).flex_wrap().px(collapsed ? 6 : 10).gap(5).items_center().text_size(11.5).text_color(t.dim)
        .when(!collapsed, el => el.child(h_flex().flex_none().gap(3).child(view).child(age).child(filters).child(chips)).child(search))
        .child(h_flex().flex_none().gap(2)
          .when(!collapsed && !this.focusSpace, el => el.child(button("folder-new", "folder-plus", () => this.newFolder(null))))
          .when(!collapsed || !this.focusSpace, el => el.child(button("space-new", "plus", () => newSpaceIn(null, null))))
          // The rail has no header button (traffic lights), so it unfolds from here.
          .when(collapsed, el => el.child(button("sidebar-expand", "sidebar", () => run("layout.resize", { id: "sidebar", px: shared("sidebar.width") ?? 268 }))))))
      .when(!collapsed && !this.filterRowHidden, el => el.child(this.stateToggles(t)))
      .when(!collapsed && this.filtering && (localStorage.getItem("hide.before") ?? null) !== null, el => el.child(this.onlyBar(t)))
      .when(Boolean(this.focusSpace || this.focusFolder), el => el.child(this.focusBar(t, collapsed)))
      .when(collapsed && pending > 0, el => el.child(h_flex().flex_none().pb(2).justify_center()
        .child(div().id("agent-decisions").px(7).py(3).rounded(5).text_size(11).font_medium().bg(t.solid).text_color(t.solid_foreground)
          .tooltip(`Decisions (${pending})`).cursor_pointer().hover(s => s.opacity(0.88)).on_click(openDecisions).child(`! ${pending}`))))
      .when(showBlocks, el => { const block = this.warrants(t); return block ? el.child(block).child(divider()) : el; })
      .when(showBlocks, el => { const block = this.needs(t, pending); return block ? el.child(block).child(divider()) : el; })
      // Every loop, together (loops.js).
      .when(showBlocks, el => { const block = this.loopBlock(t); return block ? el.child(block) : el; })
      .when(Boolean(automations), el => el.child(automations.mx(8)))
      .child(v_flex().flex_1().min_h(0).relative()
        .child(v_flex().id("space-list").flex_1().min_h(0).px(collapsed ? 4 : 8).gap(collapsed ? 2 : 0).pb(14).overflow_y_scrollbar().mode("always").track_scroll(this.scroll)
        .on_size_change((s, cx) => { const width = s.width / (settings()?.zoom ?? 1) - 16; if (width !== this.width || s.height !== this.height) { this.width = width; this.height = s.height; cx.notify(); } })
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
        .when(Boolean(sticky), el => el.child(h_flex().id("sticky-head").absolute().top(0).left(0).right(12).h(STICKY_HEIGHT).px(16).gap(9).items_center()
          .bg(t.chrome).border_b(1).border_color(t.border).font_bold().text_size(12 + size().text).cursor_pointer()
          .text_color(sticky.f.color ? (MARK[sticky.f.color] ?? sticky.f.color) : t.foreground)
          .on_click(() => { if (!this.query) this.toggleFolder(sticky.machine, sticky.f.id); })
          .child(div().flex_1().min_w(0).truncate().child(sticky.f.name)))));
  }
}

// The other view, the filter row and the rest of the sidebar's methods live in files of their own.
for (const part of [listView, filterRow, appFilter, loopViews, treeViews, repoState, attention, agentRowViews, folderActions]) Object.defineProperties(Spaces.prototype, Object.getOwnPropertyDescriptors(part));
