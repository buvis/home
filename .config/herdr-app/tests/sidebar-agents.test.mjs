// Rules of the one-list sidebar: which agent comes next, which agents the
// filter keeps, and what the search finds.
// Run: node --test tests/sidebar-agents.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { agentLabel, agentText, attend, automationNames, guest, kind, matches, needsYou, outsideAutomations, queue, stays, loopAgents,
  endedLoops, keepMarks, lastSession, leftLoops, lookAtMarks, loopOutcome, reporting, shellSpeaks, silentLoops, helpers } from "../mods/my-space-folders/agents.js";

test("a chain of hand-offs stays on one level; a fork indents", () => {
  const of = (address, parent) => ({ address, parent, state: "live" });
  const all = [of("a", "root"), of("b", "a"), of("c", "b"), of("d", "c"), of("e", "c")];
  assert.deepEqual(helpers(all, "root").map((h) => [h.t.address, h.lines.join("|")]),
    [["a", "├"], ["b", "├"], ["c", "└"], ["d", "|├"], ["e", "|└"]]);
});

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

test("a configured project space keeps its place even with automation labels and history", () => {
  const terminals = [
    { address: "t1", labels: { "herdr.space": "sp1", automation: "project-job" } },
    { address: "remote/t1", labels: { "herdr.space": "sp1", automation: "dedicated-job" } },
  ];
  assert.deepEqual([...automationNames(terminals, [["sp1", "older-job"]], new Set(["sp1"]))],
    [["remote/sp1", "dedicated-job"]]);
});

const agent = (address, status, at, project = "p", more = {}) => ({ address, status, at, project, waiting: null, ...more });
const order = (list, here) => queue(list, here).map((a) => a.address);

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
  const { added, unlisted } = loopAgents([{ root: "/r/a", terminal: "t1", silent: true }], loopPanes, loopSpaces, []);
  assert.deepEqual([added[0].space, added[0].pane, added[0].tab_name, added[0].status, unlisted.length], ["s1", "p1", "step", "working", 0]);
});

test("the row of a loop with no status shows the pin of its terminal, so a second right-click takes it off", () => {
  const loop = [{ root: "/r/a", terminal: "t1", silent: true }], mark = [{ terminal: "t1", root: "/r/a", state: "done", at: 5 }];
  assert.deepEqual(loopAgents(loop, loopPanes, loopSpaces, [], [], new Set(["t1"])).added.map((a) => a.pinned), [true]);
  assert.deepEqual(loopAgents([], loopPanes, loopSpaces, [], mark, new Set(["t1"])).added.map((a) => a.pinned), [true]);
  assert.deepEqual(loopAgents(loop, loopPanes, loopSpaces, [], [], new Set(["t2"])).added.map((a) => a.pinned), [false]);
  assert.deepEqual(loopAgents(loop, loopPanes, loopSpaces, []).added.map((a) => a.pinned), [false]);
});

test("a loop whose terminal reports for it is that terminal's row, and is not listed twice", () => {
  assert.deepEqual(loopAgents([{ root: "/r/a", terminal: "t1", silent: false }], loopPanes, loopSpaces, [{ address: "t1" }]), { added: [], unlisted: [], own: ["t1"], stale: [] });
});

test("a silent loop on a terminal that another program reports on gets a line of its own, and that row loses the loop's old label", () => {
  const { added, unlisted, own, stale } = loopAgents([{ root: "/r/a", terminal: "t1", silent: true }], loopPanes, loopSpaces, [{ address: "t1" }]);
  assert.deepEqual([added, unlisted.map((l) => [l.name, l.pane]), own, stale], [[], [["r/a", "p1"]], [], ["t1"]]);
  // The next loop there, in front, is the row: its label is its own.
  const both = loopAgents([{ root: "/r/a", terminal: "t1", silent: true }, { root: "/r/b", terminal: "t1", silent: false }], loopPanes, loopSpaces, [{ address: "t1" }]);
  assert.deepEqual([both.unlisted.map((l) => l.name), both.own, both.stale], [["r/a"], ["t1"], []]);
});

test("a terminal has one row: the second loop on it gets a line of its own", () => {
  const { added, unlisted, stale } = loopAgents([{ root: "/r/a", terminal: "t1", silent: true }, { root: "/r/b", terminal: "t1", silent: true }], loopPanes, loopSpaces, []);
  assert.deepEqual([added.map((a) => a.address), unlisted.map((l) => [l.name, l.pane]), stale], [["t1"], [["r/b", "p1"]], []]);
});

test("a running loop whose terminal no tab shows stays a line of its own", () => {
  const { added, unlisted } = loopAgents([{ root: "/r/a", terminal: null, silent: true }], loopPanes, loopSpaces, []);
  assert.deepEqual([added.length, unlisted[0].name, unlisted[0].pane], [0, "r/a", null]);
});

test("a loop started outside Herdr is not put on a mod pane", () => {
  const panes = [{ pane: "pm", terminal: null, mod: "markdown-panel", tab: "tb", title: "notes", focused: false }, ...loopPanes];
  const { added, unlisted } = loopAgents([{ root: "/r/a", terminal: null, silent: true }], panes, loopSpaces, []);
  assert.deepEqual([added.length, unlisted[0]?.name], [0, "r/a"]);
});

test("a loop the registry lists no more has ended; a pid that comes again is another loop", () => {
  const seen = [{ pid: 7, started_at: "a" }, { pid: 8, started_at: "b" }];
  assert.deepEqual(endedLoops(seen, [{ pid: 8, started_at: "b" }]), [seen[0]]);
  assert.deepEqual(endedLoops(seen, [{ pid: 7, started_at: "later" }, { pid: 8, started_at: "b" }]), [seen[0]]);
});

test("a terminal reports when it lives and has a status word, with a pane or without one", () => {
  const all = [{ address: "t1", state: "live", status: "working" }, { address: "t2", state: "live", status: "idle" }, { address: "t3", state: "live", status: null },
    { address: "t4", state: "live" }, { address: "t5", state: "finished", status: "done" }, { address: "t6", state: "live", status: "error" },
    { address: "t7", state: "live", status: "blocked" }, { address: "t8", state: "live", status: "done" }];
  assert.deepEqual([...reporting(all)], ["t1", "t2", "t7", "t8"]);
});

test("a loop is left behind when its terminal wears the loop's label and reports no more; a terminal with no label is your own stop", () => {
  const worn = { "buvis.loop": "autoclaude" }, loop = (pid, terminal, silent = false) => ({ pid, started_at: "a", terminal, silent });
  const seen = [loop(1, "t1"), loop(2, "t2"), loop(3, "t3"), loop(4, "t4"), loop(5, "t5", true), loop(6, null), loop(7, "t7")];
  const all = [
    { address: "t1", state: "live", labels: worn }, // tracon was left with q
    { address: "t2", state: "live", labels: worn, status: "working" }, // the loop is in front
    { address: "t3", state: "live", labels: {} }, // Ctrl-C or Enter: the label went first, the status after it
    { address: "t4", state: "finished", labels: worn }, // the terminal ended: the read of the registry marks it
    { address: "t5", state: "live", labels: worn },
    { address: "t7", state: "live" },
  ];
  const next = leftLoops(seen, all);
  assert.deepEqual(next.map((l) => [l.pid, l.silent]), [[1, true], [2, false], [3, false], [4, false], [5, true], [6, false], [7, false]]);
  // The other loops are the same objects, and a second look gives the same list: nothing to write.
  assert.deepEqual([next[1] === seen[1], next[4] === seen[4], leftLoops(next, all) === next, leftLoops(seen, []) === seen], [true, true, true, true]);
});

test("a loop is silent when its terminal reports no status, and stays so", () => {
  const loop = { pid: 7, started_at: "a", terminal: "t1" }, reports = new Set(["t1"]);
  assert.deepEqual(silentLoops([loop], [], reports), [{ ...loop, silent: false }]);
  assert.deepEqual(silentLoops([loop], [], new Set()), [{ ...loop, silent: true }]);
  // It was silent at the last read: what reports there now is another program.
  assert.deepEqual(silentLoops([loop], [{ ...loop, silent: true }], reports), [{ ...loop, silent: true }]);
  // Another run with the same pid is another loop.
  assert.deepEqual(silentLoops([loop], [{ ...loop, started_at: "before", silent: true }], reports), [{ ...loop, silent: false }]);
  // A loop that began outside Herdr has no terminal to speak for it.
  assert.deepEqual(silentLoops([{ ...loop, terminal: null }], [], reports).map((l) => l.silent), [true]);
});

test("a stopped loop needs no mark only where its shell tells you itself", () => {
  const loop = { terminal: "t1", silent: false }, on = new Set(["t1"]), off = new Set();
  // The shell holds the end until Enter, and a row shows it.
  assert.equal(shellSpeaks(loop, { shows: on, paned: off, witnessed: false }), true);
  // Your own Ctrl-C: a tab shows the terminal, and this sidebar saw the loop run.
  assert.equal(shellSpeaks(loop, { shows: off, paned: on, witnessed: true }), true);
  // Its terminal ended with it or has no pane, or nobody saw it stop.
  assert.equal(shellSpeaks(loop, { shows: off, paned: off, witnessed: true }), false);
  assert.equal(shellSpeaks(loop, { shows: off, paned: on, witnessed: false }), false);
  // A silent loop, or one that an older build saw run: no shell spoke for it.
  assert.equal(shellSpeaks({ terminal: "t1", silent: true }, { shows: on, paned: on, witnessed: true }), false);
  assert.equal(shellSpeaks({ terminal: "t1" }, { shows: on, paned: on, witnessed: true }), false);
});

test("the last session row of a metrics file counts, not a row of another kind after it", () => {
  const session = { ts_end: 2000, signal: "done" };
  const text = [{ ts_end: 1000, signal: "continue" }, session, { event: "review_converged", ts: 2000 }].map((r) => JSON.stringify(r)).join("\n");
  assert.deepEqual(lastSession(`${text}\n`), session);
  // A row that was not written whole is no row.
  assert.deepEqual(lastSession(`${JSON.stringify(session)}\n{"ts_end":3000,"sig`), session);
  assert.equal(lastSession(""), null);
  assert.equal(lastSession(JSON.stringify({ event: "review_converged", ts: 2000 })), null);
});

test("a stopped loop is done only when its last session drained the backlog", () => {
  const started = 1_000_000, row = (signal, more = {}) => ({ ts_end: 2000, signal, ...more });
  assert.deepEqual(loopOutcome({ paused: false, rows: [row("done")], started }), { state: "done", at: 2_000_000 });
  assert.equal(loopOutcome({ paused: false, rows: [row("instant_exit", { then: "done" })], started }).state, "done");
  // Stopped in the middle, died, or paused for you: it needs you.
  assert.equal(loopOutcome({ paused: false, rows: [row("continue")], started }).state, "blocked");
  assert.equal(loopOutcome({ paused: false, rows: [row("instant_exit", { then: "continue" })], started }).state, "blocked");
  assert.equal(loopOutcome({ paused: false, rows: [row("died")], started }).state, "blocked");
  assert.equal(loopOutcome({ paused: true, rows: [row("done")], started }).state, "blocked");
});

test("a row from before the loop began does not make it done", () => {
  assert.deepEqual(loopOutcome({ paused: false, rows: [{ ts_end: 500, signal: "done" }], started: 1_000_000 }), { state: "blocked", at: null });
  assert.deepEqual(loopOutcome({ paused: false, rows: [null], started: 1_000_000 }), { state: "blocked", at: null });
});

test("of the two metrics files, the newer row says how the loop ended", () => {
  const rows = [{ ts_end: 2000.5, signal: "done" }, { ts_end: 3000, signal: "continue" }];
  assert.deepEqual(loopOutcome({ paused: false, rows, started: 1_000_000 }), { state: "blocked", at: 3_000_000 });
  assert.deepEqual(loopOutcome({ paused: false, rows: [...rows].reverse(), started: 1_000_000 }), { state: "blocked", at: 3_000_000 });
});

test("a stopped loop keeps a row with how it ended, since it ended", () => {
  const { added } = loopAgents([], loopPanes, loopSpaces, [], [{ terminal: "t1", root: "/r/a", state: "done", at: 5 }]);
  assert.deepEqual([added[0].address, added[0].space, added[0].status, added[0].since], ["t1", "s1", "done", 5]);
});

test("a stopped loop whose terminal has another's row keeps a line of its own, with the pane to go to", () => {
  const mark = { terminal: "t1", root: "/r/a", state: "blocked", at: 5 };
  // Another program reports there.
  const beside = loopAgents([], loopPanes, loopSpaces, [{ address: "t1" }], [mark]);
  assert.deepEqual([beside.added, beside.unlisted.map((l) => [l.name, l.state, l.pane])], [[], [["r/a", "blocked", "p1"]]]);
  // A loop runs there: the row is the running loop's.
  const under = loopAgents([{ root: "/r/b", terminal: "t1", silent: true }], loopPanes, loopSpaces, [], [mark]);
  assert.deepEqual([under.added.map((a) => a.status), under.unlisted.map((l) => [l.name, l.state, l.pane])], [["working"], [["r/a", "blocked", "p1"]]]);
});

test("a stopped loop that no tab shows keeps a line of its own, with how it ended", () => {
  // Its pane was closed while it ran, or it began outside Herdr.
  for (const terminal of ["gone", null]) {
    const { added, unlisted } = loopAgents([], loopPanes, loopSpaces, [], [{ terminal, root: "/r/a", state: "done", at: 5 }]);
    assert.deepEqual([added.length, unlisted.map((l) => [l.name, l.state, l.at, l.pane])], [0, [["r/a", "done", 5, null]]], String(terminal));
  }
});

test("a mark goes when a loop starts on its terminal or in its repo; a loop that ran beside it takes nothing", () => {
  const old = { terminal: "t1", root: "/r/a", state: "blocked", at: 1, seen: true }, other = { terminal: "t2", root: "/r/b", state: "done", at: 2, seen: false };
  const fresh = { terminal: "t1", root: "/r/c", state: "done", at: 3, seen: false };
  // With no loop that began since the last read, every mark stays: also two on one terminal.
  assert.deepEqual(keepMarks([old, other], [fresh], []), [old, other, fresh]);
  assert.deepEqual(keepMarks([old, other], [], [{ terminal: "t2", root: "/r/z" }]), [old]);
  // The repo's next loop runs on another terminal, or on none: the old end is no news.
  assert.deepEqual(keepMarks([old, other], [], [{ terminal: "t7", root: "/r/a" }, { terminal: null, root: "/r/b" }]), []);
  // A loop that stopped and began again between two reads: the new one takes the fresh mark too.
  assert.deepEqual(keepMarks([other], [fresh], [{ terminal: "t1", root: "/r/c" }]), [other]);
  // A loop with no terminal: its mark is its repo's.
  const bare = { terminal: null, root: "/r/a", state: "done", at: 4, seen: false };
  assert.deepEqual(keepMarks([bare], [], [{ terminal: null, root: "/r/q" }]), [bare]);
  assert.deepEqual(keepMarks([bare], [], [{ terminal: null, root: "/r/a" }]), []);
});

test("a mark stays until you have been on its terminal and left it", () => {
  const mark = { terminal: "t1", state: "done", at: 1, seen: false };
  // Not looked at: another pane is in front, or its own is with the window behind another app.
  assert.deepEqual(lookAtMarks([mark], "t2", true), [mark]);
  assert.deepEqual(lookAtMarks([mark], "t1", false), [mark]);
  const seen = lookAtMarks([mark], "t1", true);
  assert.deepEqual(seen, [{ ...mark, seen: true }]);
  // Still on it: the row stays, as a finished agent's does. Leaving ends it.
  assert.deepEqual(lookAtMarks(seen, "t1", false), seen);
  assert.deepEqual(lookAtMarks(seen, "t2", true), []);
  // A mark with no terminal has no pane to look at, also when no terminal is in front.
  const bare = { terminal: null, root: "/r/a", state: "done", at: 1, seen: false };
  assert.deepEqual(lookAtMarks([bare], null, true), [bare]);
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

import { appOf, appsOf, hiddenApp } from "../mods/my-space-folders/agents.js";

test("the agent program filter hides an agent by its program, but keeps the one you are on, and a program that is no agent has no chip", () => {
  const ag = (key, more = {}) => ({ program: { key, agent: true }, ...more });
  assert.equal(appOf(ag("codex")), "codex");
  assert.equal(appOf({ program: { key: "agent", agent: true } }), null, "an agent that the table does not list");
  assert.equal(appOf({ program: { key: "nvim", agent: false } }), null);
  assert.deepEqual(appsOf(["pi", "zed", "claude", "kiro", "claude"]), ["claude", "kiro", "pi", "zed"]);
  assert.equal(hiddenApp(ag("claude"), ["claude"]), true);
  assert.equal(hiddenApp(ag("codex"), ["claude"]), false);
  for (const own of [{ focused: true }, { held: true }, { pinned: true }]) assert.equal(hiddenApp(ag("claude", own), ["claude"]), false);
  assert.equal(guest(ag("claude", { focused: true }), [], false, ["claude"]), true, "in view only because you are on it: dimmed");
});
