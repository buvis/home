// sync-lib: copy of lib/warrant-waits.js sha256:5779c220e40abe87a59d8f6e2764063e092e18e31b2a88c60f69cc98b449b0b6. Edit the source, then run bin/sync-lib.
// ~/bin/warrant renews one label per request every 10 seconds. An interrupted
// waiter cannot leave an actionable command behind indefinitely.
function labelled(terminal, now) {
  if (terminal?.state !== "live") return [];
  const found = [];
  for (const [key, value] of Object.entries(terminal.labels ?? {})) {
    const id = /^buvis\.warrant\.([a-f0-9]{32})$/.exec(key)?.[1];
    if (!id || typeof value !== "string") continue;
    const parts = /^(check|review|reject):(\d{13}):(\d{13})$/.exec(value);
    if (!parts) continue;
    const at = Number(parts[2]), stamp = Number(parts[3]);
    if (at > stamp || stamp > now + 5000 || now >= stamp + 35000) continue;
    found.push({ id, kind: parts[1], at, stamp });
  }
  return found;
}

export function warrantWaits(terminal, now = Date.now()) {
  return labelled(terminal, now).filter(w => w.kind !== "check").map(({ id, kind, at, stamp }) => ({
    id, at, action: kind === "reject" ? "Reject warrant (empty PIN)" : "Review warrant",
    command: `~/bin/warrant approve ${id}`, expires: stamp + 35000,
  })).sort((a, b) => a.at - b.at);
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
