// The maintenance jobs of the scheduler: docs/dev/project-management/discovery/maintenance-automations/jobs.

import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";

const JOBS = new URL("../docs/dev/project-management/discovery/maintenance-automations/jobs/", import.meta.url);
const jobs = readdirSync(JOBS).filter((file) => file.endsWith(".json")).map((file) => JSON.parse(readFileSync(new URL(file, JOBS), "utf8")));

// The person corrected this on 2026-12-29: three jobs ran single audits, so no run made the
// dashboard or the remediation plan of the checkup.
test("the Claude checkup is one job that starts its orchestrator, and no job runs a single audit of it", () => {
  const checkup = jobs.filter((job) => job.prompt.includes("claude-checkup:"));
  assert.deepEqual(checkup.map((job) => job.name), ["agents-checkup"]);
  assert.match(checkup[0].prompt, /use the claude-checkup:audit-claude-config skill in the mode full/);
  // The orchestrator leaves these two out, so the job names them.
  for (const alone of ["claude-checkup:audit-references", "claude-checkup:audit-prefix"]) assert.ok(checkup[0].prompt.includes(alone), alone);
});

const template = (name) => {
  const [, head, body] = readFileSync(new URL(`../${name}.md`, JOBS), "utf8").split(/^---$/m);
  return { command: head.match(/^command: (.*)$/m)[1], body };
};

// The person asked on 2026-12-29 whether each job needs its model. One run of each job on the
// cheaper model was compared with the report of the costlier one and with the real state.
// Five gave the same report. On five others the cheaper model was worse: it left out
// the four oldest pull requests (upstream-deps-prs), raised a blocking finding that the PRD
// already answers (repos-backlog-review), mixed accepted findings with the open one
// (agents-checkup), called a routine cleanup dangerous (agents-warden-decisions), and lost
// one of 36 items (repos-hygiene-all). A job moves to the cheaper model only after such a
// comparison: `trial.sh <job> haiku`, then read both reports against the real state.
test("only the jobs with a proven equal report run on the cheaper model", () => {
  const using = name => jobs.filter(job => job.template === name).map(job => job.name).sort();
  assert.deepEqual(using("herdr-maintenance-light"), ["backup-cricut", "upstream-warden-fork"]);
  assert.deepEqual(using("herdr-local"), ["agents-qwen", "portfolio-standup", "repos-devtmp"]);
  assert.deepEqual(using("herdr-kiro-light"), ["agents-guards", "agents-model-review", "weekly-gems-commit-digest"]);
  assert.deepEqual(using("herdr-kiro"), ["agents-warden-decisions"]);
  for (const job of jobs) assert.match(job.template, /^herdr-((maintenance|kiro)(-light)?|local)$/, job.name);
});

test("the two templates give the same instructions and differ in the model only", () => {
  const full = template("herdr-maintenance"), light = template("herdr-maintenance-light");
  assert.equal(light.body, full.body);
  assert.notEqual(light.command, full.command);
  assert.equal(light.command, full.command.replace("--model sonnet", "--model haiku"));
});

// A run on the costlier model filled these gaps by itself; a cheaper one reported "not checked".
test("the hygiene job names the command for a worktree with no branch and how to count", () => {
  const { prompt } = jobs.find((job) => job.name === "repos-hygiene-all");
  assert.ok(prompt.includes("git -C <folder> log -1 --format=%cs"));
  assert.ok(prompt.includes("a branch with no remote branch counts as commits that are not pushed"));
  assert.ok(prompt.includes("the number of lines of the first command minus the number of repos that you listed"));
});
