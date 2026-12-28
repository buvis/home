// node --test lib/plan-runner/settings.test.mjs: which settings the runner starts with.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { checkSettings } from "./settings.mjs";

const CONFIG = JSON.parse(readFileSync(new URL("../../plan-runner.json", import.meta.url), "utf8"));
const levels = (change) => ({ ...CONFIG, profiles: { ...CONFIG.profiles, standard: change({ ...CONFIG.profiles.standard }) } });

test("the settings of this machine are right, and so are settings that name Claude and Codex only", () => {
  assert.deepEqual(checkSettings(CONFIG), []);
  assert.deepEqual(checkSettings({ ...levels(({ claude, codex }) => ({ claude, codex })), turns: ["claude", "codex"] }), []);
});

test("the agents that take turns are agents of each level, and Pi is not one of them", () => {
  assert.match(checkSettings({ ...levels(({ claude, codex }) => ({ claude, codex })), turns: ["claude", "codex", "kiro"] })[0], /^turns: /, "a level does not name Kiro");
  assert.deepEqual(checkSettings({ ...CONFIG, turns: ["claude", "codex", "kiro", "copilot"] }), [], "each agent that each level names can take turns");
  for (const bad of [undefined, [], "claude", ["claude", "claude"], ["claude", "pi"], ["claude", "gemini"]]) assert.match(checkSettings({ ...CONFIG, turns: bad })[0], /^turns: /, JSON.stringify(bad));
  assert.deepEqual(checkSettings({ ...CONFIG, turns: ["codex"] }), []);
});

test("each level names Claude and Codex, because the judge chooses between them", () => {
  for (const agent of ["claude", "codex"]) assert.match(checkSettings(levels((named) => { delete named[agent]; return named; }))[0], /^profiles\.standard: claude and codex/, agent);
});

test("a level cannot name an agent that the runner cannot start, or an agent without a model and an effort", () => {
  assert.match(checkSettings(levels((named) => ({ ...named, gemini: ["gemini-pro", "high"] })))[0], /^profiles\.standard: .* claude, codex, copilot, kiro, pi/);
  assert.equal(checkSettings(levels((named) => ({ ...named, kiro: ["claude-opus-5.5"] }))).length, 1);
});

test("a model of this machine is optional, and its entry names the probe command and an effort", () => {
  const { local, ...rest } = CONFIG;
  assert.deepEqual([checkSettings(rest), typeof local.probe[0]], [[], "string"]);
  for (const bad of [null, {}, { probe: [], effort: "medium" }, { probe: "qwen-run.sh", effort: "medium" }, { probe: ["qwen-run.sh"] }, { probe: ["qwen-run.sh", 3], effort: "medium" }]) assert.match(checkSettings({ ...CONFIG, local: bad })[0], /^local: /, JSON.stringify(bad));
});

test("only an agent that can answer with no tool is a model of the judge", () => {
  assert.deepEqual(checkSettings({ ...CONFIG, judge: [{ agent: "kiro", model: "claude-opus-5.5", effort: "high" }] }), []);
  for (const agent of ["copilot", "pi"]) assert.match(checkSettings({ ...CONFIG, judge: [{ agent, model: "claude-opus-5.6", effort: "high" }] })[0], /^judge: .* claude, codex, kiro$/, agent);
});
