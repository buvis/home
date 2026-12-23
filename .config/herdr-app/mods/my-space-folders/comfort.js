// The sidebar's comfort rules, with no herdr imports (tests/comfort.test.mjs loads this as it is).

import { STATES, kind, needsYou } from "./agents.js";

// Where the age an agent's row shows counts from; null when it shows none.
export const ageSince = (a) => (a.status === "working" ? a.since : needsYou(a) ? a.at : null) || null;

// Agents youngest first, or `oldest` first; an unknown age (`at` 0) goes last either way.
export const byAge = (list, oldest = false) => [...list].sort((x, y) => (!x.at - !y.at) || (oldest ? x.at - y.at : y.at - x.at));

// The plain agent list: a group per state that has agents, in the filter's order, each by age.
export const byState = (list, oldest = false) => STATES
  .map((state) => ({ state, agents: byAge(list.filter((a) => kind(a) === state), oldest) }))
  .filter((group) => group.agents.length);

// A finished agent stops calling for a look after this long.
export const STALE = 2 * 60 * 60 * 1000;
export const stale = (a, now) => a.status === "done" && Boolean(a.at) && now - a.at > STALE;

// What each sidebar size adds to a row's height and to its text.
export const SIZES = { compact: { row: -3, text: -0.5 }, normal: { row: 0, text: 0 }, roomy: { row: 4, text: 1 } };

// A long name cut in the middle, so its start and its end both show.
export function middle(text, max) {
  if (text.length <= max) return text;
  const keep = Math.max(2, max - 1), head = Math.ceil(keep * 0.55);

  return `${text.slice(0, head)}…${text.slice(text.length - (keep - head))}`;
}

// The last thing an agent said, from its screen: the last message bullet that is
// not a tool call, with its following indented lines; else the last plain lines.
export function lastMessage(screen, max = 280) {
  const lines = screen.split("\n").map((l) => l.trimEnd());
  const says = (l) => /^[⏺•] /.test(l) && !/^[⏺•] [\w:-]+( [\w-]+)?\(/.test(l) && !/^• (Ran|Edited|Explored|Read|Updated)\b/.test(l);
  const at = lines.findLastIndex(says);
  let found;

  if (at >= 0) {
    found = [lines[at].slice(2)];
    for (const l of lines.slice(at + 1)) {
      if (l && !/^\s/.test(l)) break;
      if (l) found.push(l.trim());
    }
  } else found = lines.filter((l) => /\p{L}{3}/u.test(l)).slice(-3).map((l) => l.trim());
  const text = found.join(" ").trim();

  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

// The folder header that has scrolled off above `offset`. `items`: the list's
// rows in order, each { h: its height, head: what a folder header row is, else null }.
export function topHead(items, offset) {
  let y = 0, head = null;

  for (const item of items) {
    if (y >= offset) break;
    if (item.head) head = item.head;
    y += item.h;
  }

  return head;
}
