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
