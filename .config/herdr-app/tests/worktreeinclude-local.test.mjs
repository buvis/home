// PRD 00014: the busy ring of the gallery mod `worktreeinclude` comes from the lib copy (GALLERY.md). An upstream
// merge that restores upstream's own busy mark fails here, and so does the sysup step.
// Run: node --test tests/worktreeinclude-local.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const file = fileURLToPath(new URL("../mods/worktreeinclude/main.js", import.meta.url));

test("worktreeinclude_ring_comes_from_the_lib", () => {
  const text = readFileSync(file, "utf8");
  assert.ok(/^import \{ ring(?: as \w+)? \} from "\.\/buvis-lib\.js";/m.test(text), "main.js lost the ring import");
  assert.ok(!text.includes("workspace-chrome/spinner.svg"), "main.js draws its own ring");
});
