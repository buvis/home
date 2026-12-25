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

// The terminals of the space `from` go to the space `to`, tab by tab: the panes of a tab stay
// together, and a tab or a pane with a name keeps it. Herdr closes `from` with its last tab.
// A panel (a mod pane) cannot move, and a tab is not torn apart: a tab with a panel stays
// whole, and so does its space (`stayed` counts such tabs). `ended`: the terminals that closed
// during the merge. At the end the tab that `from` showed is in front.
export async function mergeSpaces({ from, to }, io) {
  const source = io.spaces().find((s) => s.id === from), target = io.spaces().find((s) => s.id === to);

  if (!source || !target || from === to) throw new Error("One of the two spaces is gone");

  if (source.machine || target.machine) throw new Error("A space on another machine cannot be merged");
  const mine = io.panes().filter((p) => source.tabs.some((t) => t.id === p.tab));
  const stamp = Date.now().toString(36);
  const ended = [];
  let moved = 0, stayed = 0, front = null;

  try {
    for (const tab of source.tabs) {
      const here = mine.filter((p) => p.tab === tab.id);

      if (here.some((p) => !p.terminal)) { stayed += 1; continue; }
      let landed = null;

      for (const { terminal } of here) {
        const pane = await move(io, terminal, to, landed?.tab ?? `merge-${tab.id}-${stamp}`);

        if (!pane) { ended.push(terminal); continue; }

        if (!landed && tab.named) io.run("tab.rename", { id: pane.tab, name: tab.name });
        landed ??= pane;
        moved += 1;
      }

      if (landed && (tab.active || !front)) front = landed.terminal;
    }
  } catch (e) {
    // What failed must not hide the terminals that closed before it.
    throw ended.length ? new Error(`${ended.join(", ")} closed during the merge. ${reason(e)}`) : e;
  }

  if (front) io.run("pane.focus", { terminal: front });

  return { moved, stayed, ended };
}
