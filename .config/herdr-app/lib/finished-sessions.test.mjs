// Rule: a session closes by itself only when its step or PRD is done, its last report asks nothing,
// and it was quiet for 30 minutes. Every doubt keeps it open.
// Run: node --test lib/finished-sessions.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { ASKS, QUIET_MS, finalAnswers, finishedWork, mustStay, readReports, sweep } from "./finished-sessions.mjs";

const NOW = 1_800_000_000_000;
const STEPS = [{ label: "7", done: true }, { label: "8", done: false }, { label: "22e", done: true }, { label: "9", done: true }, { label: "9", done: true }];
const PRDS = { done: ["00183-eval-v2.md", "00300-again.md"], wip: ["00300-again.md"], hold: ["00263-x.md"], backlog: [] };
const work = (tab) => finishedWork(tab, { steps: STEPS, prds: PRDS });

test("a tab is finished only with one ticked step of its number, or a PRD that is in done and nowhere else", () => {
  assert.equal(work("step-7"), "step 7");
  assert.equal(work("Step 22e Claude Code"), "step 22e");
  assert.equal(work("00183-review-3"), "PRD 00183");
  assert.equal(work("finish-00183"), "PRD 00183");
  for (const open of ["step-8", "step-9", "step-70", "run-00263", "00300-build", "run-100183", "validate-design", "1"]) assert.equal(work(open), null, open);
});

const word = (...answers) => readReports(answers).word;
test("a report asks nothing only when it says so", () => {
  assert.equal(word("Done.\n\n**Call to action**\n- **Required:** none.\n- Follow-up: run 7."), "clear");
  assert.equal(word("- **Required (only you can do this):** none\n- **Session:** close it. The plan holds the rest."), "clear");
  assert.equal(word("Call to action: none"), "clear");
  assert.equal(word("All tests pass."), "open", "it does not say");
  assert.equal(word(), "open");
});

test("a report that asks, waits or wants to go on keeps its session", () => {
  assert.deepEqual(readReports(["- **Required (only you):** 1 decision\n  a. Decide: the merge of [PR 366](https://x.test/366)."]), { word: "asks", text: "a. Decide: the merge of PR 366." });
  assert.deepEqual(readReports(["Required:\n1. Press Clean up."]), { word: "asks", text: "1. Press Clean up." });
  assert.equal(word("Required: none now. I ask you when CI is green."), "open");
  assert.equal(word("Required: none.\nWaiting: the CI run."), "open");
  assert.equal(word("Required: none.\nSession: keep it open until the loop ends."), "open");
});

test("after a report, a short answer keeps its verdict, and a question asks", () => {
  assert.equal(word("Required: none.", "Deleted the branch."), "clear");
  assert.equal(word("Required: decide the merge.", "The branch is 3 commits ahead."), "asks");
  assert.deepEqual(readReports(["Required: none.", "Two ways.\nWhich one do you want?"]), { word: "asks", text: "Which one do you want?" });
  assert.equal(word("Required: decide the merge.", "Merged.\nRequired: none."), "clear");
});

const claudeLine = (text, more = {}) => JSON.stringify({ type: "assistant", isSidechain: false, message: { stop_reason: "end_turn", content: [{ type: "text", text }] }, ...more });
const codexLine = (text, phase) => JSON.stringify({ type: "response_item", payload: { type: "message", role: "assistant", phase, content: [{ type: "output_text", text }] } });
test("only the answer that ends a turn is a report", () => {
  const between = claudeLine("Required: none.").replace("end_turn", "tool_use");
  assert.deepEqual(finalAnswers("claude", [between, claudeLine("side", { isSidechain: true }), claudeLine("last"), '{"half "end_turn"'].join("\n")), ["last"]);
  assert.deepEqual(finalAnswers("codex", [codexLine("on it", "commentary"), codexLine("end", "final_answer")].join("\n")), ["end"]);
});

const session = (labels = {}, more = {}) => ({ state: "live", cwd: "/repo", status: { state: "done" }, status_ms: NOW - QUIET_MS, labels: { "revive.agent": "claude", "revive.session": "s1", ...labels }, ...more });
const TAB = { id: "tb1", name: "step-7", active: false, terminals: [{ terminal: "t1", sub_agents: [] }] };
const stay = (more = {}) => mustStay({ t: session(), tab: TAB, claude: "idle", screen: "────\n❯ \n────", now: NOW, ...more });

test("a session in use, or one that the person keeps, stays", () => {
  assert.equal(stay(), null);
  const cases = {
    working: { t: session({}, { status: { state: "working" } }) },
    blocked: { t: session({}, { status: { state: "blocked" } }) },
    recent: { t: session({}, { status_ms: NOW - QUIET_MS + 1 }) },
    pinned: { t: session({ "herdr.pinned": "1" }) },
    waiting: { t: session({ "buvis.waiting": "-" }) },
    loop: { t: session({ "buvis.loop": "autoclaude" }) },
    shown: { tab: { ...TAB, shown: true } },
    "a second pane": { tab: { ...TAB, terminals: [...TAB.terminals, { terminal: "t2" }] } },
    helper: { tab: { ...TAB, terminals: [{ terminal: "t1", sub_agents: [{}] }] } },
    "a background command": { claude: "shell" },
    "a draft": { screen: "────\n❯ and then\n────" },
  };
  for (const [name, more] of Object.entries(cases)) assert.ok(stay(more), name);
});

// A window with one space; `reports` by session id.
function windowOf(tabs, sessions, reports) {
  const did = [];
  return {
    did, now: () => NOW, claude: () => "idle", screen: async () => "❯ ",
    spaces: async () => [{ id: "sp1", name: "repo", machine: null, active: true, tabs }],
    get: async (t) => sessions[t],
    work: async () => ({ steps: STEPS, prds: PRDS }),
    transcript: (_agent, id) => (reports[id] ? claudeLine(reports[id]) : null),
    mark: async (t, text) => { did.push(["mark", t, text]); },
    close: async (tab, keep) => { did.push(["close", tab, keep]); },
  };
}
const tabOf = (n, name) => ({ id: `tb${n}`, name, active: false, terminals: [{ terminal: `t${n}`, sub_agents: [] }] });
const of = (id, labels = {}) => session({ "revive.session": id, ...labels });

test("it closes the ready ones, marks the ones that ask, and leaves the space of a last tab in place", async () => {
  const w = windowOf([tabOf(1, "step-7"), tabOf(2, "step-22e"), tabOf(3, "finish-00183")], { t1: of("a"), t2: of("b"), t3: of("c") }, { a: "Required: none.", b: "Required: none.", c: "Required: decide the merge." });
  assert.deepEqual((await sweep(w, { act: true })).map((r) => r.what), ["closed", "closed", "asks"]);
  assert.deepEqual(w.did, [["close", "tb1", null], ["close", "tb2", null], ["mark", "t3", "decide the merge."]]);
  const last = windowOf([tabOf(1, "step-7"), tabOf(2, "step-22e")], { t1: of("a"), t2: of("b") }, { a: "Required: none.", b: "Required: none." });
  await sweep(last, { act: true });
  assert.deepEqual(last.did, [["close", "tb1", null], ["close", "tb2", { space: "sp1", folder: "/repo" }]]);
});

test("without the order to act, it changes nothing", async () => {
  const w = windowOf([tabOf(1, "step-7"), tabOf(2, "step-22e")], { t1: of("a"), t2: of("b") }, { a: "Required: none.", b: "Required: decide." });
  assert.deepEqual((await sweep(w)).map((r) => r.what), ["ready", "asks"]);
  assert.deepEqual(w.did, []);
});

test("a mark goes when the session asks no more, or when its step is open again", async () => {
  const w = windowOf([tabOf(1, "step-7"), tabOf(2, "step-8")], { t1: of("a", { [ASKS]: "old", "herdr.pinned": "1" }), t2: of("b", { [ASKS]: "old" }) }, { a: "Required: none.", b: "Required: decide." });
  assert.deepEqual((await sweep(w, { act: true })).map((r) => r.what), ["stays"]);
  assert.deepEqual(w.did, [["mark", "t1", null], ["mark", "t2", null]]);
});

test("a session that cannot be reopened stays, and one failure does not stop the others", async () => {
  const w = windowOf([tabOf(1, "step-7"), tabOf(2, "step-22e")], { t1: of("lost"), t2: of("b") }, { b: "Required: none." }), get = w.get;
  assert.deepEqual((await sweep(w, { act: true })).map((r) => r.what), ["stays", "closed"]);
  w.get = async (t) => { if (t === "t1") throw new Error("gone"); return get(t); };
  assert.deepEqual((await sweep(w, { act: true })).map((r) => r.what), ["failed", "closed"]);
});
