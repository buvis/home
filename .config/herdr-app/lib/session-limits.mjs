// Pick up refusals outside supervised runs. Read only the end of recent session records.
// Never infer a provider error from an assistant's ordinary output.
import { closeSync, globSync, openSync, readSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { readLimits, recordLimitUntil } from "./agent-availability.mjs";
import { copilotLimit, recordLimit } from "./plan-runner/limits.mjs";

export function tail(file, size = 262144) {
  const total = statSync(file).size, length = Math.min(total, size), buf = Buffer.alloc(length);
  const fd = openSync(file, "r");
  try { return buf.toString("utf8", 0, readSync(fd, buf, 0, length, total - length)); }
  finally { closeSync(fd); }
}

export function syncLimits(now = Date.now(), only) {
  const known = readLimits(now), home = homedir(), month = new Date(now);
  month.setUTCDate(1);
  month.setUTCHours(0, 0, 0, 0);
  for (const [agent, pattern, since] of [
    ["claude", ".claude/projects/*/*.jsonl", now - 7 * 86400000],
    ["copilot", ".copilot/session-state/*/events.jsonl", month.getTime()],
  ]) {
    if (only && agent !== only) continue;
    let latest = known[agent]?.until ?? now;
    for (const file of globSync(home + "/" + pattern)) {
      const stat = statSync(file, { throwIfNoEntry: false });
      if (!stat?.isFile() || stat.mtimeMs < since) continue;
      let lines;
      try { lines = tail(file, 32768); }
      catch (e) { if (e.code === "ENOENT") continue; throw e; }
      if (agent === "claude" && !lines.includes("isApiErrorMessage")) continue;
      const limit = agent === "claude" ? recordLimit(lines, stat.mtimeMs, true) : copilotLimit(lines, stat.mtimeMs);
      // The record may omit the selected model. Only restore account holds with a known reset.
      if (limit && !limit.model && limit.until > latest &&
          (agent === "claude" || /monthly quota/i.test(limit.line)))
        latest = limit.until;
    }
    if (latest > (known[agent]?.until ?? now)) recordLimitUntil(agent, latest);
  }
}
