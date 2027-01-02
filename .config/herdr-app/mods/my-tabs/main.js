import { View, div, svg, image } from "gpui-kit";
import { h_flex, ScrollHandle } from "gpui-base";
import { spaces, panes, terminals, agents, run, openOverlay, theme, window, shared, layout, settings } from "herdr";
import { expireWarrants, warrantStates } from "./warrant-waits.js";

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

// Tabs whose panes are only mods take the icon of the app they belong to.
const MOD_ICONS = { obsidian: "mods/obsidian/icon.svg", sudoku: "mods/sudoku/icon.svg" };

// Same as the agents mod: drops a status glyph, keeps a leading bracket or quote.
const clean = (s) => (s ?? "").replace(/^[^\p{L}\p{N}\p{Ps}\p{Pi}]+/u, "").replace(/^\[ [!.] \] /, "").trim();

function tabLabel(tab, lead) {
  if (tab.named) return tab.name;
  const prog = lead?.program?.name;
  const base = prog ?? tab.name;
  if (!lead?.program?.agent) return base;
  const live = clean(lead.title);
  // clean() would strip a path's leading ~ or /: test the title with only its status glyph gone.
  const path = /^[~/]|^[A-Za-z]:\\/.test((lead.title ?? "").replace(/^[^\p{L}\p{N}~/]+/u, ""));
  const telling = live && live !== lead.terminal && live !== prog && !path && !live.includes("@") && live.toLowerCase() !== lead.program.key;
  return telling ? live : base;
}

// Black or white text, whichever reads better on a program's background.
function inkOn(hex) {
  const lin = v => (v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  const [r, g, b] = [1, 3, 5].map(i => lin(parseInt(hex.slice(i, i + 2), 16)));
  const light = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return (light + 0.05) / 0.05 >= 1.05 / (light + 0.05) ? "#000000" : "#ffffff";
}

export default class Tabs extends View {
  init() {
    this.pressed = null;
    this.scroll = ScrollHandle.new();
    this.widths = {};
    try { this.panels = JSON.parse(localStorage.getItem("panels") ?? "{}"); } catch { this.panels = {}; }
    if (!this.panels || typeof this.panels !== "object" || Array.isArray(this.panels)) this.panels = {};
  }

  // The side panel is remembered per space: switching shows that space's choice
  // (closed if it never had one), and opening or closing it records it.
  syncPanel(space, panel, body, enabled) {
    if (!space || !panel) return;
    const now = panel.hidden ? null : body?.active ?? null;
    if (space.id !== this.space) {
      const first = this.space === undefined;
      this.space = space.id; this.pending = null;
      if (!(first && !(space.id in this.panels))) {
        const stored = this.panels[space.id] ?? null, want = enabled.includes(stored) ? stored : null;
        if (want !== now) {
          this.pending = { want, until: Date.now() + 1000 };
          if (want) { run("layout.select", { stack: "panel-body", child: want }); run("layout.show", { id: "panel" }); }
          else run("layout.hide", { id: "panel" });
          return;
        }
      }
    }
    // Until the restore lands (or something else won), the old state isn't a choice.
    if (this.pending) {
      if (this.pending.want !== now && Date.now() < this.pending.until) return;
      this.pending = null;
    }
    if (this.panels[space.id] === now) return;
    this.panels[space.id] = now;
    localStorage.setItem("panels", JSON.stringify(this.panels));
  }

  render(cx) {
    const t = theme();
    const space = spaces().find(p => p.active);
    const shown = space?.tabs ?? [];
    const stop = (_e, cx) => cx.stop_propagation();
    const button = (id, label, action) => div().id(id).size(26).flex_none().flex().items_center().justify_center().rounded(6).text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", stop).on_click(action).child(label);
    const all = terminals(), pending = warrantStates(all, agents);
    expireWarrants(this, cx, [...pending.values()].flatMap(s => s.waits));
    const allPanes = panes().map(p => pending.has(p.terminal) ? { ...p, status: pending.get(p.terminal).status } : p);
    const root = layout(), sidebar = find(root, "sidebar"), w = window();
    const focusMode = Array.isArray(shared("focus.hidden"));
    // Old saved rails and a dragged-narrow sidebar can be smaller than the window buttons.
    const lightsPadding = w?.platform === "macos" && w.titlebar === "none" && !w.fullscreen && root?.traffic_lights
      ? Math.max(10, (root.traffic_lights[0] + 64) / settings().zoom - (sidebar?.hidden ? 0 : sidebar?.size?.px ?? 0))
      : 10;
    const active = shown.findIndex(tab => tab.active);
    const selected = shown[active]?.id;
    const visible = allPanes.filter(p => p.tab === selected);
    const programColor = (visible.find(p => p.zoomed) ?? (visible.length === 1 ? visible[0] : null))?.program_background;
    const ink = programColor && inkOn(programColor);
    if (active >= 0 && (active !== this.activeIndex || selected !== this.selected)) {
      this.scroll.scroll_to_item(active);
    }
    this.activeIndex = active;
    this.selected = selected;
    // Hidden-tab counts: where the strip will rest once the active tab is revealed.
    const zoom = settings().zoom, GAP = 3;
    const sizes = shown.map(c => this.widths[c.id]);
    let hiddenLeft = 0, hiddenRight = 0;
    const view = this.scroll.viewport_size().width;
    if (view > 0 && sizes.every(x => x > 0)) {
      const starts = [], ends = [];
      let x = 0;
      sizes.forEach((wd, i) => { starts[i] = x; x += wd; ends[i] = x; x += GAP; });
      const total = x - GAP;
      if (total > view + 1) {
        let off = this.scroll.offset().x;
        if (active >= 0) { if (starts[active] < off) off = starts[active]; else if (ends[active] > off + view) off = ends[active] - view; }
        off = Math.min(Math.max(0, off), total - view);
        hiddenLeft = ends.filter(e => e <= off + 1).length;
        hiddenRight = starts.filter(st => st >= off + view - 1).length;
      }
    }
    const count = (id, label, n, index) => div().id(id).h(26).px(6).flex_none().flex().items_center().justify_center().rounded(6).text_size(11)
      .bg(t.raised).text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", stop).on_click(() => run("tab.select", { id: shown[index].id }))
      .tooltip(`${n} hidden tab${n === 1 ? "" : "s"}`).child(label);
    const captions = w?.buttons ? 3 * 29 : 0;
    const available = (this.rowWidth ?? Infinity) / settings().zoom - lightsPadding - 10 - captions - 2 * 29; // the + and ? buttons
    // Keep a readable active tab before spending width on the two panel captions.
    const labels = available >= 145 + 205;
    const tabRoom = Math.max(0, available - (focusMode ? 0 : labels ? 205 : 66));
    // A plan runner that only waits still reports work: its title or its blocked session says so.
    const held = p => p.app === "plan-runner" && (/^Plan runner waits:/.test(p.title ?? "") ||
      all.some(k => k.parent === p.terminal && k.state === "live" && ["blocked", "error"].includes(pending.get(k.address)?.status ?? k.status)));
    // A working runner reads its session's result itself, so that tab has no "done" dot.
    const runners = new Set(allPanes.filter(p => p.app === "plan-runner" && p.status === "working").map(p => p.terminal));
    const read = p => all.some(k => k.address === p.terminal && runners.has(k.parent));
    const affected = new Set(allPanes.filter(p => pending.has(p.terminal)).map(p => p.tab));
    const item = (tab, i) => {
      // Recompute only the affected tabs. A second pane may still need the person.
      const status = affected.has(tab.id) && ["blocked", "done", "working"].find(
        state => allPanes.some(p => p.tab === tab.id && p.status === state));
      const c = status ? { ...tab, status } : tab;
      const done = c.status === "done" ? allPanes.filter(p => p.tab === c.id && p.status === "done") : [];
      const taken = done.length > 0 && done.every(read);
      const busy = c.status === "working" ? allPanes.filter(p => p.tab === c.id && p.status === "working") : [];
      const waits = busy.length > 0 && busy.every(held);
      const lead = allPanes.find(p => p.tab === c.id && p.program?.agent) ?? allPanes.find(p => p.tab === c.id && p.program);
      const program = lead?.program;
      const modIcon = MOD_ICONS[allPanes.find(p => p.tab === c.id && p.mod)?.mod];
      const name = tabLabel(c, lead);
      const tabInk = c.active ? ink : null;
      return h_flex().id(`tab-${c.id}`).h(29).px(10).gap(7).rounded(7).items_center().flex_none().text_size(12.8)
        .border(1).border_color(c.active ? t.border : t.chrome).bg(c.active ? programColor ?? t.raised : t.chrome).text_color(c.active ? ink ?? t.foreground : t.muted)
        .when(c.active && Number.isFinite(tabRoom), el => el.max_w(tabRoom).tooltip(name))
        .on_size_change(({ width }, cx) => {
          const px = width / zoom;
          const changed = Math.abs((this.widths[c.id] ?? 0) - px) > 0.5;
          if (changed) this.widths[c.id] = px;
          if (i <= active) this.scroll.scroll_to_item(active);
          if (changed || i <= active) cx.notify();
        })
        .when(!c.active || !programColor, el => el.hover(s => s.bg(t.hover)))
        .on_mouse_down("left", (e, cx) => { cx.stop_propagation(); this.pressed = i; if (e.click_count === 2) run("tab.rename", { id: c.id }); })
        .on_mouse_up("left", () => {
          const from = this.pressed; this.pressed = null;
          if (from !== null && from !== i) run("tab.move", { id: shown[from].id, index: space.tabs.findIndex(x => x.id === c.id) + 1 });
          else run("tab.select", { id: c.id });
        })
        .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); openOverlay({ mod: "my-menu", kind: "popup", width: 200, props: { tab: "tab", target: { id: c.id, space: space.id } } }); })
        .when(Boolean(program?.icon), el => el.child(program.tint ? svg(program.icon).size(14).text_color(tabInk ?? t.muted) : image(program.icon).size(14)))
        .when(!program?.icon && Boolean(modIcon), el => el.child(image(modIcon).size(14)))
        .child(div().min_w(0).max_w(170).truncate().child(c.zoomed ? `${name} Z` : name))
        .when(c.status === "working" && !waits, el => el.child(svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(tabInk ?? t.working).spin(900)))
        .when(waits, el => el.child(div().id(`tab-waits-${c.id}`).flex_none().tooltip("The plan runner waits")
          .child(svg("mods/my-space-folders/hourglass.svg").size(13).text_color(tabInk ?? t.muted))))
        .when(c.status === "blocked" || (c.status === "done" && !taken), el => el.child(div().size(6).rounded(3).bg(tabInk ?? t[c.status])))
        .when(c.active, el => el.child(div().id(`close-${c.id}`).text_color(ink ?? t.dim).on_mouse_down("left", stop).on_click((_e, cx) => { cx.stop_propagation(); run("tab.close", { id: c.id }); }).child(svg("mods/pane/close.svg").size(12))));
    };
    const panel = find(root, "panel"), body = find(root, "panel-body");
    // The welcome's choice only governs Files and Changes.
    const enabled = [...(shared("workspace.panels") ?? ["files", "changes"]), "projects", "tab-notes", "runway", "automations", "ship-it-prs", "ship-it-issues", "ship-it-review"];
    if (!focusMode) this.syncPanel(space, panel, body, enabled);
    const panelButton = (id, label, icon) => {
      const on = panel && !panel.hidden && body?.active === id;
      return h_flex().id(`panel-${id}`).h(26).px(8).gap(5).flex_none().items_center().rounded(6)
        .text_size(12).bg(on ? t.selected : t.chrome).text_color(on ? t.foreground : t.muted)
        .hover(s => s.bg(t.hover)).on_mouse_down("left", stop)
        .on_click(() => {
          if (on) run("layout.hide", { id: "panel" });
          else { run("layout.select", { stack: "panel-body", child: id }); run("layout.show", { id: "panel" }); }
        }).accessibility_label(label).tooltip(label).child(svg(icon).size(14)).when(labels, el => el.child(label));
    };
    return h_flex().id("buvis-tab-row").size_full().min_w(0).px(10).pl(lightsPadding).gap(3).items_center().bg(t.chrome).border_b(1).border_color(t.border)
      .on_size_change(({ width }, cx) => {
        if (width === this.rowWidth) return;
        this.rowWidth = width;
        cx.notify();
      })
      .on_mouse_up("left", () => { this.pressed = null; })
      .on_scroll_wheel(e => { if (Math.abs(e.delta.y) >= 1) run(e.delta.y > 0 ? "tab.prev" : "tab.next"); })
      .when(hiddenLeft > 0, el => el.child(count("tabs-hidden-left", `‹ ${hiddenLeft}`, hiddenLeft, hiddenLeft - 1)))
      .child(div().relative().flex_initial().min_w(0).h_full()
        .child(h_flex().id("tab-scroll").min_w(0).h_full().items_center().gap(3).overflow_x_scroll().track_scroll(this.scroll)
          .on_size_change((_size, cx) => { if (active >= 0) { this.scroll.scroll_to_item(active); cx.notify(); } })
          .children(shown.map(item))))
      .when(hiddenRight > 0, el => el.child(count("tabs-hidden-right", `${hiddenRight} ›`, hiddenRight, shown.length - hiddenRight)))
      .child(button("tab-new", "+", () => openOverlay({ mod: "my-new-menu", kind: "popup", width: 450, height: 512 })))
      .child(div().flex_1())
      // Files, Changes and Runway open from the ship-it strip.
      .when(!focusMode, el => el
        .child(panelButton("projects", "Projects", "mods/bim-projects/projects.svg"))
        .child(panelButton("automations", "Automations", "mods/automations/automations.svg")))
      .child(button("guide", "?", () => run("mod.open", { name: "guide" })).tooltip("Guide and cheatsheet (⌘/)"))
      .when(w?.buttons, el => el.child(button("minimize", w.platform === "windows" ? svg("mods/my-tabs/win-min.svg").size(16) : "−", () => run("window.minimize")))
        .child(button("maximize", w.platform === "windows" ? svg(`mods/my-tabs/${w.maximized ? "win-restore" : "win-max"}.svg`).size(16) : "□", () => run("window.maximize")))
        .child(button("close-window", w.platform === "windows" ? svg("mods/my-tabs/win-close.svg").size(16) : svg("mods/pane/close.svg").size(13), () => run("window.close"))));
  }
}
