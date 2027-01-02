// Run: node --test mods/tab-notes/plan.test.mjs
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { installHost } from "../../tests/harness.mjs";

// herdr's exec, run for real: the shell scripts of locate and state meet a real git.
// RAN keeps each call, for a test that asks what a call was given. A command starts in a session
// of its own, as the app and plan.mjs start it: a wait check refuses the terminal of a person
// who runs these tests in a shell.
const RAN = [];
globalThis.__herdr = { exec: async (cmd, args, { cwd, timeout } = {}) => {
  RAN.push({ cmd, args, cwd, timeout });
  const r = spawnSync(cmd, args, { cwd, encoding: "utf8", detached: true });
  if (r.error) throw r.error;
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
} };
const hooks = installHost();
const { planPath, parse, current, toggle, point, retitle, add, remove, shift, details, redetail, content, outline, unpointed, literal, lint, repair, follow, nudge, tidy, locate, state, PM,
  waits, setWait, endWait, verdict, probe, unfit, visible, unhidden, WAIT_MS, CHECK_MAX } = await import("./plan.js");
hooks.deregister();

const PLAN = `1. Walk the findings. DONE 2026-12-11.
   1. First report: 15 accepted.
>>> 3. Drain the backlog: autoclaude
   - Order: 00051 after 00048.
4. Repeat until the backlog stays empty

Parallel: nothing now.`;

test("a plan file is named after its branch, so two branches never edit the same file", () => {
  assert.equal(planPath("/r", "feature/bim-ids"), `/r/${PM}/plans/next-feature-bim-ids.md`);
  assert.equal(planPath("/r", "master"), `/r/${PM}/plans/next-master.md`);
  assert.equal(planPath("/r", null), `/r/${PM}/plans/next.md`);
});

// The person's own list, 2026-12-11: boxes, no numbers, no >>>.
const BOXES = `- [x] run 00252
- [ ] run 00253
- [ ] run 00255`;

test("the current step is the >>> line, and the lines indented below it belong to it", () => {
  const rows = parse(PLAN);
  assert.deepEqual(rows.map((r) => Boolean(r.current)), [false, false, true, true, false, false, false]);
  assert.deepEqual(rows.map((r) => Boolean(r.here)), [false, false, true, false, false, false, false]);
  assert.equal(current(PLAN), "3. Drain the backlog: autoclaude");
});

test("without >>> the first open step is the current one, so a plain checklist shows where we are", () => {
  assert.deepEqual(parse(BOXES).map((r) => Boolean(r.here)), [false, true, false]);
  assert.equal(current(BOXES), "2. run 00253");
  assert.equal(current("- [x] a\n- [x] b"), null, "nothing is open");
  assert.equal(current("free text"), null, "a note without steps has no current step");
});

test("a finished step dims the lines below it too, and a step keeps the number that was written", () => {
  const rows = parse(PLAN);
  assert.deepEqual(rows.map((r) => Boolean(r.done)), [true, true, false, false, false, false, false]);
  assert.deepEqual(rows.filter((r) => !r.blank).map((r) => r.label), ["1.", "1.", "3.", "1.", "4.", undefined]);
  assert.equal(rows[2].text, "Drain the backlog: autoclaude");
});

test("bullets are counted, and the count starts again below a heading and inside a step", () => {
  const rows = parse("- a\n- b\n  - b1\n  - b2\n## Later\n- c");
  assert.deepEqual(rows.map((r) => r.label), ["1.", "2.", "1.", "2.", undefined, "1."]);
});

test("a checked box and a heading are read as done and as a heading", () => {
  const [head, box, open] = parse("## Done\n- [x] **00050 closed.**\n- [ ] open");
  assert.equal(head.head, true);
  assert.equal(head.text, "Done");
  assert.equal(head.done, false, "the word Done in a heading finishes nothing");
  assert.deepEqual([box.done, box.text], [true, "**00050 closed.**"]);
  assert.deepEqual([open.done, open.text], [false, "open"]);
});

test("a tick on the current step marks it and moves >>> to the next open step of the same list", () => {
  const next = toggle(PLAN, 2, "2026-12-12").split("\n");
  assert.equal(next[2], "3. Drain the backlog: autoclaude DONE 2026-12-12.");
  assert.equal(next[3], "   - Order: 00051 after 00048.", "its details stay");
  assert.equal(next[4], ">>> 4. Repeat until the backlog stays empty");
});

test("a tick on a box ticks the box, and a second tick opens the step again", () => {
  const ticked = toggle(BOXES, 1, "2026-12-12");
  assert.equal(ticked, "- [x] run 00252\n- [x] run 00253\n>>> - [ ] run 00255");
  assert.equal(toggle(ticked, 1, "2026-12-12"), "- [x] run 00252\n>>> - [ ] run 00253\n- [ ] run 00255");
  assert.equal(toggle("1. a DONE 2026-12-01.", 0, "2026-12-12"), "1. a");
});

// The person, 2026-12-11: "after I uncheck a step, the cursor of current step doesn't return back".
test("a step that is opened again takes the pointer back from a later step", () => {
  for (const plan of ["1. a\n2. b\n3. c", ">>> 1. a\n2. b\n3. c", "- [ ] a\n- [ ] b"]) {
    const back = toggle(toggle(plan, 0, "2026-12-12"), 0, "2026-12-12");
    assert.equal(current(back), current(plan), plan);
    assert.equal(back.split(">>>").length, 2, "one >>> only");
  }
  assert.equal(toggle("1. a DONE.\n2. b DONE.\n>>> 3. c", 1, "2026-12-12"), "1. a DONE.\n>>> 2. b\n3. c");
});

test("a step that is opened again leaves a pointer that stands before it, and a finished parent keeps its sub-steps", () => {
  assert.equal(toggle(">>> 1. a\n2. b\n3. c DONE.", 2, "2026-12-12"), ">>> 1. a\n2. b\n3. c");
  const inside = "1. a DONE.\n   - [x] a1\n>>> 2. b";
  assert.equal(toggle(inside, 1, "2026-12-12"), "1. a DONE.\n   - [ ] a1\n>>> 2. b");
});

// The person, 2026-12-11: the lines below a step can be the prompt for its session. The overview
// hides them, an edit changes them as one text, and one button copies the whole step.
const PROMPTS = `1. Review PRD 256 DONE 2026-12-11.
   Read the review record first.
>>> 2. Start PRD 257
   Run /autopilot:run-autopilot 00257.

   Constraints:
   - no loop
     - not even a short one
   - commit through warrant
3. Ship`;

test("the details of a step are the lines below it, without their indent", () => {
  assert.equal(details(PROMPTS, 2), "Run /autopilot:run-autopilot 00257.\n\nConstraints:\n- no loop\n  - not even a short one\n- commit through warrant");
  assert.equal(details(PROMPTS, 9), "", "a step without lines below it");
});

test("the overview shows each step once, and its details are not rows", () => {
  const rows = outline(PROMPTS);
  assert.deepEqual(rows.map((r) => [r.line, r.label, r.text]), [[0, "1.", "Review PRD 256 DONE 2026-12-11."], [2, "2.", "Start PRD 257"], [9, "3.", "Ship"]]);
  assert.deepEqual(rows.map((r) => [Boolean(r.done), Boolean(r.here)]), [[true, false], [false, true], [false, false]]);
  assert.equal(rows[0].details, "Read the review record first.");
  const mixed = outline("# Now\nfree text\n\n- a\n  more");
  assert.deepEqual(mixed.map((r) => r.blank ? "" : r.text), ["Now", "free text", "", "a"], "lines outside a step stay rows");
});

test("new details go below their step, and no line of them becomes a step of the plan", () => {
  const body = "Do this:\n1. first\n2. second\n\n>>> import this\n# not a heading of the plan";
  const next = redetail(PROMPTS, 9, body);
  assert.equal(details(next, 9), body, "the text comes back as it was typed");
  assert.deepEqual(outline(next).map((r) => r.label), ["1.", "2.", "3."]);
  assert.equal(current(next), "2. Start PRD 257", "a >>> in the details moves no pointer");
  assert.ok(next.endsWith("3. Ship\n   Do this:\n   1. first\n   2. second\n\n   >>> import this\n   # not a heading of the plan"));
  assert.equal(redetail("- [ ] a\n- [ ] b", 0, "x"), "- [ ] a\n  x\n- [ ] b", "under the text of a bullet");
});

test("changed details keep the indent that the step used, and empty details remove the lines", () => {
  assert.equal(redetail("1. a\n      deep\n2. b", 0, "one\n  two\n\n\n"), "1. a\n      one\n        two\n2. b");
  assert.equal(redetail(PROMPTS, 2, "  \n"), PROMPTS.replace(/\n   Run[^]*warrant/, ""));
  assert.equal(redetail(PROMPTS, 3, "x"), PROMPTS, "only a step has details");
});

test("a step is copied as its text without the marks, then its details", () => {
  assert.equal(content(PROMPTS, 0), "Review PRD 256\n\nRead the review record first.");
  assert.equal(content(PROMPTS, 9), "Ship");
  assert.equal(content("- [x] a\n  b", 0), "a\n\nb");
});

test("a heading inside the details of a step does not start the count of the bullets again", () => {
  const labels = outline("- a\n  # Context\n  text\n- b\n- c").map((r) => r.label);
  assert.deepEqual(labels, ["1.", "2.", "3."]);
});

test("a tick on a step that holds the pointer in a sub-step moves the pointer to the next step", () => {
  const nested = "1. a\n   >>> - [ ] a1\n2. b";
  assert.deepEqual(outline(nested).map((r) => Boolean(r.here)), [true, false], "the step with the pointer inside is the current one");
  assert.equal(toggle(nested, 0, "2026-12-12"), "1. a DONE 2026-12-12.\n   - [ ] a1\n>>> 2. b");
});

// Agents wrote `2. >>> text` on 2026-12-12 and 2026-12-13 (gems feature/bim-source-links,
// agent-skills master), though the rule showed `>>> 2. Run it`. The person, 2026-12-13: that form
// cannot work, they must write `>>> 2. text`. It was read as the pointer for one day; it is text now.
test("a >>> behind the marker of a step is not the pointer: it stays in the text, where the person sees it", () => {
  const rows = parse("1. first DONE 2026-12-11.\n2. close 256\n3. >>> Implement 257");
  assert.deepEqual(rows.map((r) => [r.here, r.text]), [[false, "first DONE 2026-12-11."], [true, "close 256"], [false, ">>> Implement 257"]]);
  assert.equal(current("1. a\n2. >>> close 256"), "1. a", "the first open step is the current one");
  assert.equal(parse("- [ ] a\n- [ ] >>> b")[1].text, ">>> b");
  assert.deepEqual([parse("# >>> title")[0].text, parse("# >>> title")[0].here], [">>> title", false], "a heading is not a step");
});

test("a tick and a move of the pointer leave a >>> behind a marker alone: only its author takes it away", () => {
  assert.equal(toggle("1. >>> close 256\n2. Implement 257", 0, "2026-12-12"), "1. >>> close 256 DONE 2026-12-12.\n>>> 2. Implement 257");
  assert.equal(point("1. >>> a\n2. b", 1), "1. >>> a\n>>> 2. b");
  assert.equal(retitle("1. >>> a", 0, "a2"), "1. a2", "the person can type it away");
});

test("a plan in the right format has no problem to report", () => {
  for (const plan of [PLAN, BOXES, PROMPTS, "", "free text\n\n## Head", "1. parent\n   >>> 1. sub a\n   2. sub b", "1. a\n   >>> print(1)\n>>> 2. b"])
    assert.deepEqual(lint(plan), [], plan);
});

test("each break of the format is reported with its line and with what to write", () => {
  const only = (plan) => { const found = lint(plan); assert.equal(found.length, 1, `${plan}: ${found.join(" | ")}`); return found[0]; };
  assert.equal(only("1. a DONE.\n2. >>> close 256"), 'line 2: write ">>> 2. text", not "2. >>> text" (">>>" goes before the marker)');
  assert.match(only("- [ ] a\n  - [ ] >>> b"), /^line 2: write ">>> - \[ \] text", not "- \[ \] >>> text" .*keep the indent/);
  assert.match(only(">>> 1. a\n2. b\n>>> 3. c"), /^lines 1, 3: .*one line/);
  assert.match(only(">>> 1. a DONE 2026-12-11.\n2. b"), /^line 1: .*finished step/);
  assert.match(only("1. a DONE.\n   >>> - sub\n2. b"), /^line 2: .*finished step/, "a sub-step of a finished step is finished");
  assert.match(only(">>> ## Now\n1. a"), /^line 1: .*list line/);
  assert.match(only("[ ] a"), /^line 1: .*list marker/);
  for (const box of ["[]", "[-]", "[~]", "[✓]"]) assert.match(only(`- ${box} a`), /^line 1: .*"\[ \]" or "\[x\]"/, box);
  assert.deepEqual(lint("- [docs](https://example.com) read them\n- [x] a\n- [X] b\n- [ ] c"), [], "a link and the three boxes are sound");
});

// The person, 2026-12-13, about the plan of agent-skills (`3. >>> Verify the server ...`): "I saw
// verticals". Markdown drew the `>>>` in the text of the step as three quotes, one inside the other.
test("a >>> that is text is shown as written, never as the quotes of Markdown", () => {
  assert.equal(literal(">>> Verify the server"), "\\>\\>\\> Verify the server");
  assert.equal(literal("Verify > the server"), "Verify > the server");
  assert.equal(literal("> a quote"), "> a quote", "one > is a quote of the author");
  assert.equal(unpointed(">>> - [ ] a1\n- >>> a2\n1. [ ] >>> a3\n- > quote\ntext > more"), "- [ ] a1\n- \\>\\>\\> a2\n1. [ ] \\>\\>\\> a3\n- > quote\ntext > more");
  // Review 2026-12-13: a Python prompt in the details was still drawn as three quotes, and an
  // escape inside a code block would show its backslashes.
  assert.equal(unpointed("Try it:\n>>> print(1)\n  >>>> deep\n>> two"), "Try it:\n\\>\\>\\> print(1)\n  \\>\\>\\>\\> deep\n>> two");
  const fenced = "```\n>>> print(1)\n- >>> x\n>>> - [ ] a\n```";
  assert.equal(unpointed(fenced), fenced, "a code block is shown as written");
  assert.equal(unpointed(`~~~\n>>> a\n~~~\n>>> b`), "~~~\n>>> a\n~~~\n\\>\\>\\> b", "the lines after the block are text again");
  assert.equal(unpointed(">>>\n- item"), ">>>\n- item".replace(">>>", "\\>\\>\\>"), "a lone >>> line takes no line break with it");
});

test("one repair puts a >>> from behind the marker before it, and the plan is sound after it", () => {
  const wild = "## Resume\n\n1. [x] Continue the batch.\n2. [x] Seal 12 tasks.\n3. >>> Verify the server.\n   Keep the script.\n4. Run the comparison.";
  const fixed = repair(wild);
  assert.equal(fixed, wild.replace("3. >>> Verify", ">>> 3. Verify"));
  assert.deepEqual(lint(fixed), []);
  assert.equal(current(fixed), "3. Verify the server.");
  assert.equal(repair("- [ ] >>> a\n- [ ] b"), ">>> - [ ] a\n- [ ] b");
  assert.equal(repair("1. a\n   - [ ] >>>  a1\n2. b"), "1. a\n   >>> - [ ] a1\n2. b", "a sub-step keeps its indent");
  assert.equal(repair(">>> 1. a\n2. >>> b"), ">>> 1. a\n2. b", "a written pointer stays the only one");
  assert.equal(repair("1. >>> a DONE.\n2. >>> b\n3. >>> c"), "1. a DONE.\n>>> 2. b\n3. c", "the first open step that had one takes the pointer");
  assert.equal(repair("1. >>> a DONE."), "1. a DONE.", "a finished step takes no pointer");
  for (const sound of [PLAN, BOXES, PROMPTS, "", "1. a\n   >>> print(1)"]) assert.equal(repair(sound), sound);
});

// Review 2026-12-13: the sentence for a `>>>` behind a marker always said "write >>> before the
// marker". On a finished step, or beside a written pointer, an agent that obeyed made a new fault
// (a pointer on a finished step, two pointers), and each round used one of its two reminders.
test("the sentence for a >>> behind a marker asks for what the repair does, so an agent that obeys leaves a sound plan", () => {
  const away = /^line [12]: remove the ">>>" behind /;
  // The last two (review 2026-12-13): a box behind the `>>>`, and two `>>>` on one line.
  for (const plan of ["- [x] >>> a\n- [ ] b", "1. >>> a\n>>> 2. b", "1. >>> a DONE 2026-12-12.\n>>> 2. b", "- >>> [x] a\n- [ ] b", ">>> 1. a\n2. >>> >>> b"]) {
    assert.deepEqual(lint(plan).map((s) => away.test(s)), [true], plan);
    assert.deepEqual(lint(repair(plan)), [], plan);
  }
  const two = lint("1. >>> a\n2. >>> b");
  assert.match(two[0], /^line 1: write ">>> 1\. text"/);
  assert.match(two[1], /^line 2: remove the ">>>" behind "2\. "/);
  assert.equal(two.length, 2);
  assert.equal(repair("1. >>> a\n2. >>> b"), ">>> 1. a\n2. b");
  assert.equal(repair("- >>> [x] a\n- [ ] b"), "- [x] a\n- [ ] b");
  assert.equal(repair("- >>> [ ] a\n- [ ] b"), ">>> - [ ] a\n- [ ] b");
  assert.equal(repair(">>> 1. a\n2. >>> >>> b"), ">>> 1. a\n2. b");
});

// Review 2026-12-13: the panel wrote `>>> 2. >>> b` when the person pointed at a step with a `>>>`
// behind its marker, and lint was silent about that line.
test("a line never keeps a >>> behind its marker when it takes the pointer, and such a line is reported", () => {
  assert.equal(point("1. a\n2. >>> b", 1), "1. a\n>>> 2. b");
  assert.equal(toggle(">>> 1. a\n2. >>> b", 0, "2026-12-12"), "1. a DONE 2026-12-12.\n>>> 2. b");
  assert.equal(toggle("1. >>> x DONE.\n>>> 2. b", 0, "2026-12-12"), ">>> 1. x\n2. b");
  assert.deepEqual(lint("1. a\n>>> 2. >>> b").map((s) => /^line 2: remove the ">>>" behind "2\. "/.test(s)), [true]);
  assert.equal(repair("1. a\n>>> 2. >>> b"), "1. a\n>>> 2. b");
});

// Review 2026-12-13: `- [x]Run` and `- [x ] a` were read as open steps, and nobody was told.
test("a box that is almost right is reported, and a link or a reference in brackets is not", () => {
  for (const line of ["- [x]Run 00257", "- [x ] a", "- [  ] a", "1. [ x] a", ">>> - [X]a"]) assert.match(lint(line).join(" | "), /^line 1: the box must be "\[ \]" or "\[x\]"[^|]*$/, line);
  for (const line of ["- [x](https://example.com) a", "- [1] Smith 2020", "- [o] a", "- [x]", "- [ ]", "1. [x] a"]) assert.deepEqual(lint(line), [], line);
});

test("the words for an agent are one line, so a terminal cannot send them in parts", () => {
  const plan = { file: "/r/plans/next-master.md" }, found = lint("1. >>> a\n>>> 2. b DONE.");
  for (const words of [nudge(plan), nudge(plan, found, false), nudge(plan, found, true)]) {
    assert.ok(!words.includes("\n"));
    assert.ok(words.includes(plan.file));
    assert.ok(words.includes("AGENTS.md"));
  }
  assert.ok(nudge(plan).includes("older than HEAD"));
  assert.ok(!nudge(plan, found, false).includes("older than HEAD"), "a plan that only breaks the format is not called old");
  for (const problem of found) assert.ok(nudge(plan, found, true).includes(problem));
  assert.ok(nudge(plan, found, true).includes("older than HEAD"));
  // Review 2026-12-13: a tab or a carriage return of the plan line went into the sentence.
  assert.ok(!/[\t\r\n]/.test(lint("2.\t>>> x\r").join("")), "a sentence carries no tab and no line end of the plan");
  assert.ok(!/[\t\r\n]/.test(nudge(plan, ["a\tb\r\nc"], false)));
  // Review 2026-12-13: a plan outside git got "Then commit it."
  assert.ok(nudge(plan, found, false).includes("commit"));
  assert.ok(!nudge({ ...plan, git: false }, found, false).includes("commit"), "a plan outside git is not committed");
  // The person, 2026-12-25: each revision of a plan revises its waits. An old plan is revised;
  // a plan that only breaks the format, or only lacks a commit, is not.
  for (const words of [nudge(plan), nudge(plan, found, true)]) assert.ok(words.includes('"node ~/.config/herdr-app/bin/plan.mjs waits"'), words);
  for (const words of [nudge(plan, found, false), nudge(plan, [], false, true)]) assert.ok(!words.includes("plan.mjs waits"), words);
});

test("a plan revision accounts for every Runway item even if no step names it", () => {
  const plan = { file: "/r/plans/next-master.md" }, faults = lint("1. >>> a");
  for (const prompt of [nudge(plan), nudge(plan, faults, true)]) {
    assert.match(prompt, /check the PRDs that the plan names against prds\//);
    assert.match(prompt, /every Runway item/);
    assert.match(prompt, /open step/);
    assert.match(prompt, /scope/i);
    assert.match(prompt, /reason/);
  }
  for (const prompt of [nudge(plan, faults, false), nudge(plan, [], false, true)]) {
    assert.doesNotMatch(prompt, /Runway/);
  }
});

test("a plan with edits that no commit holds asks for a commit only", () => {
  const plan = { file: "/r/plans/next-master.md" }, found = lint("1. >>> a\n>>> 2. b DONE.");
  const words = nudge(plan, [], false, true);
  assert.ok(words.includes("no commit holds") && !words.includes("older than HEAD") && !words.includes("\n"));
  // A fault or an old plan keeps its own message: its words already end with "commit it".
  assert.ok(!nudge(plan, found, false, true).includes("no commit holds"));
  assert.ok(nudge(plan, [], true, true).includes("older than HEAD"));
});

// docs/worktree-plan.md is what agents read. Its examples run through the parser, so the two cannot drift.
test("the format reference for agents agrees with the parser", () => {
  const doc = readFileSync(new URL("../../docs/worktree-plan.md", import.meta.url), "utf8");
  const block = (name) => new RegExp("```" + name + "\\n([^]*?)\\n```").exec(doc)[1].split("\n");
  assert.deepEqual(lint(block("good").join("\n")), []);
  assert.equal(current(block("good").join("\n")), "2. Run 00257");
  for (const line of block("bad")) assert.equal(lint(line).length, 1, line);
  for (const line of block("done")) assert.equal(parse(line)[0].done, true, line);
  for (const line of block("open")) assert.equal(parse(line)[0].done, false, line);
  assert.deepEqual(lint(block("wait").join("\n")), []);
  assert.deepEqual(waits(block("wait").join("\n")).map((w) => [w.label, w.who, w.hand]), [["3.", "the review of 00257", false], ["4.", "the user", true]]);
});

test("a move of the pointer leaves text that starts with >>> in the details of a step", () => {
  assert.equal(point("1. a\n   >>> print(1)\n2. b", 2), "1. a\n   >>> print(1)\n>>> 2. b");
});

test("details are shown without the pointer of a sub-step, because Markdown draws >>> as quotes", () => {
  assert.equal(unpointed(">>> - [ ] a1\n  >>> 1. a2\ntext > more"), "- [ ] a1\n  1. a2\ntext > more");
});

test("the word DONE inside a sentence finishes nothing; DONE with a date or at the end of the line does", () => {
  const done = (line) => parse(line)[0].done;
  assert.equal(done("2. Mark the PRD DONE in the tracker"), false);
  assert.deepEqual(["1. a DONE 2026-12-01 (two findings)", "1. a DONE.", "1. a DONE"].map(done), [true, true, true]);
  assert.equal(toggle("1. a DONE 2026-12-01 (two findings)", 0, "2026-12-12"), "1. a");
});

test("a plan with two >>> lines gets one >>> on the next step, never two", () => {
  assert.equal(toggle(">>> 1. a\n>>> 2. b", 0, "2026-12-12"), "1. a DONE 2026-12-12.\n>>> 2. b");
});

test("a tick on another step leaves the current step where it is", () => {
  assert.equal(toggle(">>> 1. a\n2. b", 1, "2026-12-12"), ">>> 1. a\n2. b DONE 2026-12-12.");
});

test("a tick skips steps that are done already", () => {
  assert.equal(toggle(">>> 1. a\n2. b DONE 2026-12-01.\n3. c", 0, "2026-12-12"), "1. a DONE 2026-12-12.\n2. b DONE 2026-12-01.\n>>> 3. c");
});

test("a tick on a sub-step stays inside its parent step", () => {
  const text = "1. parent\n   >>> 1. sub a\n   2. sub b\n2. next parent";
  assert.equal(toggle(text, 1, "2026-12-12"), "1. parent\n   1. sub a DONE 2026-12-12.\n   >>> 2. sub b\n2. next parent");
  const last = "1. parent\n   >>> 2. sub b\n2. next parent";
  const after = toggle(last, 1, "2026-12-12");
  assert.equal(after, "1. parent\n   2. sub b DONE 2026-12-12.\n2. next parent");
  assert.equal(current(after), "1. parent", "the parent is open still, so it is the current step");
});

test("only a step can be ticked or pointed at", () => {
  assert.equal(toggle("# head\ntext", 0, "2026-12-12"), "# head\ntext");
  assert.equal(point("# head\ntext", 1), "# head\ntext");
});

test("the pointer moves to the chosen step and leaves every other line", () => {
  assert.equal(point(PLAN, 4).split("\n").filter((l) => l.includes(">>>")).join(), ">>> 4. Repeat until the backlog stays empty");
  assert.equal(point("- [ ] a\n  - [ ] b", 1), "- [ ] a\n  >>> - [ ] b");
});

test("a new text for a step keeps its indent, pointer, marker and box", () => {
  assert.equal(retitle("  >>> - [ ] old\n- [x] b", 0, " new\ntext "), "  >>> - [ ] new text\n- [x] b");
  assert.equal(retitle("## Old", 0, "New"), "## New");
  assert.equal(retitle("1. keep", 0, "  "), "1. keep", "an empty text changes nothing");
});

test("a new step goes after the last step of the outer list and is written like it", () => {
  assert.equal(add(BOXES, "run 00154"), `${BOXES}\n- [ ] run 00154`);
  assert.equal(add("1. a\n   - detail\n\nNotes below.", "b"), "1. a\n   - detail\n2. b\n\nNotes below.");
  assert.equal(add("", "first"), "- [ ] first\n");
  assert.equal(add("free text\n", "first"), "free text\n- [ ] first\n");
});

test("an inserted step takes the number of its place, and the later numbers move up", () => {
  const plan = "1. Build\n   See step 2\n>>> 2. Open the PR\n   Link step 1\n3. Merge\n";
  const once = add(plan, "Run\n tests", 2);
  assert.equal(once, "1. Build\n   See step 2\n2. Run tests\n>>> 3. Open the PR\n   Link step 1\n4. Merge\n");
  assert.equal(current(once), "3. Open the PR");
  assert.equal(add(plan, "   ", 2), plan);
  assert.equal(current(add("1. Open the PR", "Review", 0)), "1. Review");
});

test("a step inserted into a list of bullets is a bullet, so the labels read in order", () => {
  const plan = "- [x] a\n3a. [x] b\n- [x] c\n4b. [x] d\n>>> 4a. [ ] e\n- [ ] f\n";
  const next = add(plan, "new", 5);
  assert.equal(next, "- [x] a\n- [x] b\n- [x] c\n- [x] d\n>>> - [ ] e\n- [ ] new\n- [ ] f\n");
  assert.deepEqual(parse(next).filter((r) => r.step).map((r) => r.label), ["1.", "2.", "3.", "4.", "5.", "6.", "7."]);
});

test("labels are put in order per list: sub-steps and the list below a heading count on their own", () => {
  const plan = "1. a\n   5. x\n   5a. y\n2. b\n\n## Later\n\n8. c\n8a. d";
  assert.equal(tidy(plan), "1. a\n   5. x\n   6. y\n2. b\n\n## Later\n\n8. c\n9. d");
});

test("suffixed steps follow the same pointer and box rules as numbered steps", () => {
  assert.equal(repair("7a. >>> Review"), ">>> 7a. Review");
  assert.equal(unpointed(">>> 7a. Review"), "7a. Review");
  assert.equal(lint("7a. [x]Review").length, 1);
});

test("a removed step takes the lines below it", () => {
  assert.equal(remove("1. a\n   - detail\n2. b", 0), "2. b");
  assert.equal(remove("1. a\n\n2. b", 1), "1. a\n\n2. b", "a blank line is not a step");
});

test("a moved step takes the lines below it, and written numbers stay in order", () => {
  const text = "1. a\n   - detail\n>>> 2. b\n3. c";
  assert.equal(shift(text, 2, -1), ">>> 1. b\n2. a\n   - detail\n3. c");
  assert.equal(shift(text, 0, 1), ">>> 1. b\n2. a\n   - detail\n3. c");
  assert.equal(shift(text, 0, -1), text, "the first step cannot move up");
  assert.equal(shift(text, 3, 1), text, "the last step cannot move down");
  assert.equal(shift("- a\n  - a1\n  - a2\n- b", 2, 1), "- a\n  - a1\n  - a2\n- b", "a sub-step stays inside its step");
  assert.equal(shift("- a\n  - a1\n  - a2\n- b", 2, -1), "- a\n  - a2\n  - a1\n- b");
});

// A scratch repo. Its own config only: no signing, no hooks of the person.
const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null" };
function repo() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "plan-test-")));
  const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd: root, env, encoding: "utf8" });
  git("init", "-q", "-b", "master");
  writeFileSync(join(root, "code.txt"), "1\n");
  git("add", "code.txt");
  git("commit", "-q", "-m", "one");
  return { root, git };
}

test("the plan of a folder is the file of its checkout and branch", async () => {
  const { root, git } = repo();
  mkdirSync(join(root, "src"));
  git("checkout", "-q", "-b", "feature/x");
  assert.deepEqual(await locate(join(root, "src")), { root, branch: "feature/x", git: true, on: null, file: `${root}/${PM}/plans/next-feature-x.md` });
});

test("outside git the plan belongs to the nearest folder with the project-management tree", async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "plan-test-")));
  mkdirSync(join(root, PM, "prds"), { recursive: true });
  mkdirSync(join(root, "mods/x"), { recursive: true });
  assert.deepEqual(await locate(join(root, "mods/x")), { root, branch: null, git: false, on: null, file: `${root}/${PM}/plans/next.md` });
  assert.equal((await state({ root, file: `${root}/${PM}/plans/next.md`, on: null })).stale, false);
  assert.equal(await locate(null), null);
});

test("a plan is stale when commits came after its last change, and not while it has an open edit", async () => {
  const { root, git } = repo();
  const plan = await locate(root);
  mkdirSync(join(root, PM, "plans"), { recursive: true });
  writeFileSync(plan.file, ">>> 1. a\n");
  let s = await state(plan);
  assert.equal(s.stale, false, "a plan that was never committed is new, not stale");

  git("add", "-A");
  git("commit", "-q", "-m", "plan");
  s = await state(plan);
  assert.deepEqual([s.behind, s.dirty, s.stale], [0, false, false]);

  writeFileSync(join(root, "code.txt"), "2\n");
  git("commit", "-q", "-am", "work");
  s = await state(plan);
  assert.deepEqual([s.behind, s.dirty, s.stale], [1, false, true]);
  assert.equal(s.head, git("rev-parse", "HEAD").trim());

  writeFileSync(plan.file, "1. a DONE 2026-12-12.\n");
  s = await state(plan);
  assert.deepEqual([s.behind, s.dirty, s.stale], [1, true, false]);
});

test("the pager's copy of plan.js is the same file", () => {
  const here = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
  assert.equal(here("../pager/plan.js"), here("./plan.js"));
});

// The tests below come from the review of 2026-12-13 (Codex): each one failed on the code before it.

test("a line inside a code fence is code: it is no pointer and no step, a tick and a move of the pointer leave it, and it breaks no format rule", () => {
  const plan = "1. A\n   ```python\n   >>> - 1\n   - [-] x\n   ```\n2. B";
  assert.equal(current(plan), "1. A");
  assert.equal(point(plan, 5), "1. A\n   ```python\n   >>> - 1\n   - [-] x\n   ```\n>>> 2. B");
  assert.equal(toggle(plan, 0, "2026-12-13"), "1. A DONE 2026-12-13.\n   ```python\n   >>> - 1\n   - [-] x\n   ```\n>>> 2. B");
  assert.equal(unpointed(outline(plan)[0].details), "```python\n>>> - 1\n- [-] x\n```");
  assert.deepEqual(lint("1. A\n   ~~~\n   2. >>> x\n   - [-] y\n   [ ] z\n   ~~~\n2. B"), []);
  assert.equal(repair("1. A\n   ```\n   2. >>> x\n   ```\n2. >>> B"), "1. A\n   ```\n   2. >>> x\n   ```\n>>> 2. B");
  // Outside a fence the same lines are judged as before.
  assert.equal(lint("1. A\n   - [-] y").length, 1);
});

// Markdown counts a tab as an indent to the next multiple of four columns.
test("a child that is indented with a tab belongs to its parent: copy, move and delete take it along", () => {
  const plan = "  - Parent\n\t- Child\n  - Next";
  assert.deepEqual(outline(plan).map((r) => r.text), ["Parent", "Next"]);
  assert.deepEqual([content(plan, 0), details(plan, 0), remove(plan, 0)], ["Parent\n\n- Child", "- Child", "  - Next"]);
  assert.equal(shift(plan, 2, -1), "  - Next\n  - Parent\n\t- Child");
});

test("new details keep the blanks at the end of a line: two of them are a line break in Markdown", () => {
  assert.equal(redetail("- [ ] A\n  first  \n  second\n- [ ] B", 0, "first  \nthird"), "- [ ] A\n  first  \n  third\n- [ ] B");
});

test("a new text for a step never changes its state: a box typed at its start stays text, and the blanks inside the text stay", () => {
  const boxed = retitle("1. A\n2. B", 1, "[x] B");
  assert.equal(boxed, "1. A\n2. \\[x] B");
  assert.deepEqual(parse(boxed).map((r) => Boolean(r.done)), [false, false]);
  // A step that has a box keeps it, and the typed box is its text.
  assert.equal(retitle("- [ ] a", 0, "[x] b"), "- [ ] [x] b");
  assert.equal(retitle("1. a", 0, "Run `printf 'a  b'`"), "1. Run `printf 'a  b'`");
  assert.equal(retitle("1. a", 0, "two\n  lines"), "1. two lines");
});

// The second review of 2026-12-13 (Codex, of the fixes above).

test("a line is followed into a newer text only when its step is as it was, and never to an equal step that cannot be told apart", () => {
  assert.equal(follow("- a\n- b", 1, "- new\n- a\n- b"), 2, "lines came above it");
  assert.equal(follow("1. a\n2. b", 1, "1. a DONE 2026-12-13.\n>>> 2. b"), 1, "the pointer came to it: the step is as it was");
  assert.equal(follow("- Run\n  old\n- Run\n  old", 2, "- Run\n  old"), -1, "one of two equal steps is left: which one?");
  assert.equal(follow("- Run\n  old\n- Run\n  old", 2, "- x\n- Run\n  old\n- Run\n  old"), 3, "both are left: the same place among them");
  assert.equal(follow("- A\n  detail", 0, "- A\n    detail"), -1, "its details were indented again");
  assert.equal(follow("- A\n  detail", 0, "- A\n  detail\n  more"), -1, "a detail line came");
  assert.equal(follow("- A", 0, "```\n- A\n```"), -1, "the line is code now");
  assert.equal(follow("# H\n\n- a", 0, "- a\n\n# H"), 2, "a line that is no step");
  assert.equal(follow("- a", 0, ""), -1);
});

test("a code fence ends at a line of its marks alone, and a fence in the details of a step ends with the details", () => {
  // The second line has text behind its marks: it ends nothing, so `- code` is code.
  assert.deepEqual(outline("1. A\n   ````\n   ````example\n   - code\n   ````\n2. B").map((r) => r.text), ["A", "B"]);
  assert.deepEqual(parse("1. A\n   ````\n   ````example\n   - code\n   ````\n2. B").map((r) => Boolean(r.step)), [true, false, false, false, false, true]);
  // A fence that was not closed: step 2 is a step.
  assert.deepEqual(outline("1. A\n   ```\n   code\n2. B").map((r) => r.text), ["A", "B"]);
  assert.equal(current("1. A DONE 2026-12-13.\n   ```\n   code\n2. B"), "2. B");
});

test("details lose the indent of their step in columns: a tab after it keeps its width", () => {
  assert.equal(details("- A\n  plain\n  \tdeep\n- B", 0), "plain\n  deep");
});

test("the preview of details reads a pointer inside one line only: a >>> near a marker on another line is shown as written", () => {
  const loneDash = outline("1. A\n   -\n\n   >>> print(1)\n2. B")[0].details, lonePrompt = outline("1. A\n   >>>\n   - item\n2. B")[0].details;
  assert.deepEqual([loneDash, lonePrompt], ["-\n\n>>> print(1)", ">>>\n- item"]);
  // Before: the `>>> ` of the prompt went (the marker of the line above it counted), and the lone `>>>` took `- item` up to its line.
  assert.deepEqual([unpointed(loneDash), unpointed(lonePrompt)], ["-\n\n\\>\\>\\> print(1)", "\\>\\>\\>\n- item"]);
  assert.equal(unpointed("- item\n\n>>> print(1)\n>>> - sub"), "- item\n\n\\>\\>\\> print(1)\n- sub");
  // A fence ends at a line of the same marks only: the `~~~` here is code, and so is the prompt after it.
  assert.equal(unpointed("```\n~~~\n>>> a\n```\n>>> b"), "```\n~~~\n>>> a\n```\n\\>\\>\\> b");
});

// The person, 2026-12-25: a step that waits must say what it waits for, and hold a command that
// tells if the wait still holds. Before, "(waiting for the user)" was words, and nobody could check it.
const WAITING = `1. Build DONE 2026-12-24.
>>> 2. Start the server (waiting for the user)
   Wait check: \`curl -sf http://127.0.0.1:8002/health\`
   Why: the run needs it.
3. Rerun the eval (waiting for the server of step 2)
   Why: no pair is replayed.
   Wait check: test -f run/server-start.txt
4. Decide the name (Waiting for  the user )
   Wait check: false
5. Write the report
6. Ask again (waiting for the user) DONE 2026-12-24.`;

test("a step waits when its line ends with (waiting for ...), and the Wait check line of its details holds its command", () => {
  assert.deepEqual(waits(WAITING), [
    { line: 1, label: "2.", who: "the user", check: "curl -sf http://127.0.0.1:8002/health", at: 2, hand: false, ask: null, unfit: null, title: "Start the server" },
    { line: 4, label: "3.", who: "the server of step 2", check: "test -f run/server-start.txt", at: 6, hand: false, ask: null, unfit: null, title: "Rerun the eval" },
    { line: 7, label: "4.", who: "the user", check: "false", at: 8, hand: true, ask: null, unfit: null, title: "Decide the name" },
  ], "a step without the words does not wait");
  // A finished step waits for nothing: its wait ended with it.
  assert.deepEqual(waits("- [x] a (waiting for b)\n  Wait check: `x`"), []);
  assert.deepEqual(lint(WAITING), []);
  assert.deepEqual(outline(WAITING).filter((r) => r.step).map((r) => r.wait?.who ?? null), [null, "the user", "the server of step 2", "the user", null, null]);
  assert.equal(current(WAITING), "2. Start the server (waiting for the user)", "the pager and the phone show the wait with the step");
  // The words of the wait are at the end of the line only, and the check is a line of the details.
  assert.deepEqual(waits("1. Wait (waiting for A) then go\n2. Go (waiting for B (the second one))\n   Wait check: `test -f b`"),
    [{ line: 1, label: "2.", who: "B (the second one)", check: "test -f b", at: 2, hand: false, ask: null, unfit: null, title: "Go" }]);
  // The check of a sub-step is its own, and a check in a code fence is text.
  const nested = "1. Outer (waiting for X)\n   - [ ] inner (waiting for Y)\n     Wait check: `test -f y`\n   ```\n   Wait check: no\n   ```\n   Wait check: `test -f x`";
  assert.deepEqual(waits(nested).map((w) => [w.who, w.check]), [["X", "test -f x"], ["Y", "test -f y"]]);
  assert.deepEqual(lint(nested), []);
  // A check below a sub-step is the sub-step's: the outer step has none then, and the sub-step does not wait.
  assert.deepEqual(lint("1. Outer (waiting for X)\n   - [ ] inner\n     Wait check: `x`").map((f) => f.slice(0, 7)), ["line 1:", "line 3:"]);
  // A heading is no place for a check, and reads as a heading.
  assert.deepEqual(lint("# Wait check: x"), []);
});

// Review 2026-12-25: the wait was the first "(waiting for" up to the last ")" of the line. A
// second parenthesis behind it went into the name, and End wait deleted the words between them.
test("the wait of a line is the parenthesis that closes it: words before it stay, and End wait deletes none of them", () => {
  const one = (line) => waits(`${line}\n   Wait check: false`).map((w) => [w.who, w.title]);
  assert.deepEqual(one("1. Go (waiting for B (the second one))"), [["B (the second one)", "Go"]]);
  assert.deepEqual(one("1. Ship (v2) (waiting for the user)"), [["the user", "Ship (v2)"]]);
  assert.deepEqual(one("1. Ask (waiting for the user) to confirm (see PRD 12)"), [], "the last parenthesis is not a wait");
  assert.deepEqual(one("- Skip each step that says `(waiting for ...)` (rule 8)"), [], "a quote in a code span, then a parenthesis");
  assert.deepEqual(one("1. Go (WAITING FOR\tthe  user )"), [["the user", "Go"]]);
  for (const line of ["1. Go (waiting for )", "1. Go (waiting forever)", "1. Go waiting for x)", "1. Go (waiting for x"]) assert.deepEqual(one(line), [], line);
  const tail = "3. Ask (waiting for the user) to confirm (see PRD 12)\n   Wait check: false";
  assert.equal(endWait(tail, 0), "3. Ask (waiting for the user) to confirm (see PRD 12)", "only the check line goes: the line has no wait");
  // The words stand twice after a repair by hand: the fault names both places, and the name stays clean.
  const twice = "1. Decide (waiting for the user). (waiting for the user)\n   Wait check: false";
  assert.deepEqual(one("1. Decide (waiting for the user). (waiting for the user)"), [["the user", "Decide (waiting for the user)."]]);
  assert.equal(lint(twice).length, 1);
  assert.match(lint(twice)[0], /^line 1: the line says "\(waiting for" before its end too: keep one/);
  // A code span is a quote, whatever the length of its marks. Marks with no partner are text.
  for (const line of ["- Skip each step that says ``(waiting for ...)`` until then.", "- Say `(waiting for x)` and ```(waiting for `y`)``` here"]) assert.deepEqual(lint(line), [], line);
  for (const line of ["- Say `(waiting for x) here", "- Say ``(waiting for x)` here"]) assert.equal(lint(line).length, 1, line);
});

// Review 2026-12-25: a plan comes from agents and cloned repos, and the panel reads it at each
// draw. Two readers took a time that grows with the square and the cube of a line's length.
test("a very long line is read in a time that grows with its length", () => {
  const long = 200000;
  // Each text has its own limit: a slow reader does not hide behind the fast ones. The slowest
  // text takes 0.6 s here while the other test files run, and each slow reader took 11 s or more.
  const quick = (text, read) => {
    const began = Date.now();
    read(text);
    assert.ok(Date.now() - began < 3000, `${Date.now() - began} ms for a text that starts with ${JSON.stringify(text.slice(0, 30))}`);
  };
  const lines = [`- a${" ".repeat(long)}b`, `- a (waiting for${" ".repeat(long)}b)`, `- a ${"(".repeat(long)}`, `- a ${")".repeat(long)}`,
    `- a (waiting for b)\n  Wait check: ${"`".repeat(long)}x`, `- a (waiting for b)\n  Wait check: ${"`".repeat(long)}`, `- say ${"`x".repeat(long / 2)} (waiting for`,
    // Review 2026-12-25, second pass: three readers from before the waits. The marks of a fence
    // before a carriage return, a run of ">>>" behind a marker, and a plan of such lines.
    `${"`".repeat(long)}\r`, `- ${">>>".repeat(long)}`, Array(long / 2).fill("1. >>> x").join("\n"),
    // Third pass: three more. A run of ">>>" with another blank than a space or a tab behind each,
    // a long indent below many blank lines, and many lines of details below the first open step.
    `- ${">>>\r".repeat(long)}`, `1. a\n${"\n".repeat(long / 2)}${" ".repeat(long / 2)}x`, `1. a\n${"   x\n".repeat(long / 2)}`];
  // What the panel reads at each draw.
  for (const text of lines) quick(text, () => { lint(text); waits(text); outline(text); repair(text); });
  // lint looks each line up in the lines that hold a ">>>" behind the marker: a search of that
  // list for each line took a time that grows with the square of their count.
  quick(Array(long * 2).fill("1. >>> x").join("\n"), lint);
  // The same for a step as text to paste, and for a step that is opened again: the DONE stamp was
  // looked for from each blank of a long run of blanks.
  for (const text of [`- a${" ".repeat(long)}b`, `- [x] a${" ".repeat(long)}b`, `- a${" ".repeat(long)}DONE${" ".repeat(long)}b`]) quick(text, () => { content(text, 0); toggle(text, 0, "2026-12-25"); });
  // The stamp goes with the blanks before it, and a line without a stamp keeps the blanks at its end.
  assert.equal(toggle("- [x] a   DONE 2026-12-01 (two findings)", 0, "2026-12-25"), "- [ ] a");
  assert.equal(toggle("- [x] a DONE!  ", 0, "2026-12-25"), "- [ ] a");
  assert.equal(toggle("- [x] mark it DONE in the tracker  ", 0, "2026-12-25"), "- [ ] mark it DONE in the tracker  ");
  assert.equal(content("1. a DONE 2026-12-01 and DONE 2026-12-02", 0), "a");
  // A run of ">>>" goes as each ">>>" went, one by one: also behind a box, and four ">" keep one.
  assert.deepEqual(["- >>>>>> a", "- >>> [x] >>> a", "2. >>>   >>>\t>>> text", "- >>>> a", ">>> 2. >>> text"].map(repair), [">>> - a", "- [x] a", ">>> 2. text", ">>> - > a", ">>> 2. text"]);
  // Only a space or a tab goes with its ">>>": a carriage return between the marks stays where it is.
  assert.deepEqual(["- >>>\r>>> a", "- >>>\r[ ] >>>\ra", ">>> 2. >>>\ra"].map(repair), [">>> - \ra", ">>> - \r[ ] \ra", ">>> 2. \ra"]);
  // A fence line of a file with CRLF line ends is a fence: its carriage return is no text behind the marks.
  assert.deepEqual(parse("1. a\n```\r\n- [ ] b\r\n```\r\n2. c").map((r) => Boolean(r.code)), [false, true, true, true, false]);
});

test("a check that a person cannot read before the click never runs: it is too long, or it holds a character that is not printable ASCII", async () => {
  const sign = (code) => String.fromCodePoint(code);
  assert.equal(CHECK_MAX, 300);
  assert.equal(unfit(`test -f ${"a".repeat(CHECK_MAX - 8)}`), null);
  assert.equal(unfit(`test -f ${"a".repeat(CHECK_MAX - 7)}`), "is longer than 300 characters");
  // Each character of ASCII that prints is good, from the blank to the tilde.
  assert.equal(unfit(Array.from({ length: 95 }, (_, i) => sign(32 + i)).join("")), null);
  const odd = "holds a character that is not printable ASCII";
  // A tab, a carriage return, DEL, a soft hyphen, a zero-width space, a turn of the writing
  // direction, a byte order mark, a tag character.
  for (const code of [9, 13, 0x7f, 0xad, 0x200b, 0x202e, 0x2066, 0xfeff, 0xe0041]) assert.equal(unfit(`test -f a${sign(code)}b`), odd, code.toString(16));
  // Review 2026-12-25, second pass: a blank that is not the plain one. The eyes read a comment
  // behind "#", and sh reads one word, so the command behind the ";" would run.
  assert.equal(unfit(`test -f ok${sign(0xa0)}#${sign(0xa0)}note; touch ran.txt`), odd);
  for (const code of [0xa0, 0x34f, 0x1680, 0x2000, 0x2003, 0x200a, 0x202f, 0x205f, 0x3000]) assert.equal(unfit(`test -f a${sign(code)}b`), odd, code.toString(16));
  // A list of the hidden characters is never complete (U+1D173 is one more), and a letter of
  // another script can look like a Latin one (U+0456 looks like "i"). So each character that is
  // not printable ASCII is refused, and shown as its code.
  const look = `curl https://g${sign(0x456)}thub.com/x`;
  assert.deepEqual([unfit(look), visible(look)], [odd, "curl https://g<U+0456>thub.com/x"]);
  assert.equal(unfit(`test -f caf${sign(0xe9)}.txt`), odd, "a script that the check calls can name such a file");
  assert.equal(visible(`a${sign(0xa0)}b${sign(0x1d173)}c${String.fromCharCode(0xd834)}`), "a<U+00A0>b<U+1D173>c<U+D834>", "one code for a character above U+FFFF, and one for half of one");
  // Other words keep their letters: only a control character or a hidden character shows as its code.
  assert.equal(unhidden(`Tom${sign(0xe1)}${sign(0x161)}${sign(0x1b)}[2J${sign(0x200b)}`), `Tom${sign(0xe1)}${sign(0x161)}<U+001B>[2J<U+200B>`);
  // Each control character is one of them: U+0000 to U+001F, DEL, and U+0080 to U+009F (U+009B
  // starts an escape sequence in a terminal that reads these).
  for (let code = 0; code <= 0x9f; code++) {
    if (code < 0x20 || code >= 0x7f) assert.equal(unhidden(`a${sign(code)}b`), `a<U+${code.toString(16).toUpperCase().padStart(4, "0")}>b`, code.toString(16));
  }
  const plan = `1. a (waiting for b)\n   Wait check: \`test -f a${sign(0x202e)}b\`\n2. c (waiting for d)\n   Wait check: \`${"x".repeat(301)}\``;
  assert.deepEqual(waits(plan).map((w) => w.unfit), [odd, "is longer than 300 characters"]);
  const faults = lint(plan);
  assert.equal(faults.length, 2);
  assert.match(faults[0], /^line 2: the wait check holds a character that is not printable ASCII: write one short command in printable ASCII characters/);
  assert.match(faults[1], /^line 4: the wait check is longer than 300 characters: write one short command/);
  const root = realpathSync(mkdtempSync(join(tmpdir(), "plan-unfit-")));
  assert.deepEqual(await probe({ root }, `touch ran.txt; : ${"x".repeat(300)}`, { direct: true }), { over: false, text: "still waiting (not run: the check is longer than 300 characters)" });
  for (const code of [0x200b, 0xe9]) {
    assert.deepEqual(await probe({ root }, `touch ran.txt # ${sign(code)}`, { direct: true }), { over: false, text: `still waiting (not run: the check ${odd})` });
  }
  assert.throws(() => readFileSync(join(root, "ran.txt")), /ENOENT/);
});

test("the command of a wait check is read out of its code span, and a command with backticks stays whole", () => {
  const check = (written) => waits(`1. a (waiting for b)\n   Wait check: ${written}`)[0].check;
  assert.deepEqual(["`test -f a_b`", "test -f a_b", "``echo `date` ``", "`a` && `b`", "  `x`  ", "/usr/bin/false", "``a`b``", "`a``b`", "``x`", "`x"].map(check),
    ["test -f a_b", "test -f a_b", "echo `date`", "`a` && `b`", "x", "/usr/bin/false", "a`b", "a``b", "``x`", "`x"]);
  assert.equal(waits("1. a (waiting for b)\n   Wait check: /usr/bin/false")[0].hand, true);
  assert.equal(waits("1. a (waiting for b)\n   Wait check: `false || true`")[0].hand, false);
  // An empty code span holds no command; marks with no partner are a command as written.
  for (const empty of ["``", "` `", "````"]) assert.equal(check(empty), null, empty);
  assert.equal(check("```"), "```");
  // Review 2026-12-25: marks that do not pair are a command as written. The reader before took a
  // shorter pair out of them.
  for (const odd of ["`````", "```x`", "`x```"]) assert.equal(check(odd), odd, odd);
});

// The person, 2026-12-27: a manual check is a check too. In place of a command it holds instructions.
test("a check that a person makes holds instructions: any letters and any length, written as text, and never judged as a command", () => {
  const one = (written) => waits(`1. a (waiting for the user)\n   Wait check: ${written}`).map((w) => [w.hand, w.ask, w.unfit])[0];
  const long = `Zavolej Jiřímu; ${"x".repeat(CHECK_MAX)}`;
  assert.deepEqual(one("ask: Attach a file; the token must not show."), [true, "Attach a file; the token must not show.", null]);
  assert.deepEqual(["`ask: Look.`", "Ask:Look.", `ask: ${long}`].map(one), [[true, "Look.", null], [true, "Look.", null], [true, long, null]]);
  assert.deepEqual(["false", "ask me", "test -f ask:"].map(one), [[true, null, null], [false, null, null], [false, null, null]], "the older form has no instructions, and a command stays a command");
  assert.deepEqual(lint(`1. a (waiting for the user)\n   Wait check: ask: ${long}`), []);
  assert.match(lint("1. a (waiting for the user)\n   Wait check: ask:").join(), /^line 2: "Wait check: ask:" needs instructions/);
  const made = setWait("1. a\n   Why: y", 0, "the user", "ask: Run `x`,\n  then look.");
  assert.equal(made, "1. a (waiting for the user)\n   Wait check: ask: Run `x`, then look.\n   Why: y");
  assert.equal(endWait(made, 0), "1. a\n   Why: y");
});

test("a wait without a check, a check without a wait and a wait that is not at the end of the line are each reported with what to write", () => {
  const one = (text) => { const found = lint(text); assert.equal(found.length, 1, `${text}: ${found.join(" | ")}`); return found[0]; };
  assert.match(one("1. a\n2. Decide (waiting for the user)"), /^line 2: a step that waits needs the line "Wait check: <command>" in its details/);
  assert.match(one("1. Decide\n   Wait check: `test -f x`"), /^line 2: "Wait check:" belongs to a step whose line ends with "\(waiting for <who or what>\)"/);
  assert.match(one("1. Decide (waiting for the user).\n   Why: x"), /^line 1: write "\(waiting for <who or what>\)" at the end of the line of the step/);
  // Review 2026-12-25: the words reach the end of the line and are no wait yet. The sentence said
  // "write it at the end", which the author had done: now it says what is missing.
  for (const line of ["1. Decide (waiting for )", "1. Go (waiting for the user :))", "1. Go (waiting for PR 61 (the fix)", "1. Ask (waiting for A) to confirm (see 12)"]) {
    assert.match(one(line), /^line 1: end the line with "\(waiting for <who or what>\)": a name, and one "\)" for each "\(" in it$/, line);
  }
  assert.deepEqual(lint("1. Go (waiting for the user :))\n   Wait check: false").map((f) => f.slice(0, 7)), ["line 1:", "line 2:"], "its check has no wait to belong to");
  assert.match(one("1. Decide (waiting for a)\n   Wait check: `x`\n   Wait check: `y`"), /^lines 2, 3: a step has one "Wait check:" line/);
  assert.match(one("1. Decide (waiting for a)\n   Wait check:"), /^line 2: "Wait check:" needs a command/);
  assert.match(one("Notes\nWait check: `x`"), /^line 2: "Wait check:" belongs in the details of a step that waits/);
  // A check with a list marker is a sub-step: the step above it has no check then.
  assert.deepEqual(lint("1. Decide (waiting for a)\n   - Wait check: `x`").map((f) => f.slice(0, 7)), ["line 1:", "line 2:"]);
  // A note that quotes the words in a code span is no wait.
  assert.deepEqual(lint("- Skip each step that says `(waiting for ...)` until that thing has happened."), []);
  assert.equal(waits("- Skip each step that says `(waiting for ...)`").length, 0);
  // A finished step is not judged, and neither are the lines below it.
  assert.deepEqual(lint("1. Decide (waiting for a) DONE 2026-12-25.\n- [x] Go (waiting for b)\n- [x] Run\n  Wait check: `x`"), []);
});

test("setWait writes the words at the end of the line and the check as the first line of the details, and replaces a wait that is there", () => {
  assert.equal(setWait("1. a\n>>> 2. Start the server\n   Why: the run needs it.\n3. c", 1, "the user", "curl -sf http://x/health"),
    "1. a\n>>> 2. Start the server (waiting for the user)\n   Wait check: `curl -sf http://x/health`\n   Why: the run needs it.\n3. c");
  // No details yet: the check goes under the text of the step. A box and an indent stay.
  assert.equal(setWait("- [ ] a\n  - [ ] b\n- [ ] c", 1, "waiting for PR 61", "gh pr checks 61"), "- [ ] a\n  - [ ] b (waiting for PR 61)\n    Wait check: `gh pr checks 61`\n- [ ] c");
  const first = "1. a (waiting for the user)\n     Why: x\n     Wait check: false\n2. b";
  assert.equal(setWait(first, 0, "the CI run", "echo `date` | grep -q 2026"), "1. a (waiting for the CI run)\n     Wait check: ``echo `date` | grep -q 2026``\n     Why: x\n2. b");
  assert.deepEqual(lint(setWait(first, 0, "the CI run", "echo `date` | grep -q 2026")), []);
  assert.equal(waits(setWait("1. a", 0, "b", "`date`"))[0].check, "`date`", "a command that starts with a backtick comes back as it was given");
  // Each older check line goes, wherever it stands in the details: a step has one check.
  const old = "1. a (waiting for b)\n   Wait check: `x`\n   Why: y\n   Wait check: `z`\n2. c";
  assert.equal(setWait(old, 0, "d", "true"), "1. a (waiting for d)\n   Wait check: `true`\n   Why: y\n2. c");
  // The name and the command are one line each, and `false` gives a wait that a person ends.
  assert.equal(setWait("1. a", 0, "the\n  user", "test -f a &&\n  test -f b"), "1. a (waiting for the user)\n   Wait check: `test -f a && test -f b`");
  assert.equal(waits(setWait("1. a", 0, "the user", "false"))[0].hand, true);
  // A name that would not be read back as the wait of the line is not written.
  for (const who of ["the user)", "a) (b", "(the user"]) assert.equal(setWait("1. a", 0, who, "true"), "1. a", who);
  assert.equal(setWait("1. a", 0, "B (the second one)", "true"), "1. a (waiting for B (the second one))\n   Wait check: `true`");
  // Nothing to write: a finished step, no name, no command, a line that is no step.
  for (const [text, i, who, command] of [["1. a DONE.", 0, "b", "true"], ["1. a", 0, " ", "true"], ["1. a", 0, "b", ""], ["note", 0, "b", "true"], ["- [x] a\n  - [ ] b", 1, "c", "true"]]) {
    assert.equal(setWait(text, i, who, command), text);
  }
});

test("endWait takes the words off the line and the check out of the details, and leaves the other details", () => {
  assert.equal(endWait(WAITING, 1), WAITING.replace(" (waiting for the user)\n   Wait check: `curl -sf http://127.0.0.1:8002/health`", ""));
  assert.equal(endWait("- [ ] a (waiting for b)\n  Wait check: `x`\n- [ ] c", 0), "- [ ] a\n- [ ] c");
  assert.equal(endWait("1. a\n   Wait check: `x`\n   Why: y", 0), "1. a\n   Why: y", "a check that was left behind goes too");
  assert.equal(endWait("1. a\n   Why: y", 0), "1. a\n   Why: y");
  assert.equal(endWait("note", 0), "note");
  assert.deepEqual(waits(endWait(WAITING, 4)).map((w) => w.label), ["2.", "4."]);
  assert.equal(endWait("1. a (waiting for b)\n   Wait check: `x`\n   Why: y\n   Wait check: `z`\n2. c", 0), "1. a\n   Why: y\n2. c", "each check line goes");
});

test("a wait is over only when its check exits 0: each other result leaves the step waiting, with the reason", () => {
  assert.deepEqual(verdict({ code: 0, stdout: "", stderr: "" }), { over: true, text: "the wait is over" });
  assert.deepEqual(verdict({ code: 1, stdout: "", stderr: "" }), { over: false, text: "still waiting (exit 1)" });
  assert.deepEqual(verdict({ code: 127, stdout: "", stderr: "sh: gh:\n command not found\n" }), { over: false, text: "still waiting (exit 127: sh: gh: command not found)" });
  // No exit code: the command did not start, or it gave no answer in time.
  assert.deepEqual(verdict(new Error("timed out")), { over: false, text: "still waiting (no result: timed out)" });
  assert.deepEqual(verdict({ code: null, stdout: "", stderr: "" }), { over: false, text: "still waiting (no result)" });
  assert.deepEqual(verdict(undefined), { over: false, text: "still waiting (no result)" });
  assert.deepEqual(verdict("boom"), { over: false, text: "still waiting (no result: boom)" });
  assert.equal(verdict({ code: 2, stderr: "x".repeat(400) }).text, `still waiting (exit 2: ${"x".repeat(160)})`, "a long answer is cut");
  // What exec threw never ends a wait, whatever it holds.
  assert.deepEqual(verdict({ code: 0, message: "killed" }, true), { over: false, text: "still waiting (no result: killed)" });
  assert.deepEqual(verdict(Object.assign(new Error("spawnSync /bin/sh ETIMEDOUT"), { code: "ETIMEDOUT" }), true), { over: false, text: "still waiting (no result: spawnSync /bin/sh ETIMEDOUT)" });
  assert.equal(WAIT_MS, 30000);
  // Review 2026-12-25, second pass: what the command wrote goes to a terminal with `plan.mjs waits`.
  // A sign that moves the cursor there, or that hides text, shows as its code.
  const esc = String.fromCharCode(0x1b), zero = String.fromCharCode(0x200b);
  assert.equal(verdict({ code: 1, stderr: `${esc}[2Ano${zero} file` }).text, "still waiting (exit 1: <U+001B>[2Ano<U+200B> file)");
  assert.equal(verdict(new Error(`gone${esc}c`), true).text, "still waiting (no result: gone<U+001B>c)");
});

test("a wait check runs in the root of the checkout; through the sandbox launcher it starts where no repo is", async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "plan-wait-")));
  assert.equal((await probe({ root }, "test -f here.txt", { direct: true })).over, false);
  writeFileSync(join(root, "here.txt"), "");
  RAN.length = 0;
  assert.deepEqual(await probe({ root }, "test -f here.txt", { direct: true }), { over: true, text: "the wait is over" });
  assert.deepEqual(RAN.map((r) => [r.cmd, r.cwd, r.timeout]), [["/bin/sh", root, WAIT_MS]], "the check gets 30 seconds");
  assert.match((await probe({ root }, "no-such-program-of-the-plan", { direct: true })).text, /^still waiting \(exit 127: /);
  assert.equal((await probe({ root: join(root, "gone") }, "true", { direct: true })).over, false, "a folder that is gone leaves the step waiting");
  // A stand-in for run-agent: it notes where it starts and what git may read, then runs its words.
  const launcher = join(root, "launcher"), log = join(root, "log");
  writeFileSync(launcher, `#!/bin/sh\nprintf '%s|%s' "$PWD" "$GIT_DIR" > '${log}'\nexec "$@"\n`, { mode: 0o755 });
  RAN.length = 0;
  assert.equal((await probe({ root }, 'test -f here.txt && test -z "$GIT_DIR"', { through: launcher })).over, true, "the check itself runs in the checkout, with git as usual");
  assert.match(readFileSync(log, "utf8"), /^(?:\/private)?\/var\/empty\|\/dev\/null$/);
  assert.deepEqual(RAN.map((r) => [r.cmd, r.args[1], r.cwd, r.timeout]), [["/usr/bin/env", launcher, "/var/empty", WAIT_MS]]);
  assert.equal((await probe({ root }, "true", { through: join(root, "no-launcher") })).over, false, "no launcher: the check does not run outside the sandbox");
  // The caller says where the check runs. With no word of it, nothing runs.
  RAN.length = 0;
  for (const how of [undefined, {}, { through: null }, { through: "", direct: false }]) {
    assert.deepEqual(await probe({ root }, "touch ran.txt", how), { over: false, text: "still waiting (not run: no sandbox launcher was named)" });
  }
  // Review 2026-12-25, second pass: env reads a word with "=" as a variable. A launcher with such
  // a path would be skipped, and the check would run with no sandbox. Such a path runs nothing.
  const odd = join(root, "a=b");
  mkdirSync(odd);
  writeFileSync(join(odd, "launcher"), '#!/bin/sh\nexec "$@"\n', { mode: 0o755 });
  for (const through of [join(odd, "launcher"), "bin/run-agent", "./launcher"]) {
    assert.deepEqual(await probe({ root }, "touch ran.txt", { through }), { over: false, text: "still waiting (not run: the path of the sandbox launcher cannot be used)" }, through);
  }
  assert.equal(RAN.length, 0);
  assert.throws(() => readFileSync(join(root, "ran.txt")), /ENOENT/);
  // A stand-in for exec that throws at once, as a host without the program would: still waiting.
  const real = globalThis.__herdr.exec;
  globalThis.__herdr.exec = () => { throw new Error("no such program"); };
  try { assert.deepEqual(await probe({ root }, "true", { direct: true }), { over: false, text: "still waiting (no result: no such program)" }); }
  finally { globalThis.__herdr.exec = real; }
});

// Review 2026-12-25, second pass: a check that started from a shell with a terminal kept it as
// its controlling terminal, so `/dev/tty` was the terminal of the person for a check.
test("a wait check does not run in a process that has a controlling terminal", { skip: process.platform !== "darwin" && "script of macOS makes the terminal of this test" }, async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "plan-tty-")));
  RAN.length = 0;
  assert.deepEqual(await probe({ root }, "touch ran.txt", { direct: true }), { over: true, text: "the wait is over" }, "with no terminal the check runs");
  // The same command again in a terminal of its own, which script makes: no real terminal is used.
  // script reads no key: its input is the null device (it refuses the socket that node gives).
  const [{ cmd, args }] = RAN;
  const r = spawnSync("/usr/bin/script", ["-q", "/dev/null", cmd, ...args.slice(0, -1), "touch in-terminal.txt"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  assert.equal(r.status, 126, r.stdout + r.stderr);
  assert.match(r.stdout, /not run: this command has a terminal, and a check must not get one/);
  assert.throws(() => readFileSync(join(root, "in-terminal.txt")), /ENOENT/, "the check did not run");
});

// Review 2026-12-25: the check got the whole environment of its caller, and the launcher of the
// agents puts their login tokens there. A check is text that an agent wrote.
test("a wait check gets a clean environment: where things are and how text is written, and no token of its caller", async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "plan-env-")));
  const launcher = join(root, "launcher");
  writeFileSync(launcher, '#!/bin/sh\nexec "$@"\n', { mode: 0o755 });
  const names = ["CLAUDE_CODE_OAUTH_TOKEN", "COPILOT_GITHUB_TOKEN", "GH_TOKEN", "GIT_CONFIG_COUNT", "HERDR_SOCKET_PATH", "GIT_SSH_COMMAND", "GH_CONFIG_DIR", "LC_ALL", "TZ"];
  const before = Object.fromEntries(names.map((n) => [n, process.env[n]]));
  // A value with blanks, both quotes, a dollar and a backslash comes through as it is.
  const odd = `ssh -i '/a b/key' -o "X=y  z" $HOME \\ \`id\` ; true`;
  Object.assign(process.env, { CLAUDE_CODE_OAUTH_TOKEN: "t1", COPILOT_GITHUB_TOKEN: "t2", GH_TOKEN: "t3", GIT_CONFIG_COUNT: "1", HERDR_SOCKET_PATH: "/s", GIT_SSH_COMMAND: odd, GH_CONFIG_DIR: "/gh agent" });
  delete process.env.LC_ALL;
  delete process.env.TZ;
  writeFileSync(join(root, "ssh.txt"), odd);
  const see = 'env > env.txt; test "$GIT_SSH_COMMAND" = "$(cat ssh.txt)" && test "$GH_CONFIG_DIR" = "/gh agent" && test "$PWD" = "$(pwd -P)" && test -n "$HOME" && test -n "$PATH"';
  try {
    for (const how of [{ direct: true }, { through: launcher }]) {
      assert.deepEqual(await probe({ root }, see, how), { over: true, text: "the wait is over" }, JSON.stringify(how));
      const got = readFileSync(join(root, "env.txt"), "utf8").split("\n").map((l) => l.split("=")[0]);
      for (const gone of ["CLAUDE_CODE_OAUTH_TOKEN", "COPILOT_GITHUB_TOKEN", "GH_TOKEN", "GIT_CONFIG_COUNT", "GIT_DIR"]) assert.ok(!got.includes(gone), `${gone} reached the check`);
      // A name that the caller did not have is not made up.
      for (const none of ["LC_ALL", "TZ"]) assert.ok(!got.includes(none), `${none} was made up`);
      for (const kept of ["HOME", "PATH", "GIT_SSH_COMMAND", "GH_CONFIG_DIR", "HERDR_SOCKET_PATH"]) assert.ok(got.includes(kept), `${kept} is missing`);
    }
  } finally {
    for (const [n, v] of Object.entries(before)) { if (v === undefined) delete process.env[n]; else process.env[n] = v; }
  }
});

function planCli(body) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "plan-cli-")));
  mkdirSync(join(root, PM, "prds"), { recursive: true });
  mkdirSync(join(root, PM, "plans"), { recursive: true });
  const file = join(root, PM, "plans/next.md");
  writeFileSync(file, body);
  const cli = (...a) => spawnSync("node", [new URL("../../bin/plan.mjs", import.meta.url).pathname, ...a], { cwd: root, encoding: "utf8" });
  return { cli, file };
}

test("plan.mjs refuses an ambiguous label and accepts the line for done, point and add --before", () => {
  const body = "# Plan\n\n## Done\n\n- [x] one\n- [x] two\n\n## Later\n\n- [ ] three\n- [ ] four\n";
  const { cli, file } = planCli(body);
  for (const args of [["done"], ["point"], ["add", "review", "--before"]]) {
    const r = cli(...args, "2");
    assert.equal(r.status, 1);
    assert.match(r.stderr, /L6 {2}2\. two/);
    assert.match(r.stderr, /L11 {2}2\. four/);
    assert.equal(readFileSync(file, "utf8"), body);
  }
  assert.equal(cli("done", "L8").status, 1);
  assert.equal(cli("done", "L11").status, 0);
  assert.match(readFileSync(file, "utf8"), /- \[x\] four/);
  assert.match(readFileSync(file, "utf8"), /- \[x\] two/);
  const ticked = readFileSync(file, "utf8");
  assert.equal(cli("add", "review", "--before", "L11").status, 0);
  assert.equal(readFileSync(file, "utf8"), ticked.replace("- [x] four", "- [ ] review\n- [x] four"));
});

test("plan.mjs inserts by label, says which labels moved, and fix puts odd labels in order", () => {
  const { cli, file } = planCli("1. [x] Build\n2. [ ] Open the PR\n");
  assert.equal(cli("add", "Review", "--before", "2").stdout, 'new labels (correct each "step N" reference): 2. is 3.\n2. Review\n');
  assert.equal(cli("point", "2").status, 0);
  assert.equal(cli("done", "2").status, 0);
  assert.equal(cli("add", "Merge").status, 0);
  assert.equal(readFileSync(file, "utf8"), "1. [x] Build\n2. [x] Review\n>>> 3. [ ] Open the PR\n4. [ ] Merge\n");
  writeFileSync(file, "1. [x] Build\n3b. [x] Review\n3a. [ ] Open the PR\n");
  assert.equal(cli("fix").status, 0);
  assert.equal(readFileSync(file, "utf8"), "1. [x] Build\n2. [x] Review\n3. [ ] Open the PR\n");
});

test("an invalid --before never appends a step", () => {
  const body = "# Plan\n1. Open the PR\n";
  const { cli, file } = planCli(body);
  for (const args of [["--before"], ["--before", "L1"], ["--before", "9"], ["--before", "1", "2"], ["--befor", "1"]]) {
    assert.equal(cli("add", "Review", ...args).status, 1);
    assert.equal(readFileSync(file, "utf8"), body);
  }
});

test("plan.mjs refuses an insertion that would already be finished", () => {
  const body = "1. [x] Build\n   - Check\n2. Release\n";
  const { cli, file } = planCli(body);
  for (const [title, target] of [["Review DONE", "2"], ["Run tests", "L2"], ["[x] Review", "2"]]) {
    assert.equal(cli("add", title, "--before", target).status, 1);
    assert.equal(readFileSync(file, "utf8"), body);
  }
});
