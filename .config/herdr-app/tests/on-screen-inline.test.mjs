// Rules for on-screen's local addition `inline.js`: commands written inside a sentence.
// Run: node --test tests/on-screen-inline.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { commandLabel, commandLines, firstRunnable, inlineCommands, inlineOnScreen, mergeRows, nextPlace, onScreenOnly, placedLabel, rowKeys, rowLimit, runInShell, unwrapRows, wrappedRows } from "../mods/on-screen/inline.js";

const ID = "06527425bb6b6721f4a75b6034963dc3";
const APPROVE = `~/bin/warrant approve ${ID}`;
const GH = "gh workflow run test.yml --repo buvis/gems --ref feature/bim-naive-timezone";
// What the menu offers when the person's shell can run `programs`.
const names = (rows) => rows.map((r) => r.path);
const cmd = (path, row = 0) => ({ cmd: true, path, row });
const offered = (screen, programs, cols = 0) => names(firstRunnable(inlineCommands(screen, cols), new Set(programs)));

test("a command inside a sentence is offered whole, whatever words come before it", () => {
  // "1. Dispatch CI ... Run gh workflow run test.yml --repo ... ." was not offered (2026-12-05).
  assert.deepEqual(offered(`1. Dispatch CI from an account with write access. Run ${GH}.\n2. Review and merge PR #21.`, ["gh"]), [GH]);
  assert.deepEqual(offered(`1. Approve the commit: ${APPROVE}. It expires in 24 hours.`, ["~/bin/warrant"]), [APPROVE]);
  assert.deepEqual(offered(`check it with ~/bin/warrant wait ${ID}.`, ["~/bin/warrant"]), [`~/bin/warrant wait ${ID}`]);
  assert.deepEqual(offered("Then run: ./scripts/build.sh --release, and check the log.", ["./scripts/build.sh"]), ["./scripts/build.sh --release"]);
  // No lead-in word is needed and none is known: any wording works.
  for (const line of [`Dispatch it with ${GH}.`, `by running ${GH}`, `Next: ${GH}`, `${GH}, then wait`])
    assert.deepEqual(offered(line, ["gh"]), [GH], line);
});

test("the person's shell decides where a command starts: the first word it can run", () => {
  // Every lowercase word before the first option is a possible start, in order.
  assert.deepEqual(inlineCommands("then run npm run test --coverage").map((c) => c.program), ["then", "run", "npm", "run", "test"]);
  // `test` is a program too, but `npm` comes first: a wrapper is never dropped.
  assert.deepEqual(offered("then run npm run test --coverage", ["npm", "test"]), ["npm run test --coverage"]);
  assert.deepEqual(offered("then run npm run test --coverage", []), []);
  // One command for each part of a sentence.
  assert.deepEqual(offered("Run git fetch --all, then git status --short.", ["git"]), ["git fetch --all", "git status --short"]);
});

test("without an option or a code span it is prose", () => {
  for (const line of [
    "Run the tests again.",
    "run more tests in tests/x",
    "Note: this is prose.",
    "See: https://example.com/a for details",
    "The file is: ~/notes/today.md.",
    "Files: /tmp/a.txt and /tmp/b.txt",
    "then run /Users/you/bin/warrant approve and type the PIN",
    "git status: clean",
    "",
  ]) assert.deepEqual(inlineCommands(line), [], JSON.stringify(line));
});

test("a code span is the command, with an option or without; quotes keep a command whole", () => {
  // Where the terminal shows the backticks, the span is exact: no prose before or after it.
  assert.deepEqual(offered("The last step is switching your shell hook to `sysup --unattended` today.", ["sysup", "last"]), ["sysup --unattended"]);
  assert.deepEqual(offered("Check with `git status` first.", ["git"]), ["git status"]);
  assert.deepEqual(inlineCommands("Set `path_archive` in the file."), [], "one word is a name, not a command");
  // Punctuation inside quotes ends no sentence.
  const COMMIT = "git commit -m 'docs(autopilot): record the probe, then stop'";
  assert.deepEqual(offered(`Then run ${COMMIT}.`, ["git"]), [COMMIT]);
  // An option inside quotes is an argument's text; a quote that never closes is half a command.
  assert.deepEqual(inlineCommands('command "/x/run.sh -f /y --go"'), []);
  assert.deepEqual(inlineCommands("Run git commit -m 'fix: first line"), []);
  // An apostrophe inside a word opens no quote.
  assert.deepEqual(offered("It doesn't matter: run cargo test --all.", ["cargo"]), ["cargo test --all"]);
});

test("rows the agent wrapped are one line again; short rows stay apart", () => {
  // The first row reaches the pane's width (60 columns) and the next word did not fit.
  assert.deepEqual(offered("Run gh workflow run test.yml --repo buvis/gems --ref\n   feature/bim-naive-timezone.", ["gh"], 60), [GH]);
  assert.deepEqual(unwrapRows("a: ./old.sh --x\nb: ./new.sh --y", 145), ["a: ./old.sh --x", "b: ./new.sh --y"]);
  // A list item below a full row starts a line of its own.
  const full = "x".repeat(50);
  assert.equal(unwrapRows(`${full} word\n- item ${full}`, 60).length, 2);
  // The top row comes first.
  assert.deepEqual(offered("a: ./old.sh --x\nb: ./new.sh --y", ["./old.sh", "./new.sh"]), ["./old.sh --x", "./new.sh --y"]);
});

test("what the agent cut and what a diff shows are not commands", () => {
  assert.deepEqual(inlineCommands("• Ran gh pr view 21 --repo buvis/agent-plugins --json mergedAt,stat…"), []);
  assert.deepEqual(inlineCommands("      12 +Run npm test --watch to see it."), []);
  assert.deepEqual(inlineCommands("      12 -  cargo test --all"), []);
});

test("a command is offered only when the shell can run its program", async () => {
  const screen = `Files: /tmp/a1.txt and /tmp/b2.txt\nRun: ./real.sh --go\nApprove: ${APPROVE}`;
  const asked = [];
  const exec = async (cmd, args, options) => {
    if (cmd === "timeout") return { code: 127, stdout: "" };
    asked.push({ cmd, programs: args.slice(3), cwd: options.cwd });
    return { code: 0, stdout: "./real.sh\n~/bin/warrant\n" };
  };
  const hc = async (args) => ({ code: 0, stdout: args[0] === "get" ? '{"cols":145}' : screen });
  assert.deepEqual(names((await inlineOnScreen("t1", "/work", { hc, exec, screen })).commands), ["./real.sh --go", APPROVE]);
  // Paths alone need no login shell: a plain sh checks that each is an executable file.
  assert.deepEqual(asked, [{ cmd: "sh", programs: ["/tmp/a1.txt", "./real.sh", "~/bin/warrant"], cwd: "/work" }]);
  assert.deepEqual((await inlineOnScreen("t1", "/work", { hc: async () => ({ code: 1, stdout: "" }), exec, screen: "" })).commands, []);
});

test("a program by name counts when the person's shell can run it; a shell keyword never does", async () => {
  const home = mkdtempSync(join(tmpdir(), "on-screen-names-"));
  try {
    const calls = [];
    // The real check, in a real shell with a home of its own (the person's profile stays out).
    const exec = async (cmd, args, options) => {
      if (cmd === "timeout") return { code: 127, stdout: "" };
      calls.push(args[1]);
      const r = spawnSync(cmd, args, { cwd: options.cwd, env: { HOME: home, SHELL: "/bin/bash", PATH: "/usr/bin:/bin" }, encoding: "utf8" });
      return { code: r.status, stdout: r.stdout };
    };
    const screen = "Run ls -la --color.\nThen run no-such-program-zz --x.\nTry for --x in y.";
    const hc = async () => ({ code: 0, stdout: "{}" });
    assert.deepEqual(names((await inlineOnScreen("t1", home, { hc, exec, screen })).commands), ["ls -la --color"]);
    // By name, the check runs in the person's interactive login shell: rc files add programs.
    assert.deepEqual(calls, ['exec "${SHELL:-/bin/sh}" -lic "$0" "$@"']);
  } finally { rmSync(home, { recursive: true, force: true }); }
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
  assert.equal(mergeRows(paths, [cmd(APPROVE)], { limit: rowLimit({ via: "key" }) }).length, 20);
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

// "which documents the hook doctor but does not ship skills/.../codex_hook_doctor.py yet. When
// the port adds that script, it" was offered as a command (2026-12-05): paths.js takes an
// indented row that starts with a program (`which`) and holds a "/" for one.
test("a row from the middle of a wrapped paragraph is not a command on a line of its own", async () => {
  const PROSE = "which documents the hook doctor but does not ship skills/use-codex/scripts/codex_hook_doctor.py yet. When the port adds that script, it";
  const screen = [`  ${PROSE}`, "  runs it.", "", "  git status --short"].join("\n");
  const cols = PROSE.length + 4;
  const wrapped = wrappedRows(screen, cols);
  assert.ok(wrapped.has(PROSE), "the prose row is not known as a piece of a wrapped line");
  assert.ok(!wrapped.has("git status --short"), "a line of its own counts as wrapped");
  // What paths.js hands over: both rows as commands. Only the line of its own stays.
  const rows = [{ cmd: true, path: PROSE }, { cmd: true, path: "git status --short" }];
  assert.deepEqual(mergeRows(rows, [], { wrapped }).map((r) => r.path), ["git status --short"]);
  // A pane where no row comes near the width has no wrapped rows: every command stays.
  assert.deepEqual(mergeRows(rows, [], { wrapped: wrappedRows(screen, 400) }).map((r) => r.path), [PROSE, "git status --short"]);
  // The menu gets the wrapped rows from the same screen read as the commands.
  const hc = async (args) => ({ code: 0, stdout: args[0] === "get" ? JSON.stringify({ cols }) : screen });
  const found = await inlineOnScreen("t1", "/work", { hc, screen, exec: async () => ({ code: 0, stdout: "" }) });
  assert.ok(found.wrapped.has(PROSE));
  const main = readFileSync(fileURLToPath(new URL("../mods/on-screen/main.js", import.meta.url)), "utf8");
  assert.ok(main.includes("paths = mergeRows(paths, commands, { limit, wrapped });"), "the menu does not drop wrapped rows");
});

test("the menu keeps nine rows and three distinct commands in screen order", () => {
  const paths = Array.from({ length: 8 }, (_, i) => ({ dir: false, path: `/p/${i}` }));
  const rows = [...paths, cmd("git status", 1), cmd(APPROVE, 2)];
  const merged = mergeRows(rows, [cmd(APPROVE, 0), cmd("./x --y", 3), cmd(APPROVE, 4)]);
  assert.deepEqual(merged.filter((r) => r.cmd).map((r) => r.path), [APPROVE, "git status", "./x --y"]);
  assert.deepEqual(merged.filter((r) => !r.cmd), paths.slice(0, 6));
  assert.equal(merged.length, 9);
  // Nothing inline: a full menu of nine rows comes back as it was.
  const nine = [...paths.slice(0, 7), { cmd: true, path: "git status" }, { cmd: true, path: APPROVE }];
  assert.deepEqual(mergeRows(nine, []), nine);
});

test("the picker uses the highlighted command and drops prose copies of the same instruction", async () => {
  const wait = `~/bin/warrant wait ${ID}`;
  const tint = (s) => `\x1b[38;2;177;185;249m${s}\x1b[0m`;
  const plain = [
    `    a. Run ${APPROVE} outside the sandbox.`,
    `  - Waiting: Check it with ${wait}. When it ends, continue.`,
    `    a. Run ${APPROVE} outside another terminal.`,
    "Check git status before continuing.",
  ].join("\n");
  const paint = [
    `    a. Run ${tint(APPROVE + " ")}outside the sandbox.`,
    `  - Waiting: Check it with ${tint(wait)}. When it ends, continue.`,
    `    a. Run ${APPROVE} outside another terminal.`,
    `Check ${tint("git status")} before continuing.`,
  ].join("\r\n");
  const hc = async ([op]) => ({ code: 0, stdout: op === "get" ? '{"cols":160}' : plain });
  const exec = async (prog) => prog === "sh" ? { code: 0, stdout: "~/bin/warrant\ngit\n" } : { code: 124, stdout: paint };
  const found = await inlineOnScreen("t1", "/work", { hc, exec, screen: plain });
  assert.deepEqual(names(found.commands), [APPROVE, wait, "git status"]);
});

test("Execute identifies a silent command before it runs, without changing its arguments", () => {
  const home = mkdtempSync(join(tmpdir(), "on-screen-silent-"));
  try {
    const cmd = "printf '%s' 'literal $HOME'; exit 0";
    const [program, ...args] = runInShell(cmd);
    const r = spawnSync(program, args, { env: { HOME: home, SHELL: "/bin/bash", PATH: "/usr/bin:/bin" }, encoding: "utf8" });
    assert.equal(r.status, 0);
    assert.ok(r.stdout.startsWith("Running: " + cmd + "\n"));
    assert.ok(r.stdout.endsWith("literal $HOME"));
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("colored code can wrap, contain punctuation, and use different terminal palettes", () => {
  const cmd = "printf '%s, %s' before after";
  const plain = "For the result run printf '%s, %s' before\n  after outside this terminal.";
  for (const fg of ["34", "94", "38;5;123", "38;2;70;90;100"]) {
    const paint = `For the result run \x1b[${fg}mprintf '%s, %s' before\x1b[0m\r\n  \x1b[${fg}mafter\x1b[0m outside this terminal.`;
    assert.deepEqual(names(firstRunnable(inlineCommands(plain, 42, paint), new Set(["printf"]))), [cmd]);
  }
});

test("stale colors and terminal titles cannot supply a command", () => {
  const plain = "Check git status outside the shell.";
  const paint = "Check \x1b[35mgit status\x1b[0m outside another shell.\x1b]2;git status outside the shell.\x07";
  assert.deepEqual(inlineCommands(plain, 0, paint), []);
});

test("a shell prompt keeps the complete pipeline even when only part is colored", () => {
  const command = "git status --short | wc -l";
  const screen = "$ " + command;
  const paint = "$ \x1b[32mgit status --short\x1b[0m | wc -l";
  const extra = firstRunnable(inlineCommands(screen, 90, paint), new Set(["git", "wc"]));
  assert.deepEqual(mergeRows([{ cmd: true, path: command }], extra), [{ cmd: true, path: command }]);
});

test("the first three distinct commands follow the screen across prompts, plain text and inline code", async () => {
  const screen = "$ printf first\nRun git diff --stat, then `git status`.\n$ printf fourth\n$ printf fifth\n$ printf sixth\n$ printf first";
  const hc = async ([op]) => ({ code: 0, stdout: op === "get" ? '{"cols":120}' : screen });
  const exec = async (prog) => ({ code: 0, stdout: prog === "sh" ? "git\n" : "" });
  const source = readFileSync(new URL("../mods/on-screen/paths.js", import.meta.url), "utf8")
    .replace('import { exec } from "herdr";', 'const {exec, hc} = globalThis.onScreenTest;');
  globalThis.onScreenTest = { exec, hc };
  try {
    const { pathsOnScreen } = await import("data:text/javascript," + encodeURIComponent(source));
    const { commands, wrapped } = await inlineOnScreen("t1", "/work", { hc, exec, screen });
    const standalone = await pathsOnScreen(screen, "/work");
    assert.deepEqual(mergeRows(standalone, commands, { wrapped }).map((r) => r.path),
      ["printf first", "git diff --stat", "git status"]);
  } finally { delete globalThis.onScreenTest; }
});

test("every row of a long list has its own selection key, clear of action keys and j/k", () => {
  const keys = rowKeys(20, ["y", "o", "z", "b", "enter"]);
  assert.equal(new Set(keys).size, 20);
  assert.equal(keys.slice(0, 9).join(""), "123456789");
  for (const k of ["y", "o", "z", "b", "j", "k", ""]) assert.ok(!keys.includes(k), k);
});
