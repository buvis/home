import assert from "node:assert/strict";
import { execFile, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const script = fileURLToPath(new URL("../bin/decision-inbox.mjs", import.meta.url));

function cli(t) {
  const directory = mkdtempSync(join(tmpdir(), "decision-inbox-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const options = { encoding: "utf8", env: { ...process.env, XDG_STATE_HOME: directory, HC_TERMINAL_ID: "t42" } };
  const argv = (args) => ["--disable-warning=ExperimentalWarning", script, ...args];
  const run = (...args) => spawnSync(process.execPath, argv(args), options);
  return {
    run,
    result(...args) {
      const { status, stderr, stdout } = run(...args);
      assert.equal(status, 0, stderr);
      return JSON.parse(stdout);
    },
    async wait(id) {
      const { stdout } = await promisify(execFile)(process.execPath, argv(["wait", id, "5"]), options);
      return JSON.parse(stdout);
    },
  };
}

test("an agent retrieves its reply by ID after the user acts", async (t) => {
  const { result, wait } = cli(t);
  assert.deepEqual(result("pending"), []);
  const { id } = result("ask", "Release date", "Tuesday or Thursday?");
  const other = result("ask", "Retry policy", "One retry or two?");
  const [request] = result("pending");
  assert.equal(request.terminal, "t42");
  assert.deepEqual(request.messages, ["Tuesday or Thursday?"]);
  const waiting = wait(id);
  result("reply", id, "1", "Tuesday.\nStart at 09:00.");
  const answered = await waiting;
  assert.equal(answered.id, id);
  assert.equal(answered.reply, "Tuesday.\nStart at 09:00.");
  assert.equal(answered.state, "answered");
  assert.deepEqual(result("pending").map(({ id }) => id), [other.id]);
});

test("a follow-up keeps the thread and prevents resolving a stale view", (t) => {
  const { result, run } = cli(t);
  const { id } = result("ask", "Release date", "Tuesday or Thursday?");
  result("append", id, "Thursday has a maintenance window.");
  assert.match(run("reply", id, "1", "Thursday").stderr, /request changed/);
  assert.match(run("dismiss", id, "1").stderr, /request changed/);
  const updated = result("read", id);
  assert.deepEqual(updated.messages, ["Tuesday or Thursday?", "Thursday has a maintenance window."]);
  assert.equal(updated.state, "pending");
  assert.equal(result("dismiss", id, String(updated.revision)).state, "dismissed");
  assert.match(run("append", id, "Another update").stderr, /no longer pending/);
  assert.deepEqual(result("pending"), []);
});
