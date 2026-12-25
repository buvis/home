// Rule: two spaces that show one name are one too many. The later one gets a merge
// button, and a click moves its terminals to the first one.
// Run: node --test tests/sidebar-twins.test.mjs
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { installHost, expand, walk, makeCx, settle, hasSpinner, TASK_ERRORS } from "./harness.mjs";

// A stand-in for Herdr's spaces. `terminal.park` takes a terminal's pane away, and an empty
// tab and an empty space close. A label on a terminal without a pane gives it a new pane
// where the label says; a tab or a space that is not there is made, without a name.
// With `lag`, a pane goes and comes that many waits later, as in the app.
function herdr(spaces, { refuse = () => null, lag = 0 } = {}) {
  const model = structuredClone(spaces), parked = new Set(), ended = new Set(), log = [], due = [];
  const known = model.flatMap((s) => s.tabs.flatMap((t) => t.panes.map((p) => p.terminal))).filter(Boolean);
  let made = 0;
  const later = (apply) => (lag ? due.push({ left: lag, apply }) : apply());
  const drop = (terminal) => {
    const had = model.some((s) => s.tabs.some((t) => t.panes.some((p) => p.terminal === terminal)));
    for (const s of model) for (const t of s.tabs) t.panes = t.panes.filter((p) => p.terminal !== terminal);
    for (const s of model) s.tabs = s.tabs.filter((t) => t.panes.length);
    model.splice(0, model.length, ...model.filter((s) => s.tabs.length));

    return had;
  };
  const host = {
    spaces: () => model.map((s) => ({ id: s.id, name: s.name, named: Boolean(s.named), machine: s.machine ?? null, folder: "/work",
      tabs: s.tabs.map((t, i) => ({ id: t.id, name: t.name ?? String(i + 1), named: Boolean(t.name), active: Boolean(t.active), panes: t.panes.length })) })),
    panes: () => model.flatMap((s) => s.tabs.flatMap((t) => t.panes.map((p) => ({ terminal: null, name: null, cwd: null, ...p, tab: t.id })))),
    // A parked terminal stays in the list; one that ended is no longer in it, as in herdr-core.
    terminals: () => known.filter((address) => !ended.has(address)).map((address) => ({ address, state: "live" })),
    run(name, args) {
      log.push([name, args]);

      if (name === "terminal.park") later(() => { if (drop(args.terminal)) parked.add(args.terminal); });

      if (name === "space.rename") model.find((s) => s.id === args.id).name = args.name;

      if (name === "tab.rename") model.flatMap((s) => s.tabs).find((t) => t.id === args.id).name = args.name;

      if (name === "pane.rename") model.flatMap((s) => s.tabs).flatMap((t) => t.panes).find((p) => p.pane === args.pane).name = args.name;

      return null;
    },
    async hc([command, terminal, space, tab]) {
      const to = { space: space.split("=")[1], tab: tab.split("=")[1] };
      log.push([`hc ${command}`, terminal, to.space, to.tab]);
      const error = ended.has(terminal) ? `no terminal ${terminal}` : refuse(terminal, to);

      if (error) return { code: 1, stdout: "", stderr: error };

      later(() => {
        if (!parked.delete(terminal)) return;
        let s = model.find((x) => x.id === to.space);

        if (!s) model.push(s = { id: to.space, name: "new", tabs: [] });
        let t = s.tabs.find((x) => x.id === to.tab);

        if (!t) s.tabs.push(t = { id: to.tab, panes: [] });
        t.panes.push({ pane: `made-${++made}`, terminal });
      });

      return { code: 0, stdout: "", stderr: "" };
    },
    sleep: async () => { for (const wait of due.splice(0)) { if (--wait.left) due.push(wait); else wait.apply(); } },
  };
  // The program of a terminal ends: its pane goes with it.
  const exit = (terminal) => { ended.add(terminal); parked.delete(terminal); drop(terminal); };
  // What a person sees: each space, its tabs by name, and each tab's panes by name or content.
  const look = () => Object.fromEntries(model.map((s) => [s.id, s.tabs.map((t) => [t.name ?? null, t.panes.map((p) => p.name ?? p.terminal ?? p.mod)])]));

  return { host, log, look, exit, ran: (name) => log.filter(([n]) => n === name).map(([, args]) => args) };
}

const notes = [], state = new Map();
let live = herdr([]);
globalThis.localStorage = { getItem: () => null, setItem() {} };
installHost({ herdr: {
  spaces: () => live.host.spaces(), panes: () => live.host.panes(), terminals: () => live.host.terminals(),
  run: (...args) => live.host.run(...args), hc: (...args) => live.host.hc(...args),
  notify: (note) => notes.push(note), shared: (key) => state.get(key), setShared: (key, value) => state.set(key, value),
  layoutOptions: () => ({}), agents: () => [], focused: () => null,
} });
const { twins, mergeSpaces, TIMEOUT_MS, POLL_MS } = await import("../mods/my-space-folders/twins.js");
const { default: Spaces } = await import("../mods/my-space-folders/main.js");

beforeEach(() => { notes.length = TASK_ERRORS.length = 0; state.clear(); });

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

const pair = () => [
  { id: "first", name: "notes", tabs: [{ id: "f1", active: true, panes: [{ pane: "p0", terminal: "t0" }] }] },
  { id: "second", name: "notes", tabs: [
    { id: "s1", name: "review", panes: [{ pane: "p1", terminal: "t1" }, { pane: "p2", terminal: "t2", name: "logs" }] },
    { id: "s2", active: true, panes: [{ pane: "p3", terminal: "t3" }] },
  ] },
];
const merge = (h, io = h.host) => mergeSpaces({ from: "second", to: "first" }, io);
// The first space takes nothing, or not the one terminal.
const full = (only) => (terminal, to) => (to.space === "first" && (!only || terminal === only) ? "no such space" : null);

test("a merge moves every terminal to the first space, tab by tab, and the emptied space closes", async () => {
  const h = herdr(pair());
  const result = await merge(h);
  assert.deepEqual(h.look(), { first: [[null, ["t0"]], ["review", ["t1", "logs"]], [null, ["t3"]]] });
  assert.deepEqual(result, { moved: 3, stayed: 0, ended: [] });
  assert.deepEqual(h.host.panes().map((p) => p.terminal), ["t0", "t1", "t2", "t3"], "the panes of a tab stay together, in order");
});

test("a pane that goes a moment after the park, and comes a moment after the labels, is waited for", async () => {
  const h = herdr(pair(), { lag: 3 });
  assert.deepEqual(await merge(h), { moved: 3, stayed: 0, ended: [] });
  assert.deepEqual(h.look(), { first: [[null, ["t0"]], ["review", ["t1", "logs"]], [null, ["t3"]]] });
});

test("a terminal that has its new pane has moved, whatever herdr-core said about the labels", async () => {
  const h = herdr(pair());
  // The call fails at once, and the pane is there all the same.
  const io = { ...h.host, hc: (args) => { h.host.hc(args); return { then: (done) => done({ code: 1, stdout: "", stderr: "odd" }) }; } };
  assert.deepEqual(await merge(h, io), { moved: 3, stayed: 0, ended: [] });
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

test("a panel cannot move: a tab that holds one stays whole, and its space stays open", async () => {
  const spaces = pair();
  spaces[1].tabs.push({ id: "s3", name: "notes", panes: [{ pane: "p4", terminal: "t4" }, { pane: "p5", mod: "folio" }] });
  const h = herdr(spaces);
  const result = await merge(h);
  assert.deepEqual(h.look().second, [["notes", ["t4", "folio"]]], "the terminal beside the panel stays with it");
  assert.deepEqual(result, { moved: 3, stayed: 1, ended: [] });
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
  assert.deepEqual(await merge(h, t2Ends(h)), { moved: 2, stayed: 0, ended: ["t2"] });
  assert.deepEqual(h.look(), { first: [[null, ["t0"]], ["review", ["t1"]], [null, ["t3"]]] });
});

test("a merge that fails still names the terminals that closed before the failure", async () => {
  // Then the first space does not take t3.
  const h = herdr(pair(), { refuse: full("t3") });
  await assert.rejects(merge(h, t2Ends(h)), /^Error: t2 closed during the merge\. no such space\. t3 is back in its tab\.$/);
});

test("a terminal whose program ends during its own move is named, with no error, and the rest still moves", async () => {
  // Gone from Herdr's list, or still in it and not live.
  for (const listed of [false, true]) {
    const h = herdr(pair());
    // t1 ends at the moment it is parked: its pane goes, and herdr-core does not know it any more.
    const io = { ...h.host, run: (name, args) => (name === "terminal.park" && args.terminal === "t1" ? h.exit("t1") : h.host.run(name, args)),
      terminals: () => [...h.host.terminals(), ...(listed ? [{ address: "t1", state: "exited" }] : [])] };
    assert.deepEqual(await merge(h, io), { moved: 2, stayed: 0, ended: ["t1"] });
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
  assert.deepEqual(await merge(h, io), { moved: 2, stayed: 0, ended: ["t1"] });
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

// ---- the sidebar: the mark on the row, and the click

function sidebar(spaces, options) {
  live = herdr(spaces, options);
  const ids = live.host.spaces().map((s) => s.id);

  return Object.assign(new Spaces(), { shown: new Set(ids), born: {}, git: {}, folderIcon: {}, pressed: null, over: null,
    hoveredSpace: null, front: null, ag: { out: new Set(), bySpace: new Map() } });
}
const has = (node, id) => node.calls?.some(([name, args]) => name === "id" && args[0] === id);
const drawn = (view, r) => expand(view.row({ ...r, folder: null, nested: false }, {}, []));
const button = (view, r) => walk(drawn(view, r)).find((node) => has(node, `merge-${r.w.id}`));
const ring = (view, r) => hasSpinner(drawn(view, r));
const others = () => [{ id: "other", name: "gems", tabs: [{ id: "o1", panes: [{ pane: "p9", terminal: "t9" }] }] }];
// As the 250 ms check keeps it: the space in front, and the space shown next to it.
const front = (id, near) => ({ id, machine: null, folder: null, near });
const click = (view) => button(view, view.ordered(new Map())[1]).on.on_click({}, makeCx());

test("the sidebar draws the merge button on the later twin only", () => {
  const view = sidebar([...pair(), ...others()]);
  const rows = view.ordered(new Map());
  assert.deepEqual(rows.map((r) => [r.w.id, r.twin]), [["first", null], ["second", "first"], ["other", null]]);
  assert.deepEqual(rows.map((r) => Boolean(button(view, r))), [false, true, false]);
});

test("a click on the merge button moves the twin's terminals to the first space", async () => {
  const view = sidebar(pair());
  click(view);
  await settle();
  assert.deepEqual(TASK_ERRORS, []);
  assert.deepEqual(Object.keys(live.look()), ["first"]);
  assert.deepEqual(live.host.panes().map((p) => p.terminal), ["t0", "t1", "t2", "t3"]);
  assert.deepEqual(notes, []);
});

test("while a merge runs, its button is the busy ring, and no other merge starts", async () => {
  const more = pair().map((s) => ({ ...s, id: `x-${s.id}`, name: "gems", tabs: s.tabs.map((t) => ({ ...t, id: `x-${t.id}`,
    panes: t.panes.map((p) => ({ ...p, pane: `x-${p.pane}`, terminal: `x-${p.terminal}` })) })) }));
  const view = sidebar([...pair(), ...more]);
  const rows = view.ordered(new Map());
  assert.equal(ring(view, rows[1]), false);
  button(view, rows[1]).on.on_click({}, makeCx());
  button(view, rows[3]).on.on_click({}, makeCx());
  assert.deepEqual([ring(view, rows[1]), ring(view, rows[3])], [true, false]);
  await settle();
  assert.deepEqual(Object.keys(live.look()), ["first", "x-first", "x-second"], "the second click did nothing");
  assert.equal(view.merging.size, 0);
});

test("the busy ring stays on the row while its merge runs, also when the space shows another name by then", async () => {
  // A tab with a panel stays, and so does its space.
  const spaces = pair();
  spaces[1].tabs.push({ id: "s3", panes: [{ pane: "p4", mod: "folio" }] });
  const view = sidebar(spaces);
  click(view);
  // A space without a name is called after its first terminal: with its first tab gone, the name can change.
  live.host.run("space.rename", { id: "second", name: "~" });
  const row = () => view.ordered(new Map()).find((r) => r.w.id === "second");
  assert.equal(row().twin, null);
  assert.equal(ring(view, row()), true);
  await settle();
  assert.deepEqual(TASK_ERRORS, []);
  assert.deepEqual([ring(view, row()), Boolean(button(view, row()))], [false, false], "no twin any more: the button goes with the merge");
});

test("after a merge of the space in front, the sidebar does not go to that space's neighbor", async () => {
  const view = sidebar([...pair(), ...others()]);
  view.front = front("second", "other");
  click(view);
  // A check while the merge runs, with the twin already closed.
  view.closed(live.host.spaces().filter((s) => s.id !== "second"));
  await settle();
  // A check after the merge.
  view.closed(live.host.spaces());
  assert.deepEqual(live.ran("space.select"), []);
  assert.deepEqual(live.ran("pane.focus"), [{ terminal: "t3" }]);
});

test("a space in front that closes by itself still sends the sidebar to its neighbor, also while a merge runs", async () => {
  const view = sidebar([...pair(), ...others()]);
  view.front = front("other", "first");
  click(view);
  view.closed(live.host.spaces().filter((s) => s.id !== "other"));
  assert.deepEqual(live.ran("space.select"), [{ id: "first" }]);
  await settle();
});

test("a merge leaves the space in front alone when it is another space, or a twin that stays open", async () => {
  const kept = pair();
  kept[1].tabs.push({ id: "s3", panes: [{ pane: "p4", mod: "folio" }] });

  for (const [spaces, id] of [[[...pair(), ...others()], "other"], [kept, "second"]]) {
    const view = sidebar(spaces);
    view.front = front(id, "first");
    click(view);
    await settle();
    assert.equal(view.front?.id, id);
  }
});

test("a merge that fails goes to the error log, with the way back to the twin's terminal", async () => {
  const view = sidebar(pair(), { refuse: (_terminal, to) => (to.space === "first" ? "core is away" : null) });
  click(view);
  await settle();
  assert.equal(notes.length, 1);
  assert.equal(notes[0].level, "error");
  assert.match(notes[0].body, /^core is away\. t1 is back in its tab\.$/);
  assert.deepEqual(notes[0].action, { name: "pane.focus", args: { terminal: "t1" } });
  assert.equal(view.merging.size, 0, "the button works again");
});

test("a merge that leaves a tab with a panel behind says so", async () => {
  const spaces = pair();
  spaces[1].tabs.push({ id: "s3", panes: [{ pane: "p4", mod: "folio" }] });
  const view = sidebar(spaces);
  click(view);
  await settle();
  assert.equal(notes.length, 1);
  assert.ok(!["error", "warning"].includes(notes[0].level), "a toast: errors and warnings go to the log unseen");
  assert.match(notes[0].title, /notes stays open/);
  assert.match(notes[0].body, /A tab with a panel stays there/);
});

test("a merge names the terminals that closed during it", async () => {
  const view = sidebar(pair());
  const { run } = live.host;
  // t2 ends while t1 moves.
  live.host.run = (name, args) => {
    if (name === "terminal.park" && args.terminal === "t1") live.exit("t2");

    return run(name, args);
  };
  click(view);
  await settle();
  assert.equal(notes.length, 1);
  assert.ok(!["error", "warning"].includes(notes[0].level), "a toast: errors and warnings go to the log unseen");
  assert.equal(notes[0].title, "Merged notes without t2");
  assert.equal(notes[0].body, "It closed during the merge.");
});
