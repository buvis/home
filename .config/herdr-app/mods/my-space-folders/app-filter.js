// The agent chips of the filter row: which program an agent is (claude, codex, kiro ...), shown or hidden,
// and marked unavailable for the agents that start agents (lib/agent-availability.mjs). Methods of the sidebar (main.js).

import { h_flex } from "gpui-base";
import { home, notify, readTextFile, writeTextFile } from "herdr";
import { programIcon } from "./look.js";
import { APPS, appOf, appsOf } from "./agents.js";

const MARKS = () => `${home()}/.local/state/herdr-app/agents-off.json`;
const isMarked = (mark, now) => mark && (mark.until === null || mark.until > now);

export const appFilter = {
  setApps(hidden) {
    this.filtersPaused = false;
    this.hideApps = hidden;
    localStorage.setItem("hide.apps", hidden.join(","));
    localStorage.removeItem("hide.apps.before");
  },

  toggleApp(app) {
    this.startFilterEdit();
    this.setApps(this.hideApps.includes(app) ? this.hideApps.filter((x) => x !== app) : [...this.hideApps, app]);
  },

  // Right-click: only this program, until a second right-click on it.
  soloApp(app, all) {
    this.startFilterEdit();
    const others = all.filter((x) => x !== app);

    if (!this.hideApps.includes(app) && others.every((x) => this.hideApps.includes(x))) return this.setApps([]);
    this.setApps(others);
  },

  // The marks of the file, read now and then: another session or `agent-off.mjs` can change it.
  async loadMarks(cx) {
    let text = null;

    try { text = await readTextFile(MARKS()); } catch { return; }
    let marks = {};

    try { marks = JSON.parse(text ?? "{}") ?? {}; } catch { return; }
    const now = Date.now(), next = Object.keys(marks).filter((k) => isMarked(marks[k], now)).sort();

    if (next.join(",") !== this.marked.join(",")) { this.marked = next; cx.notify(); }
  },

  // Middle click: marks the agent unavailable until cleared, or clears the mark. The file is read again first:
  // other sessions write it too.
  async markApp(app, cx) {
    const path = MARKS();
    try {
      const text = await readTextFile(path), marks = JSON.parse(text ?? "{}"), now = Date.now();
      if (!marks || typeof marks !== "object" || Array.isArray(marks)) throw new Error("Expected an object in agents-off.json");
      const { [app]: current, ...others } = marks;
      const next = isMarked(current, now) ? others : { ...others, [app]: { since: now, until: null } };
      await writeTextFile(path, JSON.stringify(next, null, 2), text);
    } catch (e) {
      notify({ level: "error", title: `Could not change availability for ${APPS[app] ?? app}`, body: e?.message || String(e) });
    }
    await this.loadMarks(cx);
  },

  // Under the state toggles: one chip for each agent program in view, and one for the rest (two or more).
  // Click shows or hides it, right-click leaves only it, middle click marks it unavailable.
  appChips(t, counted, inView, hideApps) {
    const present = new Map();

    for (const a of counted) if (appOf(a)) present.set(appOf(a), present.get(appOf(a)) ?? a.program);
    // A program the filters leave none of drops out, unless it is hidden or marked: those stay to be shown or cleared.
    const keys = appsOf([...present.keys(), ...this.marked, ...hideApps])
      .filter((app) => hideApps.includes(app) || this.marked.includes(app) || inView.some((a) => appOf(a) === app));

    const others = inView.filter((a) => !appOf(a));

    if (keys.length + (others.length > 0) < 2) return null;

    return h_flex().id("agents-apps").flex_none().flex_wrap().px(10).pb(4).gap(4).children(keys.map((app) => {
      const on = !hideApps.includes(app), off = this.marked.includes(app), count = inView.filter((a) => appOf(a) === app).length;
      const solo = on && keys.filter((x) => x !== app).every((x) => hideApps.includes(x)) && keys.length > 1;
      const ink = off ? t.blocked : solo ? t.accent : on ? t.foreground : t.dim;

      return h_flex().id(`app-${app}`).flex_1().min_w(36).h(22).gap(4).items_center().justify_center().rounded(6).cursor_pointer()
        .text_size(11).border_1().border_color(off ? t.blocked : solo ? t.accent : t.border).text_color(ink)
        .when(solo, (el) => el.bg(t.accent + "26"))
        .when(!on, (el) => el.opacity(0.5))
        .hover((s) => s.bg(t.hover))
        .tooltip(`${APPS[app] ?? app}: ${on ? "shown. Click to hide." : "hidden. Click to show."} Right-click: only this. Middle click: ${off ? "available again (now marked unavailable: the plan runner and autopilot skip it)." : "mark unavailable, so the plan runner and autopilot skip it."}`)
        .on_click((_e, cx) => { this.toggleApp(app); cx.notify(); })
        .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); this.soloApp(app, keys); cx.notify(); })
        .on_mouse_down("middle", (_e, cx) => { cx.stop_propagation(); this.markApp(app, cx); })
        .child(programIcon(present.get(app), 12, ink) ?? String(APPS[app] ?? app)[0])
        .child(String(count));
    }))
      .when(others.length > 0, (el) => el.child(this.otherChip(t, others)));
  },

  // What reports a status but is no agent program (a plan runner, a loop's shell): counted, so the
  // program chips add up to the state chips, but no filter takes it.
  otherChip(t, others) {
    const names = [...new Set(others.map((a) => a.program?.name || a.app || "program"))].sort();
    const one = names.length === 1 ? others[0].program : null;
    return h_flex().id("app-other").flex_1().min_w(36).h(22).gap(4).items_center().justify_center().rounded(6)
      .text_size(11).border_1().border_color(t.border).text_color(t.muted)
      .tooltip(`Not an agent program: ${names.join(", ")}. Counted here, not filtered.`)
      .child((one && programIcon(one, 12, t.muted)) ?? "…")
      .child(String(others.length));
  },
};
