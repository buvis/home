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
