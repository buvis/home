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
  : a.rests ? t.muted : a.status === "blocked" ? t.blocked : a.status === "working" ? t.working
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

// Which icon says what a session is: a loop or the plan runner by its own name, else its program
// (an agent's logo, the terminal glyph for a plain shell). `loop` is the buvis.loop label, or "plan-runner".
const LOOP_ICONS = { autoclaude: "icons/claude.svg", autocodex: "icons/codex.svg", autokiro: "icons/kiro.svg" };
const OWN_ICONS = { "plan-runner": "mods/my-space-folders/plan-runner.svg", loop: "mods/my-space-folders/autopilot.svg" };

// The 14 px slot of a session's icon, always as wide, so the names stay in one column.
export function sessionIcon(a, t) {
  const slot = div().w(14).h(14).flex_none().flex().items_center().justify_center();
  const path = a?.loop ? LOOP_ICONS[a.loop] ?? null : null;
  const own = a?.loop && !path ? OWN_ICONS[a.loop] ?? OWN_ICONS.loop : null;

  if (own) return slot.child(svg(own).size(14).text_color(t.muted));

  if (path) return slot.child(image(path).w(14).h(14).flex_none());
  const icon = programIcon(a?.program, 14, t.muted);

  return icon ? slot.child(icon) : slot;
}
