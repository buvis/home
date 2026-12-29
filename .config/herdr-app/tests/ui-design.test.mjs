// docs/ui-design.md is what an agent reads before it draws something. It must be easy to find, and true.
// Run: node --test tests/ui-design.test.mjs
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { expand, installHost } from "./harness.mjs";

const HOME = new URL("../", import.meta.url);
const read = (path) => readFileSync(new URL(path, HOME), "utf8");
const doc = read("docs/ui-design.md");

test("the setup notes send an agent to the design rules in their first lines", () => {
  // The notes are long, and agents read the start only: the rules stood at line 656 and were missed.
  assert.match(read("AGENTS.local.md").split("\n").slice(0, 16).join("\n"), /docs\/ui-design\.md/);
});

test("each file that the design rules name exists", () => {
  const named = [...doc.matchAll(/`((?:mods|lib|tests|docs)\/[^`\s]+)`/g)].map(([, path]) => path);
  assert.ok(named.length > 8, "the rules name files");
  assert.deepEqual(named.filter((path) => !existsSync(new URL(path, HOME))), []);
});

test("each part of the kit that the design rules name exists", () => {
  const kit = read("lib/buvis-lib.js"), [, list] = /`lib\/buvis-lib\.js`: ([^)]*)\)/.exec(doc);
  const parts = [...list.matchAll(/`(\w+)`/g)].map(([, name]) => name);
  assert.ok(parts.length > 5);
  assert.deepEqual(parts.filter((name) => !new RegExp(`export (?:const|function) ${name}\\b`).test(kit)), []);
});

test("shared icon buttons announce the action shown in their tooltip", async () => {
  const host = installHost();
  try {
    const { createPanelIcons } = await import("../lib/panel-icons.js");
    const { tool, glyph } = createPanelIcons((color) => color);
    for (const draw of [tool, glyph]) {
      const { calls } = expand(draw("edit", "pen.svg", "yellow", "Edit step", () => {}));
      const attr = (name) => calls.find(([key]) => key === name)?.[1][0];
      assert.equal(attr("role"), "button");
      assert.equal(attr("tooltip"), "Edit step");
      assert.equal(attr("accessibility_label"), attr("tooltip"));
    }
  } finally { host.deregister(); }
});

test("Plan and Automations share the row play control and the kit's text buttons", () => {
  for (const mod of ["tab-notes", "automations"]) {
    const source = read(`mods/${mod}/main.js`);
    assert.match(source, /import \{ createPanelIcons \} from "\.\/panel-icons\.js"/, mod);
    assert.match(source, /\bplay\(t,/, mod);
    assert.match(source, /import \{[^}]*\bbutton\b[^}]*\} from "\.\/buvis-lib\.js"/, mod);
  }
});

test("the color of an action in the Plan panel is one of the table", () => {
  const table = doc.slice(doc.indexOf("### An action"), doc.indexOf("### A state"));
  const allowed = [...table.matchAll(/^\| `t\.(\w+)`/gm)].map(([, name]) => name);
  assert.deepEqual(allowed, ["ansi2", "ansi6", "ansi3", "accent", "muted", "blocked"]);
  // The third argument of each control is its color, also with a choice in it (`copied ? t.done : t.accent`).
  const third = (args) => {
    let open = 0, quote = null, at = 0, from = 0;
    for (let i = 0; i < args.length; i++) {
      const c = args[i];
      if (quote) { if (c === quote) quote = null; } else if ("\"'`".includes(c)) quote = c;
      else if ("([{".includes(c)) open++;
      else if (")]}".includes(c)) { if (!open--) return ""; }
      else if (c === "," && !open && ++at === 2) from = i + 1;
      else if (c === "," && !open && at === 3) return args.slice(from, i);
    }
    return "";
  };
  const used = ["main.js", "runner.js"].flatMap((file) => [...read(`mods/tab-notes/${file}`).matchAll(/\b(?:tool|glyph|button|press)\((.*)/g)]
    .flatMap(([, args]) => [...third(args).matchAll(/\bt\.(\w+)/g)].map(([, name]) => name)));
  assert.ok(used.length > 25, `the scan finds the controls: ${used.length}`);
  // `done` is the tick after a copy: a state.
  assert.deepEqual([...new Set(used)].filter((name) => name !== "done" && !allowed.includes(name)), []);
});
