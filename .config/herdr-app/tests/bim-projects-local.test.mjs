// Rules for the Projects panel, run on the real main.js through the harness.
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { expand, installHost, makeCx, settle, TASK_ERRORS } from "./harness.mjs";

// Herdr allows 1024 outstanding host tasks, and a reload can overlap the load before it.
test("loading_the_vault_keeps_few_reads_outstanding", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "bim-projects-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  mkdirSync(join(home, "bim/notes"), { recursive: true });
  for (let i = 0; i < 1100; i++) writeFileSync(join(home, `bim/notes/${i}.md`), "");

  let open = 0, peak = 0, reads = 0;
  const never = () => new Promise(() => {});
  globalThis.__herdr = {
    home: () => home, theme: () => ({}), watchFolder: never, nextCommand: never,
    readTextFile: async (path) => {
      peak = Math.max(peak, ++open);
      await new Promise((r) => setImmediate(r));
      open--;
      if (!path.includes("/notes/")) return null;
      reads++;
      return "type: project\n";
    },
  };
  installHost();
  const { default: Projects } = await import("../mods/bim-projects/main.js");
  const view = new Projects();
  view.init({}, makeCx());
  for (let i = 0; i < 20 && view.loading; i++) await settle();

  assert.deepEqual(TASK_ERRORS, []);
  assert.equal(view.error, null);
  assert.equal(reads, 1100);
  assert.equal(view.projects.length, 1100);
  assert.ok(peak <= 100, `${peak} reads outstanding`);

  view.selected = view.projects[1].path;
  const ground = (i) => expand(view.row(view.projects[i], i, { selected: "selected", surface: "surface" })).calls.find(([name]) => name === "bg")[1][0];
  assert.deepEqual([ground(0), ground(1)], ["surface", "selected"], "the chosen project is marked");
});
