import assert from "node:assert/strict";
import { test } from "node:test";
import { focusRows, gatherOrphans, remember, remembered } from "../mods/my-space-folders/space-focus.js";

test("a repo keeps the folder of its first checkout space, for when its worktrees lose it", () => {
  const at = (folder, linked = false, tree = null) => ({ g: { repo: '[null,"/a/.git"]', linked }, folder, tree });
  const repos = remember({}, [at("infra"), at("agents"), at("lab", true, "└─")]);
  assert.deepEqual(repos, { "/a/.git": "infra" });
  assert.equal(remember(repos, [at("infra")]), null);
  assert.equal(remember(repos, [at("lab", true, "└─"), at(null)]), null);
  const file = { repos, list: [{ id: "infra" }] };
  assert.equal(remembered(file, '[null,"/a/.git"]'), "infra");
  assert.equal(remembered({ ...file, list: [] }, '[null,"/a/.git"]'), undefined);
  assert.equal(remembered({ ...file, repos: { "/a/.git": "" } }, '[null,"/a/.git"]'), null);
});

test("worktrees without a checkout space are gathered under their repo's heading", () => {
  const of = (id, repo, linked, tree = null) => ({ w: { id }, g: { repo, linked, name: "plugins" }, tree });
  const main = of("main", "/a/.git", false), kid = of("kid", "/a/.git", true, "└─"), sub = of("sub", "/a/.git/modules/s", true);
  const one = of("one", "/b/.git", true), other = of("shell", "/c/.git", false), two = of("two", "/b/.git", true);
  const out = gatherOrphans([main, kid, sub, one, other, two]);
  assert.deepEqual(out.map((r) => [r.w.id, r.tree, r.under, r.lead]), [
    ["main", null, undefined, undefined], ["kid", "└─", undefined, undefined], ["sub", null, undefined, undefined],
    ["one", "├─", "plugins", true], ["two", "└─", "plugins", false], ["shell", null, undefined, undefined],
  ]);
});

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
