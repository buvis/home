import assert from "node:assert/strict";
import { test } from "node:test";
import { askCloud, firstObject, localCapable, ROUTES } from "../mods/my-space-folders/intent-cloud.mjs";

test("only an Apple silicon Mac with 16 GB and llama-server runs the local model", () => {
  const mac = { os: "darwin", cpu: "arm64", memory: 48 * 2 ** 30, exists: () => true };
  assert.equal(localCapable("/x", mac), true);
  assert.equal(localCapable("/x", { ...mac, memory: 8 * 2 ** 30 }), false);
  assert.equal(localCapable("/x", { ...mac, cpu: "x64" }), false);
  assert.equal(localCapable("/x", { ...mac, os: "linux" }), false);
  assert.equal(localCapable("/x", { ...mac, exists: () => false }), false);
});

test("a cloud answer is the first JSON object, also inside colour codes and words", () => {
  assert.deepEqual(firstObject('\u001b[32mSure: {"verdict":"match","effects":["a {b}"]}\u001b[0m\n▸ Credits: 0.03'),
    { verdict: "match", effects: ["a {b}"] });
  assert.equal(firstObject("no json here"), null);
});

test("the cloud check skips a route at its usage limit and names each failure", async () => {
  const calls = [];
  const exec = async (command, args) => {
    calls.push([command.split("/").at(-1), ...args.slice(0, 3)]);
    if (command === "node") return { code: args[2] === "kiro" ? 75 : 0, out: "", err: "" };
    return { code: 0, out: JSON.stringify({ is_error: false, structured_output: { verdict: "mismatch", effects: [], concerns: [] } }), err: "" };
  };
  const { out, model } = await askCloud("sys", "text", {}, { exec });
  assert.equal(out.verdict, "mismatch");
  assert.equal(model, ROUTES[1].name);
  assert.ok(!calls.some(c => c[0] === "kiro-cli"), "a held route is not called");
  const none = async command => command === "node" ? { code: 0, out: "", err: "" } : { code: 1, out: "", err: "boom" };
  await assert.rejects(askCloud("sys", "text", {}, { exec: none }), /Kiro\): kiro-cli exit 1: boom.*Claude Code\): claude: boom/);
});
