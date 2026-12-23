// Rule: no file of the sidebar grows past 800 lines (the user's limit).
// Run: node --test tests/sidebar-files.test.mjs
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";

const MOD = new URL("../mods/my-space-folders/", import.meta.url);

// A call of a host function without its import runs only when its line runs, so
// the mod check can pass, and "window" then means something else.
const HOST = "spaces machines panes agents terminals focused run openOverlay closeOverlay props exec hc theme shared setShared setAgentOrder watchFolder window layout layoutOptions pickFolder pickFiles home nextCommand notify appHome checking settings".split(" ");

for (const file of readdirSync(MOD).filter((f) => f.endsWith(".js"))) {
  test(`${file} imports each herdr function it calls`, () => {
    const source = readFileSync(new URL(file, MOD), "utf8");
    const code = source.replace(/^\s*\/\/.*$/gm, "");
    const imported = /import \{([^}]*)\} from "herdr"/.exec(source)?.[1].split(",").map((n) => n.trim()) ?? [];
    const called = HOST.filter((name) => new RegExp(`(?<![.\\w])${name}\\(`).test(code));
    assert.deepEqual(called.filter((name) => !imported.includes(name)), []);
  });
}

for (const file of readdirSync(MOD).filter((f) => f.endsWith(".js"))) {
  test(`${file} has 800 lines or fewer`, () => {
    const lines = readFileSync(new URL(file, MOD), "utf8").replace(/\n$/, "").split("\n").length;
    assert.ok(lines <= 800, `${lines} lines`);
  });
}
