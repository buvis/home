import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolveModels } from "../lib/agent-models.js";
const source = JSON.parse(readFileSync(new URL("../plan-runner.json", import.meta.url)));

test("one model update reaches the plan, helpers, reviewers and fallbacks", () => {
  const config = resolveModels({ ...source, models: { ...source.models, sol: "gpt-new", kiroOpus: "claude-opus-9" } });
  assert.deepEqual(config.profiles.standard.codex, ["gpt-new", "medium"]);
  assert.deepEqual(config.roles["autocodex.coordinator"], ["gpt-new", "low"]);
  assert.deepEqual(config.roles["autocodex.opus"], ["gpt-new", "high"]);
  assert.deepEqual(config.roles["autocodex.review"], ["gpt-new", "high"]);
  assert.deepEqual(config.roles["briefing.codex"], ["gpt-new", "medium"]);
  assert.equal(config.judge.find(j => j.agent === "kiro").model, "claude-opus-9");
  assert.deepEqual(config.profiles.deep.kiro, ["claude-opus-9", "xhigh"]);
  assert.deepEqual(config.roles["kiro.opus"], ["claude-opus-9", "xhigh"]);
});

test("reject unresolved, automatic or unsafe models and unknown efforts", () => {
  for (const sol of ["", "auto", "-bad", "one two", undefined])
    assert.throws(() => resolveModels({ ...source, models: { ...source.models, sol } }), /model/i);
  assert.throws(() => resolveModels({ ...source, roles: { bad: ["sonnet", "maybe"] } }), /effort/i);
});

import { walkthroughModels, jobScript } from "../mods/walkthrough/lib/job.js";
test("Walkthrough runs the displayed pair and retains a saved model after an effort change", () => {
  const config = resolveModels(source);
  const choices = walkthroughModels(config);
  for (const [backend, pair] of [["codex", config.profiles.light.codex], ["claude", config.roles["helper.haiku"]]]) {
    const [model, effort] = pair;
    const choice = choices.modelOf(choices.modelFor(backend, model));
    assert.deepEqual([choice.backend, choice.model, choice.effort], [backend, model, effort]);
    assert.equal(choices.modelFor(backend, model + "/low"), choice.key);
    assert.ok(choice.name.includes(effort));
    assert.ok(jobScript(backend, effort).includes("--effort '" + effort + "'"));
  }
});

test("one model update reaches the helper, picker, effort choices and Dredd", () => {
  const config = resolveModels({ ...source, models: { ...source.models, copilotGemini: "gemini-next" } });
  assert.equal(config.roles["helper.gemini"][0], "gemini-next");
  assert.ok(config.picker_models.copilot.includes("gemini-next"));
  assert.deepEqual(config.picker_efforts["gemini-next"], ["low", "medium", "high"]);
  assert.deepEqual(config.roles["visual.deep"], ["gemini-next", "high"]);
  assert.throws(() => resolveModels({ ...source, roles: { "visual.deep": ["$copilotGemini", "xhigh"] } }), /Unsupported effort/);
});
