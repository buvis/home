// Cheatsheet and guides for this setup. The cheatsheet reads the live keys and the
// Ctrl-Q table; the guides are docs/<name>.md. Opens as a dialog or as a tab.
import { View, div } from "gpui-kit";
import { h_flex, v_flex, Input, InputState, TextView } from "gpui-base";
import { appHome, closeOverlay, keys, props, readTextFile, run, shared, theme } from "herdr";
import { TOPICS, parsePrefix, groupKeys, filterGroups, stripComments } from "./cheat.js";

export default class Guide extends View {
  init(_props, cx) {
    this.topic = "cheat";
    this.query = "";
    this.docs = {};
    this.prefix = [];
    this.input = InputState.new({ placeholder: "Search…" });
    this.input.on("change", (_e, cx) => { this.query = this.input.value(); cx.notify(); });
    this.input.focus();
    cx.timer.after(600, () => this.input.focus());
    cx.spawn(async (cx) => {
      // readTextFile resolves null for a missing file.
      const read = (path) => readTextFile(`${appHome()}/mods/${path}`)
        .then((text) => text ?? `Cannot read mods/${path}: no such file`, (e) => `Cannot read mods/${path}: ${e}`);
      const table = parsePrefix(await read("prefix/main.js"));
      this.prefix = table.length ? table : [["Ctrl-Q", [["?", "Cannot read the table in mods/prefix/main.js"]]]];
      for (const [, id] of TOPICS) this.docs[id] = stripComments(await read(`guide/docs/${id}.md`));
      cx.notify();
    });
  }

  cheatsheet(t, groups) {
    return v_flex().gap(16)
      .child(div().text_size(18).font_semibold().child("Cheatsheet"))
      .when(!groups.length, (el) => el.child(div().text_color(t.muted).child("No key matches.")))
      .children(groups.map(([title, rows]) =>
        v_flex().gap(2)
          .child(div().text_size(11).font_semibold().text_color(t.dim).mb(2).child(title.toUpperCase()))
          .children(rows.map(([key, label]) =>
            h_flex().gap(12).py(2)
              .child(div().w(190).flex_none().text_color(t.accent).child(key))
              .child(div().flex_1().min_w(0).child(label))))));
  }

  doc(t, id, text) {
    let view = TextView.markdown(`guide-${id}`, text).raw_html(false).selectable(true).scrollable(false).w_full().text_color(t.foreground);
    const q = this.query.toLowerCase();
    if (q.length > 1) {
      const low = text.toLowerCase();
      for (let at = low.indexOf(q); at >= 0; at = low.indexOf(q, at + q.length)) view = view.highlight_range(at, at + q.length, t.selection);
    }
    return view;
  }

  render() {
    const t = theme();
    const q = this.query.toLowerCase();
    const groups = filterGroups([...this.prefix, ...groupKeys(keys(), shared("layout"))], q);
    const topics = TOPICS.filter(([title, id]) => !q || `${title}\n${this.docs[id] ?? ""}`.toLowerCase().includes(q));
    const entries = [...(!q || groups.length ? [["Cheatsheet", "cheat"]] : []), ...topics];
    const shown = entries.some(([, id]) => id === this.topic) ? this.topic : entries[0]?.[1];
    const overlay = props()?.overlay;
    const link = (id, label, action) => div().id(id).px(10).py(5).rounded(6).text_color(t.muted).cursor_pointer()
      .hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click(action).child(label);
    return h_flex().items_stretch().size_full().min_h(0).bg(t.popover).text_color(t.foreground).text_size(13)
      .child(v_flex().w(230).flex_none().min_h(0).p(10).gap(2).border_r(1).border_color(t.border)
        .child(Input.new(this.input).h(32).flex_none().mb(8).px(10).rounded(7).border(1).border_color(t.border).bg(t.background).text_color(t.foreground))
        .children(entries.map(([title, id]) =>
          div().id(`topic-${id}`).px(10).py(5).rounded(6).cursor_pointer()
            .bg(id === shown ? t.selected : t.popover).text_color(id === shown ? t.accent : t.muted).when(id === shown, (el) => el.font_semibold())
            .hover((s) => s.bg(t.hover)).on_click((_e, cx) => { this.topic = id; cx.notify(); }).child(title)))
        .child(div().flex_1())
        .when(Boolean(overlay), (el) => el
          .child(link("guide-tab", "Open as a tab", () => { closeOverlay(overlay); run("tab.new", { name: "Guide", mod: "guide" }); }))
          .child(link("guide-close", "Close (Esc)", () => closeOverlay(overlay)))))
      .child(v_flex().id(`guide-body-${shown}`).flex_1().min_w(0).min_h(0).overflow_y_scrollbar().p(22)
        .child(!shown ? div().text_color(t.muted).child("Nothing matches.")
          : shown === "cheat" ? this.cheatsheet(t, groups)
          : this.doc(t, shown, this.docs[shown] ?? "Loading…")));
  }
}
