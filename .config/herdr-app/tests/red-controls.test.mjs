// Rule: a control is red only when its click deletes, removes or discards something (the person,
// 2026-12-27, on a red "Answer" button in the Plan panel), or terminates it (2026-12-28, on Stop). A state that is no control may be red:
// a blocked agent, an error, a failed check. The rule and the looks to use: docs/ui-design.md.
// Run: node --test tests/red-controls.test.mjs
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";

const HOME = new URL("../", import.meta.url);
// Herdr replaces its own mods at each start: they are not ours to change.
const SHIPPED = new Set(Object.keys(JSON.parse(readFileSync(new URL("installed.json", HOME), "utf8"))));
// A red: the theme's color of a blocked agent, or ANSI red.
const RED = /\b\w+\.(?:blocked|ansi1|ansi9)\b/;
// A control: a call of a button helper of a mod, or an element that takes a click.
const HELPER = /\b(?:ui\.)?(?:button|tool|glyph|link|click|press|main|dialogButton)\(/;
const CONTROL = new RegExp(`\\.on_click\\(|\\.cursor_pointer\\(\\)|${HELPER.source}`);
// A click that loses or terminates something.
const LOSES = /\b(?:delet|remov|discard|drop|kill|trash|terminat)/i;

// The line that opens the call in which line i stands (at most 10 lines back), else i.
const depth = (line) => (line.match(/\(/g)?.length ?? 0) - (line.match(/\)/g)?.length ?? 0);
function opener(lines, i) {
  let open = 0;
  for (let j = i - 1; j >= 0 && j >= i - 10; j--) {
    open += depth(lines[j]);
    if (open > 0) return j;
  }
  return i;
}
// Line i gives a control a red, and nothing says that its click loses something. The control is on
// the line, or the line is an argument of a helper call that starts on a line above. A red state
// in a row that takes a click (a failed run in a list) is no red control.
function wrong(lines, i) {
  if (!RED.test(lines[i])) return false;
  if (CONTROL.test(lines[i])) return !LOSES.test(lines[i]);
  const from = opener(lines, i);
  return HELPER.test(lines[from]) && !LOSES.test(lines.slice(from, i + 1).join(" "));
}

const code = (name) => name.endsWith(".js") && !/(^|\/)node_modules\/|\.test\.|\.min\.js$|\.bundle\.js$|(^|\/)buvis-lib\.js$|(^|\/)icons\.js$/.test(name);

test("the scan tells a red control that loses nothing from a red state and from a red delete", () => {
  const one = (line) => wrong([line], 0);
  assert.equal(one('row.push(ui.button("answer", "Answer", t.blocked, "Read and answer", open));'), true, "a red button that only opens a dialog");
  assert.equal(one('div().id("decisions").text_color(t.blocked).cursor_pointer().on_click(open)'), true, "a red word that takes a click");
  assert.equal(one('tool("notes-remove", TRASH, t.blocked, "Delete this step and its details", go)'), false, "a red delete");
  assert.equal(one('press("stop", STOP, t.blocked, "Stop: terminate the runner", "stop")'), false, "a red stop that terminates");
  assert.equal(one('div().text_color(t.blocked).child("failed")'), false, "a red state");
  assert.equal(one('ui.button("session", who, t.accent, "Go to its tab", go)'), false, "a control that is not red");
  const call = ['action && button("action", action.label, (cx) => (asks', "  ? this.pick(card) : this.unpark(card)),", '  false, asks ? t.ansi3 : t.blocked, "undo"),'];
  assert.equal(wrong(call, 2), true, "a red in a later line of a button call");
  const row = [".child(h_flex().gap(4)", '  .child(button("go", "Go", t.accent, go))', '  .child(div().text_color(t.blocked).child("failed")))'];
  assert.equal(wrong(row, 2), false, "a red state beside a button");
  const list = ['.child(h_flex().id("run").cursor_pointer().on_click(open)', '  .child(div().text_color(t.ansi1).child("failed")))'];
  assert.equal(wrong(list, 1), false, "a red state in a row that takes a click");
});

test("no mod draws a red control whose click deletes, removes or discards nothing", () => {
  const found = [];
  for (const mod of readdirSync(new URL("mods/", HOME), { withFileTypes: true })) {
    if (!mod.isDirectory() || SHIPPED.has(mod.name)) continue;
    for (const name of readdirSync(new URL(`mods/${mod.name}/`, HOME), { recursive: true })) {
      if (!code(name)) continue;
      const path = `mods/${mod.name}/${name}`, lines = readFileSync(new URL(path, HOME), "utf8").split("\n");
      lines.forEach((line, i) => { if (wrong(lines, i)) found.push(`${path}:${i + 1}: ${line.trim().slice(0, 160)}`); });
    }
  }
  assert.deepEqual(found, [], "Red is for a click that deletes or terminates. The main action of a dialog is filled (t.solid). "
    + "Other controls: see the table of colors in docs/ui-design.md. If the click does lose something, say so in its label or tooltip.");
});
