// Rule: the guide stays complete. Every installed mod has a guide, and the
// cheatsheet shows every Ctrl-Q entry.
// Run: node --test tests/guide.test.mjs
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { TOPICS, parsePrefix, formatKeys, splitDoc, codeSpans, tint } from "../mods/guide/cheat.js";

test("a guide is cut at its second-level headings", () => {
  const doc = splitDoc("# Title\n\nIntro.\n\n## One\n\n- a\n\n### Sub\n\n## Two\n\nb\n");
  assert.deepEqual(doc, { title: "Title", intro: "Intro.", sections: [
    { heading: "One", body: "- a\n\n### Sub" }, { heading: "Two", body: "b" }] });
});

test("only the text inside code marks is tinted", () => {
  const text = "Press `Esc` on **Runway**.";
  assert.deepEqual(codeSpans(text).map(([a, b]) => text.slice(a, b)), ["Esc"]);
  assert.equal(tint("#112233", "33"), "#11223333");
  assert.equal(tint("#11223344", "33"), "#11223344");
});

const mods = new URL("../mods/", import.meta.url);
// Shipped mods that no shown layout or key of this setup uses, or that are only
// the originals of a clone, or Herdr's own dialogs.
const UNUSED = [
  "agents", "changes", "confirm", "files", "guide", "help", "machine-add", "menu", "new-menu", "pane", "peek",
  "prompt", "sheet-pane", "sheet-side", "sheet-tabs", "spaces", "tabs", "terminals-bar", "terminals-pane",
  "toast", "win98", "workspace-status", "worktree",
];
const doc = (id) => new URL(`guide/docs/${id}.md`, mods);

test("every topic of the guide has its file", () => {
  for (const [, id] of TOPICS) assert.ok(existsSync(doc(id)), `missing mods/guide/docs/${id}.md`);
});

test("every installed mod is covered by a guide", () => {
  const covered = new Set(TOPICS.flatMap(([, id]) =>
    (/<!--\s*covers:(.*?)-->/.exec(readFileSync(doc(id), "utf8"))?.[1] ?? "").split(",").map((s) => s.trim())));
  const missing = readdirSync(mods, { withFileTypes: true })
    .filter((e) => e.isDirectory() && !covered.has(e.name) && !UNUSED.includes(e.name))
    .map((e) => e.name);
  assert.deepEqual(missing, [], "write a guide and add the mod to its covers line");
});

test("the cheatsheet reads every entry of the Ctrl-Q table", () => {
  const source = readFileSync(new URL("prefix/main.js", mods), "utf8");
  const rows = parsePrefix(source).flatMap(([, r]) => r);
  const table = source.slice(source.indexOf("const COLUMNS"), source.indexOf("const lookup"));
  assert.equal(rows.length, table.match(/^\s*\[\[["']/gm).length);
  assert.ok(rows.some(([key, label]) => key === 'Ctrl-Q s or "' && label === "split down"));
  assert.ok(rows.some(([key, label]) => key === "Ctrl-Q m p" && label === "projects"));
});

test("a key is shown with Mac symbols", () => {
  assert.equal(formatKeys("cmd-shift-]"), "⌘⇧]");
  assert.equal(formatKeys("cmd--"), "⌘-");
  assert.equal(formatKeys("ctrl-space shift-n"), "⌃Space then ⇧N");
});
