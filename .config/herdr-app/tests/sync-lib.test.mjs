// bin/sync-lib.mjs against a temp folder used as the app home.
// Run: node --test tests/sync-lib.test.mjs
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { addCopy, scanCopies, syncAll } from "../bin/sync-lib.mjs";

const SYNC = fileURLToPath(new URL("../bin/sync-lib", import.meta.url));

function home(t, source = "export const a = 1;\n") {
  const root = fs.mkdtempSync(join(tmpdir(), "sync-lib-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(join(root, "lib"));
  fs.writeFileSync(join(root, "lib/buvis-lib.js"), source);
  fs.writeFileSync(join(root, "lib/other.js"), "export const o = 1;\n");
  for (const mod of ["one", "two"]) fs.mkdirSync(join(root, "mods", mod), { recursive: true });
  return root;
}
const read = (root, path) => fs.readFileSync(join(root, path), "utf8");
const states = (root) => Object.fromEntries(scanCopies(root).map((c) => [c.copy, c.state]));

test("stale_copy_is_replaced_by_one_rename", (t) => {
  const root = home(t);
  addCopy(root, "lib/buvis-lib.js", "one");
  assert.deepEqual(states(root), { "mods/one/buvis-lib.js": "current" });
  assert.match(read(root, "mods/one/buvis-lib.js"), /^\/\/ sync-lib: copy of lib\/buvis-lib\.js sha256:[0-9a-f]{64}\. Edit the source, then run bin\/sync-lib\.\n/);

  fs.writeFileSync(join(root, "lib/buvis-lib.js"), "export const a = 2;\n");
  assert.deepEqual(states(root), { "mods/one/buvis-lib.js": "stale" });
  const renames = [];
  const io = { ...fs, renameSync: (from, to) => { renames.push(to); return fs.renameSync(from, to); } };
  const { written, refused } = syncAll(root, io);
  assert.deepEqual([written, refused], [["mods/one/buvis-lib.js"], []]);
  assert.equal(renames.length, 1, "one rename for the one stale copy");
  assert.equal(read(root, "mods/one/buvis-lib.js").split("\n").slice(1).join("\n"), "export const a = 2;\n", "the body is the source");
  assert.deepEqual(states(root), { "mods/one/buvis-lib.js": "current" });
  assert.deepEqual(fs.readdirSync(join(root, "mods/one")), ["buvis-lib.js"], "no temp file stays");
});

test("edited_copy_is_refused_and_mod_left_unchanged", (t) => {
  const root = home(t);
  addCopy(root, "lib/buvis-lib.js", "one");
  addCopy(root, "lib/other.js", "one");
  fs.appendFileSync(join(root, "mods/one/other.js"), "// my edit\n");
  fs.writeFileSync(join(root, "lib/buvis-lib.js"), "export const a = 2;\n");
  const before = [read(root, "mods/one/buvis-lib.js"), read(root, "mods/one/other.js")];
  const { written, refused } = syncAll(root);
  assert.deepEqual(written, []);
  assert.deepEqual(refused, [{ copy: "mods/one/other.js", state: "edited" }]);
  assert.deepEqual([read(root, "mods/one/buvis-lib.js"), read(root, "mods/one/other.js")], before, "the stale copy of the same mod waits too");
  const run = spawnSync(SYNC, [], { env: { ...process.env, HERDR_APP_HOME: root }, encoding: "utf8" });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /mods\/one\/other\.js/);
});

test("edited_copy_in_one_mod_does_not_hold_back_another", (t) => {
  const root = home(t);
  addCopy(root, "lib/buvis-lib.js", "one");
  addCopy(root, "lib/buvis-lib.js", "two");
  fs.appendFileSync(join(root, "mods/one/buvis-lib.js"), "// edit\n");
  fs.writeFileSync(join(root, "lib/buvis-lib.js"), "export const a = 2;\n");
  const { written, refused } = syncAll(root);
  assert.deepEqual(written, ["mods/two/buvis-lib.js"]);
  assert.deepEqual(refused, [{ copy: "mods/one/buvis-lib.js", state: "edited" }]);
});

test("orphan_copy_is_refused", (t) => {
  const root = home(t);
  addCopy(root, "lib/other.js", "one");
  fs.rmSync(join(root, "lib/other.js"));
  assert.deepEqual(states(root), { "mods/one/other.js": "orphan" });
  assert.deepEqual(syncAll(root).refused, [{ copy: "mods/one/other.js", state: "orphan" }]);
});

test("failed_write_leaves_mod_unchanged", (t) => {
  const root = home(t);
  addCopy(root, "lib/buvis-lib.js", "one");
  addCopy(root, "lib/other.js", "one");
  fs.writeFileSync(join(root, "lib/buvis-lib.js"), "export const a = 2;\n");
  fs.writeFileSync(join(root, "lib/other.js"), "export const o = 2;\n");
  const before = [read(root, "mods/one/buvis-lib.js"), read(root, "mods/one/other.js")];
  fs.mkdirSync(join(root, "mods/one/.other.js.sync-tmp")); // the second temp write fails: a folder is in the way
  const { written, refused } = syncAll(root);
  assert.deepEqual(written, []);
  assert.deepEqual(refused.map((r) => r.state), ["failed", "failed"]);
  assert.deepEqual([read(root, "mods/one/buvis-lib.js"), read(root, "mods/one/other.js")], before);
  assert.ok(!fs.existsSync(join(root, "mods/one/.buvis-lib.js.sync-tmp")), "the temp file that was written is removed");
});

test("add_accepts_identical_text_only", (t) => {
  const root = home(t);
  fs.writeFileSync(join(root, "mods/one/buvis-lib.js"), "export const a = 1;\n");
  assert.equal(addCopy(root, "lib/buvis-lib.js", "one"), "mods/one/buvis-lib.js");
  assert.deepEqual(states(root), { "mods/one/buvis-lib.js": "current" });
  assert.equal(addCopy(root, "lib/buvis-lib.js", "one"), "mods/one/buvis-lib.js", "a current copy of the same source is accepted");

  fs.writeFileSync(join(root, "mods/two/buvis-lib.js"), "export const a = 99;\n");
  assert.throws(() => addCopy(root, "lib/buvis-lib.js", "two"), /Refused/);
  assert.equal(read(root, "mods/two/buvis-lib.js"), "export const a = 99;\n", "the other text stays");

  fs.rmSync(join(root, "mods/two/buvis-lib.js"));
  fs.writeFileSync(join(root, "lib/buvis-lib.js"), "export const a = 1;\n");
  addCopy(root, "lib/other.js", "two");
  fs.writeFileSync(join(root, "mods/two/buvis-lib.js"), read(root, "mods/two/other.js"));
  assert.throws(() => addCopy(root, "lib/buvis-lib.js", "two"), /Refused/, "a copy of another source is not taken over");
});

test("add_refuses_a_source_outside_the_home_and_an_unknown_mod", (t) => {
  const root = home(t);
  assert.throws(() => addCopy(root, "../x.js", "one"), /inside the app home/);
  assert.throws(() => addCopy(root, "/etc/hosts", "one"), /inside the app home/);
  assert.throws(() => addCopy(root, "lib/buvis-lib.js", "../one"), /No mod folder/);
  assert.throws(() => addCopy(root, "lib/buvis-lib.js", "missing"), /No mod folder/);
});

test("status_exits_one_unless_every_copy_is_current", (t) => {
  const root = home(t);
  addCopy(root, "lib/buvis-lib.js", "one");
  const status = () => spawnSync(SYNC, ["status"], { env: { ...process.env, HERDR_APP_HOME: root }, encoding: "utf8" });
  assert.deepEqual([status().status, status().stdout.trim()], [0, "current mods/one/buvis-lib.js <- lib/buvis-lib.js"]);
  fs.writeFileSync(join(root, "lib/buvis-lib.js"), "export const a = 2;\n");
  assert.deepEqual([status().status, status().stdout.trim()], [1, "stale mods/one/buvis-lib.js <- lib/buvis-lib.js"]);
  assert.equal(spawnSync(SYNC, ["nonsense"], { env: { ...process.env, HERDR_APP_HOME: root } }).status, 2);
});

test("a_damaged_header_counts_as_edited_not_unmanaged", (t) => {
  const root = home(t);
  addCopy(root, "lib/buvis-lib.js", "one");
  const path = join(root, "mods/one/buvis-lib.js");
  fs.writeFileSync(path, fs.readFileSync(path, "utf8").replace("\n", "\r\n"));
  assert.deepEqual(states(root), { "mods/one/buvis-lib.js": "edited" });
  assert.equal(syncAll(root).refused.length, 1);
});

test("a_header_naming_a_path_outside_the_home_is_an_orphan", (t) => {
  const root = home(t);
  addCopy(root, "lib/buvis-lib.js", "one");
  const path = join(root, "mods/one/buvis-lib.js");
  fs.writeFileSync(path, fs.readFileSync(path, "utf8").replace("copy of lib/buvis-lib.js", "copy of ../x.js"));
  assert.deepEqual(states(root), { "mods/one/buvis-lib.js": "orphan" });
});

test("add_refuses_to_stamp_a_source_or_to_copy_a_copy", (t) => {
  const root = home(t);
  fs.writeFileSync(join(root, "mods/one/data.js"), "export const d = 1;\n");
  assert.throws(() => addCopy(root, "mods/one/data.js", "one"), /is the source/);
  assert.equal(read(root, "mods/one/data.js"), "export const d = 1;\n", "the source is untouched");
  addCopy(root, "lib/buvis-lib.js", "one");
  assert.throws(() => addCopy(root, "mods/one/buvis-lib.js", "two"), /itself a copy/);
});
