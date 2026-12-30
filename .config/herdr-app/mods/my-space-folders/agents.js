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

// A terminal label: the session's step or PRD is done, and its report still asks
// the person for this (bin/close-finished.mjs sets it and takes it off).
export const ASKS = "buvis.asks";

// The scheduler writes machine-local space IDs into its terminal labels.
export function automationNames(terminals, recordedSpaces, sharedSpaces = []) {
  const names = new Map(recordedSpaces);
  for (const { address, labels } of terminals) {
    const space = labels?.["herdr.space"], name = labels?.automation;
    if (space && name) names.set(address.slice(0, address.lastIndexOf("/") + 1) + space, name);
  }
  for (const space of sharedSpaces) names.delete(space);
  return names;
}

export const outsideAutomations = (agents, names) => agents.filter((a) => !names.has(a.space));

const RANK = { blocked: 4, done: 3, working: 2, idle: 1 };
export const PRIORITY = [...Object.keys(RANK), "waiting"];
export const urgent = (statuses) => PRIORITY.find((state) => statuses.includes(state)) ?? null;

// A sub-agent without a pane isn't in agents(): its raw word, error counting as
// blocked. It's never done: it reports to its parent, and the parent's done is the
// news. A kept sub-agent (in `listed`) has its own displayed status, including done.
export function helperStatus(k, listed) {
  if (listed.has(k.address)) return listed.get(k.address);

  return k.status === "error" ? "blocked" : k.status === "done" ? "idle" : k.status;
}

// Live sub-agents of `addr`, depth first, each with the tree lines in front of it.
// An only child's only child stays on its level: hand-offs (build, review, next
// build) make chains that would else indent out of the sidebar.
export function helpers(all, addr, belongs = () => true, lead = []) {
  const under = (a) => all.filter((k) => k.parent === a && k.state === "live" && belongs(k));
  const kids = under(addr);

  return kids.flatMap((k, i) => {
    const last = i === kids.length - 1, chain = [k];

    let next = under(k.address);

    while (next.length === 1) {
      chain.push(next[0]);
      next = under(next[0].address);
    }

    return [
      ...chain.map((t, j) => ({ t, lines: [...lead, last && j === chain.length - 1 ? "└" : "├"] })),
      ...helpers(all, chain.at(-1).address, belongs, [...lead, last ? "" : "│"]),
    ];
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
// as blocked for its parent; a parent that is done stays done unless a helper is blocked (`jammed`).
export const STATES = ["blocked", "done", "idle", "working", "waiting"];
export const kind = (a) => a.waiting ? "waiting" : a.status === "done" && !a.jammed ? "done" : a.status === "blocked" || a.stuck ? "blocked"
  : a.rests ? "waiting"
  : a.status === "working" ? "working" : "idle";

// With the filter on, an agent goes when its state is off (`off`: the person
// picks; by default work and waits, as idle agents can take new work, the
// person, 2026-12-12). Always in view: the one in front (or with a helper in
// front, `held`: the helper's row hangs under it), and one you pinned.
export const QUIET = ["working", "waiting"];
export const exempt = (a) => Boolean(a.held || a.focused || a.pinned); // no filter takes it
export const stays = (a, off = QUIET) => !off.includes(kind(a)) || exempt(a);

// The agent programs the filter row has a chip for, in this order, with their names. The keys are the
// program keys of programs.json, and the agent names of plan-runner.json.
export const APPS = { claude: "Claude", codex: "Codex", kiro: "Kiro", copilot: "Copilot", pi: "Pi" };
// An agent's program key, or null when it is no agent of the table ("agent": a program that is not listed).
export const appOf = (a) => (a.program?.agent && a.program.key !== "agent" ? a.program.key : null);
// Keys in the order of APPS, then the others by name, each once.
export const appsOf = (keys) => [...new Set(keys)].sort((x, y) => (Object.keys(APPS).indexOf(x) + 1 || 99) - (Object.keys(APPS).indexOf(y) + 1 || 99) || x.localeCompare(y));
// Hidden by the program filter, which has the same exceptions as the state filter (stays).
export const hiddenApp = (a, hidden) => hidden.includes(appOf(a)) && !exempt(a);
const hidden = (a, apps) => apps.includes(appOf(a));

// In view only because you are on it (or on its helper): the filter would
// take it, by its state or its age (`aged`). Its row is dimmed. A pinned one
// was put there on purpose, so it is not.
export const guest = (a, off = QUIET, aged = false, apps = []) => !a.pinned && Boolean(a.held || a.focused) && (aged || off.includes(kind(a)) || hidden(a, apps));

// An automation's agent that stays out of the sidebar's tree: all but a
// blocked one, a pinned one and the one in front. The Automations panel lists all.
export const tucksAway = (a) => kind(a) !== "blocked" && !exempt(a);

// The terminal label of an autopilot loop: "autoclaude" or "autocodex", set by
// the shell functions of that name.
export const LOOP = "buvis.loop";

// The terminal label of a pin, set by terminal.pin. agents() gives it as
// `pinned`; the row of a loop that reports nothing (loopAgents) reads the label.
export const PIN = "herdr.pinned";

// Two loops, or a loop and a mark, in one place: on one terminal, or in one repo.
const sameSpot = (a, b) => Boolean(a.terminal && a.terminal === b.terminal) || Boolean(a.root && a.root === b.root);

// One run of a loop. A pid comes again: the start tells them apart.
export const sameLoop = (a, b) => a.pid === b.pid && a.started_at === b.started_at;

// The loops as rows and lines. `entries`: the loops that run (autopilot's
// registry), each with its `terminal` and `silent` (below). `marks`: the loops
// that stopped (below), each in the state it ended in, since it ended.
// A terminal has one row. A loop whose terminal reports for it is that row
// (`own`). One that reports nothing gets a row made here (`added`), so it sits
// in its folder and space like any other agent. A loop with no row to sit on
// comes back in `unlisted`, for a line of its own in the loops block: no tab
// shows its terminal (its pane was closed while it ran, or it began outside
// Herdr), or the row of that terminal is another's (`pane`: where to go).
// `stale`: the rows beside such a line that wear the label of that loop, which
// the shell did not take off (it was left with tracon's q). `pins`: the
// terminals with a pin (terminal.pin works on a row made here too).
export function loopAgents(entries, panes, spaces, agents, marks = [], pins = new Set()) {
  const listed = new Set(agents.map((a) => a.address)), rows = new Set(listed), own = new Set();
  const tabs = new Map(spaces.flatMap((s) => (s.tabs ?? []).map((tab, i) => [tab.id, { s, tab, i }])));
  const added = [], unlisted = [];

  for (const e of [...entries, ...marks]) {
    if (!e.state && !e.silent && listed.has(e.terminal)) { own.add(e.terminal); continue; }

    // A loop started outside Herdr has no terminal; a mod pane has none either.
    const pane = e.terminal && panes.find((p) => p.terminal === e.terminal), at = pane && tabs.get(pane.tab);

    if (!at || rows.has(e.terminal)) { unlisted.push({ ...e, name: e.root.split("/").slice(-2).join("/"), pane: at ? pane.pane : null }); continue; }
    rows.add(e.terminal);
    added.push({
      address: e.terminal, pane: pane.pane, space: at.s.id, space_name: at.s.name, tab: pane.tab,
      tab_index: at.i + 1, tab_name: at.tab.name, status: e.state ?? "working", since: e.state ? e.at : Date.parse(e.started_at) || null,
      app: null, program: pane.program, title: pane.title, pane_name: pane.name, seq: 0, pinned: pins.has(e.terminal), focused: pane.focused,
    });
  }
  const stale = unlisted.filter((l) => l.pane && listed.has(l.terminal) && !own.has(l.terminal)).map((l) => l.terminal);

  return { added, unlisted, own: [...own], stale: [...new Set(stale)] };
}

// ---- loops that stopped ----
// A loop that stops says nothing to Herdr unless its shell does: an older
// shell has no hold for it, and one you left with tracon's q has no terminal
// to hold. The sidebar is the witness. It keeps the loops it saw running, and
// one that is gone leaves a mark: { terminal, root, state: "done" | "blocked",
// at, seen }. `terminal` is null for a loop that began outside Herdr; `root`
// is its repo.

// The loops of `before` that run no more.
export const endedLoops = (before, running) => before.filter((b) => !running.some((r) => sameLoop(r, b)));

// The terminals that report a status now, with a pane or without one (agents()
// has only those with a pane). `all`: this computer's terminals().
export const reporting = (all) => new Set(all.filter((t) => t.state === "live" && RANK[t.status] > 0).map((t) => t.address));

// A loop is `silent` when no shell speaks for it: a read of the registry found
// it on a terminal that reports no status, or it has no terminal. It stays so:
// what reports on that terminal later is another program. `before`: the loops
// of the last read. `reports`: the terminals that report a status now
// (reporting). A terminal that is parked, or on its way to another space,
// reports on: it does not make its loop silent.
export const silentLoops = (found, before, reports) => found.map((e) => ({
  ...e, silent: before.some((b) => sameLoop(b, e) && b.silent === true) || !reports.has(e.terminal),
}));

// The loops of the last read (`seen`) that their shell left behind: tracon was
// left with q, so the terminal wears the loop's label still and reports no
// more. Such a loop is silent from now on. This needs no read of the registry,
// so it runs while the window is hidden too. Your own Ctrl-C and your Enter at
// the hold are not this: there the shell takes the label off before the status
// goes. `all`: this computer's terminals(). The same list when nothing changes.
export function leftLoops(seen, all) {
  const reports = reporting(all), worn = new Set(all.filter((t) => t.state === "live" && t.labels?.[LOOP]).map((t) => t.address));
  const next = seen.map((e) => (e.silent !== true && worn.has(e.terminal) && !reports.has(e.terminal) ? { ...e, silent: true } : e));

  return next.some((e, i) => e !== seen[i]) ? next : seen;
}

// A stopped loop leaves no mark where its shell tells you itself how it ended.
// The shell reported for the loop all along (`silent` is false), and now a row
// shows what its terminal reports (`shows`: the shell holds the loop's end
// until Enter), or a tab still shows that terminal where this sidebar saw the
// loop run (`paned`, `witnessed`): your own Ctrl-C there says nothing, on
// purpose, and so does your Enter at the hold. Every other stop gets a mark: a
// silent loop's, one whose terminal ended with it or has no pane (its hold
// shows nowhere), one from while the sidebar did not run.
export const shellSpeaks = (loop, { shows, paned, witnessed }) => loop.silent === false
  && (shows.has(loop.terminal) || (witnessed && paned.has(loop.terminal)));

// The last session row of a metrics file's last lines (`text`), null for none.
// A session row has `ts_end` and `signal`. Other rows come after it: a review
// that converges writes one of its own.
export function lastSession(text) {
  for (const line of (text ?? "").trimEnd().split("\n").reverse()) {
    let row;

    try { row = JSON.parse(line); } catch { continue; } // not a whole row

    if (typeof row?.ts_end === "number" && typeof row.signal === "string") return row;
  }

  return null;
}

// How a stopped loop ended, by what it left in its autopilot folder: "done"
// when its last session drained the backlog. All else needs you, as the
// shell's _loop_hold reads it: paused, died, killed, stopped half way.
// `rows`: the last session row of each metrics file (autoclaude's and
// autocodex's), null for none; one from before the loop began (`started`, ms)
// is another loop's. `at`: when that session ended, null when unknown.
export function loopOutcome({ paused, rows, started }) {
  const row = rows.filter((r) => r?.ts_end * 1000 >= started).sort((x, y) => y.ts_end - x.ts_end)[0];
  const signal = row?.signal === "instant_exit" ? row.then : row?.signal;

  return { state: !paused && signal === "done" ? "done" : "blocked", at: row ? Math.round(row.ts_end * 1000) : null };
}

// The marks after a read of the registry: those there were and the `fresh`
// ones, but for a place where a loop began since the last read (`started`).
// The next loop of the repo, or of the terminal, takes the mark's place. A
// loop that ran beside the one that stopped takes nothing: both show.
export const keepMarks = (marks, fresh, started) => [...marks, ...fresh].filter((m) => !started.some((r) => sameSpot(r, m)));

// What a look does to the marks, as with a finished agent: a mark is `seen`
// once you are on its terminal (`front`: the focused one) and look at it
// (`looking`: the window is in front and shows). It stays while you are
// there, and goes when you leave. A mark whose terminal no tab shows has no
// pane to look at: a click on its line takes it.
export const lookAtMarks = (marks, front, looking) => marks.flatMap((m) => {
  const on = Boolean(m.terminal) && m.terminal === front;

  if (m.seen) return on ? [m] : [];

  return on && looking ? [{ ...m, seen: true }] : [m];
});

// The search: every typed word is somewhere in `text`, case ignored. Nothing typed matches all.
export const matches = (query, text) => query.toLowerCase().split(/\s+/).filter(Boolean).every((word) => text.toLowerCase().includes(word));

// What the search reads of an agent, besides its space's words: its names, and
// its state as a word ("idle", "blocked", "waiting", "pinned"), so the search
// can show one kind of agent.
export const agentText = (a) => [a.loop && `loop ${a.loop}`, a.named ? a.tab_name : "", a.pane_name, a.sessionName, a.title, a.program?.name, a.status,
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
