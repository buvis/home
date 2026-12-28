// The settings of the runner: plan-runner.json. A wrong one stops the start, not a run in the night.
import { AGENTS, JUDGES } from "./agents.mjs";

const pair = (p) => Array.isArray(p) && p.length === 2 && p.every((x) => typeof x === "string" && x);

// What is wrong in the settings: one line for each fault. An empty list: they are right.
export function checkSettings(config) {
  return [
    !(Array.isArray(config.judge) && config.judge.length && config.judge.every((j) => JUDGES.includes(j.agent) && pair([j.model, j.effort]))) && `judge: a list of { agent, model, effort }, with an agent of ${JUDGES.join(", ")}`,
    // The judge chooses between Claude and Codex, so each level names both. Each other agent that a level
    // names is a route at a usage limit.
    ...["light", "standard", "deep"].map((l) => { const named = config.profiles?.[l] ?? {}; return !(pair(named.claude) && pair(named.codex) && Object.entries(named).every(([agent, p]) => AGENTS.includes(agent) && pair(p))) && `profiles.${l}: claude and codex, and each other agent of ${AGENTS.join(", ")} that is a route there, each [model, effort]`; }),
    // A model of this machine is the route before "light". The settings can leave it out.
    config.local !== undefined && !(Array.isArray(config.local?.probe) && config.local.probe.length && pair([config.local.probe[0], config.local.effort]) && config.local.probe.every((x) => typeof x === "string")) && "local: { probe: the command that names the model that is ready, as a list of words; effort }",
    ...["build", "build_hard", "review", "done"].map((k) => !pair(config.prd?.[k]) && `prd.${k}: [model, effort]`),
    ...["sessions", "hours", "tries", "replies", "prd_sessions", "session_hours", "judge_calls"].map((k) => !(config.limits?.[k] > 0) && `limits.${k}: a number above 0`),
    !Array.isArray(config.refuse_repos) && "refuse_repos: a list of names", typeof config.worktrees !== "string" && "worktrees: a folder",
  ].filter(Boolean);
}
