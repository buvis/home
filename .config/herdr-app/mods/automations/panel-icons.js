// sync-lib: copy of lib/panel-icons.js sha256:1cf3055f3a5d452e52085e86e46fbf1cb6ea1d1e17af75a23de56923ecc0bd68. Edit the source, then run bin/sync-lib.
// bin/sync-lib copies this file into each panel. Pass the kit's tint so each source stands alone.
import { svg } from "gpui-kit";
import { h_flex } from "gpui-base";

export function createPanelIcons(tint) {
  // A framed tool in a header or edit, a plain glyph at the end of a row. `on` keeps the ground lit.
  const tool = (id, icon, c, tip, run, on = false) => h_flex().id(id).flex_none().w(26).h(22).justify_center().rounded(4).border_1()
    .border_color(tint(c, "80")).bg(tint(c, on ? "40" : "1a")).cursor_pointer().hover((s) => s.bg(tint(c, "40")))
    .role("button").accessibility_label(tip).tooltip(tip).on_click((_e, cx) => run(cx)).child(svg(icon).size(13).flex_none().text_color(c));
  const glyph = (id, icon, c, tip, run, on = false) => h_flex().id(id).flex_none().w(18).h(18).justify_center().rounded(3).cursor_pointer()
    .bg(on ? tint(c, "33") : "#00000000").hover((s) => s.bg(tint(c, "33"))).role("button").accessibility_label(tip).tooltip(tip)
    .on_click((_e, cx) => run(cx)).child(svg(icon).size(12).flex_none().text_color(c));
  const play = (t, id, tip, run) => glyph(id, "mods/tab-notes/play.svg", t.ansi2, tip, (cx) => {
    cx.stop_propagation();
    run(cx);
  }).on_mouse_down("left", (_e, cx) => cx.stop_propagation());
  return { tool, glyph, play };
}
