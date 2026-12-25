// Rule: two spaces that show one name are one too many. The later one gets a merge
// button, and a click moves its terminals to the first one. When the two are one place,
// one of them goes into the other by itself after a wait, out of the person's view.
// Here: the logic (mods/my-space-folders/twins.js). The sidebar that uses it: sidebar-twins-view.test.mjs.
// Run: node --test tests/sidebar-twins.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { herdr, pair, others, full } from "./twins-host.mjs";
import { twins, mergeSpaces, nextMerge, TIMEOUT_MS, POLL_MS, SETTLE_MS } from "../mods/my-space-folders/twins.js";

const row = (id, name, more = {}) => ({ w: { id, name, machine: more.machine ?? null }, automation: more.automation });

test("the later spaces that show one name are twins of the first", () => {
  const found = twins([row("a", "notes"), row("b", "gems"), row("c", "notes"), row("d", "notes")]);
  assert.deepEqual([...found], [["c", "a"], ["d", "a"]]);
});

test("spaces with names of their own are no twins", () => {
  assert.deepEqual([...twins([row("a", "notes"), row("b", "notes-review"), row("c", "Notes")])], []);
});

test("an automation's run is no twin and no first: its row shows the automation's name", () => {
  const found = twins([row("run", "notes", { automation: "weekly digest" }), row("a", "notes"), row("b", "notes")]);
  assert.deepEqual([...found], [["b", "a"]]);
});

test("a space on another machine is no twin and no first: a terminal cannot move between machines", () => {
  const found = twins([row("vps/a", "notes", { machine: "vps" }), row("a", "notes"), row("vps/b", "notes", { machine: "vps" }), row("b", "notes")]);
  assert.deepEqual([...found], [["b", "a"]]);
});

const merge = (h, io = h.host) => mergeSpaces({ from: "second", to: "first" }, io);

test("a merge moves every terminal to the first space, tab by tab, and the emptied space closes", async () => {
  const h = herdr(pair());
  const result = await merge(h);
  assert.deepEqual(h.look(), { first: [[null, ["t0"]], ["review", ["t1", "logs"]], [null, ["t3"]]] });
  assert.deepEqual(result, { moved: 3, stayed: 0, ended: [], front: "t3", stopped: false });
  assert.deepEqual(h.host.panes().map((p) => p.terminal), ["t0", "t1", "t2", "t3"], "the panes of a tab stay together, in order");
});

test("a pane that goes a moment after the park, and comes a moment after the labels, is waited for", async () => {
  const h = herdr(pair(), { lag: 3 });
  assert.deepEqual(await merge(h), { moved: 3, stayed: 0, ended: [], front: "t3", stopped: false });
  assert.deepEqual(h.look(), { first: [[null, ["t0"]], ["review", ["t1", "logs"]], [null, ["t3"]]] });
});

test("a terminal that has its new pane has moved, whatever herdr-core said about the labels", async () => {
  const h = herdr(pair());
  // The call fails at once, and the pane is there all the same.
  const io = { ...h.host, hc: (args) => { h.host.hc(args); return { then: (done) => done({ code: 1, stdout: "", stderr: "odd" }) }; } };
  assert.deepEqual(await merge(h, io), { moved: 3, stayed: 0, ended: [], front: "t3", stopped: false });
});

test("a tab and a pane keep the name that a person gave them", async () => {
  const h = herdr(pair());
  await merge(h);
  assert.deepEqual(h.ran("tab.rename").map((a) => a.name), ["review"], "only the named tab is renamed");
  assert.deepEqual(h.ran("pane.rename").map((a) => a.name), ["logs"]);
});

test("the tab that the old space showed is in front after the merge", async () => {
  const h = herdr(pair());
  await merge(h);
  assert.deepEqual(h.ran("pane.focus"), [{ terminal: "t3" }]);
});

test("a merge that nobody asked for leaves the view alone, and still says which terminal the old space showed", async () => {
  const h = herdr(pair());
  const result = await mergeSpaces({ from: "second", to: "first", quiet: true }, h.host);
  assert.deepEqual(Object.keys(h.look()), ["first"]);
  assert.deepEqual(h.ran("pane.focus"), []);
  assert.equal(result.front, "t3");
});

// The person goes to the space `id` while the terminal t2 moves.
const comes = (h, id) => ({ ...h.host, run(name, args) {
  if (name === "terminal.park" && args.terminal === "t2") h.show(id);

  return h.host.run(name, args);
} });

test("a merge that nobody asked for stops before the next tab when the person comes to one of the two", async () => {
  for (const id of ["second", "first"]) {
    const h = herdr(pair());
    const result = await mergeSpaces({ from: "second", to: "first", quiet: true }, comes(h, id));
    assert.deepEqual(result, { moved: 2, stayed: 0, ended: [], front: "t1", stopped: true }, id);
    assert.deepEqual(h.look(), { first: [[null, ["t0"]], ["review", ["t1", "logs"]]], second: [[null, ["t3"]]] }, "the tab on its way is not torn apart");
  }
});

test("a merge from the button goes on when the person comes: they asked for it", async () => {
  const h = herdr(pair());
  const result = await mergeSpaces({ from: "second", to: "first" }, comes(h, "second"));
  assert.deepEqual(result, { moved: 3, stayed: 0, ended: [], front: "t3", stopped: false });
});

test("a merge says when a tab is whole in its new place, with its old and its new id", async () => {
  // The tab s3 holds a panel and stays. t3, the only terminal of the tab s2, ends on its way.
  const spaces = pair();
  spaces[1].tabs.push({ id: "s3", panes: [{ pane: "p4", mod: "folio" }] });
  const h = herdr(spaces), landed = [];
  const io = { ...h.host, run: (name, args) => (name === "terminal.park" && args.terminal === "t3" ? h.exit("t3") : h.host.run(name, args)),
    landed: async (was, now) => { landed.push([was, now, h.host.panes().filter((p) => p.tab === now).map((p) => p.terminal)]); } };
  await mergeSpaces({ from: "second", to: "first" }, io);
  assert.equal(landed.length, 1);
  assert.deepEqual([landed[0][0], landed[0][2]], ["s1", ["t1", "t2"]]);
  assert.match(landed[0][1], /^merge-s1-/);
});

test("a panel cannot move: a tab that holds one stays whole, and its space stays open", async () => {
  const spaces = pair();
  spaces[1].tabs.push({ id: "s3", name: "notes", panes: [{ pane: "p4", terminal: "t4" }, { pane: "p5", mod: "folio" }] });
  const h = herdr(spaces);
  const result = await merge(h);
  assert.deepEqual(h.look().second, [["notes", ["t4", "folio"]]], "the terminal beside the panel stays with it");
  assert.deepEqual(result, { moved: 3, stayed: 1, ended: [], front: "t3", stopped: false });
});

test("when the tab in front stays, the first tab that moved is in front", async () => {
  const spaces = pair();
  spaces[1].tabs[1].panes.push({ pane: "p5", mod: "folio" });
  const h = herdr(spaces);
  await merge(h);
  assert.deepEqual(h.ran("pane.focus"), [{ terminal: "t1" }]);
});

// t2 ends while t1 moves.
const t2Ends = (h) => ({ ...h.host, run(name, args) {
  if (name === "terminal.park" && args.terminal === "t1") h.exit("t2");

  return h.host.run(name, args);
} });

test("a terminal that closed before its turn is named, and the tabs after it still move", async () => {
  const h = herdr(pair());
  assert.deepEqual(await merge(h, t2Ends(h)), { moved: 2, stayed: 0, ended: ["t2"], front: "t3", stopped: false });
  assert.deepEqual(h.look(), { first: [[null, ["t0"]], ["review", ["t1"]], [null, ["t3"]]] });
});

test("a merge that fails still names the terminals that closed before the failure", async () => {
  // Then the first space does not take t3.
  const h = herdr(pair(), { refuse: full("t3") });
  await assert.rejects(merge(h, t2Ends(h)), /^Error: t2 closed during the merge\. no such space\. t3 is back in its tab\.$/);
});

test("a merge that fails says what moved before the failure: how many terminals, and a terminal that leads to them", async () => {
  // The first space does not take t3 (the tab before it is whole there), t2 (its tab is torn), or any terminal.
  for (const [refused, moved, front] of [["t3", 2, "t1"], ["t2", 1, "t1"], [undefined, 0, null]]) {
    const h = herdr(pair(), { refuse: full(refused) });
    await assert.rejects(merge(h), (e) => { assert.deepEqual([e.moved, e.front], [moved, front], `refused: ${refused ?? "all"}`); return true; });
  }
});

test("a terminal whose program ends during its own move is named, with no error, and the rest still moves", async () => {
  // Gone from Herdr's list, or still in it and not live.
  for (const listed of [false, true]) {
    const h = herdr(pair());
    // t1 ends at the moment it is parked: its pane goes, and herdr-core does not know it any more.
    const io = { ...h.host, run: (name, args) => (name === "terminal.park" && args.terminal === "t1" ? h.exit("t1") : h.host.run(name, args)),
      terminals: () => [...h.host.terminals(), ...(listed ? [{ address: "t1", state: "exited" }] : [])] };
    assert.deepEqual(await merge(h, io), { moved: 2, stayed: 0, ended: ["t1"], front: "t3", stopped: false });
    assert.deepEqual(h.look(), { first: [[null, ["t0"]], ["review", ["logs"]], [null, ["t3"]]] });
  }
});

test("Herdr's list without this computer's terminals does not say that a terminal ended: the merge fails, with the command", async () => {
  // Empty until the core answers, or with another machine's terminals alone.
  for (const list of [[], [{ address: "hall/t1", state: "exited" }, { address: "hall/t7", state: "live" }]]) {
    const h = herdr(pair());
    await assert.rejects(merge(h, { ...h.host, terminals: () => list, hc: async () => { throw new Error("no core"); } }),
      /^Error: no core\. The way back failed too \(no core\)\. t1 runs without a pane: hc label t1 herdr\.space=second herdr\.tab=s1$/);
  }
});

test("a terminal that Herdr's list does not have still goes back to its tab: a wrong list must not leave it without a pane", async () => {
  const h = herdr(pair(), { refuse: full("t1") });
  await assert.rejects(merge(h, { ...h.host, terminals: () => [{ address: "t9", state: "live" }] }), /^Error: no such space\. t1 is back in its tab\.$/);
  assert.equal(h.host.panes().find((p) => p.terminal === "t1").tab, "s1");
});

test("a terminal whose program ends on its way back is named, and not said to run without a pane", async () => {
  const h = herdr(pair(), { refuse: full("t1") });
  // The first space does not take t1, and its program ends before the labels of its old tab arrive.
  const io = { ...h.host, hc(args) {
    if (args[1] === "t1" && args[2] === "herdr.space=second") h.exit("t1");

    return h.host.hc(args);
  } };
  assert.deepEqual(await merge(h, io), { moved: 2, stayed: 0, ended: ["t1"], front: "t3", stopped: false });
  assert.deepEqual(h.look(), { first: [[null, ["t0"]], ["review", ["logs"]], [null, ["t3"]]] });
});

test("a terminal that does not leave its tab: the merge stops, and the error says how to get it back if it goes later", async () => {
  // Also when Herdr's list does not have the terminal: its pane is the proof that it runs.
  for (const list of [null, [{ address: "t9", state: "live" }]]) {
    const h = herdr(pair());
    const stuck = { ...h.host, run: (name, args) => (name === "terminal.park" ? null : h.host.run(name, args)), ...(list ? { terminals: () => list } : {}) };
    await assert.rejects(merge(h, stuck),
      /^Error: t1 did not leave its tab\. If its pane goes later: hc label t1 herdr\.space=second herdr\.tab=s1$/);
    assert.deepEqual(h.log, [], "no labels were written");
  }
});

test("a terminal that the first space does not take goes back to its tab, with no wait for a pane that cannot come", async () => {
  const h = herdr(pair(), { refuse: full("t1") });
  let slept = 0;
  await assert.rejects(merge(h, { ...h.host, sleep: async (ms) => { slept += ms; } }), /^Error: no such space\. t1 is back in its tab\.$/);
  assert.deepEqual(h.host.panes().find((p) => p.terminal === "t1").tab, "s1");
  assert.deepEqual(h.look().first, [[null, ["t0"]]], "nothing else moved");
  assert.deepEqual(h.ran("pane.focus"), []);
  assert.ok(slept < TIMEOUT_MS, `a refusal ends the wait at once (waited ${slept} ms)`);
});

test("a terminal that goes back gets the names of its pane, its tab and its space back", async () => {
  // The only pane of the only tab: the park closes the tab and the space, and the way back makes them new.
  const spaces = [pair()[0], { id: "second", name: "notes", named: true, tabs: [{ id: "s1", name: "review", panes: [{ pane: "p1", terminal: "t1", name: "logs" }] }] }];
  const h = herdr(spaces, { refuse: full() });
  await assert.rejects(merge(h), /t1 is back in its tab\.$/);
  assert.deepEqual(h.look().second, [["review", ["logs"]]]);
  assert.equal(h.host.spaces().find((s) => s.id === "second").name, "notes");
});

test("a tab and a space without a name get none on the way back", async () => {
  // t3 is the last pane of the unnamed tab s2, in a space that follows its first terminal's repo.
  const h = herdr(pair(), { refuse: full("t3") });
  await assert.rejects(merge(h), /t3 is back in its tab\.$/);
  assert.deepEqual(h.ran("tab.rename").filter((a) => a.id === "s2"), []);
  assert.deepEqual(h.ran("space.rename"), []);
});

test("a terminal that comes back in another tab: the error does not say that it is in its tab, and no tab is renamed", async () => {
  const h = herdr(pair(), { refuse: full() });
  // The way back lands in a tab that the labels did not ask for.
  const io = { ...h.host, hc: ([command, terminal, space, tab]) => h.host.hc([command, terminal, space, tab === "herdr.tab=s1" ? "herdr.tab=elsewhere" : tab]) };
  await assert.rejects(merge(h, io), /^Error: no such space\. t1 has a pane again, in another tab\.$/);
  assert.deepEqual(h.ran("tab.rename"), []);
});

test("a terminal that cannot go back either: the error gives both reasons and the command that brings it back", async () => {
  const h = herdr(pair(), { refuse: (terminal, to) => (terminal !== "t1" ? null : to.space === "first" ? "no such space" : "core is away") });
  await assert.rejects(merge(h),
    /^Error: no such space\. The way back failed too \(core is away\)\. t1 runs without a pane: hc label t1 herdr\.space=second herdr\.tab=s1$/);
});

test("a herdr-core call that fails keeps its reason, and gets words when it has none", async () => {
  const thrown = (reason) => async () => { throw reason; };
  const cases = [[thrown("socket closed"), "socket closed"], [thrown(""), "herdr-core did not answer"], [thrown(new Error("no core")), "no core"],
    [async () => ({ code: 1, stdout: "", stderr: "" }), "herdr-core refused the labels"]];

  for (const [hc, words] of cases) {
    const h = herdr(pair());
    await assert.rejects(merge(h, { ...h.host, hc }),
      new RegExp(`^Error: ${words}\\. The way back failed too \\(${words}\\)\\. t1 runs without a pane: hc label t1 `));
  }
});

test("a terminal that never shows up again, or a herdr-core call that never ends, is not waited for longer than the timeout", async () => {
  for (const hc of [async () => ({ code: 0, stdout: "", stderr: "" }), () => new Promise(() => {})]) {
    const h = herdr(pair());
    let slept = 0;
    await assert.rejects(merge(h, { ...h.host, hc, sleep: async (ms) => { slept += ms; } }), /^Error: Herdr did not show t1 again\. The way back failed too /);
    assert.equal(slept, 2 * TIMEOUT_MS, "one wait for the move, one for the way back");
  }
  assert.ok(TIMEOUT_MS % POLL_MS === 0);
});

test("a space on another machine is refused before anything moves, as the source and as the target", async () => {
  for (const remote of [0, 1]) {
    const spaces = pair();
    spaces[remote].machine = "vps";
    const h = herdr(spaces);
    await assert.rejects(merge(h), /another machine/);
    assert.deepEqual(h.log, []);
  }
});

test("a space that closed meanwhile is refused before anything moves", async () => {
  const h = herdr(pair());
  await assert.rejects(mergeSpaces({ from: "second", to: "gone" }, h.host), /is gone/);
  await assert.rejects(mergeSpaces({ from: "second", to: "second" }, h.host), /is gone/);
  assert.deepEqual(h.log, []);
});

// ---- two spaces merge by themselves: the rule

// A space called notes with one tab for each of these folders, and a terminal in each tab.
const at = (id, cwds, more = {}) => ({ id, name: "notes", ...more,
  tabs: cwds.map((cwd, n) => ({ id: `${id}-${n}`, panes: [{ pane: `${id}-p${n}`, terminal: `${id}-t${n}`, cwd }] })) });
const space = (id, terminals, more) => at(id, Array(terminals).fill("/work"), more);
// What the sidebar gives the rule: the rows in order, each with its twin, and what Herdr
// says beside them. Here every space is in the checkout /work, and the keyboard is elsewhere.
function seen(h, more = {}) {
  const list = h.host.spaces().map((w) => ({ w })), same = twins(list);

  return [list.map((r) => ({ ...r, twin: same.get(r.w.id) ?? null })),
    { panes: h.host.panes(), terminals: h.host.terminals(), place: () => ({ at: "/work", repo: true }), typing: null, ...more }];
}
// What the rule kept when it saw the spaces come one by one, in the order of their rows:
// each later row has shown its name for a shorter time.
const inOrder = (h) => ({ names: new Map(h.host.spaces().map((s, n) => [s.id, { name: s.name, since: n - 1e6 }])) });
// The rule, look after look: each look gets what the look before it kept. A look answers
// with the pair to merge (the space that moves, the one that gets its tabs), else null.
function watch(h, more, kept = inOrder(h)) {
  return (now, other = more) => {
    kept = nextMerge(...seen(h, other), kept, now);

    return kept.pair && [kept.pair.from.id, kept.pair.to];
  };
}
const NOTES = ["second", "first"];

test("two spaces that show one name merge by themselves when they were one place, out of view, for the whole wait, and not before", () => {
  const look = watch(herdr(pair()));
  assert.deepEqual([look(0), look(SETTLE_MS - 1), look(SETTLE_MS)], [null, null, NOTES]);
});

test("the one that moves: the one without a given name, else the one that has shown the name for the shorter time, else the one with fewer terminals, else the later row", () => {
  const moves = (spaces, kept) => {
    const look = watch(herdr(spaces), undefined, kept);
    look(0);

    return look(SETTLE_MS);
  };
  const ages = (first, second) => ({ names: new Map([["first", { name: "notes", since: first }], ["second", { name: "notes", since: second }]]) });
  // A given name counts before all: the named one stays, also as the younger, the smaller and the later one.
  assert.deepEqual(moves([space("first", 3), space("second", 1, { named: true })], ages(-9, -1)), ["first", "second"]);
  assert.deepEqual(moves([space("first", 1, { named: true }), space("second", 3)], ages(-1, -9)), ["second", "first"]);
  // Then the time: the one with the younger name moves, also from the first row and with more terminals.
  assert.deepEqual(moves([space("first", 3), space("second", 1)], ages(-1, -9)), ["first", "second"]);
  assert.deepEqual(moves([space("first", 1), space("second", 3)], ages(-9, -1)), ["second", "first"]);
  // Then the size: both have shown the name for the same time, as after a start of the app.
  assert.deepEqual(moves([space("first", 1), space("second", 3)], {}), ["first", "second"]);
  assert.deepEqual(moves([space("first", 3), space("second", 1)], {}), ["second", "first"]);
  // Then the row.
  assert.deepEqual(moves([space("first", 2), space("second", 2)], {}), ["second", "first"]);
  // Two given names are no given name: the time decides.
  assert.deepEqual(moves([space("first", 1, { named: true }), space("second", 1, { named: true })], ages(-1, -9)), ["first", "second"]);
});

test("a space whose first terminal came by takes the name later: it goes into the one that is at home there, also from the first row", () => {
  const spaces = pair();
  spaces[0].name = "gems";
  const h = herdr(spaces), look = watch(h);
  look(0);
  // Its shell runs `cd` into the repo of the other one.
  h.host.run("space.rename", { id: "first", name: "notes" });
  assert.deepEqual([look(1000), look(1000 + SETTLE_MS - 1), look(1000 + SETTLE_MS)], [null, null, ["first", "second"]]);
});

test("a space that takes the name of two others goes into the first of them, after a wait of its own", () => {
  const h = herdr([{ id: "zero", name: "gems", tabs: [{ id: "z1", panes: [{ pane: "p8", terminal: "t8" }] }] }, ...pair()]), look = watch(h);
  look(0);
  h.host.run("space.rename", { id: "zero", name: "notes" });
  assert.deepEqual([look(SETTLE_MS / 2), look(SETTLE_MS), look(SETTLE_MS * 1.5)], [null, null, ["zero", "first"]]);
});

test("the wait starts again when the other one of the two is the one that moves by then", () => {
  // Both have shown the name for the same time: the smaller one moves.
  const h = herdr(pair()), look = watch(h, undefined, {});
  assert.equal(look(0), null);
  // Two terminals of the bigger one end: the two are of one size now, and the later row moves.
  h.exit("t2");
  h.exit("t3");
  assert.deepEqual([look(SETTLE_MS / 2), look(SETTLE_MS), look(SETTLE_MS * 1.5)], [null, null, NOTES]);
});

test("the wait starts again when the one that moves gets another target", () => {
  const a = space("a", 1), b = space("b", 1), c = space("c", 1);
  // The person drags the row of c above the row of a: b goes into c now, not into a.
  const before = herdr([a, c, b]), after = herdr([c, a, b]);
  let kept = nextMerge(...seen(before), { names: new Map([["a", { name: "notes", since: -3 }], ["c", { name: "notes", since: -2 }], ["b", { name: "notes", since: -1 }]]) }, 0);
  const pairs = [SETTLE_MS / 2, SETTLE_MS, SETTLE_MS * 1.5].map((now) => {
    kept = nextMerge(...seen(after), kept, now);

    return kept.pair && [kept.pair.from.id, kept.pair.to];
  });
  assert.deepEqual(pairs, [null, null, ["c", "a"]]);
});

test("two spaces are one place when their first terminals are in one checkout, else in one folder, and every terminal of both is there", () => {
  const A = "/a/notes", B = "/b/notes", repo = (top) => ({ at: top, repo: true }), plain = (dir, known) => ({ at: dir, repo: known ? false : null });
  const lost = { at: null, repo: null };
  const cases = [
    ["two checkouts that show one name", [[A], [B]], [repo(A), repo(B)], false],
    ["one checkout", [[A], [A]], [repo(A), repo(A)], true],
    ["one checkout, and terminals below its top", [[`${A}/src`], [A, `${A}/docs/x`]], [repo(A), repo(A)], true],
    ["a terminal of the one that moves is elsewhere", [[A], [A, B]], [repo(A), repo(A)], false],
    ["a terminal of the one that stays is elsewhere", [[A, B], [A]], [repo(A), repo(A)], false],
    ["a folder that only starts like the checkout", [[A], [A, `${A}-old`]], [repo(A), repo(A)], false],
    ["one folder that is no checkout", [[A], [A]], [plain(A, true), plain(A, true)], true],
    ["one folder, and git has not said what it is", [[A], [A]], [plain(A), plain(A)], true],
    ["a terminal below a folder that is no checkout", [[A], [A, `${A}/sub`]], [plain(A, true), plain(A, true)], false],
    ["a terminal below a folder, and git has not said what it is", [[A], [A, `${A}/sub`]], [plain(A), plain(A)], false],
    ["two folders", [[A], [B]], [plain(A, true), plain(B, true)], false],
    ["nobody knows where the one that moves is", [[A], [null]], [repo(A), lost], false],
    ["nobody knows where the one that stays is", [[null], [A]], [lost, repo(A)], false],
    ["nobody knows where the two are", [[null], [null]], [lost, lost], false],
  ];

  for (const [what, cwds, spots, merges] of cases) {
    const look = watch(herdr([at("first", cwds[0]), at("second", cwds[1])]), { place: (w) => spots[w.id === "first" ? 0 : 1] });
    assert.deepEqual([look(0), look(SETTLE_MS)], [null, merges ? NOTES : null], what);
  }
});

test("a given name makes one place of two: the other one is at its place with every terminal, and the named one's first terminal is there too, or in a folder above it that is in no repo", () => {
  const A = "/code/notes", repo = (top) => ({ at: top, repo: true }), above = { at: "/code", repo: false };
  const cases = [
    ["the named one is in the folder above, and git says that this is no repo", ["/code"], [A, `${A}/src`], above, repo(A), true],
    ["the named one is two folders above", ["/x"], [`/x${A}`], { at: "/x", repo: false }, repo(`/x${A}`), true],
    ["the named one is in a folder that is in no repo, and not above", ["/elsewhere"], [A], { at: "/elsewhere", repo: false }, repo(A), false],
    ["the folder of the named one only starts like the folder above", ["/cod"], [A], { at: "/cod", repo: false }, repo(A), false],
    ["the named one's first terminal is in the same checkout, and another one of it is elsewhere", [`${A}/docs`, "/elsewhere"], [A], repo(A), repo(A), true],
    ["the named one is in another checkout", ["/code/other"], [A], repo("/code/other"), repo(A), false],
    ["git has not said whether the named one is in a repo", ["/code"], [A], { at: "/code", repo: null }, repo(A), false],
    ["a terminal of the other one is elsewhere", ["/code"], [A, "/code/other"], above, repo(A), false],
    ["nobody knows where the other one is", ["/code"], [null], above, { at: null, repo: null }, false],
  ];

  for (const [what, namedCwds, plainCwds, namedSpot, plainSpot, merges] of cases) {
    for (const namedFirst of [true, false]) {
      const named = at("named", namedCwds, { named: true }), plain = at("plain", plainCwds);
      const look = watch(herdr(namedFirst ? [named, plain] : [plain, named]), { place: (w) => (w.id === "named" ? namedSpot : plainSpot) });
      assert.deepEqual([look(0), look(SETTLE_MS)], [null, merges ? ["plain", "named"] : null], `${what}; the named one is the ${namedFirst ? "first" : "later"} row`);
    }
  }
  // Two given names are no given name: two places stay two.
  const both = watch(herdr([at("plain", [A], { named: true }), at("named", ["/code"], { named: true })]), { place: (w) => (w.id === "named" ? above : repo(A)) });
  assert.deepEqual([both(0), both(SETTLE_MS)], [null, null]);
});

test("the two wait while one of them is in view, and their wait starts when the person leaves it", () => {
  // No tab leaves the space that the person looks at, and none comes into it.
  for (const id of ["second", "first"]) {
    const h = herdr([...pair(), ...others()]), look = watch(h);
    h.show(id);
    assert.deepEqual([look(0), look(SETTLE_MS * 2)], [null, null], id);
    h.show("other");
    assert.deepEqual([look(SETTLE_MS * 2 + 1), look(SETTLE_MS * 3), look(SETTLE_MS * 3 + 1)], [null, null, NOTES], id);
  }
});

test("a visit to one of the two starts their wait again", () => {
  for (const id of ["second", "first"]) {
    const h = herdr([...pair(), ...others()]), look = watch(h);
    look(0);
    h.show(id);
    look(SETTLE_MS / 2);
    h.show("other");
    assert.deepEqual([look(SETTLE_MS), look(SETTLE_MS * 2 - 1), look(SETTLE_MS * 2)], [null, null, NOTES], id);
  }
});

test("the two wait while the keyboard is in a terminal of the one that moves: a window can show a terminal of a space that is out of view", () => {
  const h = herdr(pair()), look = watch(h, { typing: "t2" });
  assert.deepEqual([look(0), look(SETTLE_MS)], [null, null]);
  assert.deepEqual([look(SETTLE_MS + 1, {}), look(SETTLE_MS * 2 + 1, {})], [null, NOTES]);
  // The keyboard in the one that stays holds nothing: its terminals stay where they are.
  const other = watch(herdr(pair()), { typing: "t0" });
  assert.deepEqual([other(0), other(SETTLE_MS)], [null, NOTES]);
});

test("nothing merges by itself while Herdr does not know every terminal of the two: an automation's run is not known as one before that", () => {
  const h = herdr(pair()), all = h.host.terminals(), panes = h.host.panes();
  const gaps = {
    "the core has not answered": { terminals: [] },
    "a terminal of the one that stays is not listed": { terminals: all.filter((t) => t.address !== "t0") },
    "a terminal of the one that moves is listed, and not live": { terminals: all.map((t) => (t.address === "t3" ? { ...t, state: "exited" } : t)) },
    "a tab of the one that stays has no pane yet": { panes: panes.filter((p) => p.tab !== "f1") },
    "a tab of the one that moves has no pane yet": { panes: panes.filter((p) => p.tab !== "s2") },
  };

  for (const [gap, data] of Object.entries(gaps)) {
    const look = watch(h, data);
    assert.deepEqual([look(0), look(SETTLE_MS)], [null, null], gap);
  }
});

test("a space whose tabs all hold a panel is left alone: nothing of it can move", () => {
  const spaces = pair();
  // A panel is in no folder, and that says nothing about the place of its space.
  spaces[1].tabs[0].panes.push({ pane: "p5", mod: "folio", cwd: null });
  const some = watch(herdr(spaces));
  assert.deepEqual([some(0), some(SETTLE_MS)], [null, NOTES], "one tab can move");
  spaces[1].tabs[1].panes.push({ pane: "p6", mod: "folio", cwd: null });
  const none = watch(herdr(spaces));
  assert.deepEqual([none(0), none(SETTLE_MS), none(SETTLE_MS * 9)], [null, null, null]);
});

test("a pair is tried once, and the try is not forgotten: what failed fails again, whichever of the two is the later row by then, and whatever the two showed meanwhile", () => {
  const h = herdr(pair());
  let kept = nextMerge(...seen(h), inOrder(h), 0);
  kept = nextMerge(...seen(h), kept, SETTLE_MS);
  assert.deepEqual([kept.pair.from.id, kept.pair.to], NOTES);
  assert.deepEqual(kept.tried, [NOTES], "the rule keeps the try itself");
  kept = nextMerge(...seen(h), kept, SETTLE_MS * 3);
  assert.equal(kept.pair, null);
  // A space that went back after a failed merge is a new space for Herdr, and comes last: the rows change places.
  const back = herdr([pair()[1], pair()[0]]);
  kept = nextMerge(...seen(back), kept, SETTLE_MS * 4);
  kept = nextMerge(...seen(back), kept, SETTLE_MS * 6);
  assert.equal(kept.pair, null);
  // Such a space can show another name for a moment (Herdr names it after its terminal, and a
  // given name comes back with a command of its own), or have no row yet: no pair at that look.
  back.host.run("space.rename", { id: "first", name: "new" });
  kept = nextMerge(...seen(back), kept, SETTLE_MS * 7);
  kept = nextMerge(...seen(herdr([pair()[1]])), kept, SETTLE_MS * 7 + 1000);
  assert.deepEqual(kept.why, []);
  back.host.run("space.rename", { id: "first", name: "notes" });
  kept = nextMerge(...seen(back), kept, SETTLE_MS * 8);
  kept = nextMerge(...seen(back), kept, SETTLE_MS * 10);
  assert.equal(kept.pair, null, "the pair is not tried again");
  assert.deepEqual(kept.why.map((pair) => pair.why), ["tried once: the merge button is left"]);
  // A try with another space does not count for this pair.
  const other = herdr(pair());
  kept = nextMerge(...seen(other), { ...inOrder(other), tried: [["second", "gone"], ["gone", "first"]] }, 0);
  assert.equal(nextMerge(...seen(other), kept, SETTLE_MS).pair?.to, "first");
});

test("one merge at a time, in the order of the rows", () => {
  const third = { id: "third", name: "notes", tabs: [{ id: "x1", panes: [{ pane: "p7", terminal: "t7" }] }] };
  const h = herdr([...pair(), third]);
  let kept = nextMerge(...seen(h), inOrder(h), 0);
  kept = nextMerge(...seen(h), kept, SETTLE_MS);
  assert.deepEqual([kept.pair.from.id, kept.pair.to], NOTES);
  assert.deepEqual([...kept.tried], [NOTES], "this look does not try the other pair");
});

test("the rule says for each pair what it waits for", () => {
  const h = herdr([...pair(), ...others()]);
  const why = (more, kept = inOrder(h)) => nextMerge(...seen(h, more), kept, 0).why;
  const says = (text) => [{ name: "notes", later: "second", first: "first", why: text }];
  assert.deepEqual(why(), says("waits: second goes into first"));
  assert.deepEqual(why({ place: (w) => ({ at: `/${w.id}`, repo: true }) }), says("not one place"));
  assert.deepEqual(why({ typing: "t1" }), says("in view, or the keyboard is there"));
  assert.deepEqual(why({ terminals: [] }), says("Herdr does not know every terminal of the two"));
  assert.deepEqual(why({}, { ...inOrder(h), tried: [NOTES] }), says("tried once: the merge button is left"));
  const stuck = pair();
  for (const tab of stuck[1].tabs) tab.panes.push({ pane: `${tab.id}-m`, mod: "folio" });
  const held = herdr(stuck);
  assert.deepEqual(nextMerge(...seen(held), inOrder(held), 0).why, says("no tab can move"));
});
