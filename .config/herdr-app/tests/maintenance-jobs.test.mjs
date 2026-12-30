// The maintenance jobs of the scheduler: docs/dev/project-management/discovery/maintenance-automations/jobs.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { test } from "node:test";

const JOBS = new URL("../docs/dev/project-management/discovery/maintenance-automations/jobs/", import.meta.url);
const jobs = readdirSync(JOBS).filter((file) => file.endsWith(".json")).map((file) => JSON.parse(readFileSync(new URL(file, JOBS), "utf8")));

test("backlog review reads Postup lists as counts and excludes empty backlogs", () => {
  const { prompt } = jobs.find(job => job.name === "repos-backlog-review");
  const filter = prompt.match(/^jq -c "([^"]+)" /m)[1];
  const repos = [[], ["one", "two"]].map((backlog,i) => ({path:"repo"+i, prds:{backlog}}));
  const result = spawnSync("jq", ["-c", filter], {input:JSON.stringify({repos}), encoding:"utf8"});
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), '[2,"repo1"]');
});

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
  assert.deepEqual(using("herdr-maintenance-light"), ["upstream-warden-fork"]);
  assert.deepEqual(using("herdr-local"), ["agents-echo", "agents-qwen", "backup-cricut", "portfolio-standup", "repos-devtmp", "upstream-deps-prs"]);
  assert.deepEqual(using("herdr-kiro-light"), ["agents-guards", "weekly-gems-commit-digest"]);
  assert.deepEqual(using("herdr-kiro"), ["agents-model-review", "agents-warden-decisions"]);
  for (const job of jobs) assert.match(job.template, /^herdr-((maintenance|kiro)(-light)?|local)$/, job.name);
});

test("the two templates give the same instructions and differ in the model only", () => {
  const full = template("herdr-maintenance"), light = template("herdr-maintenance-light");
  assert.equal(light.body, full.body);
  assert.notEqual(light.command, full.command);
  assert.equal(light.command, full.command.replace("--role maintenance.claude", "--role maintenance.claude-light"));
});

// The scanner now tests detached HEADs and counts repos directly (test_check_repos.py).
test("the weekly hygiene job delegates cleanup only to the checked program", () => {
  const { prompt, cron } = jobs.find((job) => job.name === "repos-hygiene-all");
  assert.equal(cron, "30 7 * * 2");
  assert.equal(prompt.match(/^\/Users\/bob\/\.config\/herdr-app\/bin\/check-repos --apply$/gm)?.length, 1);
  assert.match(prompt, /Never change repos yourself/);
  assert.match(prompt, /Labels never decide cleanup/);
  assert.match(prompt, /every removal with recovery path/);
  assert.match(prompt, /briefings\/repos-hygiene-all\.md/);
});

test("Warden allows only the weekly check's exact invocation from the job folder", () => {
  const { prompt, repo } = jobs.find((job) => job.name === "repos-hygiene-all");
  const command = prompt.split("\n").find((line) => line.endsWith("/check-repos --apply"));
  const { plugins } = JSON.parse(readFileSync(`${homedir()}/.claude/plugins/installed_plugins.json`, "utf8"));
  const warden = plugins["warden@buvis-plugins"].find((plugin) => plugin.scope === "user");
  function decide(cwd, invocation) {
    const result = spawnSync(process.execPath, [
      `${warden.installPath}/dist/cli.cjs`, "eval", "--json", "--cwd", cwd, invocation,
    ], { encoding: "utf8" });
    return JSON.parse(result.stdout).decision;
  }
  assert.equal(decide(repo, command), "allow");
  assert.equal(decide(`${repo}/hooks`, command), "ask");
  assert.equal(decide(homedir(), command), "ask");
  assert.equal(decide(repo, "check-repos --apply"), "ask");
  assert.equal(decide(repo, `${command} extra`), "ask");
});
