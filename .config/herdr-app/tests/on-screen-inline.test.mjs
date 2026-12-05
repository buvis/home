// Rules for on-screen's local addition `inline.js`: commands written inside a sentence.
// Run: node --test tests/on-screen-inline.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { commandLabel, commandLines, inlineCommands, inlineOnScreen, mergeRows, nextPlace, onScreenOnly, placedLabel, rowLimit, runInShell } from "../mods/on-screen/inline.js";

const ID = "06527425bb6b6721f4a75b6034963dc3";
const APPROVE = `~/bin/warrant approve ${ID}`;
const texts = (screen) => inlineCommands(screen).map((c) => c.text);

test("an approval command inside a sentence is offered whole, without the sentence around it", () => {
  // Both shapes see this one; they must agree on the text, so the menu shows one row.
  assert.deepEqual([...new Set(texts(`1. Approve the commit: ${APPROVE}. It expires in 24 hours.`))], [APPROVE]);
  assert.deepEqual(texts(`check it with ~/bin/warrant wait ${ID}.`), [`~/bin/warrant wait ${ID}`]);
  assert.deepEqual(texts("then run /Users/you/bin/warrant approve and type the PIN"), ["/Users/you/bin/warrant approve"]);
});

test("after a colon, a program path with arguments is a command up to the end of the sentence", () => {
  assert.deepEqual(inlineCommands("Then run: ./scripts/build.sh --release, and check the log."), [
    { text: "./scripts/build.sh --release", program: "./scripts/build.sh" },
  ]);
  assert.deepEqual(texts("Run this: ~/bin/tool sync --all"), ["~/bin/tool sync --all"]);
});

test("prose, links and a lone path after a colon are not commands", () => {
  for (const line of [
    "Note: this is prose.",
    "See: https://example.com/a for details",
    "The file is: ~/notes/today.md.",
    "git status: clean",
    "",
  ]) assert.deepEqual(inlineCommands(line), [], JSON.stringify(line));
});

test("the lowest row of the screen comes first", () => {
  assert.deepEqual(texts("a: ./old.sh --x\nb: ./new.sh --y"), ["./new.sh --y", "./old.sh --x"]);
});

test("a command is offered only when its program is an executable file; a known shape needs no check", async () => {
  const screen = `Files: /tmp/a.txt and /tmp/b.txt\nRun: ./real.sh --go\nApprove: ${APPROVE}`;
  const asked = [];
  const exec = async (cmd, args, options) => {
    asked.push({ cmd, programs: args.slice(3), cwd: options.cwd });
    return { code: 0, stdout: "./real.sh\n" };
  };
  const hc = async () => ({ code: 0, stdout: screen });
  assert.deepEqual(await inlineOnScreen("t1", "/work", { hc, exec }), [APPROVE, "./real.sh --go"]);
  assert.deepEqual(asked, [{ cmd: "sh", programs: ["~/bin/warrant", "./real.sh", "/tmp/a.txt"], cwd: "/work" }]);
  assert.deepEqual(await inlineOnScreen("t1", "/work", { hc: async () => ({ code: 1, stdout: "" }), exec }), []);
});

test("opened by the key, the menu lists only what is on screen; a right-click keeps Herdr's pane items", () => {
  assert.equal(onScreenOnly({ via: "key", tab: "pane" }), true);
  assert.equal(onScreenOnly({ via: "key" }), true, "no terminal focused");
  assert.equal(onScreenOnly({ tab: "pane", target: { pane: "p1" } }), false, "a right-click");
  assert.equal(onScreenOnly(undefined), false);
  // items() must ask before it builds Herdr's rows, and the empty menu must say why.
  const main = readFileSync(fileURLToPath(new URL("../mods/on-screen/main.js", import.meta.url)), "utf8");
  const ask = main.indexOf("if (onScreenOnly(p)) return (p.paths ?? []).map(pick);");
  assert.ok(ask > 0 && ask < main.indexOf('["Split right", "pane.split"'), "items() builds Herdr's pane rows for the key's menu");
  assert.ok(main.includes('this.loaded ? "Nothing to pick on this screen" : "Reading the screen…"'), "the empty menu shows no status");
  assert.ok(main.includes('svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900)'), "the loading row lost the shared ring");
});

test("a command row starts with the program's name, so two warrant lines can be told apart", () => {
  assert.equal(commandLabel(APPROVE), `warrant approve ${ID}`);
  assert.equal(commandLabel("/Users/you/bin/warrant wait abc"), "warrant wait abc");
  assert.equal(commandLabel("./scripts/build.sh --release"), "build.sh --release");
  // Only the program loses its folder: arguments and plain program names stay as they are.
  assert.equal(commandLabel("git push origin feature/x"), "git push origin feature/x");
  assert.equal(commandLabel("nvim ~/notes/today.md"), "nvim ~/notes/today.md");
});

test("the selected command is shown whole, on lines that fit the actions column", () => {
  const lines = commandLines(APPROVE, 24);
  assert.deepEqual(lines, ["~/bin/warrant approve", ID.slice(0, 24), ID.slice(24)]);
  assert.ok(lines.every((line) => line.length <= 24));
  // Nothing is lost: the lines hold every character of the command, in order.
  assert.equal(lines.join("").replaceAll(" ", ""), APPROVE.replaceAll(" ", ""));
  assert.deepEqual(commandLines("git status", 24), ["git status"]);
  assert.deepEqual(commandLines("", 24), []);
});

test("the key's menu lists up to 20 rows, a right-click popup nine", () => {
  assert.equal(rowLimit({ via: "key", tab: "pane" }), 20);
  assert.equal(rowLimit({ tab: "pane" }), 9);
  const paths = Array.from({ length: 25 }, (_, i) => ({ dir: false, path: `/p/${i}` }));
  assert.equal(mergeRows(paths, [APPROVE], { limit: rowLimit({ via: "key" }) }).length, 20);
});

// A bare `sh -c` ran the command without the profile: GPG_TTY was unset there, and a
// `warrant approve` started that way never finished (2026-12-05).
test("Run in a split runs the command inside an interactive login shell, then leaves a shell", () => {
  const home = mkdtempSync(join(tmpdir(), "on-screen-run-"));
  try {
    const probe = 'shopt -q login_shell && printf "login "; case $- in *i*) printf "interactive";; esac; exit 0';
    const [program, ...args] = runInShell(probe);
    // A home of its own, so the person's profile does not run in a test.
    const r = spawnSync(program, args, { env: { HOME: home, SHELL: "/bin/bash", PATH: "/usr/bin:/bin" }, encoding: "utf8" });
    assert.match(r.stdout, /login interactive/, r.stderr);
  } finally { rmSync(home, { recursive: true, force: true }); }
  assert.ok(runInShell("x").at(-1).endsWith('\nexec "$SHELL" -l'), "the pane would close when the command ends");
});

test("a command's terminal opens where the Right/Below/Tab choice says, and Tab cycles the choice", () => {
  const main = readFileSync(fileURLToPath(new URL("../mods/on-screen/main.js", import.meta.url)), "utf8");
  assert.ok(main.includes('run("terminal.open", { argv: runInShell(a[2].path), folder, place: this.destination })'), "Run ignores the placement choice");
  assert.ok(main.includes('run("terminal.open", { folder, place: this.destination })'), "Paste in a split ignores the placement choice");
  assert.ok(!/terminal\.open[^\n]*place: "right"/.test(main), "a command's terminal is fixed to the right again");
  // The round the Tab key makes: every place once, then the first again.
  assert.deepEqual(["right", "down", "tab"].map(nextPlace), ["down", "tab", "right"]);
  // Herdr's Tab focus traversal takes the key before on_key_down sees it: an on_key_down
  // branch for "tab" did nothing (2026-12-05). The key must be a binding in the menu's context.
  assert.ok(main.includes('cx.bind_keys([{ keystroke: "tab", action: NEXT_PLACE, context: KEY_CONTEXT }])'), "the Tab key is not bound in the menu's key context");
  assert.ok(main.includes(".key_context(KEY_CONTEXT)") && main.includes(".on_action(NEXT_PLACE, (_e, cx) => { if (f && !f.url) { this.destination = nextPlace(this.destination); cx.notify(); } })"), "the menu no longer answers the Tab binding");
  assert.ok(!main.includes('k === "tab"'), "the Tab key is read in on_key_down again, where it never arrives");
  // A key nobody is told about is forgotten: a line above the choice names it, in words.
  assert.ok(main.includes('.when(!f.url, el => el.child(this.heading("Opens · press Tab to switch", t)).child(h_flex().px(6).pb(6).gap(3)'), "a command shows no placement row, or the row no longer names the Tab key");
  assert.ok(main.includes("placedLabel(a[1], this.destination, a[0])"), "Run and Paste no longer say where they open");
});

test("Run and Paste say where the terminal opens, so the choice is seen to apply to both", () => {
  assert.equal(placedLabel("run-split", "right", "Run in a split"), "Run to the right");
  assert.equal(placedLabel("run-split", "down", "Run in a split"), "Run below");
  assert.equal(placedLabel("paste-split", "down", "Paste in a split"), "Paste below");
  assert.equal(placedLabel("paste-split", "tab", "Paste in a split"), "Paste in a new tab");
  // Actions that open no terminal keep their label.
  assert.equal(placedLabel("paste", "down", "Paste into the pane"), "Paste into the pane");
  assert.equal(placedLabel("copy", "tab", "Copy"), "Copy");
});

test("the menu shows a command readably: a short row label, and the whole command beside it", () => {
  const main = readFileSync(fileURLToPath(new URL("../mods/on-screen/main.js", import.meta.url)), "utf8");
  assert.ok(main.includes("const pick = (f) => [f.cmd ? commandLabel(f.path) :"), "a command row shows the program's folder again");
  assert.ok(main.includes("el.children(commandLines(f.path, wide ? WIDE_HEAD_CHARS : HEAD_CHARS).map("), "the selected command is cut to one line again");
});

// A popup that follows its content stays near 418 px wide: every command was cut (2026-12-05).
test("with rows to show, the key's menu reopens wide; with none it says so in place", () => {
  const main = readFileSync(fileURLToPath(new URL("../mods/on-screen/main.js", import.meta.url)), "utf8");
  const key = main.slice(main.indexOf('if (p.via === "key") {'), main.indexOf("if (!paths.length && !needsRoom) return;"));
  assert.ok(key.includes("if (!paths.length) { this.loaded = true; cx.notify(); return; }"), "the empty menu no longer stays in place");
  assert.ok(key.includes("const next = { ...p, paths, wide: true };") && key.includes("reopen(p, next, KEY_WIDE,"), "the key's menu no longer reopens wide");
  // The reopened popup names a width and a height and sits at the top, as Herdr's own picker does.
  assert.ok(main.includes('openOverlay({ mod: MOD, kind: "popup", width, height, props: next, ...(next.via === "key" ? { at: "top", offset: 40 } : {}) })'), "the reopened menu lost its size or its place");
  assert.ok(main.includes("WIDE_LEFT = 480, WIDE_RIGHT = 270") && main.includes(".w(wide ? leftW + rightW + 19 : f ? WIDE : NARROW)"), "the wide menu lost its width");
});

test("the menu keeps nine rows and three commands: inline ones first, none twice", () => {
  const paths = Array.from({ length: 8 }, (_, i) => ({ dir: false, path: `/p/${i}` }));
  const rows = [...paths, { cmd: true, path: "git status" }, { cmd: true, path: APPROVE }];
  const merged = mergeRows(rows, [APPROVE, "./x --y", APPROVE]);
  assert.deepEqual(merged.filter((r) => r.cmd).map((r) => r.path), [APPROVE, "./x --y", "git status"]);
  assert.deepEqual(merged.filter((r) => !r.cmd), paths.slice(0, 6));
  assert.equal(merged.length, 9);
  // Nothing inline: a full menu of nine rows comes back as it was.
  const nine = [...paths.slice(0, 7), { cmd: true, path: "git status" }, { cmd: true, path: APPROVE }];
  assert.deepEqual(mergeRows(nine, []), nine);
});
