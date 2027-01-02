// sync-lib: copy of lib/warrant-waits.js sha256:5c85856994213bc28de3996312e8edb9ae726511ff3e6a8b6c9ba7a994809503. Edit the source, then run bin/sync-lib.
// ~/bin/warrant renews one label per request every 10 seconds. An interrupted
// waiter cannot leave an actionable command behind indefinitely.
// The person matches requests by the end of the id, as the host command shows it last.
export const shortId = (id) => id.slice(-8);

function labelled(terminal, now) {
  if (terminal?.state !== "live") return [];
  const found = [];
  for (const [key, value] of Object.entries(terminal.labels ?? {})) {
    const id = /^buvis\.warrant\.([a-f0-9]{32})$/.exec(key)?.[1];
    if (!id || typeof value !== "string") continue;
    const parts = /^(check|review|reject|running):(\d{13}):(\d{13})$/.exec(value);
    if (!parts) continue;
    const at = Number(parts[2]), stamp = Number(parts[3]);
    if (at > stamp || stamp > now + 5000 || now >= stamp + 35000) continue;
    found.push({ id, kind: parts[1], at, stamp });
  }
  return found;
}

export const isBroker = k => k.state === "live" && typeof k.address === "string" && !k.address.includes("/") && Array.isArray(k.argv)
  && k.argv.at(-7) === "/usr/bin/env" && k.argv.at(-6) === "WARRANT_DIALOG=1" && k.argv.at(-4) === "-I"
  && k.argv.at(-3)?.endsWith("/bin/warrant") && k.argv.at(-2) === "approve" && /^[a-f0-9]{32}$/.test(k.argv.at(-1));

// The local broker reports the start immediately. A phone or host approval reaches the next wait poll.
export function runningBrokers(terminals) {
  return new Set(terminals.filter(k => isBroker(k) && k.status === "working" && k.report?.app === "warrant")
    .map(k => k.argv.at(-1)));
}

function actions(entries, running) {
  return entries.filter(w => (w.kind === "review" || w.kind === "reject") && !running?.has(w.id)).map(({ id, kind, at, stamp }) => ({
    id, at, action: kind === "reject" ? "Reject warrant (empty PIN)" : "Review warrant",
    command: `~/bin/warrant approve ${id}`, expires: stamp + 35000,
  })).sort((a, b) => a.at - b.at);
}

export function warrantWaits(terminal, now = Date.now(), running) {
  return actions(labelled(terminal, now), running);
}

// The heartbeat keeps Review available. Only work started after the wait changes the session mark.
// Claude's turn-end "1 shell still running" can refer to the waiter itself.
function resumedAt(k, agent, start, now) {
  // Herdr can omit status_ms on the terminal while the agent still has its state change time.
  const since = agent?.since ?? k.status_ms;
  const status = k.status ?? agent?.status;
  if (agent && agent.status !== status) return null;
  if (!Number.isSafeInteger(since) || since < start || since > now || k.report?.kind) return null;
  if (status === "working" && since > start && !/still running/i.test(k.report?.msg ?? "")) return since;
  // A mid-turn Codex prompt can leave the wait's bare blocked report in place.
  if (status !== "blocked" || k.report?.app !== "codex" || k.report.msg) return null;
  const prompt = /^([a-f0-9-]{36}):(\d{13})$/.exec(k.labels["buvis.warrant-prompt"]);
  const at = Number(prompt?.[2]);
  return prompt?.[1] === k.labels["revive.session"] && at > since && at <= now ? at : null;
}

export function warrantStates(terminals, readAgents, now = Date.now()) {
  const states = new Map();
  const running = runningBrokers(terminals);
  let agents;
  for (const k of terminals) {
    const entries = labelled(k, now).filter(w => w.kind !== "check");
    if (!entries.length) continue;
    const waits = actions(entries, k.address.includes("/") ? null : running);
    const expires = Math.min(...entries.map(w => w.stamp)) + 35000;
    agents ??= readAgents();
    const agent = agents.find(a => a.address === k.address);
    // The waiter emits a bare block. A separate dialog still needs its own answer.
    const prompt = k.status === "blocked" && Boolean(k.report?.kind || k.report?.msg);
    if (!waits.length) {
      const since = Math.max(...entries.map(w => w.at));
      if (prompt || (k.status === "blocked" && entries.every(w => w.kind === "running") && (agent?.since ?? k.status_ms) > since)) continue;
      states.set(k.address, { waits, status: "working", since, expires });
      continue;
    }
    const resumed = resumedAt(k, agent, waits.at(-1).at, now);
    const since = prompt ? agent?.since ?? k.status_ms : resumed;
    states.set(k.address, { waits, status: resumed ? "working" : "blocked", since: since ?? waits[0].at, prompt, expires });
  }
  return states;
}

// A review that waits for Herdr's intent check. Its agent stays working and the sidebar shows no row yet.
export function warrantChecks(terminal, now = Date.now()) {
  return labelled(terminal, now).filter(w => w.kind === "check").map(w => w.id);
}

// A killed waiter sends no final update. Wake even a quiet view to drop its action.
export function expireWarrants(view, cx, waits) {
  if (!cx || !waits.length) return;
  const due = Math.min(...waits.map(w => w.expires));
  if (view.warrantDue <= due) return;
  view.warrantDue = due;
  cx.timer.after(Math.max(1, due - Date.now()), next => {
    if (view.warrantDue !== due) return;
    view.warrantDue = undefined;
    next.notify();
  });
}
