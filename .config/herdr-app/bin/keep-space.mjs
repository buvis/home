#!/usr/bin/env node
// The last act of a terminal whose tab closes when its program ends (the plan runner: plan-run.mjs,
// start). Herdr closes a space with its last tab, so when that tab is the last one, a shell opens in
// the space first, in this folder.
import { exec } from "../lib/plan-runner/plan.mjs";

async function herdr(...args) {
  const r = await exec("herdr-app", args, { timeout: 10000 });
  if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim() || `exit ${r.code}`);
  return r.stdout;
}

try {
  const has = (tab) => tab.terminals.some((x) => x.terminal === process.env.HC_TERMINAL_ID);
  const space = JSON.parse(await herdr("ls")).spaces.find((s) => s.tabs.some(has));
  if (space?.tabs.length === 1 && space.tabs[0].terminals.length === 1) await herdr("do", "tab.new", "--space", space.id, "--folder", process.cwd(), "--focus", "false");
} catch (e) {
  console.error(`keep-space: the space can close with this tab: ${e.message}`);
  process.exitCode = 1;
}
