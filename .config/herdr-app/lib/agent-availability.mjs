// Agents the person marked unavailable (a usage limit, a lost login). One file, written by the sidebar
// (mods/my-space-folders, a click on an agent chip) and by bin/agent-off.mjs; read by the plan runner
// and by agents that start other agents (drive-autopilot). { "<agent>": { since, until } }: `until` is
// epoch milliseconds, or null for "until the person clears it". Agent names are those of plan-runner.json.
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

export const FILE = join(homedir(), ".local/state/herdr-app/agents-off.json");
export const AGENTS = ["claude", "codex", "kiro", "copilot", "pi"];

// The marks that still hold. A missing or unreadable file means none: a broken file must not stop a run.
export function readOff(now = Date.now(), file = FILE) {
  let all;
  try { all = JSON.parse(readFileSync(file, "utf8")); } catch { return {}; }
  if (!all || typeof all !== "object" || Array.isArray(all)) return {};
  return Object.fromEntries(Object.entries(all).filter(([agent, m]) => AGENTS.includes(agent) && m && (m.until === null || m.until > now)));
}

// Marks `agent` (until: ms or null), or clears the mark (until: undefined).
export function writeOff(agent, until, now = Date.now(), file = FILE) {
  if (!AGENTS.includes(agent)) throw new Error(`unknown agent ${agent}: use ${AGENTS.join(", ")}`);
  const next = { ...readOff(now, file) };
  if (until === undefined) delete next[agent]; else next[agent] = { since: now, until };
  if (!existsSync(dirname(file))) mkdirSync(dirname(file), { recursive: true });
  writeFileSync(`${file}.tmp`, JSON.stringify(next, null, 2));
  renameSync(`${file}.tmp`, file);
  return next;
}

// Reuse the scheduler's append-only log. One small append per refusal avoids a read/modify/write
// race between loops. Keep no terminal text, task, prompt or path. Only jobs have a report name.
const DIR = join(homedir(), ".local/state/herdr-automations");
export function recordLimitUntil(key, until, { now = Date.now(), dir = DIR, name } = {}) {
  if (!AGENTS.includes(key.split(" ")[0]) || (until !== null && !Number.isFinite(until)))
    throw Error("Invalid quota record");
  const row = { key, until, at: new Date(now).toISOString(), name };
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  appendFileSync(join(dir, "quota.jsonl"), JSON.stringify(row) + "\n", { mode: 0o600 });
  return row;
}

export function readLimits(now = Date.now(), dir = DIR, { scheduled = false } = {}) {
  const file = join(dir, "quota.jsonl"), locks = {};
  if (!existsSync(file)) return locks;
  for (const line of readFileSync(file, "utf8").split("\n").filter(Boolean)) {
    const row = JSON.parse(line);
    // Without a reset the scheduler requires inspection. Interactive runs use their one-hour hold.
    const until = row.until ?? (scheduled ? Infinity : Date.parse(row.at) + 3600000);
    if (AGENTS.includes(row.key?.split(" ")[0]) && until > now && until > (locks[row.key]?.until ?? 0))
      locks[row.key] = { until, why: "shared usage limit" };
  }
  return locks;
}
