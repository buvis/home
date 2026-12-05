// Rule for the local setting of the gallery mod `jig-keep-awake` (GALLERY.md).
// The person accepted the mod only if the screen can still sleep (burn-in).
// Run: node --test tests/jig-keep-awake-local.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const MOD = fileURLToPath(new URL("../mods/jig-keep-awake/", import.meta.url));

test("jig-keep-awake is set to leave the screen alone", () => {
  const config = JSON.parse(readFileSync(`${MOD}config.json`, "utf8"));
  assert.equal(config.display, false, 'config.json must say "display": false');
});

// `display: false` must still mean "no display flag" after a merge of lib.js.
test("with display off, the macOS helper holds the system awake and not the screen", async () => {
  const { parseConfig, startCommand } = await import(pathToFileURL(`${MOD}lib.js`).href);
  const config = parseConfig(readFileSync(`${MOD}config.json`, "utf8"));
  const off = startCommand("macos", { ownerPid: 4242, display: config.display }).args.join(" ");
  assert.match(off, /'caffeinate' '-i' '-w' '4242'/);
  assert.ok(!off.includes("'-d'"), "the helper asks for the display");
  const on = startCommand("macos", { ownerPid: 4242, display: true }).args.join(" ");
  assert.ok(on.includes("'-d'"), "control: with display on, the helper does ask for the display");
});
