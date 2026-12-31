// Alt-Tab for spaces. Two roles, told apart by props().overlay:
// - an empty floating block in the layout that records which space is shown
//   and answers space-switch.back (ctrl-q tab);
// - a dialog of cards for the last ten spaces (ctrl-q shift-tab).
import { dialogClose } from "./dialog-close.js";
import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import {
  agents, closeOverlay, focused, hc, nextCommand, panes, props, run, setShared, shared, spaces, terminals, theme,
} from "herdr";
import { previous, recent, tailOf, visit } from "./mru.js";

const MRU = "space-switch.mru";
const COLUMNS = 2;
const LINES = 5;
const CONTEXT = "SpaceSwitch";
const liveIds = () => spaces().map((s) => s.id);

// The terminal a card previews: an agent in the space's shown tab, else its first terminal.
function previewOf(space) {
  const tab = space.tabs.find((t) => t.active) ?? space.tabs[0];
  const agent = agents().find((a) => a.tab === tab?.id);
  return agent?.address ?? panes().find((p) => p.tab === tab?.id && p.terminal)?.terminal ?? null;
}

export default class SpaceSwitch extends View {
  init(_props, cx) {
    this.overlay = props()?.overlay;
    if (this.overlay) return this.initCards(cx);
    // Focus can change between redraws, so look now and then too.
    cx.timer.every(300, () => this.track());
    cx.spawn(async (cx) => {
      for (;;) {
        if ((await nextCommand()) === "back") this.back();
        cx.notify();
      }
    });
  }

  track() {
    const id = focused()?.space;
    const mru = shared(MRU) ?? [];
    if (id && mru[0] !== id) setShared(MRU, visit(mru, id, liveIds()));
  }

  back() {
    this.track();
    const id = previous(shared(MRU) ?? [], liveIds(), focused()?.space);
    if (id) run("space.select", { id });
  }

  initCards(cx) {
    // Fixed at open, so cards do not move under the selection.
    this.ids = recent(shared(MRU) ?? [], liveIds());
    // Opens on the previous space, as Alt-Tab does.
    this.at = this.ids.length > 1 ? 1 : 0;
    this.text = {};
    this.handle = cx.focus_handle();
    this.handle.focus();
    cx.timer.after(300, () => this.handle.focus());
    // Herdr's focus traversal takes Tab before on_key_down, so bind it.
    cx.bind_keys([
      { keystroke: "tab", action: "space_switch::next", context: CONTEXT },
      { keystroke: "shift-tab", action: "space_switch::prev", context: CONTEXT },
    ]);
    for (const id of this.ids) {
      cx.spawn(async (cx) => {
        const space = spaces().find((s) => s.id === id);
        const terminal = space && previewOf(space);
        if (!terminal) return;
        try {
          const r = await hc(["read", terminal, "--lines", "60"]);
          this.text[id] = r.code === 0 ? tailOf(r.stdout, LINES) : ["(no preview)"];
        } catch {
          this.text[id] = ["(no preview)"];
        }
        cx.notify();
      });
    }
  }

  step(by, cx) {
    const n = this.ids.length;
    this.at = (this.at + by + n) % n;
    cx.notify();
  }

  go(id) {
    closeOverlay(this.overlay);
    if (id) run("space.select", { id });
  }

  key(e, cx) {
    const by = { h: -1, left: -1, l: 1, right: 1, j: COLUMNS, down: COLUMNS, k: -COLUMNS, up: -COLUMNS }[e.key];
    if (by) this.step(by, cx);
    else if (e.key === "enter") this.go(this.ids[this.at]);
    else if (e.key === "escape") this.go(null);
    else return;
    cx.stop_propagation();
  }

  card(t, space, i) {
    const on = i === this.at;
    const tab = space.tabs.find((x) => x.active);
    const names = agents().filter((a) => a.space === space.id).map((a) => a.program?.name ?? "agent");
    // A plan runner that only waits still reports work: a space with no other work is not at work.
    const waits = a => a.app === "plan-runner" && (/^Plan runner waits:/.test(a.title ?? "") || terminals().some(k => k.parent === a.address && k.state === "live" && (k.status === "blocked" || k.status === "error")));
    const busy = agents().filter(a => a.space === space.id && a.status === "working");
    const status = space.status === "working" && busy.length && busy.every(waits) ? "idle" : space.status;
    const glyph = status === "working"
      ? svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900)
      : div().w(12).flex_none().text_color(t[status] ?? t.dim).child(status === "idle" ? "○" : status ? "●" : "·");
    return v_flex()
      .id(`card-${space.id}`)
      .flex_1()
      .min_w(0)
      .h(112)
      .p(8)
      .gap(3)
      .rounded(8)
      .border(2)
      .border_color(on ? t.accent : t.border)
      .bg(on ? t.hover : t.surface)
      .cursor_pointer()
      .on_click(() => this.go(space.id))
      .child(h_flex().gap(6).items_center()
        .child(glyph)
        .child(div().flex_1().truncate().font_semibold().text_color(t.foreground).child(space.name))
        .child(div().text_size(10).text_color(t.dim).child(space.active ? "here" : space.machine ?? "")))
      .child(div().truncate().text_size(10.5).text_color(t.muted)
        .child([tab?.name, space.branch, ...names].filter(Boolean).join(" · ")))
      .children((this.text[space.id] ?? []).map((line) =>
        div().truncate().font_family("JetBrains Mono").text_size(9.5).text_color(t.dim).child(line)));
  }

  render() {
    if (!this.overlay) {
      this.track();
      return div();
    }
    const t = theme();
    const byId = new Map(spaces().map((s) => [s.id, s]));
    const cards = this.ids.map((id, i) => [byId.get(id), i]).filter(([s]) => s);
    const rows = [];
    for (let i = 0; i < cards.length; i += COLUMNS) rows.push(cards.slice(i, i + COLUMNS));
    return v_flex()
      .id("space-switch").font_family(".SystemUIFont")
      .track_focus(this.handle)
      .key_context(CONTEXT)
      .on_action("space_switch::next", (_e, cx) => this.step(1, cx))
      .on_action("space_switch::prev", (_e, cx) => this.step(-1, cx))
      .on_key_down((e, cx) => this.key(e, cx))
      .w_full()
      .p(14)
      .gap(8)
      .bg(t.popover)
      .text_size(12)
      .child(h_flex().items_center().gap(10)
        .child(div().flex_1().text_size(15).font_semibold().text_color(t.foreground).child("Recent spaces"))
        .child(div().text_size(11).text_color(t.dim).child("h j k l · Tab · Enter"))
        .child(dialogClose(t, "switch-close", () => this.go(null))))
      .children(rows.map((row) =>
        h_flex().gap(8)
          .children(row.map(([space, i]) => this.card(t, space, i)))
          // An empty half keeps a lone last card the width of the others.
          .when(row.length < COLUMNS, (el) => el.child(div().flex_1()))));
  }
}
