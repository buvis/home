#!/usr/bin/env node
// The sessions that are left over from a finished step or PRD (lib/finished-sessions.mjs has the rule).
//   close-finished.mjs           lists them, with what keeps each one open
//   close-finished.mjs --close   asks those that are ready, closes the ones that say they are done,
//                                and marks those that still ask the person something
//   --requested                 only checks tabs with a recent close request
//   --json                       the same as JSON
// The reaper mod runs it with --close every 5 minutes. A closed tab comes back from Recall, Closed.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { P, exec, stepsOf } from "../lib/plan-runner/plan.mjs";
import { openStore } from "../lib/plan-runner/store.mjs";
import { laterPrograms, runningTasks, sweep } from "../lib/finished-sessions.mjs";
import { kiroTasks } from "../lib/kiro-close.mjs";

const args = process.argv.slice(2), HOME = homedir();
if (args.some((a) => !["--close", "--requested", "--json"].includes(a))) { console.error("usage: close-finished.mjs [--close] [--requested] [--json]"); process.exit(2); }
const run = async (cmd, ...a) => {
  const r = await exec(cmd, a);
  if (r.code !== 0) throw new Error(cmd + " " + a.slice(0, 2).join(" ") + ": " + (r.stderr || r.stdout).trim().slice(0, 300));
  return r.stdout;
};
const names = (dir) => (existsSync(dir) ? readdirSync(dir) : []);
async function work(cwd) {
  if (!existsSync(cwd)) return { steps: [], prds: {} };
  const plan = await P.locate(cwd);
  return { steps: existsSync(plan.file) ? stepsOf(readFileSync(plan.file, "utf8")) : [],
    prds: Object.fromEntries(["wip", "backlog", "hold", "done"].map((b) => [b, names(join(plan.root, P.PM, "prds", b))])) };
}
const kiroTranscripts = new Map();
const kiroHelper = fileURLToPath(new URL("./kiro-session.py", import.meta.url));

async function getTerminal(terminal) {
  const t = JSON.parse(await run("hc", "get", terminal, "--json"));
  if (t.foreground?.name !== "kiro-cli") return t;
  const identity = JSON.parse(await run("python3", kiroHelper, String(t.foreground.pid), t.cwd, String(t.created_ms)));
  if (!identity) return { ...t, labels: { ...t.labels, "revive.agent": undefined, "revive.session": undefined } };
  kiroTranscripts.set(identity.session, identity.transcript);
  const kiroLabels = { "revive.agent": "kiro", "revive.session": identity.session, "revive.cwd": t.cwd };
  return { ...t, labels: { ...t.labels, ...kiroLabels }, kiroLabels };
}

function transcript(agent, id) {
  if (!/^[\w-]+$/.test(id)) return null;
  if (agent === "kiro") {
    const file = kiroTranscripts.get(id);
    return file && existsSync(file) ? readFileSync(file, "utf8") : null;
  }
  if (agent === "copilot") {
    const file = join(HOME, ".copilot/session-state", id, "events.jsonl");
    return existsSync(file) ? readFileSync(file, "utf8") : null;
  }
  const root = join(HOME, { claude: ".claude/projects", codex: ".codex/sessions", pi: ".pi/agent/sessions" }[agent]);
  if (!existsSync(root)) return null;
  const suffix = (agent === "pi" ? "_" : "-") + id + ".jsonl";
  const files = agent === "claude" ? names(root).map(d => join(root, d, id + ".jsonl")).filter(existsSync)
    : readdirSync(root, { recursive: true }).filter(f => f.endsWith(suffix)).map(f => join(root, f));
  return files.length === 1 ? readFileSync(files[0], "utf8") : null;
}

// Every program with its start. The sandbox of the agents refuses `ps`: then nothing is ready.
let table;
async function programs() {
  const r = await exec("ps", ["-A", "-o", "pid=", "-o", "ppid=", "-o", "lstart=", "-o", "args="], { env: { LC_ALL: "C" } }).catch((e) => ({ code: 1, stderr: e.message }));
  if (r.code !== 0) return null;
  return r.stdout.split("\n").map((l) => /^\s*(\d+)\s+(\d+)\s+(\S+\s+\S+\s+\d+\s+\S+\s+\d+)\s+(.*)$/.exec(l)).filter(Boolean)
    .map(([, pid, ppid, start, command]) => ({ pid: Number(pid), ppid: Number(ppid), start: Date.parse(start), command }));
}

const host = {
  now: () => Date.now(),
  spaces: async () => JSON.parse(await run("herdr-app", "ls")).spaces,
  get: getTerminal,
  screen: (terminal) => run("hc", "read", terminal, "--lines", "12"),
  // Also the ended ones: a successor can finish and close before the session that started it.
  children: async (terminal) => JSON.parse(await run("hc", "ls", "--all", "--json")).terminals.filter((x) => x.parent === terminal).map((x) => x.address),
  work,
  runner: (root) => openStore(root).read(),
  transcript,
  // Claude's own record of the session. Its status: "idle", "busy", or "shell" while a background command runs.
  claude(id) {
    const dir = join(HOME, ".claude/sessions");
    for (const n of names(dir).filter((f) => f.endsWith(".json"))) {
      try { const s = JSON.parse(readFileSync(join(dir, n), "utf8")); if (s.sessionId === id) return s; } catch { /* it is written or gone */ }
    }
    return null;
  },
  async running(t, agent, id) {
    table = await programs();
    const program = agent === "kiro" ? "kiro-cli" : agent;
    const later = !table ? ["not known, this shell cannot list programs"] : t.foreground?.name === program ? laterPrograms(table, t.foreground.pid) : ["the agent is not in front of its terminal"];
    if (agent === "kiro") return [...later, ...kiroTasks(transcript(agent, id) ?? "")];
    return [...later, ...(agent === "claude" ? runningTasks(transcript(agent, id) ?? "", { since: host.claude(id)?.startedAt ?? 0, now: Date.now() }) : [])];
  },
  pause: (ms) => new Promise((r) => setTimeout(r, ms)),
  // hc waits for a draft of the person and refuses a session that shows a question.
  async ask(terminal, text, t) {
    if (t.kiroLabels) await run("hc", "label", terminal, ...Object.entries(t.kiroLabels).map(([k, v]) => k + "=" + v));
    await run("hc", "send", terminal, text);
  },
  key: (terminal, key) => run("hc", "keys", terminal, key),
  mark: (terminal, key, text) => run("hc", "label", terminal, key + "=" + (text ?? "")),
  async close(tab, keep) {
    if (keep) await run("herdr-app", "do", "tab.new", "--space", keep.space, "--folder", keep.folder, "--focus", "false");
    await run("herdr-app", "do", "tab.close", "--id", tab, "--confirmed", "true");
  },
};

const found = await sweep(host, { act: args.includes("--close"), requested: args.includes("--requested") });
if (args.includes("--json")) console.log(JSON.stringify(found));
else if (!found.length) console.log("No session of a finished step or PRD is open.");
else for (const f of found) console.log([f.what, f.space + " / " + f.tab, f.work, f.why].filter(Boolean).join("  |  "));
if (found.some((f) => f.what === "failed")) process.exitCode = 1;
