// Drift guard for the shared sources (lib/buvis-lib.js, mods/ship-it/data.js) and their copies in
// mods. sysup runs tests/*-local.test.mjs after hmod-merge --auto, so a merge that breaks a copy
// fails that step. Fix: edit the source, then run bin/sync-lib.
// Run: node --test tests/lib-local.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { scanCopies } from "../bin/sync-lib.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

test("every_managed_copy_matches_its_source", () => {
  const copies = scanCopies(ROOT);
  assert.ok(copies.length > 0, "no managed copy found: the header scan is broken");
  assert.deepEqual(copies.filter((c) => c.state !== "current"), [], "run bin/sync-lib; never edit a copy");
});

test("managed_sources_do_not_import_each_other", () => {
  const sources = [...new Set(scanCopies(ROOT).map((c) => c.source))];
  for (const source of sources) {
    const imports = [...readFileSync(`${ROOT}${source}`, "utf8").matchAll(/(?:from|import)\s*"([^"]+)"/g)].map((m) => m[1]);
    const local = imports.filter((name) => name.startsWith("."));
    assert.deepEqual(local, [], `${source} imports a local file: a managed source must stand alone`);
  }
});
