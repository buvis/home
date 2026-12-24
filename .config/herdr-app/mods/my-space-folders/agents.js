// Agent state for the spaces tree: who needs you, in what order, what the
// filter and the search leave in. No herdr imports: tests/sidebar-agents.test.mjs loads this file as it is.
//
// An agent here is agents()'s, plus: `waiting` (its note while it waits for
// something else, else null), `at` (ms when its state last changed, 0 unknown),
// `project` (its repo, shared by a checkout and its worktrees), `stuck` (a
// helper of it is blocked, or a kept one finished unseen), `held` (a helper of
// it is in front), `facing` (the pane the walk would go to is in front),
// `named` (someone named its tab).

// A terminal label: the agent waits for something else. Its value is the note;
// NO_NOTE when none was given (an empty value would remove the label).
export const WAITING = "buvis.waiting";
export const NO_NOTE = "-";

// The scheduler writes machine-local space IDs into its terminal labels.
export function automationNames(terminals) {
  const names = new Map();
  for (const { address, labels } of terminals) {
    const space = labels?.["herdr.space"], name = labels?.automation;
    if (space && name) names.set(address.slice(0, address.lastIndexOf("/") + 1) + space, name);
  }
  return names;
}

export const outsideAutomations = (agents, names) => agents.filter((a) => !names.has(a.space));

const RANK = { blocked: 4, done: 3, working: 2, idle: 1 };
export const urgent = (statuses) => statuses.reduce((top, s) => ((RANK[s] ?? 0) > (RANK[top] ?? 0) ? s : top), null);

// A sub-agent without a pane isn't in agents(): its raw word, error counting as
// blocked. It's never done: it reports to its parent, and the parent's done is the
// news. A kept sub-agent (in `listed`) has its own displayed status, including done.
export function helperStatus(k, listed) {
  if (listed.has(k.address)) return listed.get(k.address);

  return k.status === "error" ? "blocked" : k.status === "done" ? "idle" : k.status;
}

// Live sub-agents of `addr`, depth first, each with the tree lines in front of it.
export function helpers(all, addr, lead = []) {
  const kids = all.filter((k) => k.parent === addr && k.state === "live");

  return kids.flatMap((k, i) => {
    const last = i === kids.length - 1;

    return [{ t: k, lines: [...lead, last ? "└" : "├"] }, ...helpers(all, k.address, [...lead, last ? "" : "│"])];
  });
}

// Drops a title's status glyph, keeps a leading bracket or quote (as my-tabs does).
const clean = (s) => (s ?? "").replace(/^[^\p{L}\p{N}\p{Ps}\p{Pi}]+/u, "").replace(/^\[ [!.] \] /, "").trim();

// What an agent's title says of its work, "" when it tells nothing (a path,
// its program, its address or user@host).
function telling(a) {
  const live = clean(a.title), prog = a.program?.name;
  const path = /^[~/]|^[A-Za-z]:\\/.test((a.title ?? "").replace(/^[^\p{L}\p{N}~/]+/u, ""));

  return live && live !== a.address && live !== prog && !path && !live.includes("@") && live.toLowerCase() !== a.program?.key ? live : "";
}

// An agent's name in the list, the tab bar's (my-tabs' tabLabel): a named tab's
// name; an unnamed tab goes by what its agent's title says, else by its program.
// `crowded` (its tab holds more of the space's agents): the tab's name alone
// doesn't tell it apart, so its pane's name leads, else its title, in a named
// tab too.
export function agentLabel(a, crowded = false) {
  if (a.loop) {
    // "loop": which one is unknown, and ↻ already says loop.
    const words = [a.loop !== "loop" && a.loop, a.named && a.tab_name !== a.loop && a.tab_name].filter(Boolean);

    return `↻ ${words.join(" · ") || a.tab_name || a.tab_index}`;
  }

  const own = (crowded && a.pane_name) || telling(a), position = a.tab_name || String(a.tab_index);

  if (own && (crowded || !a.named)) return own;

  return a.named ? position : a.program?.name ?? position;
}

// Needs you: blocked, or finished and not looked at yet; itself, or a helper
// of it (`stuck`: a blocked helper, or a kept helper that finished unseen).
// Not while it waits for something else: that is the point of the mark.
export const needsYou = (a) => !a.waiting && (a.status === "blocked" || a.status === "done" || Boolean(a.stuck));

// The one state the filter sorts an agent by. A helper that needs you counts
// as blocked for its parent, unless the parent is done itself.
export const STATES = ["blocked", "done", "idle", "working", "waiting"];
export const kind = (a) => a.waiting ? "waiting" : a.status === "done" ? "done" : a.status === "blocked" || a.stuck ? "blocked"
  : a.status === "working" ? "working" : "idle";

// With the filter on, an agent goes when its state is off (`off`: the person
// picks; by default work and waits, as idle agents can take new work, the
// person, 2026-12-12). Always in view: the one in front (or with a helper in
// front, `held`: the helper's row hangs under it), and one you pinned.
export const QUIET = ["working", "waiting"];
export const stays = (a, off = QUIET) => !off.includes(kind(a)) || Boolean(a.held || a.focused || a.pinned);

// In view only because you are on it (or on its helper): the filter would
// take it, by its state or its age (`aged`). Its row is dimmed. A pinned one
// was put there on purpose, so it is not.
export const guest = (a, off = QUIET, aged = false) => !a.pinned && Boolean(a.held || a.focused) && (aged || off.includes(kind(a)));

// An automation's agent that stays out of the sidebar's tree: all but a
// blocked one, a pinned one and the one in front. The folder's popup lists all.
export const tucksAway = (a) => kind(a) !== "blocked" && !(a.held || a.focused || a.pinned);

// The terminal label of an autopilot loop: "autoclaude" or "autocodex", set by
// the shell functions of that name.
export const LOOP = "buvis.loop";

// "Loops only" is one more filter, on top of the states and the age.
export const outOfLoops = (a) => !a.loop && !(a.held || a.focused || a.pinned);

// The line that keeps a filtered loops view from reading as "no loops".
// `hidden`: the loops the states or the age take out.
export const hiddenLoops = (hidden) => hidden.length
  ? `${hidden.length} ${hidden.length === 1 ? "loop" : "loops"} hidden by your filter: ${[...new Set(hidden.map(kind))].join(", ")}` : null;

// Running loops that report no status (an older shell, a detached tracon),
// as agents of their terminal, so they sit in their folder and space like any
// other. `entries`: autopilot's registry, live ones, each with its `terminal`.
// One whose terminal no tab shows comes back in `unlisted`.
export function loopAgents(entries, panes, spaces, agents) {
  const listed = new Set(agents.map((a) => a.address));
  const tabs = new Map(spaces.flatMap((s) => (s.tabs ?? []).map((tab, i) => [tab.id, { s, tab, i }])));
  const added = [], unlisted = [];

  for (const e of entries) {
    if (listed.has(e.terminal)) continue;

    const pane = panes.find((p) => p.terminal === e.terminal), at = pane && tabs.get(pane.tab);

    if (!at) unlisted.push({ ...e, name: e.root.split("/").slice(-2).join("/") });
    else added.push({
      address: e.terminal, pane: pane.pane, space: at.s.id, space_name: at.s.name, tab: pane.tab,
      tab_index: at.i + 1, tab_name: at.tab.name, status: "working", since: Date.parse(e.started_at) || null,
      app: null, program: pane.program, title: pane.title, pane_name: pane.name, seq: 0, pinned: false, focused: pane.focused,
    });
  }

  return { added, unlisted };
}

// The search: every typed word is somewhere in `text`, case ignored. Nothing typed matches all.
export const matches = (query, text) => query.toLowerCase().split(/\s+/).filter(Boolean).every((word) => text.toLowerCase().includes(word));

// What the search reads of an agent, besides its space's words: its names, and
// its state as a word ("idle", "blocked", "waiting", "pinned"), so the search
// can show one kind of agent.
export const agentText = (a) => [a.loop && `loop ${a.loop}`, a.named ? a.tab_name : "",a.pane_name, a.title, a.program?.name, a.status,
  a.waiting && `waiting ${a.waiting}`, a.pinned && "pinned"].filter(Boolean).join(" ");

// The order to attend in. Projects by their longest-waiting agent, so nothing
// is left for long; a project's agents together, longest wait first, so you
// stay in one piece of work. The project you are in (`here`) goes first.
export function queue(list, here = null) {
  const need = list.filter(needsYou);
  const oldest = new Map();
  for (const a of need) oldest.set(a.project, Math.min(oldest.get(a.project) ?? Infinity, a.at));

  return need.sort((x, y) => (y.project === here) - (x.project === here)
    || oldest.get(x.project) - oldest.get(y.project)
    || (x.project === y.project ? 0 : x.project < y.project ? -1 : 1)
    || x.at - y.at);
}

// The next agent to go to, or null. `passed` holds those visited this round,
// each in the state it was in: a blocked agent stays blocked when looked at,
// and comes again only after the rest; one that worked since is due in its turn.
export function attend(list, here, passed) {
  const visit = (a) => `${a.address}@${a.at}`;
  // In front: the pane the walk would go to (`facing`: its helper's, when it needs you through one).
  const there = (a) => a.facing ?? a.focused;
  for (const a of list) if (there(a)) passed.add(visit(a));
  const q = queue(list, here).filter((a) => !there(a));
  let next = q.find((a) => !passed.has(visit(a)));

  if (!next) { passed.clear(); next = q[0]; }

  if (next) passed.add(visit(next));

  return next ?? null;
}

export function duration(ms) {
  const m = Math.floor(ms / 60000);

  if (m < 1) return "<1m";

  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);

  return h < 24 ? `${h}h` : `${Math.floor(h / 24)}d`;
}
