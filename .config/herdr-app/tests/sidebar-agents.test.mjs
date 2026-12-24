// Rules of the one-list sidebar: which agent comes next, which agents the
// filter keeps, and what the search finds.
// Run: node --test tests/sidebar-agents.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { agentLabel, agentText, attend, automationNames, guest, kind, matches, needsYou, outOfLoops, outsideAutomations, queue, stays, loopAgents } from "../mods/my-space-folders/agents.js";

test("the filter badges do not count agents of automation spaces", () => {
  const names = automationNames([{ address: "t1", labels: { "herdr.space": "sp1", automation: "weekly-shell" } }]);
  const list = [{ address: "t1", space: "sp1" }, { address: "t2", space: "sp2" }, { address: "hall/t1", space: "hall/sp1" }];
  assert.deepEqual(outsideAutomations(list, names).map((a) => a.address), ["t2", "hall/t1"]);
});

test("automation spaces use their job labels and distinguish machines with the same space ID", () => {
  const terminals = [
    { address: "t1", labels: { "herdr.space": "sp1", automation: "weekly-shell" } },
    { address: "hall/t1", labels: { "herdr.space": "sp1", automation: "weekly-code" } },
    { address: "t2", labels: { "herdr.space": "sp2" } },
    { address: "t3", labels: { automation: "detached" } },
  ];
  assert.deepEqual([...automationNames(terminals)], [
    ["sp1", "weekly-shell"],
    ["hall/sp1", "weekly-code"],
  ]);
});

const agent = (address, status, at, project = "p", more = {}) => ({ address, status, at, project, waiting: null, ...more });
const order = (list, here) => queue(list, here).map((a) => a.address);

test("loops only keeps a working loop and drops every other agent", () => {
  assert.equal(outOfLoops({ loop: "autoclaude", status: "working" }), false);
  assert.equal(outOfLoops({ loop: null, status: "blocked" }), true);
  assert.equal(outOfLoops({ loop: null, focused: true }), false);
});

test("a loop goes by its name, and the search finds it", () => {
  const a = { loop: "autocodex", named: false, tab_index: 1, status: "working" };
  assert.equal(agentLabel(a), "↻ autocodex");
  assert.equal(agentLabel({ ...a, named: true, tab_name: "jink" }), "↻ autocodex · jink");
  assert.ok(matches("loop", agentText(a)));
});

test("a loop of unknown kind shows the icon and its tab, not the word", () => {
  assert.equal(agentLabel({ loop: "loop", named: true, tab_name: "step-3" }), "↻ step-3");
  assert.equal(agentLabel({ loop: "loop", named: false, tab_name: "", tab_index: 2 }), "↻ 2");
});

const loopPanes = [{ pane: "p1", terminal: "t1", tab: "tb", title: "bash", focused: false }];
const loopSpaces = [{ id: "s1", name: "repo", tabs: [{ id: "tb", name: "step" }] }];

test("a running loop with no status becomes a working agent of its terminal's space", () => {
  const { added, unlisted } = loopAgents([{ root: "/r/a", terminal: "t1" }], loopPanes, loopSpaces, []);
  assert.deepEqual([added[0].space, added[0].pane, added[0].tab_name, added[0].status, unlisted.length], ["s1", "p1", "step", "working", 0]);
});

test("a loop that reports its status is not listed twice", () => {
  assert.deepEqual(loopAgents([{ root: "/r/a", terminal: "t1" }], loopPanes, loopSpaces, [{ address: "t1" }]), { added: [], unlisted: [] });
});

test("a running loop whose terminal no tab shows stays a line of its own", () => {
  const { added, unlisted } = loopAgents([{ root: "/r/a", terminal: null }], loopPanes, loopSpaces, []);
  assert.deepEqual([added.length, unlisted[0].name], [0, "r/a"]);
});

test("the walk takes the agent that has waited longest first", () => {
  const list = [agent("new", "done", 300, "a"), agent("old", "blocked", 100, "b"), agent("mid", "done", 200, "c")];
  assert.deepEqual(order(list), ["old", "mid", "new"]);
});

test("the walk finishes a project before it leaves it", () => {
  const list = [agent("a1", "done", 100, "a"), agent("b1", "done", 150, "b"), agent("a2", "done", 400, "a")];
  assert.deepEqual(order(list), ["a1", "a2", "b1"]);
});

test("the walk starts in the project you are in", () => {
  const list = [agent("a1", "done", 100, "a"), agent("b1", "done", 900, "b")];
  assert.deepEqual(order(list, "b"), ["b1", "a1"]);
});

test("the walk leaves out agents at work, idle agents and agents that wait for something else", () => {
  const list = [agent("w", "working", 1), agent("i", "idle", 2), agent("parked", "done", 3, "p", { waiting: "PR 252" }), agent("d", "done", 4)];
  assert.deepEqual(order(list), ["d"]);
});

test("an agent at work that is stuck on a helper needs you", () => {
  assert.equal(needsYou(agent("a", "working", 1, "p", { stuck: true })), true);
});

test("an agent with an unknown time counts as the longest wait", () => {
  assert.deepEqual(order([agent("known", "done", 100, "a"), agent("unknown", "done", 0, "b")]), ["unknown", "known"]);
});

test("a still-blocked agent comes again only after the rest of the round", () => {
  const list = [agent("stuck", "blocked", 100, "a"), agent("b", "blocked", 200, "b"), agent("c", "blocked", 300, "c")];
  const passed = new Set();
  const go = () => {
    const next = attend(list, null, passed);
    for (const a of list) a.focused = a === next;

    return next.address;
  };
  assert.deepEqual([go(), go(), go(), go()], ["stuck", "b", "c", "stuck"]);
});

test("an agent that worked since you were on it comes in its turn, not after the round", () => {
  const a = agent("a", "working", 50, "a", { focused: true }), b = agent("b", "done", 100, "b"), c = agent("c", "done", 400, "c");
  const list = [a, b, c], passed = new Set();
  assert.equal(attend(list, null, passed).address, "b");
  Object.assign(a, { focused: false, status: "done", at: 300 });
  Object.assign(b, { focused: true, status: "idle" });
  assert.equal(attend(list, null, passed).address, "a");
});

test("the walk never offers the agent you are looking at", () => {
  const list = [agent("here", "blocked", 100, "a", { focused: true }), agent("other", "done", 200, "b")];
  assert.equal(attend(list, "a", new Set()).address, "other");
  assert.equal(attend([list[0]], "a", new Set()), null);
});

test("an agent's row is called what the tab bar calls its tab", () => {
  const claude = { name: "Claude Code", key: "claude" };
  const a = { tab_name: "1", tab_index: 1, named: false, title: "✳ Explain Herdr automation", program: claude };
  assert.equal(agentLabel(a), "Explain Herdr automation");
  assert.equal(agentLabel({ ...a, title: "~/git/src" }), "Claude Code");
  assert.equal(agentLabel({ ...a, named: true, tab_name: "fix login" }), "fix login");
  // The tab bar does not read a pane's name: alone in its tab, the agent does not go by it.
  assert.equal(agentLabel({ ...a, pane_name: "left" }), "Explain Herdr automation");
});

test("agents that share a named tab go by what each says of its work", () => {
  const a = { tab_name: "review-backlogs", named: true, title: "✳ PRD 00040", program: { name: "Claude Code", key: "claude" } };
  assert.equal(agentLabel(a, true), "PRD 00040");
  assert.equal(agentLabel({ ...a, pane_name: "left" }, true), "left");
  assert.equal(agentLabel({ ...a, title: "/repo" }, true), "review-backlogs");
});

test("with the filter on, an agent shows when it needs you, is idle, is in front, has a helper in front, or is pinned", () => {
  assert.equal(stays(agent("d", "done", 1)), true);
  assert.equal(stays(agent("b", "blocked", 1)), true);
  assert.equal(stays(agent("s", "working", 1, "p", { stuck: true })), true);
  // Idle, it can take new work. So can one in a state that is not "at work".
  assert.equal(stays(agent("i", "idle", 1)), true);
  assert.equal(stays(agent("u", "unknown", 1)), true);
  assert.equal(stays(agent("f", "working", 1, "p", { focused: true })), true);
  assert.equal(stays(agent("h", "working", 1, "p", { held: true })), true);
  assert.equal(stays(agent("p", "working", 1, "p", { pinned: true })), true);
});

test("with the filter on, agents at work and agents that wait for something else do not show", () => {
  assert.equal(stays(agent("w", "working", 1)), false);
  assert.equal(stays(agent("parked", "done", 1, "p", { waiting: "PR 252" })), false);
  assert.equal(stays(agent("parked", "idle", 1, "p", { waiting: "PR 252" })), false);
});

test("the filter hides just the states that are off; a helper that needs you counts as blocked", () => {
  assert.equal(kind(agent("s", "working", 1, "p", { stuck: true })), "blocked");
  assert.equal(stays(agent("w", "working", 1), ["idle"]), true);
  assert.equal(stays(agent("d", "done", 1), ["done"]), false);
  assert.equal(stays(agent("p", "done", 1, "p", { pinned: true }), ["done"]), true);
});

test("an agent in view only because you are on it is a guest, and dimmed; a pinned one is not", () => {
  const on = (status, more) => agent("a", status, 1, "p", { focused: true, ...more });
  assert.equal(guest(on("working")), true);
  assert.equal(guest(on("idle")), false);
  assert.equal(guest(on("idle"), ["working"], true), true); // too old for the clock filter
  assert.equal(guest(on("working", { pinned: true })), false);
  assert.equal(guest(agent("h", "working", 1, "p", { held: true })), true);
  assert.equal(guest(on("working"), []), false);
});

test("the search wants every typed word, in any order and case", () => {
  assert.equal(matches("Claude herdr", "herdr-app Claude Code idle"), true);
  assert.equal(matches("herdr codex", "herdr-app Claude Code idle"), false);
  assert.equal(matches("  ", "anything"), true);
});

test("the search finds an agent by its names and by its state as a word", () => {
  const a = { named: true, tab_name: "fix login", title: "✳ PRD 00040", program: { name: "Claude Code" }, status: "blocked" };
  for (const word of ["login", "00040", "claude", "blocked"]) assert.equal(matches(word, agentText(a)), true, word);
  assert.equal(matches("waiting", agentText(a)), false);
  assert.equal(matches("waiting 252", agentText({ ...a, status: "done", waiting: "PR 252" })), true);
  assert.equal(matches("pinned", agentText({ ...a, pinned: true })), true);
  // An unnamed tab is called by its place: not a word to find its agent by.
  assert.equal(matches("7", agentText({ ...a, named: false, tab_name: "7", title: "x", program: null })), false);
});

test("an automation run stays out of the tree unless it is blocked, pinned or in front", async () => {
  const { tucksAway } = await import("../mods/my-space-folders/agents.js");
  for (const status of ["done", "idle", "working"]) assert.equal(tucksAway({ status }), true);
  for (const a of [{ status: "blocked" }, { status: "idle", stuck: true }, { status: "done", pinned: true },
    { status: "done", focused: true }, { status: "done", held: true }]) assert.equal(tucksAway(a), false);
});
