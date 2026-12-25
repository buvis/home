// Rule: the sidebar marks the later of two spaces that show one name with a merge button, and
// a click merges the two. Two spaces that are one place merge with no click. A tab's note
// moves with its tab, and a tab that moved is no closed tab.
// The logic under it (mods/my-space-folders/twins.js): tests/sidebar-twins.test.mjs.
// Run: node --test tests/sidebar-twins-view.test.mjs
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { installHost, expand, walk, makeCx, settle, hasSpinner, TASK_ERRORS } from "./harness.mjs";
import { herdr, pair, others, full } from "./twins-host.mjs";
import { SETTLE_MS } from "../mods/my-space-folders/twins.js";

const notes = [], state = new Map();
// The files of the app's folder: path -> text, or the error that a read of it gives.
const files = new Map(), written = [];
// What the sidebar keeps in its store, and each write to it.
const stored = new Map(), storeWrites = [];
let live = herdr([]);
let keyboard = null; // the terminal that has it
let readOnly = false; // no file can be written
let onScreen = true; // the app's window: in sight, out of sight, or none at all (null)
globalThis.localStorage = { getItem: () => null, setItem(key, value) { storeWrites.push(key); stored.set(key, value); } };
installHost({ herdr: {
  spaces: () => live.host.spaces(), panes: () => live.host.panes(), terminals: () => live.host.terminals(),
  run: (...args) => live.host.run(...args), hc: (...args) => live.host.hc(...args),
  notify: (note) => notes.push(note), shared: (key) => state.get(key), setShared: (key, value) => state.set(key, value),
  layoutOptions: () => ({}), agents: () => [], focused: () => (keyboard ? { terminal: keyboard } : null),
  window: () => (onScreen === null ? null : { visible: onScreen }),
  appHome: () => "/home",
  async readTextFile(path) {
    const text = files.get(path) ?? null;

    if (text instanceof Error) throw text;

    return text;
  },
  // As Herdr's: only over the text that the caller expects, null for no file yet.
  async writeTextFile(path, text, expected) {
    if (readOnly) throw new Error("read-only file system");

    if ((files.get(path) ?? null) !== expected) throw new Error("the file changed");
    written.push(path);
    files.set(path, text);

    return null;
  },
} });
const { default: Spaces } = await import("../mods/my-space-folders/main.js");

beforeEach(() => {
  notes.length = TASK_ERRORS.length = written.length = storeWrites.length = 0;
  state.clear();
  files.clear();
  stored.clear();
  keyboard = null;
  readOnly = false;
  onScreen = true;
});

// A second pair, called gems.
const gems = () => pair().map((s) => ({ ...s, id: `x-${s.id}`, name: "gems", tabs: s.tabs.map((t) => ({ ...t, id: `x-${t.id}`,
  panes: t.panes.map((p) => ({ ...p, pane: `x-${p.pane}`, terminal: `x-${p.terminal}` })) })) }));

// ---- the sidebar: the mark on the row, and the click

function sidebar(spaces, options) {
  live = herdr(spaces, options);
  const ids = live.host.spaces().map((s) => s.id);

  return Object.assign(new Spaces(), { shown: new Set(ids), born: {}, git: {}, unsure: new Set(), folderIcon: {}, pressed: null, over: null,
    hoveredSpace: null, front: null, ag: { out: new Set(), bySpace: new Map() } });
}
const has = (node, id) => node.calls?.some(([name, args]) => name === "id" && args[0] === id);
const drawn = (view, r) => expand(view.row({ ...r, folder: null, nested: false }, {}, []));
const button = (view, r) => walk(drawn(view, r)).find((node) => has(node, `merge-${r.w.id}`));
const ring = (view, r) => hasSpinner(drawn(view, r));
const rowOf = (view, id) => view.ordered(new Map()).find((r) => r.w.id === id);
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
  const view = sidebar([...pair(), ...gems()]);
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

// ---- the sidebar: a tab's note moves with its tab

const note = (tab) => `/home/tab-notes/${tab}.md`;
// The Notes panel: it removes the note of a tab that is gone, as soon as the tab goes.
function withNotesPanel() {
  const { run } = live.host;
  live.host.run = (name, args) => {
    const out = run(name, args), alive = new Set(live.host.spaces().flatMap((s) => s.tabs.map((t) => note(t.id))));
    for (const path of [...files.keys()]) if (!alive.has(path)) files.delete(path);

    return out;
  };
}

test("the note of a tab moves with it: the Notes panel removes the note of a tab that is gone", async () => {
  const view = sidebar(pair());
  withNotesPanel();
  files.set(note("s1"), "ask for the review\n");
  click(view);
  await settle();
  assert.deepEqual(TASK_ERRORS, []);
  const made = live.host.spaces()[0].tabs.find((t) => t.id.startsWith("merge-s1-"));
  assert.deepEqual([...files], [[note(made.id), "ask for the review\n"]]);
  assert.deepEqual(notes, []);
});

test("a tab that goes back to its space has its note again", async () => {
  // t3 is the only pane of its tab: the tab closes on the way, and comes back with its id.
  const view = sidebar(pair(), { refuse: full("t3") });
  withNotesPanel();
  files.set(note("s2"), "ship on Friday\n");
  click(view);
  await settle();
  assert.deepEqual([...files], [[note("s2"), "ship on Friday\n"]]);
  assert.deepEqual(written, [note("s2")]);
});

test("a note is written only where no note is: the note of a tab that stays is not touched", async () => {
  const spaces = pair();
  spaces[1].tabs.push({ id: "s3", panes: [{ pane: "p4", mod: "folio" }] });
  const view = sidebar(spaces);
  withNotesPanel();
  files.set(note("s3"), "beside the panel\n");
  click(view);
  await settle();
  assert.deepEqual([...files], [[note("s3"), "beside the panel\n"]]);
  assert.deepEqual(written, []);
  assert.deepEqual(notes.map((n) => n.title), ["notes stays open"], "and nothing fails: the note is where it was");
});

test("a note that cannot be read stops the merge before a tab goes: its tab's end would be its end", async () => {
  const view = sidebar(pair());
  files.set(note("s2"), new Error("permission denied"));
  click(view);
  await settle();
  assert.deepEqual(live.log, [], "nothing moved");
  assert.equal(notes.length, 1);
  assert.equal(notes[0].level, "error");
  assert.equal(notes[0].body, "permission denied");
  assert.equal(view.merging.size, 0);
});

test("a note that cannot be written at its new tab goes to the error log, with its text", async () => {
  const view = sidebar(pair());
  withNotesPanel();
  files.set(note("s1"), "ask for the review\n");
  readOnly = true;
  click(view);
  await settle();
  assert.deepEqual(TASK_ERRORS, []);
  assert.deepEqual(Object.keys(live.look()), ["first"], "the merge is done all the same");
  assert.equal(notes.length, 1);
  assert.equal(notes[0].level, "error");
  assert.equal(notes[0].body, "read-only file system. The note: ask for the review\n");
});

test("the note of a tab is at its new tab before the next tab moves: a reload of the sidebar can end a merge half way", async () => {
  const view = sidebar(pair());
  withNotesPanel();
  files.set(note("s1"), "ask for the review\n");
  const { run } = live.host;
  let atNextTab = null;
  // t3 is the first terminal of the next tab.
  live.host.run = (name, args) => {
    if (name === "terminal.park" && args.terminal === "t3") atNextTab = [...files];

    return run(name, args);
  };
  click(view);
  await settle();
  const made = live.host.spaces()[0].tabs.find((t) => t.id.startsWith("merge-s1-"));
  assert.deepEqual(atNextTab, [[note(made.id), "ask for the review\n"]]);
});

test("a tab that a failure tore apart: its note goes to the part that moved", async () => {
  // t2 can go nowhere: it runs without a pane, and its tab is gone.
  const view = sidebar(pair(), { refuse: (terminal) => (terminal === "t2" ? "core is away" : null) });
  withNotesPanel();
  files.set(note("s1"), "ask for the review\n");
  click(view);
  await settle();
  assert.deepEqual(TASK_ERRORS, []);
  const made = live.host.spaces()[0].tabs.find((t) => t.id.startsWith("merge-s1-"));
  assert.deepEqual([...files], [[note(made.id), "ask for the review\n"]]);
  assert.deepEqual(notes.map((n) => n.title), ["Could not merge notes"]);
});

test("the note of a tab whose terminals ended during the merge goes to the log with its text: no tab is left to carry it", async () => {
  const view = sidebar(pair());
  withNotesPanel();
  files.set(note("s2"), "ship on Friday\n");
  const { run } = live.host;
  // t3, the only terminal of the tab s2, ends at the moment it is parked.
  live.host.run = (name, args) => (name === "terminal.park" && args.terminal === "t3" ? live.exit("t3") : run(name, args));
  click(view);
  await settle();
  assert.deepEqual(TASK_ERRORS, []);
  assert.deepEqual(notes.map((n) => [n.level, n.title, n.body]), [
    [undefined, "Merged notes without t3", "It closed during the merge."],
    ["error", "The note of a merged tab was not kept", "Its tab is not there any more. The note: ship on Friday\n"]]);
});

// ---- the sidebar: a tab that moved is not a closed tab

const CLOSED = "recall.closed-tabs";
// The recall mod: it lists each tab whose id is gone as a closed tab, as soon as the tab goes.
function withRecall() {
  const { run } = live.host, tabs = () => live.host.spaces().flatMap((s) => s.tabs.map((t) => t.id)), known = new Set(tabs());
  live.host.run = (name, args) => {
    const out = run(name, args), alive = new Set(tabs());

    for (const id of [...known].filter((x) => !alive.has(x))) {
      known.delete(id);
      state.set(CLOSED, [{ id }, ...(state.get(CLOSED) ?? [])]);
    }

    return out;
  };
}

test("a tab that moved is not a closed tab: its row goes from the recall mod's list, and the other rows stay", async () => {
  const view = sidebar(pair());
  state.set(CLOSED, [{ id: "closed last week" }]);
  withRecall();
  click(view);
  await settle();
  assert.deepEqual(Object.keys(live.look()), ["first"]);
  assert.deepEqual(state.get(CLOSED), [{ id: "closed last week" }]);
});

test("a tab whose terminals ended during the merge did close: its row stays in the recall mod's list", async () => {
  const view = sidebar(pair());
  const { run } = live.host;
  // t3, the only terminal of the tab s2, ends at the moment it is parked.
  live.host.run = (name, args) => (name === "terminal.park" && args.terminal === "t3" ? live.exit("t3") : run(name, args));
  withRecall();
  click(view);
  await settle();
  assert.deepEqual(live.look(), { first: [[null, ["t0"]], ["review", ["t1", "logs"]]] });
  assert.deepEqual(state.get(CLOSED), [{ id: "s2" }]);
});

test("without the recall mod's list nothing is written for it", async () => {
  const view = sidebar(pair());
  click(view);
  await settle();
  assert.equal(state.has(CLOSED), false);
});

test("a tab that went back to its space did not close either: its row goes from the recall mod's list", async () => {
  // t3 is the only pane of its tab: the tab closes on the way, and comes back with its id.
  const view = sidebar(pair(), { refuse: full("t3") });
  withRecall();
  click(view);
  await settle();
  assert.deepEqual(live.look().second, [[null, ["t3"]]]);
  assert.deepEqual(state.get(CLOSED), []);
});

// ---- the sidebar: two spaces merge by themselves (the rule itself: sidebar-twins.test.mjs)

const folder = (cwd) => JSON.stringify([null, cwd]);
// A sidebar that saw the spaces `came` come after its first look: they have shown their name
// for a shorter time, so they are the ones that move. `git`: its answers; without it, the
// answer for the folder of every space of the stand-in (no repo). `unsure`: the folders
// that git could not answer for.
function settling(spaces, options, came = ["second"], git = { [folder("/work")]: null }, unsure = []) {
  const view = Object.assign(sidebar(spaces.filter((s) => !came.includes(s.id)), options), { git, unsure: new Set(unsure) });
  view.mergeSettled(makeCx(), -2000);
  live.open(...spaces.filter((s) => came.includes(s.id)));
  for (const id of came) view.shown.add(id);
  view.mergeSettled(makeCx(), -1000);

  return view;
}
// A look every other wait, `times` times.
async function looks(view, times) {
  for (let n = 1; n <= times; n += 1) {
    view.mergeSettled(makeCx(), n * 2 * SETTLE_MS);
    await settle();
  }
}

test("the sidebar merges two spaces that show one name with no click: the view stays, and a note leads to the moved tabs", async () => {
  const view = settling([...pair(), ...others()]);
  view.mergeSettled(makeCx(), 5000);
  await settle();
  assert.deepEqual(Object.keys(live.look()), ["first", "other", "second"], "not before the wait is over");
  view.mergeSettled(makeCx(), 5000 + SETTLE_MS);
  assert.equal(ring(view, rowOf(view, "second")), true, "the row of the one that moves shows the busy ring meanwhile");
  await settle();
  assert.deepEqual(TASK_ERRORS, []);
  assert.deepEqual(Object.keys(live.look()), ["first", "other"]);
  assert.deepEqual(live.host.panes().map((p) => p.terminal), ["t0", "t1", "t2", "t3", "t9"]);
  assert.deepEqual(live.ran("pane.focus"), [], "nobody asked: the space in front stays");
  assert.equal(notes.length, 1);
  assert.ok(!["error", "warning"].includes(notes[0].level), "a toast: errors and warnings go to the log unseen");
  assert.equal(notes[0].title, "Merged two spaces called notes");
  assert.equal(notes[0].body, "The tabs of one of them are in the other one now. Click to go to them.");
  assert.deepEqual(notes[0].action, { name: "pane.focus", args: { terminal: "t3" } });
});

test("two spaces that were there when the sidebar started merge too: the one with fewer terminals moves", async () => {
  const view = settling(pair(), {}, []);
  await looks(view, 1);
  assert.deepEqual(TASK_ERRORS, []);
  assert.deepEqual(live.look(), { second: [["review", ["t1", "logs"]], [null, ["t3"]], [null, ["t0"]]] });
});

test("the check that the sidebar runs four times a second looks for spaces to merge", () => {
  const seenAt = [];
  // The other parts of the check have tests of their own.
  const view = Object.assign(settling(pair()), { closed() {}, join() {}, adopt() {}, spaceFolders: () => [], spaceTops: () => [],
    due: () => new Set(), mergeSettled: (cx, now) => seenAt.push([typeof cx.spawn, typeof now]) });
  view.checkNew(makeCx());
  assert.deepEqual(seenAt, [["function", "number"]]);
});

test("the sidebar reads the rows for this once a second, not at each of its checks", () => {
  const view = settling(pair());
  const { terminals } = live.host;
  let reads = 0;
  live.host.terminals = () => { reads += 1; return terminals(); };
  for (const now of [5000, 5250, 5500, 5750, 5999]) view.mergeSettled(makeCx(), now);
  assert.equal(reads, 1);
  view.mergeSettled(makeCx(), 6000);
  assert.equal(reads, 2);
});

test("the sidebar tells two spaces that show one name apart by their checkout, else by their folder, and looks at every terminal", async () => {
  const at = (id, ...cwds) => ({ id, name: "feature-x", tabs: cwds.map((cwd, n) => ({ id: `${id}-${n}`, panes: [{ pane: `${id}-p${n}`, terminal: `${id}-t${n}`, cwd }] })) });
  const repo = (top) => ({ name: "feature-x", branch: "main", repo: folder(`${top}/.git`), top, linked: false });
  const A = "/a/feature-x", B = "/b/feature-x", inA = { [folder(A)]: repo(A), [folder(`${A}/src`)]: repo(A) };
  const cases = [
    ["two checkouts with one name", [[A], [B]], { [folder(A)]: repo(A), [folder(B)]: repo(B) }, false],
    ["two folders of one checkout", [[A], [`${A}/src`]], inA, true],
    ["one checkout, and a terminal below its top", [[A], [A, `${A}/docs`]], inA, true],
    ["one checkout, and a terminal in another folder", [[A], [A, "/b/other"]], inA, false],
    ["one folder, no repo", [[A], [A]], { [folder(A)]: null }, true],
    ["one folder, no repo, and a terminal below it", [[A], [A, `${A}/sub`]], { [folder(A)]: null }, false],
    ["one folder, and git has not answered for it", [[A], [A]], {}, true],
    ["two folders with one last part, no repo", [[A], [B]], { [folder(A)]: null, [folder(B)]: null }, false],
    ["a folder that git has not said to be in the checkout", [[A], [`${A}/src`]], { [folder(A)]: repo(A) }, false],
  ];

  for (const [what, [one, two], git, merges] of cases) {
    const view = settling([at("first", ...one), at("second", ...two)], {}, ["second"], git);
    await looks(view, 2);
    assert.deepEqual(Object.keys(live.look()), merges ? ["first"] : ["first", "second"], what);
  }
});

test("a space with a given name gets its twin from the checkout below it, when git says that the named one is in no repo", async () => {
  // The named one came later here, and still it is the other one that moves.
  const named = { id: "first", name: "cricut", named: true, tabs: [{ id: "f1", panes: [{ pane: "p0", terminal: "t0", cwd: "/code" }] }] };
  const plain = { id: "second", name: "cricut", tabs: [{ id: "s1", panes: [{ pane: "p1", terminal: "t1", cwd: "/code/cricut" }] }] };
  const repo = (top) => ({ name: "cricut", branch: "main", repo: folder(`${top}/.git`), top, linked: false });
  const cases = [
    ["git says that the folder of the named one is no repo", { [folder("/code")]: null }, [], true],
    ["git could not answer for it", { [folder("/code")]: null }, [folder("/code")], false],
    ["git has not answered for it", {}, [], false],
    ["the named one is in a checkout of its own", { [folder("/code")]: repo("/code") }, [], false],
  ];

  for (const [what, git, unsure, merges] of cases) {
    const view = settling([plain, named], {}, ["first"], { [folder("/code/cricut")]: repo("/code/cricut"), ...git }, unsure);
    await looks(view, 2);
    assert.deepEqual(live.look(), merges ? { first: [[null, ["t0"]], [null, ["t1"]]] } : { second: [[null, ["t1"]]], first: [[null, ["t0"]]] }, what);
  }
});

test("an automation's run never merges by itself, also when it is in the folder of another space", async () => {
  const view = settling(pair());
  const { terminals } = live.host;
  live.host.terminals = () => terminals().map((t) => (t.address === "t1" ? { ...t, labels: { "herdr.space": "second", automation: "weekly digest" } } : t));
  await looks(view, 3);
  assert.deepEqual(Object.keys(live.look()), ["first", "second"]);
  assert.deepEqual(live.log, []);
});

test("the sidebar merges nothing while one of the two is in view, or the keyboard is in a terminal of the one that moves", async () => {
  const view = settling([...pair(), ...others()]);
  const twice = async (from) => {
    for (const n of [from, from + 2]) view.mergeSettled(makeCx(), n * SETTLE_MS);
    await settle();
  };
  live.show("second");
  await twice(2);
  live.show("first");
  await twice(6);
  live.show("other");
  keyboard = "t2";
  await twice(10);
  assert.deepEqual(live.log, []);
  keyboard = "t9";
  await twice(14);
  assert.deepEqual(Object.keys(live.look()), ["first", "other"]);
});

test("the sidebar starts no merge while the window is out of sight, or while the person drags a row or a folder: each wait starts again after that", async () => {
  const holds = [
    ["the window is out of sight", () => { onScreen = false; }, () => { onScreen = true; }],
    ["a row or a folder is dragged", (view) => { view.pressed = 0; }, (view) => { view.pressed = null; }],
    ["a row or a folder is dragged", (view) => { view.moving = { machine: null, id: "f", index: 0 }; }, (view) => { view.moving = null; }],
  ];

  for (const [what, hold, free] of holds) {
    const view = settling(pair());
    hold(view);
    await looks(view, 2);
    assert.deepEqual(live.log, [], what);
    assert.deepEqual(JSON.parse(stored.get("twins.why")), { held: what }, "and its store says what holds it");
    free(view);
    view.mergeSettled(makeCx(), 4 * SETTLE_MS + 1000);
    view.mergeSettled(makeCx(), 5 * SETTLE_MS);
    await settle();
    assert.deepEqual(live.log, [], `${what}: the wait starts again`);
    view.mergeSettled(makeCx(), 5 * SETTLE_MS + 1000);
    await settle();
    assert.deepEqual(Object.keys(live.look()), ["first"], what);
  }
  // No window at all (a check of the mod): nothing is held.
  onScreen = null;
  const view = settling(pair());
  await looks(view, 1);
  assert.deepEqual(Object.keys(live.look()), ["first"]);
});

test("the sidebar keeps in its store what each pair waits for, and writes it only when that changes", () => {
  const view = settling(pair());
  assert.deepEqual(JSON.parse(stored.get("twins.why")), { pairs: [{ name: "notes", later: "second", first: "first", why: "waits: second goes into first" }] });
  const before = storeWrites.length;
  view.mergeSettled(makeCx(), 1000);
  view.mergeSettled(makeCx(), 2000);
  assert.equal(storeWrites.length, before);
});

test("a pair that could not merge by itself goes to the error log once, and keeps its merge button", async () => {
  const view = settling(pair(), { refuse: full() });
  await looks(view, 4);
  assert.equal(notes.length, 1);
  assert.equal(notes[0].level, "error");
  assert.equal(notes[0].title, "Could not merge notes");
  assert.equal(live.ran("terminal.park").length, 1, "one try");
  const row = rowOf(view, "second");
  assert.equal(row.twin, "first");
  assert.ok(button(view, row), "a click can try again");
});

test("a merge by itself that fails on its way says where the tabs are that moved before the failure: the error goes to the log unseen", async () => {
  // The first space takes the tab "review" (t1 and t2), and not t3.
  const view = settling(pair(), { refuse: full("t3") });
  await looks(view, 1);
  assert.deepEqual(live.look().second, [[null, ["t3"]]], "t3 is back in its tab");
  assert.deepEqual(notes.map((n) => [n.level ?? null, n.title]), [["error", "Could not merge notes"], [null, "Merged a part of two spaces called notes"]]);
  assert.equal(notes[1].body, "The merge failed on its way (see the error log). Some tabs are in the other one now. Click to go to them.");
  assert.deepEqual(notes[1].action, { name: "pane.focus", args: { terminal: "t1" } });
});

test("a look while a merge runs forgets no try: a space that closed on its way and came back is not tried again", async () => {
  // The only terminal of the one that moves: the park closes its space, and the way back makes it again.
  const one = [pair()[0], { id: "second", name: "notes", tabs: [{ id: "s1", panes: [{ pane: "p1", terminal: "t1" }] }] }];
  const view = settling(one, { refuse: full() });
  const { hc } = live.host;
  let at = 2 * SETTLE_MS;
  // A look at each call to herdr-core: at that moment the space is closed.
  live.host.hc = (args) => { view.mergeSettled(makeCx(), at += 1000); return hc(args); };
  await looks(view, 4);
  assert.equal(live.ran("terminal.park").length, 1, "one try");
  assert.deepEqual(live.look(), { first: [[null, ["t0"]]], second: [[null, ["t1"]]] }, "and the space is back");
});

test("a merge by itself waits for a merge that runs: no try is used up, and its wait starts again", async () => {
  const view = settling([...pair(), ...gems()]);
  // A click merges the other pair, and the look comes while that merge runs.
  button(view, rowOf(view, "x-second")).on.on_click({}, makeCx());
  view.mergeSettled(makeCx(), SETTLE_MS);
  assert.deepEqual([...view.settling.tried], []);
  assert.deepEqual(JSON.parse(stored.get("twins.why")), { held: "a merge runs" });
  await settle();
  assert.deepEqual(Object.keys(live.look()), ["first", "x-first", "second"]);
  view.mergeSettled(makeCx(), SETTLE_MS + 1000);
  await settle();
  assert.deepEqual(Object.keys(live.look()), ["first", "x-first", "second"], "the wait starts again after the other merge");
  view.mergeSettled(makeCx(), 2 * SETTLE_MS + 1000);
  await settle();
  assert.deepEqual(Object.keys(live.look()), ["first", "x-first"]);
});

test("a merge by itself that stops when the person comes says what it did", async () => {
  const view = settling([...pair(), ...others()]);
  const { run } = live.host;
  // The person goes to the first space while the terminal t2 moves.
  live.host.run = (name, args) => {
    if (name === "terminal.park" && args.terminal === "t2") live.show("first");

    return run(name, args);
  };
  await looks(view, 1);
  assert.deepEqual(live.look().second, [[null, ["t3"]]]);
  assert.equal(notes.length, 1);
  assert.equal(notes[0].title, "Merged a part of two spaces called notes");
  assert.equal(notes[0].body, "The merge stopped when you came to one of them. Some tabs are in the other one now. Click to go to them.");
  assert.deepEqual(notes[0].action, { name: "pane.focus", args: { terminal: "t1" } });
});
