// What the decision dialog reads out of a question. The texts are of real questions of 2026-12-27.
// Run: node --test tests/decision-question.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { answerOf, choices, commandOf, origin, wordsFor } from "../mods/my-agents/question.js";

const ID = "c2a7f441-cff7-405d-b0b5-575baa3d0615";
const numbers = (message) => choices(message).options.map((o) => o.n);

test("the numbered list that ends a question is its options, each with its command", () => {
  const { before, options, after } = choices("**Restart CI for PR #4.**\n\nUbuntu passed.\n\n1. **Recommended.** Retry failed jobs.\n   `gh run rerun 1 --failed`\n2. Restart both jobs.\n   `gh run rerun 1`");
  assert.equal(before, "**Restart CI for PR #4.**\n\nUbuntu passed.");
  assert.deepEqual(options, [{ n: "1", text: "**Recommended.** Retry failed jobs.\n`gh run rerun 1 --failed`" }, { n: "2", text: "Restart both jobs.\n`gh run rerun 1`" }]);
  assert.equal(after, "");
  assert.deepEqual(options.map((o) => commandOf(o.text)), ["gh run rerun 1 --failed", "gh run rerun 1"]);
  assert.equal(commandOf("Look at `~/.config/herdr-app` first."), null, "a path is no command");
});

test("an option keeps its good, bad and ugly lines, also with empty lines between the options", () => {
  const { options } = choices("Which one?\n\n1. A (Recommended: small)\n   - **Good:** fast\n   - **Bad:** new\n\n2. B\n   - **Good:** known");
  assert.deepEqual(options.map((o) => o.text), ["A (Recommended: small)\n- **Good:** fast\n- **Bad:** new", "B\n- **Good:** known"]);
});

test("one closing paragraph stays readable below the options", () => {
  const { options, after } = choices("Did it succeed?\n\n1. Succeeded: the wait ends.\n2. Not yet: asks again.\n\nReply with one of the two, or say what you found.");
  assert.equal(options.length, 2);
  assert.equal(after, "Reply with one of the two, or say what you found.");
});

test("a list that is no choice gives no options, so nobody answers with the number of a fact", () => {
  const facts = "Three things are untested:\n1. Input that a shell runs?\n2. Another terminal?\n3. The resume command?\n\nEach test tries a way out.\n\nOptions:\nA (recommended): all three.\nB: only some.\n\nWhich option do you choose?";
  assert.deepEqual(numbers(facts), []);
  assert.equal(choices(facts).before, facts, "the whole text stays");
  assert.deepEqual(numbers("Only one way:\n\n1. Merge it."), []);
  assert.deepEqual(numbers("Which day?"), []);
  assert.deepEqual(numbers("The facts:\n1. x\n2. y\n\nWhat now?\n\n1. Stop\n2. Go on\n3. Ask again"), ["1", "2", "3"], "the last list is the choice");
});

test("a question of the plan runner says its project, step and session, and not the path and the directions", () => {
  const plan = "/Users/bob/git/src/github.com/buvis/claude-git-ferry/docs/dev/project-management/plans/next-master.md";
  const title = "Plan step 4: Fix the red CI (stub 00027)";
  const old = 'Restart CI?\n\nWhile its session (t2vz) is open, answer in the tab of that session: the button "Answer in its tab" in the Plan panel goes there. Plan: ';
  for (const [text, terminal] of [["Restart CI?\n\nSession: t2vz. Plan: ", "t2vz"], ["Restart CI?\n\nPlan: ", null], [old, "t2vz"]]) {
    assert.deepEqual(origin({ title, messages: [text + plan, "More."] }),
      { title: "Fix the red CI (stub 00027)", step: "4", project: "claude-git-ferry", plan, terminal, messages: ["Restart CI?", "More."] });
  }
  const other = { title: "Rollout", messages: [`Which day?\n\nPlan: ${plan}`] };
  assert.deepEqual(origin(other), { ...other, step: null, project: null, plan: null, terminal: null }, "only the plan runner writes that line");
});

test("the answer is the option, the words of the person, or both", () => {
  assert.equal(answerOf("1", ""), "1", "the runner knows a bare number (SAID in engine.mjs)");
  assert.equal(answerOf("2", "but on Tuesday"), "2: but on Tuesday");
  assert.equal(answerOf(null, "teal"), "teal");
  assert.equal(answerOf(null, ""), "");
});

test("the session gets the answer with the way to its question, and an id that an agent made up is refused", () => {
  const words = wordsFor(ID, "1");
  assert.match(words, new RegExp(`decision-inbox\\.mjs read ${ID} The answer: 1$`));
  assert.doesNotMatch(words, /[`$;&|<>()\n]/, "nothing for a shell to run, should one stand there");
  for (const id of ["", "x; rm -rf ~", `${ID}\nrm`, `$(id)`]) assert.throws(() => wordsFor(id, "1"), /no valid number/);
});
