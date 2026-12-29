// The install script of the maintenance jobs, with a stand-in scheduler:
// docs/dev/project-management/discovery/maintenance-automations/install.sh.
//
// On 2026-12-29 an install changed six jobs that existed. The scheduler refused each one, and
// the script printed "ok" for each: `put` takes a name that exists only with `--original`, and
// it reports the refusal as a JSON "problem" with exit 0. The script threw the answer away.
// The stand-in answers as the scheduler 0.14.0-buvis.2 did that day.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const INSTALL = fileURLToPath(new URL("../docs/dev/project-management/discovery/maintenance-automations/install.sh", import.meta.url));

const STAND_IN = `
import { readFileSync, writeFileSync } from "node:fs";
const [command, ...rest] = process.argv.slice(2);
const file = process.env.STAND_IN_STATE;
const state = JSON.parse(readFileSync(file, "utf8"));
const value = (flag) => (rest.includes(flag) ? rest[rest.indexOf(flag) + 1] : null);
if (command === "list") {
  console.log(rest.includes("--json") ? JSON.stringify({ automations: Object.values(state) }) : "NAME");
} else if (command === "rm") {
  delete state[rest[0]];
  writeFileSync(file, JSON.stringify(state));
} else if (command === "put") {
  const entry = JSON.parse(value("--entry"));
  const original = value("--original");
  if (original && !state[original]) { console.error('error: no automation named "' + original + '"'); process.exit(1); }
  if (process.env.STAND_IN_REFUSE) { console.log(JSON.stringify({ problem: process.env.STAND_IN_REFUSE })); process.exit(0); }
  if (!original && state[entry.name]) { console.log(JSON.stringify({ problem: entry.name + ": an automation by that name already exists" })); process.exit(0); }
  if (!rest.includes("--dry-run")) {
    if (original) delete state[original];
    state[entry.name] = entry;
    writeFileSync(file, JSON.stringify(state));
  }
  console.log(JSON.stringify({ next: [] }));
} else process.exit(2);
`;

// One install in a temp folder: `before` is what the scheduler holds, `jobs` are the job files.
const install = ({ before = {}, jobs, flags = [], refuse }) => {
  const dir = mkdtempSync(join(tmpdir(), "maintenance-install-"));
  try {
    const state = join(dir, "state.json"), templates = join(dir, "templates"), cli = join(dir, "scheduler");
    writeFileSync(state, JSON.stringify(before));
    writeFileSync(join(dir, "stand-in.mjs"), STAND_IN);
    writeFileSync(cli, `#!/bin/sh\nexec "${process.execPath}" "${join(dir, "stand-in.mjs")}" "$@"\n`);
    chmodSync(cli, 0o755);
    spawnSync("/bin/mkdir", [templates]);
    writeFileSync(join(dir, "some-template.md"), "---\nname: some-template\n---\ntext\n");
    const files = jobs.map((job) => {
      const path = join(dir, `${job.name}.json`);
      writeFileSync(path, JSON.stringify(job));
      return path;
    });
    const env = { ...process.env, HERDR_AUTOMATIONS_CLI: cli, HERDR_TEMPLATES_DIR: templates, STAND_IN_STATE: state };
    if (refuse) env.STAND_IN_REFUSE = refuse;
    const run = spawnSync("/bin/sh", [INSTALL, ...flags, join(dir, "some-template.md"), ...files], { env, encoding: "utf8" });
    return { status: run.status, stderr: run.stderr, after: JSON.parse(readFileSync(state, "utf8")), template: existsSync(join(templates, "some-template.md")) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

const old = { name: "job-a", template: "old-template", prompt: "old prompt" };
const changed = { name: "job-a", template: "new-template", prompt: "new prompt" };

test("an install replaces a job that the scheduler already holds", () => {
  const result = install({ before: { "job-a": old }, jobs: [changed] });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(result.after, { "job-a": changed });
  assert.equal(result.template, true);
});

test("an install adds a job that the scheduler does not hold", () => {
  const result = install({ jobs: [changed] });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(result.after, { "job-a": changed });
});

test("a job that the scheduler refuses stops the install with the reason, and nothing is written", () => {
  const added = { name: "job-b", template: "new-template", prompt: "p" };
  const result = install({ before: { "job-a": old }, jobs: [added, changed], flags: ["--remove", "job-a"], refuse: "the cron line is not valid" });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /the cron line is not valid/);
  assert.deepEqual(result.after, { "job-a": old });
  assert.equal(result.template, false);
});

test("a dry run checks a job that exists and writes nothing", () => {
  const result = install({ before: { "job-a": old }, jobs: [changed], flags: ["--dry-run"] });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(result.after, { "job-a": old });
  assert.equal(result.template, false);
});

test("a job that replaces a removed job of the same name is added after the removal", () => {
  const result = install({ before: { "job-a": old }, jobs: [changed], flags: ["--remove", "job-a"] });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(result.after, { "job-a": changed });
});
