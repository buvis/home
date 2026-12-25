// Spaces that show one name, and the cure: one space of the two. No herdr imports:
// tests/sidebar-twins.test.mjs loads this file as it is, and the sidebar passes the host in (`io`).

// The later of two spaces on this computer that show the same name: its id -> the id of the
// first. Their rows cannot be told apart. Not an automation's run (its row shows the
// automation's name), and not a space on another machine (a terminal cannot move between
// machines, so there is no cure to offer).
export function twins(rows) {
  const first = new Map(), found = new Map();

  for (const { w, automation } of rows) {
    if (automation || w.machine) continue;

    if (first.has(w.name)) found.set(w.id, first.get(w.name));
    else first.set(w.name, w.id);
  }

  return found;
}

export const POLL_MS = 100;
export const TIMEOUT_MS = 5000;

// Herdr applies a change a moment later: true when `done()` holds within TIMEOUT_MS.
async function until(done, io) {
  for (let waited = 0; !done(); waited += POLL_MS) {
    if (waited >= TIMEOUT_MS) return false;
    await io.sleep(POLL_MS);
  }

  return true;
}

const paneOf = (io, terminal) => io.panes().find((p) => p.terminal === terminal);
const spaceOf = (io, tab) => io.spaces().find((s) => (s.tabs ?? []).some((t) => t.id === tab));
// A call to the host can fail with no reason at all.
const reason = (e) => e?.message || String(e ?? "") || "herdr-core did not answer";

// The program of a terminal ended: this computer's terminals are listed, and it is not live
// among them. Herdr's list is empty until the core answers, and can hold another machine's
// alone ("hall/t3"): with none of this computer's in it, nothing says that a terminal is gone.
function hasEnded(io, terminal) {
  const here = io.terminals().filter((t) => !String(t.address).includes("/"));

  return here.length > 0 && !here.some((t) => t.address === terminal && t.state === "live");
}

// A terminal without a pane gets one where its labels say, with the pane's name (a name is
// kept with its tab, so it does not come along by itself): its new pane. A tab id that Herdr
// does not know makes a new tab in that space. The pane is the proof: a call to herdr-core
// that fails ends the wait at once, and one that never ends is not waited for.
async function show(io, terminal, space, tab, name) {
  let refused = null;
  io.hc(["label", terminal, `herdr.space=${space}`, `herdr.tab=${tab}`]).then(
    (r) => { if (r.code !== 0) refused = r.stderr.trim() || "herdr-core refused the labels"; },
    (e) => { refused = reason(e); });
  await until(() => refused || paneOf(io, terminal), io);
  const pane = paneOf(io, terminal);

  if (!pane) throw new Error(refused || `Herdr did not show ${terminal} again`);

  if (name) io.run("pane.rename", { pane: pane.pane, name });

  return pane;
}

// One terminal to the tab `tab` of the space `to`: its new pane, or null when it closed
// before its turn or its program ended meanwhile. The program keeps running. Between the
// park and the labels the terminal has no pane, so whatever fails there, it goes back to
// its tab; if that fails too, the error says how to get it back.
async function move(io, terminal, to, tab) {
  const was = paneOf(io, terminal);

  if (!was) return null;
  const from = spaceOf(io, was.tab), home = from.tabs.find((t) => t.id === was.tab);
  io.run("terminal.park", { terminal });

  try {
    if (!(await until(() => !paneOf(io, terminal), io))) throw new Error(`${terminal} did not leave its tab`);

    return await show(io, terminal, to, tab, was.name);
  } catch (e) {
    const why = reason(e), undo = `hc label ${terminal} herdr.space=${from.id} herdr.tab=${was.tab}`;

    // Still in its tab: the park did not go through. It can go through later, with no one to see it.
    if (paneOf(io, terminal)) throw new Error(`${why}. If its pane goes later: ${undo}`);
    let pane;

    try {
      pane = await show(io, terminal, from.id, was.tab, was.name);
    } catch (again) {
      // Asked last: Herdr's list can be wrong, and a pane on the way back is the better proof.
      if (hasEnded(io, terminal)) return null;

      throw new Error(`${why}. The way back failed too (${reason(again)}). ${terminal} runs without a pane: ${undo}`);
    }
    const same = pane.tab === was.tab;

    // A tab and a space that closed with their last pane are new now: their names come back too.
    if (same && home.named) io.run("tab.rename", { id: was.tab, name: home.name });

    if (same && from.named) io.run("space.rename", { id: from.id, name: from.name });

    throw new Error(`${why}. ${terminal} ${same ? "is back in its tab" : "has a pane again, in another tab"}.`);
  }
}

// A tab cannot keep its id on the way: the id of the tab that a merge makes from the tab `id`,
// and the test for it (the sidebar finds the new tab of a tab's note with it).
const madeId = (id, stamp) => `merge-${id}-${stamp}`;
export const madeFrom = (id) => (now) => now.startsWith(`merge-${id}-`);

// The terminals of the space `from` go to the space `to`, tab by tab: the panes of a tab stay
// together, and a tab or a pane with a name keeps it. Herdr closes `from` with its last tab.
// A panel (a mod pane) cannot move, and a tab is not torn apart: a tab with a panel stays
// whole, and so does its space (`stayed` counts such tabs). `ended`: the terminals that closed
// during the merge. At the end the tab that `from` showed is in front (`front`: a terminal
// of it), but not after a `quiet` merge: nobody asked for that one, so the view stays, and
// it stops before the next tab when the person comes to one of the two (`stopped`).
// `io.landed(old tab id, new tab id)`, if given, is awaited when a tab is whole in its new place.
export async function mergeSpaces({ from, to, quiet = false }, io) {
  const source = io.spaces().find((s) => s.id === from), target = io.spaces().find((s) => s.id === to);

  if (!source || !target || from === to) throw new Error("One of the two spaces is gone");

  if (source.machine || target.machine) throw new Error("A space on another machine cannot be merged");
  const mine = io.panes().filter((p) => source.tabs.some((t) => t.id === p.tab));
  const stamp = Date.now().toString(36);
  const ended = [];
  let moved = 0, stayed = 0, front = null, stopped = false;

  try {
    for (const tab of source.tabs) {
      const here = mine.filter((p) => p.tab === tab.id);

      if (here.some((p) => !p.terminal)) { stayed += 1; continue; }

      if (quiet && io.spaces().some((s) => s.active && (s.id === from || s.id === to))) { stopped = true; break; }
      let landed = null;

      for (const { terminal } of here) {
        const pane = await move(io, terminal, to, landed?.tab ?? madeId(tab.id, stamp));

        if (!pane) { ended.push(terminal); continue; }

        if (!landed && tab.named) io.run("tab.rename", { id: pane.tab, name: tab.name });

        // With the first pane of a tab: a failure at its next pane must know where to lead.
        if (!landed && (tab.active || !front)) front = pane.terminal;
        landed ??= pane;
        moved += 1;
      }

      if (landed) await io.landed?.(tab.id, landed.tab);
    }
  } catch (e) {
    // What failed must not hide the terminals that closed before it, nor the terminals that
    // moved before it: the error says how many (`moved`), and where they are (`front`).
    const said = ended.length ? `${ended.join(", ")} closed during the merge. ${reason(e)}` : reason(e);

    throw Object.assign(new Error(said), { moved, front });
  }

  if (front && !quiet) io.run("pane.focus", { terminal: front });

  return { moved, stayed, ended, front, stopped };
}

export const SETTLE_MS = 60000;

// What Herdr knows of a space is whole: each tab has a pane, and each terminal in them is
// live in the core's list. Before that a space can show a name that is not its own, and an
// automation's run is not known as one. `tabs`: the panes of each tab.
const whole = (tabs, live) => tabs.every((mine) => mine.length > 0 && mine.every((p) => !p.terminal || live.has(p.terminal)));

// Every terminal of a space is at its place: in the checkout, or in the very folder when the
// place is no checkout (a folder like the home folder holds everything). A space with a
// terminal somewhere else is a place of work of its own, whatever its first terminal shows today.
const allAt = ({ at, repo }, tabs) => Boolean(at) && tabs.flat().every((p) => !p.terminal || p.cwd === at || (repo === true && String(p.cwd ?? "").startsWith(`${at}/`)));

// The space that merges now, with no click (`pair`: the space that moves, and the id of the
// one that gets its tabs), and what to keep for the next look. Two spaces that show one name
// merge by themselves when all of this held for SETTLE_MS, without a break:
// - they are one place: their first terminals are in one checkout, else in one folder
//   (`place`: { at, repo }, see spot in tree.js), and every terminal of both is there. Two
//   worktrees "feature-x" of two repos show one name too. Or somebody gave one of the two
//   its name: then the other one is at its place with every terminal, and the first terminal
//   of the named one is at that place too, or in a folder above it that is in no repo (a named
//   space in the folder above its checkout). A named space in another checkout, or in a
//   folder that is not above, is another thing;
// - both are out of view, and the keyboard is in none of the terminals that move (`typing`);
// - Herdr knows both whole, and a tab can move.
// The one that moves: the one without a given name; else the one that has shown the name for
// the shorter time, as far as the sidebar saw it (`names`: id -> { name, since }), so a space
// whose first terminal came by goes into the one that is at home there; else the one with
// fewer terminals; else the later row.
// One try for a pair, and the try is not forgotten (`tried`: the pairs of ids): what failed
// fails again, and the merge button stays. `waits`: later id -> { from, to, since }. `why`:
// for each pair, what it waits for (the rule is silent, and somebody will ask why two spaces
// are still two).
export function nextMerge(rows, { panes, terminals, place, typing }, { names = new Map(), waits = new Map(), tried = [] }, now) {
  const next = { names: new Map(), waits: new Map(), tried: [...tried], pair: null, why: [] };
  const live = new Set(terminals.filter((t) => t.state === "live").map((t) => t.address));
  const byId = new Map(rows.map(({ w }) => [w.id, w]));
  const tabsOf = (w) => w.tabs.map((tab) => panes.filter((p) => p.tab === tab.id));
  const size = (w) => tabsOf(w).flat().filter((p) => p.terminal).length;

  for (const { w } of rows) {
    const was = names.get(w.id);
    next.names.set(w.id, was?.name === w.name ? was : { name: w.name, since: now });
  }
  const since = (w) => next.names.get(w.id).since;

  for (const { w: later, twin } of rows) {
    if (!twin) continue;
    const say = (why) => next.why.push({ name: later.name, later: later.id, first: twin, why });

    // Whichever of the two is the later row now, and whatever the two showed meanwhile: a
    // space that went back after a failed merge is a new space for Herdr. It comes last,
    // and it can be without its row or its name for a moment.
    if (next.tried.some((pair) => pair.includes(later.id) && pair.includes(twin))) { say("tried once: the merge button is left"); continue; }
    const first = byId.get(twin), named = first.named !== later.named;
    const firstMoves = named ? later.named : since(first) !== since(later) ? since(first) > since(later) : size(first) < size(later);
    const [from, to] = firstMoves ? [first, later] : [later, first];
    const mine = tabsOf(from), theirs = tabsOf(to), at = place(from), there = place(to);
    const same = at.at === there.at;
    const onePlace = allAt(at, mine) && (named ? same || (there.repo === false && at.at.startsWith(`${there.at}/`)) : same && allAt(there, theirs));
    const away = !from.active && !to.active && !(typing && mine.flat().some((p) => p.terminal === typing));
    const movable = mine.some((tab) => tab.length > 0 && tab.every((p) => p.terminal));
    const stop = !onePlace ? "not one place" : !away ? "in view, or the keyboard is there" : !movable ? "no tab can move"
      : !whole(mine, live) || !whole(theirs, live) ? "Herdr does not know every terminal of the two" : null;

    if (stop) { say(stop); continue; }
    const was = waits.get(later.id);
    const wait = { from: from.id, to: to.id, since: was?.from === from.id && was.to === to.id ? was.since : now };
    next.waits.set(later.id, wait);
    say(`waits: ${from.id} goes into ${to.id}`);

    if (!next.pair && now - wait.since >= SETTLE_MS) {
      next.pair = { from, to: to.id };
      next.tried.push([later.id, twin]);
    }
  }

  return next;
}
