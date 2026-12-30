#!/usr/bin/env node
import { AGENTS, readLimits, readOff, recordLimitUntil, writeOff } from "../lib/agent-availability.mjs";
import { lockedUntil, lockKey, providerLimit } from "../lib/plan-runner/limits.mjs";
import { syncLimits } from "../lib/session-limits.mjs";
import { readFileSync } from "node:fs";

const [cmd = "list", agent, model, reset] = process.argv.slice(2);
const now = Date.now(), way = { agent, model };
try {
  if (!["list", "sync"].includes(cmd) && !AGENTS.includes(agent)) throw Error("Expected agent: " + AGENTS.join(", "));
  if (cmd === "sync") syncLimits();
  else if (cmd === "off") {
    const until = model === undefined ? null : now + Number(model) * 3600000;
    if (until !== null && !(until > now && until <= 8640000000000000)) throw Error("Expected positive hours");
    writeOff(agent, until);
  } else if (cmd === "on") writeOff(agent, undefined);
  else if (cmd === "record" || cmd === "notice") {
    if (!model || /\s/.test(model) || (agent === "pi" && !model.includes("/"))) throw Error("Expected model or - for the account");
    const text = cmd === "notice" ? readFileSync(0, "utf8").trim() : "";
    const limit = cmd === "record" ? { model: model !== "-", until: Number(reset) }
      : providerLimit(agent, text, now);
    if (!limit || !Number.isSafeInteger(limit.until) || limit.until <= 0 || limit.until > 8640000000000000)
      throw Error("Expected a usage limit with reset in epoch milliseconds");
    if (limit.model && model === "-") throw Error("Model-specific notice requires a model");
    if (limit.until > now) recordLimitUntil(lockKey(limit, way), limit.until);
  } else if (!["list", "until", "check"].includes(cmd)) throw Error("Expected list, sync, check, until, record, notice, off or on");
  const off = readOff();
  if (["check", "until"].includes(cmd) && ["claude", "copilot"].includes(agent) &&
      !off[agent] && !readLimits(now)[agent]) syncLimits(now, agent);
  const locks = readLimits();
  for (const [key, mark] of Object.entries(off))
    if ((mark.until ?? Infinity) > (locks[key]?.until ?? 0)) locks[key] = { until: mark.until ?? Infinity };
  if (cmd === "check") {
    const until = lockedUntil(locks, way);
    if (until) {
      console.error(agent + " " + (model || "") + " unavailable until " +
        (until === Infinity ? "cleared" : new Date(until).toLocaleString()));
      process.exitCode = 75;
    }
  } else if (cmd === "until") {
    const until = lockedUntil(locks, way);
    console.log(Number.isFinite(until) ? until : "never");
  } else {
    console.log(Object.entries(locks).map(([a, m]) => a + ": unavailable until " +
      (m.until === Infinity ? "cleared" : new Date(m.until).toLocaleString())).join("\n") || "all agents available");
  }
} catch (e) { console.error(e.message); process.exit(1); }
