// node --test lib/plan-runner/terminal.test.mjs: what the person sees in the terminal of the runner.
// `screen` is a small stand-in for a terminal: it knows the few codes that the view uses.
import assert from "node:assert/strict";
import { test } from "node:test";
import { brief, openTerminal, wrap } from "./terminal.mjs";

function screen(columns = 100, rows = 30) {
  const s = { isTTY: true, columns, rows, raw: "", lines: [""], y: 0, x: 0, on(name, f) { s[name] = f; } };
  s.write = (text) => {
    s.raw += text;
    for (const [part, up] of text.matchAll(/\x1b\[(\d+)A|\x1b\[[?\d;]*[A-Za-z]|[^]/gu)) {
      if (up) s.y -= Number(up);
      else if (part === "\x1b[J") { s.lines.length = s.y + 1; s.lines[s.y] = s.lines[s.y].slice(0, s.x); }
      else if (part === "\x1b[2J") s.lines = [""];
      else if (part === "\x1b[H") s.y = s.x = 0;
      else if (part === "\n") { s.x = 0; s.lines[++s.y] ??= ""; }
      else if (part === "\r") s.x = 0;
      else if (!part.startsWith("\x1b")) { s.lines[s.y] = s.lines[s.y].slice(0, s.x) + part; s.x += part.length; }
    }
  };
  return Object.assign(s, { text: () => s.lines.join("\n") });
}
const at = (h, m, day = 27) => new Date(2026, 11, day, h, m).getTime();
const entry = (action, why, step = "11", time = at(16, 3)) => ({ at: time, step, title: step && `Title of ${step}`, action, why, judge: "claude opus" });

test("the decisions of a step stand below its title, each with its time, and a long text stays in its column", () => {
  const s = screen(80), view = openTerminal(s, "~/x");
  view.open();
  view.entry(entry("run", "Started.", null));
  view.entry(entry("asked you", "Which tests may run? They touch terminals of this computer, and one of them types into a shell."));
  view.entry(entry("started", "claude opus xhigh, terminal t5. It is ready.", "11", at(16, 20)));
  assert.equal(s.text(), `Plan runner  ~/x
Steer the run in the Plan panel. This tab takes no text.

16:03  run           Started.

Step 11  Title of 11
16:03  asked you     Which tests may run? They touch terminals of this
                     computer, and one of them types into a shell.
16:20  started       claude opus xhigh, terminal t5. It is ready.
`);
});

test("what happens now stays the last thing on the screen, and an older line of it leaves nothing behind", () => {
  const s = screen(70), view = openTerminal(s, "~/x");
  view.open();
  view.status("person", `Step 11 asks for a permission. Answer it there: ${"a long command ".repeat(8)}`);
  view.entry(entry("paused", "You paused the run.", null));
  view.status("running", "Step 11, claude opus: works");
  const lines = s.text().split("\n");
  assert.deepEqual(lines.slice(3), ["16:03  paused        You paused the run.", "─".repeat(69), "now    works         Step 11, claude opus: works"]);
  assert.ok(s.raw.includes("\x1b[1;33mNEEDS YOU"), "what the person must do stands out");
});

// The person, 2026-12-27: red is for an error, and a session that waits is not the runner that waits.
test("only a failure is red, and a session that waits for the person is named as the one that waits", () => {
  const s = screen(100), view = openTerminal(s, "~/x");
  view.open();
  for (const action of ["asked you", "held", "wait", "paused"]) view.entry(entry(action, "Words."));
  view.status("person", "Your answer is needed.");
  view.status("session", "The session of step 11 (t5) asks you for a permission.");
  assert.ok(!s.raw.includes("\x1b[1;31m"), "a wait is no failure");
  assert.equal(s.text().split("\n").at(-1), "now    session waits The session of step 11 (t5) asks you for a permission.");
  view.entry(entry("failed", "Its check failed."));
  assert.ok(s.raw.includes("\x1b[1;31mfailed"));
  view.status("fault", "The plan file is gone.");
  assert.ok(s.raw.includes("\x1b[1;31mNEEDS YOU"));
});

test("a new width draws everything again, and a narrow pane gives the text lines of its own", () => {
  const s = screen(100), view = openTerminal(s, "~/x");
  view.open();
  view.entry(entry("started", "claude opus xhigh, terminal t5. It is ready and nothing blocks it."));
  view.status("running", "Step 11: works");
  s.columns = 41;
  s.resize();
  const lines = s.text().split("\n");
  assert.ok(lines.every((l) => l.length <= 40), s.text());
  assert.deepEqual(lines.slice(-6), ["16:03  started", "  claude opus xhigh, terminal t5. It is", "  ready and nothing blocks it.", "─".repeat(40), "now    works", "  Step 11: works"]);
});

test("a run over midnight shows the new day", () => {
  const s = screen(), view = openTerminal(s, "~/x");
  view.entry(entry("started", "a", "11", at(23, 59)));
  view.entry(entry("done", "b", "11", at(0, 1, 28)));
  assert.match(s.text(), /23:59 .*\n\nMon Dec 28 2026\n00:01  done/);
});

test("a code in the words of a session does not reach the terminal", () => {
  const s = screen(), view = openTerminal(s, "~/x");
  view.entry(entry("replied", "a\x1b]0;evil\x07b"));
  view.status("running", "c\x1b[2Jd");
  assert.ok(!s.raw.includes("\x1b]0;") && !s.raw.includes("c\x1b"));
});

test("a long text is cut after a sentence, without its list of options, and says that there is more", () => {
  assert.equal(brief("**Merge?** All `checks` pass.\n\n1. Yes\n2. No", 100), "Merge? All checks pass. ...");
  assert.equal(brief("One is short. Two is too long for it.", 20), "One is short. ...");
  assert.equal(brief("Take step 22. Then go on.", 100), "Take step 22. Then go on.");
  assert.equal(brief("one two three four", 12), "one two ...");
});

test("no line is wider than asked, also with a long path or wide signs", () => {
  assert.deepEqual(wrap("see /a/very/long/path now", 10), ["see", "/a/very/lo", "ng/path", "now"]);
  const wide = String.fromCodePoint(0x6f22).repeat(6);
  assert.deepEqual(wrap(wide, 5).map((l) => [...l].length), [2, 2, 2]);
});
