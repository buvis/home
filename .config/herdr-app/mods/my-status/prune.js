// Agent alerts ("needs you", "finished") of closed sessions leave the log.
// Only agent.focus entries: for other entries the source can be only what had
// the focus when they were posted.

// The alert's terminal when its session looks closed, else null. A machine
// that is loading or offline lists no agents, so its alerts stay.
function closed(alert, live, ready) {
  const terminal = alert.action?.name === "agent.focus" ? alert.action.args?.terminal : null;
  if (!terminal || live.has(terminal)) return null;
  const slash = terminal.indexOf("/");
  return ready.has(slash < 0 ? null : terminal.slice(0, slash)) ? terminal : null;
}

// A terminal must be closed on two sweeps in a row (`before` = the last one's
// result), so a status that is late after a restart does not empty the log.
export function prune(list, live, ready, before) {
  const gone = new Set();
  const kept = list.filter((a) => {
    const terminal = closed(a, live, ready);
    if (terminal) gone.add(terminal);
    return !terminal || !before.has(terminal);
  });
  return { kept, gone };
}
