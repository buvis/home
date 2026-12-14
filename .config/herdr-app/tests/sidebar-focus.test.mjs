import assert from "node:assert/strict";
import { test } from "node:test";
import { focusRows } from "../mods/my-space-folders/space-focus.js";

const row = (id, repo, { automation, linked = false } = {}) => ({ w: { id }, g: repo ? { repo, linked } : null, automation });
const rows = [
  row("main", '[null,"/src/gems/.git"]'),
  row("worktree", '[null,"/src/gems/.git"]', { linked: true }),
  row("automation", '[null,"/src/gems/.git"]', { automation: "report" }),
  row("remote", '["host","/src/gems/.git"]'),
  row("clone", '[null,"/other/gems/.git"]'),
  row("shell"),
  row("other-shell"),
  row("another-main-space", '[null,"/src/gems/.git"]'),
];

test("focusing the checkout or a worktree keeps the repository spaces in sidebar order", () => {
  for (const id of ["main", "worktree"]) {
    assert.deepEqual(focusRows(rows, id), rows.slice(0, 2));
  }
  assert.deepEqual(focusRows(rows, "another-main-space"), [rows[7], rows[1]]);
  assert.deepEqual(focusRows([rows[1], rows[4]], "worktree"), [rows[1]]);
});

test("a shell or automation focuses only its own space", () => {
  assert.deepEqual(focusRows(rows, "shell"), [rows[5]]);
  assert.deepEqual(focusRows(rows, "automation"), [rows[2]]);
});

test("clearing focus or closing the focus space restores all spaces", () => {
  assert.equal(focusRows(rows, null), rows);
  assert.equal(focusRows(rows, "closed"), rows);
});
