import assert from "node:assert/strict";
import { test } from "node:test";
import { realpathSync, mkdtempSync, writeFileSync, symlinkSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { preview } from "../mods/my-space-folders/preview-warrants.mjs";

test("preview only the matching regular request and keep arguments and environment private", t => {
  const dir = mkdtempSync(tmpdir() + "/preview-");
  t.after(() => rmSync(dir, { recursive: true }));
  const id = "a".repeat(32), other = "b".repeat(32);
  const req = { id, reason: "Push\nnotes\u202e", cwd: "/notes", argv: ["/bin/bash", "/tmp/send.sh", "secret"], env: { KEY: "secret" } };
  const write = data => writeFileSync(`${dir}/${id}.json`, JSON.stringify(data));
  write(req);
  assert.deepEqual(preview(id, dir), { program: "bash send.sh", reason: "Push notes", cwd: "/notes" });
  write({ ...req, argv: ["bash", "-c", "secret"] });
  assert.equal(preview(id, dir).program, "bash · inline code");
  write({ ...req, id: other });
  assert.equal(preview(id, dir), null);
  symlinkSync(`${id}.json`, `${dir}/${other}.json`);
  assert.equal(preview(other, dir), null);
  write({ ...req, reason: "x".repeat(65536) });
  assert.equal(preview(id, dir), null);
});

test("local findings use command and scoped script text, never the stated reason", t => {
  const dir = realpathSync(mkdtempSync(tmpdir() + "/assessment-"));
  t.after(() => rmSync(dir, { recursive: true }));
  const id = "b".repeat(32);
  const req = { id, reason: "delete accounts", cwd: dir, argv: ["bash", "ship.sh"] };
  writeFileSync(`${dir}/${id}.json`, JSON.stringify(req));
  writeFileSync(dir + "/ship.sh", "git commit -m secret\ngit push origin master");
  const result = preview(id, dir, true, dir);
  assert.match(result.effects.join(" "), /publish.*staged/);
  assert.doesNotMatch(result.effects.join(" "), /deleted|secret/);
  assert.equal(preview(id, dir, true).unread, true);
  assert.deepEqual(preview(id, dir, true).effects, []);
});
