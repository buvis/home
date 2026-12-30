// The agent popup: it lists the choices that its opener sent and starts the chosen agent, or answers
// the opener. Open it with openRoster of lib/buvis-lib.js, which also explains the props.
// Keys: 1-9 choose a row, Up and Down move the highlight, Enter chooses it, s flips "No sandbox".
import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { closeOverlay, props, setShared, theme } from "herdr";
import { openIn, rosterHeight } from "./buvis-lib.js";
import { resolveModels } from "./agent-models.js";
import { ModelPicker, withModel } from "./model-picker.js";

const idOf = (s) => s.replace(/[^A-Za-z0-9_-]/g, "_");
const LAUNCHER = /(^|[/\\])run-agent$/;

export default class Roster extends View {
  init(_props, cx) {
    this.spec = { title: "", tips: [], choices: [], ...props() };
    this.unbound = false; // "No sandbox" is off each time the popup opens
    this.models = new ModelPicker(resolveModels, cx, this.spec.on, this.spec.models, this.spec.choices.some((c) => c.key === "pi"));
    const pin = this.spec.models?.agent?.agent ?? (this.spec.models?.profile === "local" ? "pi" : null);
    const named = this.spec.choices.findIndex((c) => c.key === pin && !this.off(c));
    this.via = this.spec.choices.some((c) => c.via);
    this.at = named >= 0 ? named : this.first(); // the highlighted row; -1: none
    this.handle = cx.focus_handle();
    this.handle.focus();
    cx.timer.after(600, () => this.handle.focus());
  }

  // "No sandbox" adds --no-sandbox to run-agent (the *-unbound aliases). A start that does not go
  // through run-agent here (autocodex) cannot leave the sandbox, so its row is off meanwhile.
  fixed(c) { return this.unbound && Boolean(c.argv) && !LAUNCHER.test(c.argv[0]); }
  off(c) { return Boolean(c.disabled) || this.fixed(c); }
  first() { return this.spec.choices.findIndex((c) => !this.off(c)); }

  choose(i) {
    const c = this.spec.choices[i];
    if (!c || this.off(c) || this.chosen || !this.models.ready(c.key)) return;
    const selection = this.models.value(c.key);
    this.chosen = true; // one answer per popup: a double click must not start two agents
    const { reply, folder, on, paths } = this.spec, unbound = this.unbound;
    closeOverlay(props().overlay);
    if (reply) setShared(reply, { key: c.key, unbound, ...selection, at: Date.now() });
    else openIn({ folder, on, paths, name: c.name_tab, task: c.task,
      argv: withModel(c.key, unbound ? [c.argv[0], "--no-sandbox", ...c.argv.slice(1)] : c.argv, selection ?? {}) });
  }

  move(step) {
    const { choices } = this.spec, n = choices.length;
    for (let k = 1; k <= n; k++) {
      const i = (this.at + step * k + 2 * n) % n;
      if (!this.off(choices[i])) { this.at = i; return; }
    }
  }

  flip() {
    this.unbound = !this.unbound;
    const c = this.spec.choices[this.at];
    if (!c || this.off(c)) this.at = this.first();
  }

  action(key) {
    if (/^[1-9]$/.test(key)) return () => this.choose(Number(key) - 1);
    if ((key === "m" || key === "e") && this.at >= 0)
      return () => this.models.cycle(this.spec.choices[this.at].key, key === "m" ? "model" : "effort");
    return { down: () => this.move(1), up: () => this.move(-1), enter: () => this.choose(this.at), s: () => this.flip() }[key];
  }

  key(e, cx) {
    // A shortcut such as Cmd-1 is not a choice. Shift is: some keyboards type their digits with it.
    if (e.modifiers.control || e.modifiers.alt || e.modifiers.platform) return;
    // A key held down only moves the highlight: it never chooses or flips the switch.
    if (e.is_held && e.key !== "up" && e.key !== "down") return;
    const act = this.action(e.key_char && e.key_char !== " " ? e.key_char : e.key) ?? this.action(e.key);
    if (!act) return;
    cx.stop_propagation();
    cx.notify();
    act();
  }

  row(c, i, t) {
    const fixed = this.fixed(c), off = this.off(c);
    return h_flex().id(`pick-${idOf(c.key)}`).h(31).flex_none().px(9).gap(10).rounded(7).items_center()
      .text_color(t.foreground)
      .when(i === this.at, (e) => e.bg(t.selected))
      .when(off, (e) => e.opacity(0.5))
      .when(!off, (e) => e.cursor_pointer().hover((s) => s.bg(t.selected)))
      .on_click(() => this.choose(i))
      .child(div().id(`pick-key-${i + 1}`).w(8).flex_none().text_size(11).text_color(t.dim).child(i < 9 ? String(i + 1) : ""))
      .child(!c.icon ? div().w(14).flex_none()
        : c.tint ? svg(c.icon).size(14).flex_none().text_color(t.foreground) : image(c.icon).size(14).flex_none())
      .child(div().flex_1().min_w(0).truncate().child(c.name))
      .children(this.models.controls(c.key, t, off, () => { this.at = i; }))
      .when(this.via, (e) => e.child(div().flex_none().w(84).text_size(11).text_color(this.unbound ? t.blocked : t.accent)
        .child(fixed ? "sandbox only" : c.via)));
  }

  render() {
    const t = theme(), { title, tips, choices } = this.spec, open = this.unbound;
    // A tip (why a row is off) shows once, right under the last row that has it, in line with the names.
    const last = new Map(choices.map((c, i) => [c.tip, i]));
    const note = (tip) => div().flex_none().pl(51).pr(9).pb(4).text_size(11).text_color(t.dim).child(tip);
    // A popup is as tall as its content: without a fixed height the scrolling list collapses to nothing.
    return v_flex().id("roster").track_focus(this.handle).on_key_down((e, cx) => this.key(e, cx))
      .w_full().h(rosterHeight(choices, tips)).min_h(0).bg(t.popover).p(5).text_size(12.8)
      .child(h_flex().flex_none().px(9).pt(4).pb(6).gap(10).text_size(11).text_color(t.muted)
        .child(div().flex_1().min_w(0).truncate().child(title))
        .when(choices.some((c) => !c.argv || LAUNCHER.test(c.argv[0])), (e) => e
          .child(h_flex().id("pick-key-models").flex_none().gap(10)
            .child(h_flex().w(205).justify_center().child("m Model"))
            .child(h_flex().w(68).justify_center().child("e Effort")))
          .when(this.via, (h) => h.child(div().flex_none().w(84)))))
      .child(v_flex().flex_1().min_h(0).overflow_y_scrollbar()
        .when(!choices.length, (e) => e.child(div().px(9).py(6).text_color(t.dim).child("No agents available")))
        .children(choices.flatMap((c, i) => [this.row(c, i, t), ...tips.filter((tip) => last.get(tip) === i).map(note)])))
      .child(div().flex_none().h(1).mx(4).my(3).bg(t.border))
      .child(h_flex().id("pick-unbound").h(31).flex_none().px(9).gap(10).rounded(7).items_center().cursor_pointer()
        .text_color(open ? t.blocked : t.muted).hover((s) => s.bg(t.selected))
        .on_click((_e, cx) => { this.flip(); cx.notify(); })
        .child(div().w(8).flex_none())
        .child(div().w(14).h(14).flex_none().rounded(3).border_1().border_color(open ? t.blocked : t.input)
          .when(open, (b) => b.bg(t.blocked)))
        .child(div().flex_1().child("No sandbox"))
        .child(div().id("pick-key-s").flex_none().text_size(11).text_color(t.dim).child("s")));
  }
}
