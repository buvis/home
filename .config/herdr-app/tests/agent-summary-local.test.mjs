// Rules for the local edits to the gallery mod `agent-summary` (GALLERY.md). An
// upstream update that drops one of them fails here.
// Run: node --test tests/agent-summary-local.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const main = readFileSync(fileURLToPath(new URL("../mods/agent-summary/main.js", import.meta.url)), "utf8");

// A bare `claude` started by Herdr has no setup token, and its OAuth login expires.
test("agent-summary asks Claude through run-claude-pat, never a bare claude", () => {
  assert.ok(main.includes('resolveModels(config).roles["helper.haiku"]'));
  assert.ok(main.includes('"--model", model, "--effort", effort'));
  assert.ok(main.includes("exec(`${appHome()}/bin/run-claude-pat`, args,"), "the wrapper call is gone");
  assert.ok(!/exec\(\s*["'`]claude["'`]/.test(main), "a bare claude is started");
});

test("agent-summary shows the shared ring while it reads and summarizes, never braille frames", () => {
  assert.ok(main.includes('svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900)'), "the shared ring, at its one speed");
  assert.ok(!main.includes(".frames("), "it draws braille frames");
});
