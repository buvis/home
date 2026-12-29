// The tabs that work on a step of a plan and have no name yet: [{ id, name }]. The sandbox of the
// agents cannot name a tab, so a session that starts there brings its name in the terminal label
// `buvis.step`. An optional `buvis.phase` distinguishes handoffs for the same step.
// The step label and ☰ are STEP and MARK of lib/finished-sessions.mjs: a mod cannot import it.
// `panes` and `spaces` are functions, so that a window without such a session reads neither.
export function stepNames(terminals, panes, spaces) {
  const steps = new Map();
  for (const { address, labels } of terminals) {
    const step = labels?.["buvis.step"];
    if (!step) continue;
    const phase = labels["buvis.phase"]?.trim();
    steps.set(address, phase ? `${step} · ${phase}` : step);
  }
  if (!steps.size) return [];
  const step = new Map(panes().filter((p) => steps.has(p.terminal)).map((p) => [p.tab, steps.get(p.terminal)]));
  return spaces().flatMap((s) => s.tabs).filter((tab) => !tab.named && step.has(tab.id))
    .map((tab) => ({ id: tab.id, name: `☰ ${step.get(tab.id).replace(/\s+/g, " ").trim().slice(0, 40)}` }));
}

// Only plan sessions launched without a destination. Remember a repair so that
// Send back can park the session again, even over an app restart.
export function needsTab(t) {
  const l = t.labels;
  return t.state === "live" && t.parent && !t.address.includes("/") && !t.keep
    && l?.["buvis.step"] && l["revive.agent"] && !l["buvis.loop"]
    && !l["herdr.space"] && !l["herdr.tab"] && !l["buvis.handoff-tab"];
}

// Use live folders. A space's creation folder can belong to another checkout.
export function checkoutSpace(t, panes, spaces) {
  if (!t.cwd || panes.some(p => p.terminal === t.address)) return null;
  const tabs = new Set(panes.filter(p => p.cwd === t.cwd).map(p => p.tab));
  const matches = spaces.filter(s => !s.machine && s.tabs.some(tab => tabs.has(tab.id)));
  return matches.length === 1 ? matches[0].id : null;
}
