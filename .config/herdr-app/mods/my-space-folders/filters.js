// The filter row under the header: the state chips, the clock and the reset. Methods of the sidebar (main.js).

import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { terminals } from "herdr";
import { QUIET, STATES, automationNames, kind, outsideAutomations } from "./agents.js";
import { isOld, outByAge } from "./comfort.js";

export const filterRow = {
  toggleFilterRow() {
    this.noChips = !this.noChips;
    localStorage.setItem("agents.filters", this.noChips ? "hidden" : "shown");
  },

  // A filter set by hand: nothing left to go back to from a right-click.
  setLoopsOnly(only) {
    this.loopsOnly = only;
    localStorage.setItem("agents.loops", only ? "only" : "");
  },

  setOff(off) {
    this.off = off;
    localStorage.setItem("hide.states", off.join(","));
    localStorage.removeItem("hide.before");
  },

  toggleState(state) {
    this.setOff(this.off.includes(state) ? this.off.filter((s) => s !== state) : [...this.off, state]);
  },

  resetStates() {
    this.setLoopsOnly(false);
    this.setOff([]);
    this.setOld("");
  },

  setOld(old) {
    this.old = old;
    localStorage.setItem("agents.old", old);
  },

  // Right-click on a toggle: only this state, until Back (the bar, or a second
  // right-click). "hide.before" keeps the filter to go back to, also across
  // right-clicks on other states.
  soloState(state) {
    const others = STATES.filter((s) => s !== state);

    if (!this.off.includes(state) && others.every((s) => this.off.includes(s))) return this.back();
    const keep = localStorage.getItem("hide.before") ?? this.off.join(",");
    this.setOff(others);
    localStorage.setItem("hide.before", keep);
  },

  back() {
    const before = localStorage.getItem("hide.before") ?? null;
    this.setOff(before === null ? QUIET : before.split(",").filter((s) => STATES.includes(s)));
  },

  // While only one state shows after a right-click: says which, and the way back.
  onlyBar(t) {
    const state = STATES.find((s) => !this.off.includes(s));

    return h_flex().id("states-back").flex_none().mx(10).mb(4).h(24).px(8).gap(6).items_center().rounded(6).cursor_pointer()
      .bg(t.accent + "26").text_size(12).text_color(t.foreground).hover((s) => s.bg(t.accent + "40")).tooltip("Back to your filter")
      .on_click((_e, cx) => { this.back(); cx.notify(); })
      .child(div().flex_1().min_w(0).truncate().child(`Only ${state}`))
      .child(div().flex_none().text_color(t.accent).child("Back ↩"));
  },

  // With every state and age on, nothing is filtered: all spaces and folders show.
  get filtering() {
    return this.off.length > 0 || this.old !== "" || this.loopsOnly;
  },

  // Under the header: a toggle for each state, with its
  // row mark and how many agents are in it.
  stateToggles(t) {
    // Counts are of what the focus and the search leave in view. A focused folder's spaces are the ones just listed.
    const ids = this.focusFolder && new Set(this.seen.map((s) => s.id));
    // Over the plain list the counts are of what it holds.
    const from = this.flat ? this.listable(this.seen) : this.ag.scoped;
    const inView = outsideAutomations(from, automationNames(terminals()))
      .filter((a) => (!ids || ids.has(a.space)) && !this.ag.missed.has(a.address));
    const counted = this.loopsOnly ? inView.filter((a) => a.loop) : inView;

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

    const loops = inView.filter((a) => a.loop).length + this.ag.unlisted.length;
    const loop = div().id("agents-loops").flex_none().w(24).h(22).flex().items_center().justify_center().rounded(6).cursor_pointer()
      .text_size(13).border_1().border_color(this.loopsOnly ? t.accent : t.border).text_color(this.loopsOnly ? t.accent : loops ? t.foreground : t.dim)
      .when(this.loopsOnly, (el) => el.bg(t.accent + "26"))
      .hover((s) => s.bg(t.hover))
      .tooltip(`Autopilot loops (${loops}): ${this.loopsOnly ? "only these. Click to show all." : "click to show only these."}`)
      .on_click((_e, cx) => { this.setLoopsOnly(!this.loopsOnly); cx.notify(); })
      .child("↻");

    return h_flex().id("agents-states").flex_none().px(10).pb(4).gap(4).children(STATES.map((state) => {
      const on = !this.off.includes(state), count = counted.filter((a) => kind(a) === state && !outByAge(a, this.old, Date.now())).length;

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
      .child(loop)
      // Only while something is off: one click shows all again.
      .when(this.filtering, (el) => el.child(div().id("states-reset").flex_none().w(18).h(22).flex().items_center().justify_center().rounded(6).cursor_pointer()
        .text_size(13).text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip("Show all states")
        .on_click((_e, cx) => { this.resetStates(); cx.notify(); }).child("×")));
  },
};
