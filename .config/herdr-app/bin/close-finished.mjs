#!/usr/bin/env node
// The sessions that are left over from a finished step or PRD (lib/finished-sessions.mjs has the rule).
//   close-finished.mjs           lists them, with what keeps each one open
//   close-finished.mjs --close   closes those that are ready and marks those that still ask
//   --json                       the same as JSON
// The reaper mod runs it with --close every 5 minutes. A closed tab comes back from Recall, Closed.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { P, exec, stepsOf } from "../lib/plan-runner/plan.mjs";
import { ASKS, sweep } from "../lib/finished-sessions.mjs";

const args = process.argv.slice(2), HOME = homedir();
if (args.some((a) => !["--close", "--json"].includes(a))) { console.error("usage: close-finished.mjs [--close] [--json]"); process.exit(2); }
const run = async (cmd, ...a) => {
  const r = await exec(cmd, a);
  if (r.code !== 0) throw new Error(cmd + " " + a.slice(0, 2).join(" ") + ": " + (r.stderr || r.stdout).trim().slice(0, 300));
  return r.stdout;
};
const names = (dir) => (existsSync(dir) ? readdirSync(dir) : []);
const works = new Map();
async function work(cwd) {
  if (!existsSync(cwd)) return { steps: [], prds: {} };
  const plan = await P.locate(cwd);
  return { steps: existsSync(plan.file) ? stepsOf(readFileSync(plan.file, "utf8")) : [],
    prds: Object.fromEntries(["wip", "backlog", "hold", "done"].map((b) => [b, names(join(plan.root, P.PM, "prds", b))])) };
}
function transcript(agent, id) {
  const root = join(HOME, agent === "claude" ? ".claude/projects" : ".codex/sessions");
  const file = agent === "claude" ? names(root).map((d) => join(root, d, id + ".jsonl")).find((f) => existsSync(f))
    : readdirSync(root, { recursive: true }).filter((f) => f.endsWith(id + ".jsonl")).map((f) => join(root, f))[0];
  return file ? readFileSync(file, "utf8") : null;
}

const host = {
  now: () => Date.now(),
  spaces: async () => JSON.parse(await run("herdr-app", "ls")).spaces,
  get: async (terminal) => JSON.parse(await run("hc", "get", terminal, "--json")),
  screen: (terminal) => run("hc", "read", terminal, "--lines", "12"),
  work: (cwd) => { if (!works.has(cwd)) works.set(cwd, work(cwd)); return works.get(cwd); },
  transcript,
  // "idle", "busy", or "shell" while a background command runs; null for another agent.
  claude(id) {
    const dir = join(HOME, ".claude/sessions");
    for (const n of names(dir).filter((f) => f.endsWith(".json"))) {
      try { const s = JSON.parse(readFileSync(join(dir, n), "utf8")); if (s.sessionId === id) return s.status; } catch { /* it is written or gone */ }
    }
    return null;
  },
  mark: (terminal, text) => run("hc", "label", terminal, ASKS + "=" + (text ?? "")),
  async close(tab, keep) {
    if (keep) await run("herdr-app", "do", "tab.new", "--space", keep.space, "--folder", keep.folder, "--focus", "false");
    await run("herdr-app", "do", "tab.close", "--id", tab, "--confirmed", "true");
  },
};

const found = await sweep(host, { act: args.includes("--close") });
if (args.includes("--json")) console.log(JSON.stringify(found));
else if (!found.length) console.log("No session of a finished step or PRD is open.");
else for (const f of found) console.log([f.what, f.space + " / " + f.tab, f.work, f.why].filter(Boolean).join("  |  "));
if (found.some((f) => f.what === "failed")) process.exitCode = 1;
