// The filter row under the header: the state chips, the clock and the reset. Methods of the sidebar (main.js).

import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { terminals } from "herdr";
import { QUIET, STATES, automationNames, exempt, hiddenApp, kind, outsideAutomations, stays } from "./agents.js";
import { isOld, outByAge } from "./comfort.js";

export const filterRow = {
  get filterRowHidden() {
    return this.filtersPaused ? !this.showPausedFilters : this.noChips;
  },

  toggleFilterRow() {
    if (this.filtersPaused) {
      this.showPausedFilters = !this.showPausedFilters;
      return;
    }
    this.noChips = !this.noChips;
    localStorage.setItem("agents.filters", this.noChips ? "hidden" : "shown");
  },

  toggleFilters() {
    if (!this.hasFilters) return;
    this.filtersPaused = !this.filtersPaused;
    this.showPausedFilters = false;
  },

  startFilterEdit() {
    if (this.filtersPaused) this.resetStates();
  },

  // A filter set by hand: nothing left to go back to from a right-click.
  setOff(off) {
    this.filtersPaused = false;
    this.off = off;
    localStorage.setItem("hide.states", off.join(","));
    localStorage.removeItem("hide.before");
  },

  toggleState(state) {
    this.startFilterEdit();
    this.setOff(this.off.includes(state) ? this.off.filter((s) => s !== state) : [...this.off, state]);
  },

  resetStates() {
    this.setOff([]);
    this.setApps([]);
    this.setOld("");
  },

  setOld(old) {
    this.filtersPaused = false;
    this.old = old;
    localStorage.setItem("agents.old", old);
  },

  // Right-click on a toggle: only this state, until Back (the bar, or a second
  // right-click). "hide.before" keeps the filter to go back to, also across
  // right-clicks on other states.
  soloState(state) {
    this.startFilterEdit();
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

  get hasFilters() {
    return this.off.length > 0 || this.old !== "" || this.hideApps.length > 0;
  },

  get filtering() {
    return !this.filtersPaused && this.hasFilters;
  },

  // Under the header: a toggle for each state, with its
  // row mark and how many agents are in it.
  stateToggles(t) {
    // Counts are of what the focus and the search leave in view. A focused folder's spaces are the ones just listed.
    const ids = this.focusFolder && new Set(this.seen.map((s) => s.id));
    // Over the plain list the counts are of what it holds.
    const from = this.flat ? this.listable(this.seen) : this.ag.scoped;
    const counted = outsideAutomations(from, automationNames(terminals()))
      .filter((a) => (!ids || ids.has(a.space)) && !this.ag.missed.has(a.address));

    // Programs left out by the chips below do not count in the state chips or the clock.
    // Like the list (attention.js), an agent you are on, hold or pinned is exempt from every filter.
    const { off, old, hideApps } = this.filtersPaused ? { off: [], old: "", hideApps: [] } : this;
    const now = Date.now(), inAge = (a) => exempt(a) || !outByAge(a, old, now);
    const byApp = counted.filter((a) => !hiddenApp(a, hideApps));
    const olds = byApp.filter((a) => isOld(a, now)).length;
    // The age filter, on top of the states, and clicked like them; lit in the accent color while only the old show.
    const only = old === "only", hidden = old === "hide";
    const setAge = (mode, cx) => { this.startFilterEdit(); this.setOld(mode); cx.notify(); };
    const clock = div().id("agents-old").flex_none().w(24).h(22).flex().items_center().justify_center().rounded(6).cursor_pointer()
      .border_1().border_color(only ? t.accent : t.border).text_color(only ? t.accent : hidden ? t.dim : t.foreground)
      .when(only, (el) => el.bg(t.accent + "26"))
      .when(hidden, (el) => el.opacity(0.5))
      .hover((s) => s.bg(t.hover))
      .tooltip(`Older than 4 hours (${olds}): ${only ? "only these. Click to show all." : hidden ? "hidden. Click to show." : "shown. Click to hide."} Right-click: only these.`)
      .on_click((_e, cx) => setAge(old ? "" : "hide", cx))
      .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); setAge(only ? "" : "only", cx); })
      .child(svg("mods/workspace-chrome/clock.svg").size(12).flex_none());

    // The program chips count what the state and age toggles leave in view; they still list every program.
    const inView = counted.filter((a) => stays(a, off) && inAge(a));
    const apps = this.appChips(t, counted, inView, hideApps);
    const states = h_flex().id("agents-states").flex_none().flex_wrap().px(10).pb(4).gap(4).children(STATES.map((state) => {
      const on = !off.includes(state), count = byApp.filter((a) => kind(a) === state && inAge(a)).length;

      // Lit like the clock when it is the only one shown.
      const solo = on && off.length === STATES.length - 1;

      return h_flex().id(`show-${state}`).flex_1().min_w(34).h(22).gap(2).items_center().justify_center().rounded(6).cursor_pointer()
        .text_size(11).border_1().border_color(solo ? t.accent : t.border).text_color(solo ? t.accent : on ? t.foreground : t.dim)
        .when(solo, (el) => el.bg(t.accent + "26"))
        .when(!on, (el) => el.opacity(0.5))
        .hover((s) => s.bg(t.hover))
        .tooltip(`${state[0].toUpperCase()}${state.slice(1)}: ${on ? "shown. Click to hide." : "hidden. Click to show."} Right-click: only this.`)
        .on_click((_e, cx) => { this.toggleState(state); cx.notify(); })
        .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); this.soloState(state); cx.notify(); })
        .child(state === "working" && !count ? svg("mods/workspace-chrome/spinner.svg").size(12).mx(1).flex_none().text_color(t.working) // none at work: it stands still
          : this.countMark(state, t))
        .child(String(count));
    }))
      .child(clock)
      // Only while something is off: one click shows all again.
      .when(this.filtering, (el) => el.child(div().id("states-reset").flex_none().w(18).h(22).flex().items_center().justify_center().rounded(6).cursor_pointer()
        .text_size(13).text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip("Show all states")
        .on_click((_e, cx) => { this.resetStates(); cx.notify(); }).child("×")));

    return apps ? v_flex().flex_none().child(states).child(apps) : states;
  },
};
