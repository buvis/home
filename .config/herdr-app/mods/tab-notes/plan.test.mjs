// Run: node --test mods/tab-notes/plan.test.mjs
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

// herdr's exec, run for real: the shell scripts of locate and state meet a real git.
globalThis.planTest = { exec: async (cmd, args, { cwd } = {}) => {
  const r = spawnSync(cmd, args, { cwd, encoding: "utf8" });
  if (r.error) throw r.error;
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
} };
const hooks = registerHooks({
  resolve: (name, context, next) => (name === "herdr"
    ? { url: `data:text/javascript,${encodeURIComponent("export const exec = (...a) => globalThis.planTest.exec(...a);")}`, shortCircuit: true }
    : next(name, context)),
});
const { planPath, parse, current, toggle, point, retitle, add, remove, shift, details, redetail, content, outline, unpointed, locate, state, PM } = await import("./plan.js");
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

// An agent wrote `1. >>> text` on 2026-12-12 (gems, feature/bim-source-links): the rule said that
// `>>>` starts the current step. The panel drew the mark as three quotes, one inside the other.
test("a pointer behind the marker of a step is the pointer too, and is not part of its text", () => {
  const rows = parse("1. first DONE 2026-12-11.\n2. >>> close 256\n3. Implement 257");
  assert.deepEqual(rows.map((r) => [r.here, r.text]), [[false, "first DONE 2026-12-11."], [true, "close 256"], [false, "Implement 257"]]);
  assert.equal(current("1. a\n2. >>> close 256"), "2. close 256");
  assert.equal(parse("- [ ] a\n- [ ] >>> b")[1].text, "b");
  assert.equal(content("1. >>> close 256\n   Run the review.", 0), "close 256\n\nRun the review.");
  assert.deepEqual([parse("# >>> title")[0].text, parse("# >>> title")[0].here], [">>> title", false], "a heading is not a step");
});

test("a tick and a move of the pointer take >>> away from behind the marker, and a new text keeps it", () => {
  assert.equal(toggle("1. >>> close 256\n2. Implement 257", 0, "2026-12-12"), "1. close 256 DONE 2026-12-12.\n>>> 2. Implement 257");
  assert.equal(toggle("- [ ] >>> a\n- [ ] b", 0, "2026-12-12"), "- [x] a\n>>> - [ ] b");
  assert.equal(point("1. >>> a\n2. b", 1), "1. a\n>>> 2. b");
  assert.equal(retitle("1. >>> a", 0, "a2"), "1. >>> a2");
});

test("a move of the pointer leaves text that starts with >>> in the details of a step", () => {
  assert.equal(point("1. a\n   >>> print(1)\n2. b", 2), "1. a\n   >>> print(1)\n>>> 2. b");
});

test("details are shown without the pointer of a sub-step, because Markdown draws >>> as quotes", () => {
  assert.equal(unpointed(">>> - [ ] a1\n- >>> a2\n1. [ ] >>> a3\ntext > more"), "- [ ] a1\n- a2\n1. [ ] a3\ntext > more");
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
  for (const [folder, n] of [["backlog", 2], ["done", 1]]) {
    mkdirSync(join(root, PM, "prds", folder), { recursive: true });
    for (let i = 0; i < n; i++) writeFileSync(join(root, PM, "prds", folder, `0000${i}-x.md`), "");
  }
  mkdirSync(join(root, PM, "plans"), { recursive: true });
  writeFileSync(plan.file, ">>> 1. a\n");
  let s = await state(plan);
  assert.deepEqual(s.prds, { backlog: 2, wip: 0, hold: 0, done: 1 });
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
