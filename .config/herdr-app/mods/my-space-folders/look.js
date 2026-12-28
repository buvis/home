// Looks that the sidebar's files share.

import { div, svg, image } from "gpui-kit";
import { layoutOptions, shared } from "herdr";
import { SIZES, stale } from "./comfort.js";

export const STEP = 10;

// What a stored color name looks like on an avatar (the same in every mod
// that draws space avatars): one strong color per hue, light and dark alike.
// In hue order, as the folder menu shows them; red, yellow and olive are
// Solarized's own accents.
export const MARK = { red: "#dc322f", ansi3: "#e3814f", yellow: "#b58900", olive: "#859900", ansi2: "#3fae6a",
  ansi6: "#22a99a", ansi4: "#5b8def", ansi5: "#8b7cf6", ansi1: "#d9649a" };
// An agent's name says its state: red asks for you, yellow runs, bright is freshly finished.
export const nameInk = (a, t) => a.focused ? t.foreground
  : a.onSession ? t.muted : a.status === "blocked" ? t.blocked : a.status === "working" ? t.working
    : a.status === "done" && !stale(a, Date.now()) ? t.foreground : t.muted;
export const size = () => SIZES[layoutOptions().sidebar_size] ?? SIZES.normal;

// Keep space and session names distinct in both the plain list and Needs you.
export function agentNames(a, t) {
  const hue = shared("space.colors")?.[a.space] ?? "ansi6";
  return {
    space: div().font_semibold().text_color(hue.startsWith("#") ? hue : (MARK[hue] ?? t[hue])),
    session: div().min_w(0).truncate().font_family("JetBrains Mono").text_size(10.5 + size().text).text_color(a.focused ? t.foreground : t.muted),
  };
}

// A program's icon from the app's table: a one-color glyph or a picture.
export function programIcon(p, size, color) {

  if (!p?.icon) return null;

  return p.tint ? svg(p.icon).size(size).flex_none().text_color(color) : image(p.icon).w(size).h(size).flex_none();
}
