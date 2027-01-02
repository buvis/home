// A pane's header, for layouts that frame their panes:
//   { "tab": "active", "pane": { "header": { "content": { "mod": "my-pane" } } } }
// Shows the program's icon (the app's program table), the pane name or
// its program title, the folder, and the agent's status; buttons split, zoom and close
// this pane. Props from the app: { pane, terminal }. Click: focus the pane.

import { View, div, svg, image } from "gpui-kit";
import { h_flex } from "gpui-base";
import { panes, terminals, agents, props, run, theme, home, openOverlay } from "herdr";
import { paneTitle } from "./task-title.js";
import { ring } from "./buvis-lib.js";
import { expireWarrants, warrantStates } from "./warrant-waits.js";

function icon(p, size, color) {
  if (!p?.icon) return null;
  return p.tint ? svg(p.icon).size(size).flex_none().text_color(color) : image(p.icon).w(size).h(size).flex_none();
}

function folder(cwd) {
  if (!cwd) return "";
  const h = home();
  return cwd === h ? "~" : cwd.startsWith(h + "/") ? "~" + cwd.slice(h.length) : cwd;
}

function programInk(theme, background) {
  const rgb = [1, 3, 5].map(i => parseInt(background.slice(i, i + 2), 16));
  const linear = channel => {
    const srgb = channel / 255;
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  };
  const light = 0.2126 * linear(rgb[0]) + 0.7152 * linear(rgb[1]) + 0.0722 * linear(rgb[2]);
  const black = (light + 0.05) / 0.05;
  const white = 1.05 / (light + 0.05);
  const ink = black >= white ? 0 : 255;
  const mix = weight => "#" + rgb.map(channel =>
    Math.round(channel + (ink - channel) * weight).toString(16).padStart(2, "0")
  ).join("");
  const foreground = mix(1);
  return {
    ...theme, foreground, muted: foreground, dim: mix(0.78), hover: mix(0.12),
    accent: foreground, working: foreground, blocked: foreground, done: foreground,
  };
}

export default class Pane extends View {
  init() { this.hovered = false; }

  me() {
    return panes().find((p) => p.pane === props()?.pane);
  }

  button(t, id, icon, command, args) {
    return div()
      .id(id)
      .p(3)
      .rounded(4)
      .text_color(t.dim)
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => {
        cx.stop_propagation();
        run(command, args);
      })
      .child(svg(`mods/my-pane/${icon}.svg`).size(14));
  }

  render(cx) {
    const p = this.me();
    if (!p) return div();
    const base = theme();
    const background = p.program_background;
    const t = background ? programInk(base, background) : base;
    const name = paneTitle(p);
    const pic = icon(p.program, 14, t.dim);
    const all = terminals(), pending = warrantStates(all.filter(k => k.address === p.terminal || k.parent === p.terminal), agents);
    const own = pending.get(p.terminal);
    const warrants = own?.prompt ? [] : own?.waits ?? [];
    expireWarrants(this, cx, [...pending.values()].flatMap(s => s.waits));
    const st = own?.status ?? p.status;
    const pane = p.pane;
    // A plan runner that only waits still reports work: its title or its blocked session says so.
    const waits = st === "working" && p.app === "plan-runner" && (/^Plan runner waits:/.test(p.title ?? "") ||
      all.some(k => k.parent === p.terminal && k.state === "live" && ["blocked", "error"].includes(pending.get(k.address)?.status ?? k.status)));
    return h_flex()
      .id(`pane-head-${pane}`)
      .size_full()
      .px(10)
      .gap(8)
      .items_center()
      .when(!background, el => el.bg(p.focused ? t.accent + "33" : t.background))
      // 0.55: the layout's veil (0.3) fades the terminal below; the title must stay readable beside it.
      .opacity(p.focused || background ? 1 : 0.55)
      .border_b(1)
      .border_color(p.focused ? base.accent : base.border)
      .text_size(12)
      .on_hover((hovered, cx) => { this.hovered = hovered; cx.notify(); })
      .on_click(() => run("pane.focus", { pane }))
      .when(Boolean(pic), (el) => el.child(pic))
      .child(div().id(`ph-name-${pane}`).min_w(0).truncate().max_w(260).font_medium().text_color(t.foreground).tooltip(name).child(name))
      // Right-click: the pane menu (my-menu), with Copy path and Copy branch name.
      .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); openOverlay({ mod: "my-menu", kind: "popup", width: 200, height: 320, props: { tab: "pane", target: { pane, terminal: p.terminal } } }); })
      .when(Boolean(p.cwd), el => el.child(div().id(`ph-cwd-${pane}`).min_w(0).truncate().text_color(t.dim).tooltip(p.cwd).child(folder(p.cwd))))
      .when(Boolean(p.branch), (el) => el.child(div().min_w(0).truncate().text_color(t.dim).child(p.branch)))
      .child(div().flex_1())
      .when(st === "working" && !waits, el => el.child(ring(t)))
      .when(waits, el => el.child(div().id(`ph-waits-${pane}`).flex_none().tooltip("The plan runner waits")
        .child(svg("mods/my-space-folders/hourglass.svg").size(13).text_color(t.muted))))
      .when(st === "blocked", el => el.child(div().flex_none().px(6).h(18).flex().items_center().rounded(5).bg(t.blocked + "26").text_size(10.5).font_semibold().text_color(t.blocked)
        .child(warrants.length > 1 ? `${warrants.length} warrants` : warrants[0]?.action ?? "Needs you")))
      .when(st === "done", el => el.child(div().size(7).flex_none().rounded(4).bg(t.done)))
      .when(this.hovered, el => el
        .child(this.button(t, `ph-r-${pane}`, "split-right", "pane.split", { direction: "right", pane }))
        .child(this.button(t, `ph-d-${pane}`, "split-down", "pane.split", { direction: "down", pane }))
        .child(this.button(t, `ph-z-${pane}`, p.zoomed ? "unzoom" : "zoom", "pane.zoom", { pane }))
        .child(this.button(t, `ph-x-${pane}`, "close", "pane.close", { pane })));
  }
}
