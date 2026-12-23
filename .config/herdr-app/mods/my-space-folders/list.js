// The plain agent list, the sidebar's other view. Methods of the sidebar (main.js).

import { div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { focused, run, shared } from "herdr";
import { agentLabel, duration, tucksAway } from "./agents.js";
import { byState, middle } from "./comfort.js";
import { MARK, STEP, nameInk, programIcon, size } from "./look.js";

export const listView = {
  toggleView() {
    this.flat = !this.flat;
    localStorage.setItem("agents.view", this.flat ? "list" : "tree");
  },

  // What the plain list draws from, before the state filter: automation runs
  // tuck away as in the tree, and a focused folder holds its own spaces only.
  listable(seen) {
    const ids = this.focusFolder && new Set(seen.map((s) => s.id));
    const runs = new Set(this.query || this.focusFolder?.id === "automations" ? [] : this.runs().map((r) => r.w.id));

    return this.ag.scoped.filter((a) => (!ids || ids.has(a.space)) && !(runs.has(a.space) && tucksAway(a)));
  },

  // The plain list: every agent the filter and the search leave, grouped by
  // state, by age, each group parted and headed as a folder of the tree is.
  flatList(t, seen) {
    // `out`: what the filters and the search leave out. As in the tree, never the agent you are on.
    const list = this.listable(seen).filter((a) => !this.ag.out.has(a.address));

    // No space rows here: in a shell beside an agent, the agent of the tab you are on is lit.
    this.here = list.some((a) => a.focused) ? null : focused()?.tab ?? null;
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
  },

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
      .when(a.focused || a.tab === this.here, (el) => el.bg(t.hover))
      .hover((s) => s.bg(t.hover))
      .on_hover((over, cx) => this.hover(a.address, over, cx))
      .on_click(() => run("pane.focus", a.ask ? { terminal: a.ask } : { pane: a.pane }))
      .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); this.pin(a); })
      // As wide with no icon, so the names stay in one column.
      .child(div().w(14).flex_none().flex().justify_center().when(Boolean(a.program?.icon), (el) => el.child(programIcon(a.program, 14, t.foreground))))
      .children(names)
      .child(this.card(a, t))
      .child(div().w(28).flex_none().text_size(11).text_color(t.dim).child(a.at ? duration(Date.now() - a.at) : ""));
  },
};
