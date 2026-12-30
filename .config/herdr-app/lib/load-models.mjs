import { readFileSync } from "node:fs";
import { resolveModels } from "./agent-models.js";

export function loadModels() {
  return resolveModels(JSON.parse(readFileSync(new URL("../plan-runner.json", import.meta.url), "utf8")));
}

// Scheduled reports have measured quality gates. Preserve the tested tier and effort.
export function reportPair(role, roles = loadModels().roles) {
  const [model, effort] = roles[role] ?? [];
  const tier = role.endsWith("-light") ? "haiku" : "sonnet";
  const valid = role === "briefing.codex" ? model?.startsWith("gpt-") :
    model?.startsWith("claude-" + tier + "-") || (role.startsWith("maintenance.") && model === tier);
  if (!valid || effort !== "medium") throw Error("Invalid report model or effort for " + role);
  return [model, effort];
}
