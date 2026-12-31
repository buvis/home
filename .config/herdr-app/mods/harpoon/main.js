// Harpoon for Herdr, after ThePrimeagen's harpoon.nvim: a short, ordered list
// of the places you keep going back to, and one key to get to each.
//
// A mark is whatever has focus when you add it (a terminal, an agent, a mod
// pane). The list is one for the whole app, kept in shared state, so a jump
// crosses spaces and tabs.
//
// Open it with `mod.open:harpoon` (a key in keys.json, or a leader key). In
// the popup: a add · 1-9 jump · j/k + Enter · d remove · J/K reorder · Esc.
// Other mods can skip the menu: openOverlay({ mod: "harpoon", kind: "popup",
// width: 2, height: 2, frame: "none", props: { action: "add" } }) or
// { action: "jump", slot: 2 } acts and closes at once. Sizes must be over 1:
// an overlay size of 1 or less is a share of the window, not pixels.

import { dialogClose } from "./dialog-close.js";
import { View, div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { run, props, closeOverlay, focused, panes, spaces, terminals, theme, shared, setShared, notify, home } from "herdr";
import { KEY, markFrom, add, removeAt, move, resolve, jumpArgs, titleOf, shortPath, sanitize } from "./core.js";

const MODIFIERS = ["shift", "control", "alt", "platform", "function"];

function marks() {
  return sanitize(shared(KEY));
}

function save(list) {
  setShared(KEY, list);
}

function close() {
  const id = props()?.overlay;
  if (id) closeOverlay(id);
}

/** Marks what has focus under the popup. Returns a message for the person. */
function addFocused() {
  const mark = markFrom(focused(), panes());
  if (!mark) return { level: "warning", text: "Nothing focused to mark" };
  const r = add(marks(), mark);
  if (!r.existed) save(r.marks);
  return { level: "success", text: `${r.existed ? "Already" : "Marked"} ${r.slot} · ${mark.title}`, slot: r.slot };
}

/** Closes the popup, then focuses the mark: the popup must be gone first or
 *  the keyboard comes back to it instead of the pane. */
function jump(slot) {
  const list = marks();
  const mark = list[slot - 1];
  close();
  if (!mark) return;
  const args = jumpArgs(mark, resolve(mark, panes(), spaces()), terminals());
  if (!args) {
    notify({ title: "Harpoon", body: `${slot} · ${mark.title} is gone`, level: "warning", timeout: 2500 });
    return;
  }
  run("pane.focus", args);
}

export default class Harpoon extends View {
  init(_props, cx) {
    this.sel = 0;
    this.flash = null;
    const p = props() ?? {};
    // Headless use: act and close without drawing a menu.
    this.headless = p.action === "add" || p.action === "jump";
    if (p.action === "add") {
      const r = addFocused();
      close();
      notify({ title: "Harpoon", body: r.text, level: r.level, timeout: 1500 });
      return;
    }
    if (p.action === "jump") {
      jump(Number(p.slot) || 1);
      return;
    }
    this.handle = cx.focus_handle();
    this.handle.focus();
    // Start on the mark you're in, so j/k move from where you are.
    const here = markFrom(focused(), panes());
    const list = marks();
    const i = here ? list.findIndex((m) => (m.terminal && m.terminal === here.terminal) || (!m.terminal && m.pane === here.pane)) : -1;
    if (i >= 0) this.sel = i;
  }

  key(e, cx) {
    const m = e.modifiers;
    if (m.control || m.platform || m.alt) return;
    const list = marks();
    const k = e.key;
    const ch = e.key_char ?? "";
    const clampSel = (n) => { this.sel = Math.max(0, Math.min(n, list.length - 1)); };
    if (/^[1-9]$/.test(k) && !m.shift) return jump(Number(k));
    if (k === "a") {
      const r = addFocused();
      this.flash = r.text;
      if (r.slot) this.sel = r.slot - 1;
    } else if (k === "enter" || k === "l") {
      if (list.length) return jump(this.sel + 1);
    } else if (k === "q") {
      return close();
    } else if ((k === "j" || k === "down") && !m.shift) {
      clampSel(this.sel + 1);
    } else if ((k === "k" || k === "up") && !m.shift) {
      clampSel(this.sel - 1);
    } else if (k === "g" && !m.shift) {
      this.sel = 0;
    } else if (k === "g" || ch === "G") {
      clampSel(list.length - 1);
    } else if ((k === "j" && m.shift) || ch === "J") {
      const r = move(list, this.sel, 1);
      save(r.marks);
      this.sel = r.index;
    } else if ((k === "k" && m.shift) || ch === "K") {
      const r = move(list, this.sel, -1);
      save(r.marks);
      this.sel = r.index;
    } else if (k === "d" || k === "x" || k === "backspace" || k === "delete") {
      if (!list.length) return;
      const gone = list[this.sel];
      save(removeAt(list, this.sel));
      this.flash = `Removed ${gone.title}`;
      this.sel = Math.max(0, Math.min(this.sel, list.length - 2));
    } else {
      return;
    }
    cx.notify();
  }

  row(mark, i, t, home_) {
    const live = resolve(mark, panes(), spaces());
    const selected = i === this.sel;
    const p = live?.pane;
    const title = p ? titleOf(p) : mark.title;
    const where = live
      ? [live.space?.name, live.tab && (live.tab.named ? live.tab.name : `tab ${live.tab.index}`)].filter(Boolean).join(" › ")
      : "gone";
    const folder = p?.cwd ? shortPath(p.cwd, home_) : "";
    const status = p?.status;
    return h_flex()
      .id(`mark-${i}`)
      .gap(10).px(10).h(34).items_center().rounded(6)
      .when(selected, (el) => el.bg(t.selected))
      .hover((s) => s.bg(selected ? t.selected : t.hover))
      .on_click((_e, _cx) => jump(i + 1))
      .child(div().w(16).text_color(live ? t.accent : t.dim).font_semibold().child(String(i + 1)))
      .child(div().w(8).h(8).rounded(4).bg(status ? (t[status] ?? t.unknown) : "#00000000"))
      .child(div().flex_1().truncate().text_color(live ? t.foreground : t.dim).child(title))
      .child(div().max_w(150).truncate().text_size(12).text_color(t.muted).child(folder))
      .child(div().max_w(170).truncate().text_size(12).text_color(live ? t.dim : t.blocked).child(where));
  }

  // Each button does what its key does, so both go through key().
  buttons(t, count) {
    const selected = this.sel >= 0 && this.sel < count;
    const button = (id, label, key, shift = false, main = false, enabled = selected) => h_flex().id(id).h(32).px(14).items_center().rounded(8)
      .border_1().border_color(main ? t.solid : t.input).bg(main ? t.solid : t.raised).text_color(main ? t.solid_foreground : t.foreground)
      .when(!enabled, el => el.disabled(true).opacity(0.45))
      .when(enabled, el => el.cursor_pointer().hover(s => s.opacity(0.88))
        .on_click((_e, cx) => this.key({ key, modifiers: { shift } }, cx))).child(label);
    return h_flex().flex_none().gap(8).items_center()
      .child(button("hp-add", "Add focused", "a", false, false, true))
      .child(button("hp-remove", "Remove", "d"))
      .child(button("hp-up", "Move up", "k", true, false, selected && this.sel > 0))
      .child(button("hp-down", "Move down", "j", true, false, selected && this.sel < count - 1))
      .child(div().flex_1())
      .child(button("hp-open", "Open", "enter", false, true));
  }

  render(_cx) {
    if (this.headless) return div();
    const t = theme();
    const list = marks();
    const h = home();
    return v_flex()
      .id("harpoon").font_family(".SystemUIFont")
      .track_focus(this.handle)
      .on_key_down((e, cx) => {
        cx.stop_propagation();
        if (MODIFIERS.includes(e.key)) return;
        this.key(e, cx);
      })
      .size_full().p(18).gap(8).bg(t.popover).text_size(13)
      .child(h_flex().gap(8).items_center()
        .child(div().text_size(15).font_semibold().text_color(t.foreground).child("Harpoon"))
        .child(div().flex_1().min_w(0).text_size(11).text_color(t.dim).truncate().child(this.flash ?? ""))
        .child(dialogClose(t, "hp-close", (_e, cx) => this.key({ key: "q", modifiers: { shift: false } }, cx))))
      .child(list.length
        ? v_flex().id("marks").flex_1().gap(2).overflow_y_scrollbar()
          .children(list.map((m, i) => this.row(m, i, t, h)))
        : v_flex().flex_1().items_center().justify_center().gap(6)
          .child(div().text_color(t.muted).child("No marks yet"))
          .child(div().text_size(12).text_color(t.dim).child("Click Add focused to mark the current pane.")))
      .child(this.buttons(t, list.length));
  }
}
