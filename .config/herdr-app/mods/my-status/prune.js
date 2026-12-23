// Stale agent alerts leave the log: every alert of a closed session, and
// "needs you" (level error) once the agent is no longer blocked.
// Only agent.focus entries: for other entries the source can be only what had
// the focus when they were posted.
const source = (a) => (a.action?.name === "agent.focus" ? a.action.args?.terminal : null);

// A machine that is loading or offline lists no agents, so its alerts stay.
function stale(alert, terminal, status, ready) {
  if (status.has(terminal)) return alert.level === "error" && status.get(terminal) !== "blocked";
  const slash = terminal.indexOf("/");
  return ready.has(slash < 0 ? null : terminal.slice(0, slash));
}

// `status` maps each live agent's terminal to its status; `list` is newest
// first. A terminal must be stale on two sweeps in a row (`before` = the last
// one's result), so a status that is late after a restart does not empty the
// log. An older "needs you" of the same terminal goes at once.
export function prune(list, status, ready, before) {
  const gone = new Set();
  const asked = new Set();
  const kept = list.filter((a) => {
    const terminal = source(a);
    if (!terminal) return true;
    if (a.level === "error") {
      if (asked.has(terminal)) return false;
      asked.add(terminal);
    }
    if (!stale(a, terminal, status, ready)) return true;
    gone.add(terminal);
    return !before.has(terminal);
  });
  return { kept, gone };
}
