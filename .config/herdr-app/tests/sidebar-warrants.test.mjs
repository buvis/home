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

test("intent check sends the reason, command and script, and never vouches for what it could not read", async t => {
  const { prompt, check } = await import("../mods/my-space-folders/intent-check.mjs");
  const dir = realpathSync(mkdtempSync(tmpdir() + "/intent-"));
  const real = globalThis.fetch;
  t.after(() => { rmSync(dir, { recursive: true }); globalThis.fetch = real; });
  writeFileSync(dir + "/ship.sh", "git push origin master\n");
  const req = { reason: "Push master", cwd: dir, argv: ["/bin/bash", "ship.sh"], env: { A: "b c" } };
  const sent = prompt(req);
  assert.match(sent.text, /<purpose>\nPush master\n<\/purpose>/);
  assert.match(sent.text, /A='b c' \/bin\/bash ship\.sh/);
  assert.match(sent.text, /<script path="[^"]+\/ship\.sh">\ngit push origin master/);
  assert.equal(sent.unread, false);
  assert.equal(prompt({ ...req, argv: ["bash", "gone.sh"] }).unread, true);
  assert.equal(prompt({ ...req, argv: ["bash", "-c", "x".repeat(60000)] }).cut, true);

  let body;
  globalThis.fetch = async (url, init) => url.endsWith("/health") ? { status: 200 }
    : (body = JSON.parse(init.body), { ok: true, json: async () => ({ choices: [{ message: { content:
      JSON.stringify({ verdict: "match", effects: ["Pushes\u001b[2J master."], concerns: [] }) } }] }) });
  const seen = await check(req);
  assert.equal(seen.verdict, "match");
  assert.deepEqual(seen.effects, ["Pushes [2J master."]);
  assert.equal(body.messages[1].content, sent.text);
  const blind = await check({ ...req, argv: ["bash", "gone.sh"] });
  assert.equal(blind.verdict, "unclear");
  assert.match(blind.concerns.join(" "), /script cannot be read/);
});

test("a request under intent check keeps its row hidden until the broker asks for review", async () => {
  const { warrantChecks, warrantWaits } = await import("../lib/warrant-waits.js");
  const now = 1798700000000, id = "c".repeat(32);
  const terminal = value => ({ state: "live", labels: { [`buvis.warrant.${id}`]: value } });
  assert.deepEqual(warrantChecks(terminal(`check:${now}:${now}`), now), [id]);
  assert.deepEqual(warrantWaits(terminal(`check:${now}:${now}`), now), []);
  assert.deepEqual(warrantChecks(terminal(`check:${now - 60000}:${now - 40000}`), now), []);
  assert.deepEqual(warrantChecks(terminal(`review:${now}:${now}`), now), []);
  assert.equal(warrantWaits(terminal(`review:${now}:${now}`), now)[0].action, "Review warrant");
});

test("a short warrant id is the end of the id, the part the person matches", async () => {
  const { shortId } = await import("../lib/warrant-waits.js");
  assert.equal(shortId("063bd03d2ea66a18b78df260de6d999a"), "de6d999a");
});
