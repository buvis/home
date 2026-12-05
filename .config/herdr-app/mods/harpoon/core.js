// Pure harpoon list logic: no Herdr imports, so it runs under `node --test`.
//
// A mark is whatever had focus when it was added:
//   { terminal, pane, tab, space, title, at }
// `terminal` is the stable key (a terminal keeps its address across splits,
// swaps and restarts); `pane` is the fallback for mod panes, which have no
// terminal. tab/space/title are only remembered for showing a mark that's gone.

export const KEY = "harpoon.marks";

/** The mark for what has focus now, or null when nothing does. */
export function markFrom(focused, panes) {
  if (!focused) return null;
  const { pane, terminal, tab, space } = focused;
  if (!pane && !terminal) return null;
  const p = panes.find((x) => (pane && x.pane === pane) || (terminal && x.terminal === terminal));
  return { terminal: terminal ?? null, pane: pane ?? null, tab: tab ?? null, space: space ?? null,
    title: p ? titleOf(p) : terminal ?? pane };
}

export function sameMark(a, b) {
  if (a.terminal || b.terminal) return !!a.terminal && a.terminal === b.terminal;
  return !!a.pane && a.pane === b.pane;
}

/** Adds a mark at the end. Adding one that's already there keeps its slot.
 *  Returns { marks, slot } with slot counted from 1. */
export function add(marks, mark) {
  const i = marks.findIndex((m) => sameMark(m, mark));
  if (i >= 0) return { marks, slot: i + 1, existed: true };
  return { marks: [...marks, mark], slot: marks.length + 1, existed: false };
}

export function removeAt(marks, i) {
  return marks.filter((_, j) => j !== i);
}

/** Moves the mark at i by delta (−1 up, +1 down). Returns the list and where it landed. */
export function move(marks, i, delta) {
  const j = i + delta;
  if (i < 0 || i >= marks.length || j < 0 || j >= marks.length) return { marks, index: i };
  const next = marks.slice();
  [next[i], next[j]] = [next[j], next[i]];
  return { marks: next, index: j };
}

/** Where a mark lives now: the live pane, its tab and space, or null when it's gone. */
export function resolve(mark, panes, spaces) {
  const p = (mark.terminal && panes.find((x) => x.terminal === mark.terminal))
    || (mark.pane && panes.find((x) => x.pane === mark.pane))
    || null;
  if (!p) return null;
  for (const s of spaces) {
    const t = s.tabs.find((x) => x.id === p.tab);
    if (t) return { pane: p, tab: t, space: s };
  }
  return { pane: p, tab: null, space: null };
}

/** The command that jumps to a mark: pane.focus crosses spaces and tabs by itself.
 *  Without a live pane, a terminal still running (a layout terminal block) is
 *  focused by address; a terminal that ended gives null, so the caller says so. */
export function jumpArgs(mark, live, terminals = []) {
  if (live?.pane?.pane) return { pane: live.pane.pane };
  if (mark.terminal && terminals.some((t) => t?.address === mark.terminal)) return { terminal: mark.terminal };
  return null;
}

export function titleOf(p) {
  if (p.mod) return p.title || p.mod;
  // A shell's title is usually user@host:path: the folder column says that better.
  if (p.program?.shell) return p.program.name || p.terminal;
  return p.title || p.program?.name || p.terminal || p.pane;
}

/** "~/repos/x" style folder, at most `keep` trailing parts. */
export function shortPath(path, home, keep = 2) {
  if (!path) return "";
  let s = home && path.startsWith(home) ? "~" + path.slice(home.length) : path;
  const parts = s.split("/").filter(Boolean);
  if (parts.length > keep) s = "…/" + parts.slice(-keep).join("/");
  return s;
}

/** Shared state may be anything a hand edit left there: keep only well-formed marks. */
export function sanitize(v) {
  if (!Array.isArray(v)) return [];
  return v.filter((m) => m && typeof m === "object" && (typeof m.terminal === "string" || typeof m.pane === "string"));
}
