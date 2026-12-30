// sync-lib: copy of lib/warrant-waits.js sha256:ffcd6277ccce6a20c831cdcadb546f36b4abcd78674f84a800a0c116e7e3e13e. Edit the source, then run bin/sync-lib.
// ~/bin/warrant renews one label per request every 10 seconds. An interrupted
// waiter cannot leave an actionable command behind indefinitely.
export function warrantWaits(terminal, now = Date.now()) {
  if (terminal?.state !== "live") return [];
  const waits = [];
  for (const [key, value] of Object.entries(terminal.labels ?? {})) {
    const id = /^buvis\.warrant\.([a-f0-9]{32})$/.exec(key)?.[1];
    if (!id || typeof value !== "string") continue;
    const parts = /^(review|reject):(\d{13}):(\d{13})$/.exec(value);
    if (!parts) continue;
    const at = Number(parts[2]), stamp = Number(parts[3]);
    if (at > stamp || stamp > now + 5000 || now >= stamp + 35000) continue;
    const action = parts[1] === "reject" ? "Reject warrant (empty PIN)" : "Review warrant";
    waits.push({ id, at, action, command: `~/bin/warrant approve ${id}`, expires: stamp + 35000 });
  }
  return waits.sort((a, b) => a.at - b.at);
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
