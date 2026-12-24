// Run: node --test mods/tab-notes/colors.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { installHost } from "../../tests/harness.mjs";

const theme = { accent: "#111111", foreground: "#222222", ansi2: "#333333", muted: "#444444", ansi4: "#555555" };
let made;
globalThis.tabNotesTest = { theme, editor: (options) => { made = options; return { on() {}, release() {}, value: () => "" }; } };
globalThis.__herdr = {
  theme: () => globalThis.tabNotesTest.theme, settings: () => ({ font_family: "Mono" }),
  spaces: () => [], machines: () => [], panes: () => [], agents: () => [], appHome: () => "/home",
  focused: () => null, window: () => null, exec: async () => ({ code: 1, stdout: "", stderr: "" }), notify: () => {},
  readTextFile: async () => "# note", writeTextFile: async () => {}, knownAgents: async () => [], openOverlay: () => null,
};
const hooks = installHost({ kit: { EditorState: { new: (o) => globalThis.tabNotesTest.editor(o) } } });
const { default: Notes } = await import("./main.js");
hooks.deregister();

test("a note's Markdown is colored from the theme, not from fixed colors", () => {
  const view = new Notes();
  view.init();
  view.at = { file: "/home/tab-notes/tab1.md", tab: "tab1", label: "1" };
  view.edit();
  assert.equal(made.language, "md");
  assert.deepEqual(Object.keys(made.syntax).sort(), ["code", "heading", "link", "list", "quote", "strong"]);
  for (const [part, color] of Object.entries(made.syntax)) assert.ok(Object.values(theme).includes(color), `${part} uses a theme color`);
});
