// Park the terminal, then let Herdr adopt it from its destination labels.
export const POLL_MS = 100;
export const TIMEOUT_MS = 5000;

let busy = false;

// Polls until `done()` is truthy or TIMEOUT_MS of sleeping has passed.
async function waitFor(done, io) {
  let elapsed = 0;
  while (!done()) {
    if (elapsed >= TIMEOUT_MS) return false;
    await io.sleep(POLL_MS);
    elapsed += POLL_MS;
  }
  return true;
}

const paneOf = (io, terminal) => io.panes().find((p) => p.terminal === terminal);
const spaceOfTab = (io, tab) => io.spaces().find((s) => (s.tabs ?? []).some((t) => t.id === tab));

function labelsFor(terminal, space, tab) {
  return ["label", terminal, `herdr.space=${space}`, `herdr.tab=${tab}`];
}

async function label(args, io) {
  const result = await io.hc(args);
  if (result.code !== 0) throw new Error(result.stderr.trim() || "Core rejected terminal labels");
}

async function restore({ terminal, pane, from }, io) {
  const args = labelsFor(terminal, from.id, pane.tab);
  try {
    await label(args, io);
    if (await waitFor(() => paneOf(io, terminal)?.tab === pane.tab, io)) return "Restored the source tab";
  } catch (error) {
    return `Recovery failed (${error.message}). Run hc ${args.join(" ")}`;
  }
  return `Source tab did not reappear. Run hc ${args.join(" ")}`;
}

const REMOTE = "Moves to or from another machine are not supported";

export async function movePane({ terminal, tab, space }, io) {
  if (busy) throw new Error("A move is already running");
  const pane = io.panes().find((p) => p.terminal === terminal && terminal);
  if (!pane) throw new Error("Not a terminal pane");
  const from = spaceOfTab(io, pane.tab);
  if (!from) throw new Error("Not a terminal pane");
  if (from.machine) throw new Error(REMOTE);
  let to;
  if (tab) {
    to = spaceOfTab(io, tab);
    if (tab === pane.tab || !to) throw new Error("Pick another tab");
  } else {
    to = io.spaces().find((s) => s.id === space);
    if (!to) throw new Error("Pick another space");
    const here = from.tabs.find((t) => t.id === pane.tab);
    if (to.id === from.id && (here?.panes ?? 2) <= 1) throw new Error("That pane is already alone in its tab");
  }
  if (to.machine) throw new Error(REMOTE);
  busy = true;
  try {
    await io.run("terminal.park", { terminal });
    if (!(await waitFor(() => !paneOf(io, terminal), io))) throw new Error("Terminal did not leave its tab; nothing moved");
    let landed;
    const targetTab = tab ?? `move-${pane.pane}-${Date.now().toString(36)}`;
    try {
      const current = io.spaces().find((s) => s.id === to.id);
      if (!current || (tab && !current.tabs.some((t) => t.id === tab))) {
        throw new Error("Destination closed during the move");
      }
      await label(labelsFor(terminal, to.id, targetTab), io);
      if (!(await waitFor(() => paneOf(io, terminal), io))) {
        throw new Error("Destination did not adopt the terminal");
      }
      landed = paneOf(io, terminal);
      if (landed.tab !== targetTab || spaceOfTab(io, landed.tab)?.id !== to.id) {
        throw new Error("Terminal landed outside the chosen destination");
      }
    } catch (error) {
      if (paneOf(io, terminal)) throw error;
      const recovery = await restore({ terminal, pane, from }, io);
      throw new Error(`${error.message}. ${recovery}`);
    }
    await io.run("pane.focus", { terminal });
    return { pane: landed.pane, tab: landed.tab, space: to.id };
  } finally {
    busy = false;
  }
}
