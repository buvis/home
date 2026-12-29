// Rule: a loop that stops with no shell to say so keeps a row, done or blocked,
// until you have looked at it; one with no row keeps a line of its own. The
// loops block filters both kinds of lines by their displayed state.
// Run: node --test tests/sidebar-loops.test.mjs
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import fsp from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { TASK_ERRORS, expand, hasSpinner, installHost, makeCx, norm, settle, walk } from "./harness.mjs";

// A home with autopilot's registry and one repo; `host` is what Herdr and the programs answer, `notes` what it was told,
// `ran` the commands it got and `asked` the programs it ran. `term`: pid -> the terminal that ps finds in its environment
// (t1 when not given, null for none). `gate`: runs before tail answers for a path. `front` and `active` undefined: Herdr has no focus, no window.
// `watch`: what a watch on a folder answers (never, when a test does not say).
const homeDir = mkdtempSync(join(tmpdir(), "sidebar-loops-"));
const registry = join(homeDir, ".claude/autopilot-loops"), repo = join(homeDir, "repo"), apDir = join(repo, "autopilot");
const host = {};
after(() => rmSync(homeDir, { recursive: true, force: true }));
globalThis.__herdr = {
  shared: () => null, panes: () => host.panes, terminals: () => host.terminals, spaces: () => host.spaces, agents: () => host.agents, home: () => homeDir,
  focused: () => (host.front === undefined ? null : { terminal: host.front }), checking: () => host.checking,
  window: () => (host.active === undefined ? null : { active: host.active, visible: host.visible }), notify: (note) => { host.notes.push(note); },
  layoutOptions: () => ({}), run: (name, args) => { host.ran.push([name, args]); }, watchFolder: (dir) => host.watch(dir),
  exec: async (cmd, args) => {
    host.asked.push([cmd, args]);
    const last = args.at(-1), ok = { code: 0, stdout: "", stderr: "" }, gone = { code: 1, stdout: "", stderr: "" };

    if (cmd === "test") return existsSync(last) ? ok : gone;

    if (cmd === "tail") {
      await host.gate?.(last);

      return existsSync(last) ? { ...ok, stdout: readFileSync(last, "utf8").trimEnd().split("\n").slice(-Number(args[1])).join("\n") }
        : { ...gone, stderr: `tail: ${last}: No such file or directory` };
    }

    if (!host.alive.has(last)) return gone;
    const terminal = last in host.term ? host.term[last] : "t1";

    return { ...ok, stdout: `python loop ${terminal ? `HC_TERMINAL_ID=${terminal} ` : ""}X=1` };
  },
};
const saved = new Map();
globalThis.localStorage = {
  getItem: (key) => saved.get(key) ?? null,
  setItem: (key, value) => saved.set(key, value),
  removeItem: (key) => saved.delete(key),
};
// The harness's own elements: they keep what a render builds, for the loops block.
const hooks = installHost({ kit: { InputState: null, Input: null, ScrollHandle: null, Popover: null } });
const { default: Spaces } = await import("../mods/my-space-folders/main.js");
const { fade } = await import("../mods/my-space-folders/comfort.js");
hooks.deregister();

// A sidebar that can draw its agents.
const drawing = () => Object.assign(new Spaces(), { was: new Map(), reading: new Set(), clearing: new Set() });

// ---- loops that stop ----

const START = "2026-01-01T00:00:00Z", END = Date.parse(START) / 1000 + 60;
const done = { terminal: "t1", root: repo, state: "done", at: END * 1000, seen: false };
const label = (root) => root.split("/").slice(-2).join("/");
const stored = () => JSON.parse(saved.get("loops.log")).ended;
// The tab that shows terminal t1.
const tab = () => Object.assign(host, {
  panes: [{ pane: "p1", terminal: "t1", tab: "tb", title: "bash", focused: false }],
  spaces: [{ id: "s1", name: "repo", tabs: [{ id: "tb", name: "step", named: true }] }],
});

// A loop's entry in the registry.
const entry = (pid, root = repo, ap = apDir) => writeFileSync(join(registry, `${pid}.json`), JSON.stringify({ pid, root, ap_dir: ap, started_at: START }));

// A loop of pid 7 runs on terminal t1, whose shell reports nothing, and you are on another terminal.
function startLoop() {
  saved.clear();
  Object.assign(host, { front: "t9", active: true, visible: true, checking: false, alive: new Set(["7"]), term: {}, panes: [], spaces: [],
    terminals: [{ address: "t1", state: "live" }, { address: "t9", state: "live" }], agents: [], notes: [], ran: [], asked: [], gate: null,
    watch: () => new Promise(() => {}) });
  for (const dir of [registry, apDir]) { rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true }); }
  entry(7);
}

// The shell of t1 reports for its loop: a current shell, with the loop in front. `row`: a tab shows t1, so its status has a row (agents()).
const speak = (status = "working", row = true) => {
  host.terminals = host.terminals.map((t) => (t.address === "t1" ? { ...t, status } : t));
  host.agents = row ? [{ address: "t1", status, space: "s1", tab: "tb", since: 1, focused: false }] : [];
};
// The prompt is back on t1, and the status went with it.
const hush = () => Object.assign(host, { agents: [], terminals: host.terminals.map(({ status, ...t }) => t) });

// It stops, and leaves `rows` in its metrics. `stamp`: the operator paused it.
function stopLoop(rows, stamp = false) {
  host.alive.delete("7");
  rmSync(join(registry, "7.json"));
  writeFileSync(join(apDir, "loop-metrics.jsonl"), rows.map((r) => `${JSON.stringify(r)}\n`).join(""));
  if (stamp) writeFileSync(join(apDir, "paused-by-operator"), "");
}

// Herdr's fs for the files under `under`: `act` runs in place of the read.
function breakReads(t, under, act) {
  const readFile = fsp.readFile;
  fsp.readFile = (path, ...rest) => (String(path).startsWith(under) ? act(() => readFile(path, ...rest)) : readFile(path, ...rest));
  syncBuiltinESMExports();
  t.after(() => { fsp.readFile = readFile; syncBuiltinESMExports(); });
}

test("a loop that drains while you are elsewhere leaves a done mark, kept over a restart", async () => {
  startLoop();
  const sidebar = new Spaces();
  assert.equal(await sidebar.pollLoops(), true);
  assert.deepEqual([sidebar.running.map((l) => [l.terminal, l.silent]), sidebar.loopMarks()], [[["t1", true]], []]);
  stopLoop([{ ts_end: END - 30, signal: "continue" }, { ts_end: END, signal: "done" }]);
  assert.equal(await sidebar.pollLoops(), true);
  assert.deepEqual([sidebar.running, sidebar.loopMarks(), new Spaces().loopMarks()], [[], [done], [done]]);
});

test("a loop that stops while the sidebar does not run is marked at the next start", async () => {
  startLoop();
  await new Spaces().pollLoops();
  stopLoop([{ ts_end: END, signal: "done" }]);
  const next = new Spaces();
  await next.pollLoops();
  assert.deepEqual(next.loopMarks(), [done]);
});

test("a loop that the operator paused is marked blocked, whatever its last session said", async () => {
  startLoop();
  const sidebar = new Spaces();
  await sidebar.pollLoops();
  stopLoop([{ ts_end: END, signal: "done" }], true);
  await sidebar.pollLoops();
  assert.deepEqual(sidebar.loopMarks(), [{ ...done, state: "blocked" }]);
});

test("the loop's own rows say how it ended: autocodex's file counts, a row from before the loop began does not", async () => {
  startLoop();
  const sidebar = new Spaces();
  await sidebar.pollLoops();
  stopLoop([{ ts_end: END - 30, signal: "continue" }]);
  writeFileSync(join(apDir, "autocodex-metrics.jsonl"), `${JSON.stringify({ ts_end: END, signal: "done" })}\n`);
  await sidebar.pollLoops();
  assert.deepEqual(sidebar.loopMarks(), [done]);

  startLoop();
  const next = new Spaces();
  await next.pollLoops();
  stopLoop([{ ts_end: END - 3600, signal: "done" }]); // the drain of the loop before this one
  await next.pollLoops();
  assert.deepEqual(next.loopMarks().map((m) => m.state), ["blocked"]);
});

test("a review that converges writes a row of its own last: the session row before it still says done", async () => {
  startLoop();
  const sidebar = new Spaces();
  await sidebar.pollLoops();
  // autopilot's loop appends this row after the session's when the last review exits to done.
  stopLoop([{ ts_end: END, signal: "done", phase_end: "done" }, { event: "review_converged", ts: END, prd: "00001-thing.md" }]);
  await sidebar.pollLoops();
  assert.deepEqual(sidebar.loopMarks(), [done]);
});

test("a loop that dies and leaves its entry in the registry is marked blocked, since the read that found it", async () => {
  startLoop();
  const sidebar = new Spaces();
  await sidebar.pollLoops();
  host.alive.clear();
  const before = Date.now();
  await sidebar.pollLoops();
  const [mark] = sidebar.loopMarks();
  assert.deepEqual([sidebar.running, { ...mark, at: 0 }], [[], { ...done, state: "blocked", at: 0 }]);
  // No session row says when it ended.
  assert.ok(mark.at >= before && mark.at <= Date.now());
});

test("a loop whose shell said nothing is marked also while you are on its terminal: seen at once, gone when you leave", async () => {
  startLoop();
  const sidebar = new Spaces();
  host.front = "t1";
  await sidebar.pollLoops();
  // An older shell, or a loop that you left with tracon's q: nothing on its terminal shows that it ended.
  stopLoop([]);
  await sidebar.pollLoops();
  assert.deepEqual(sidebar.loopMarks().map((m) => [m.terminal, m.state, m.seen]), [["t1", "blocked", true]]);
  host.front = "t2";
  assert.deepEqual(sidebar.loopMarks(), []);
});

// ---- loops whose shell speaks ----

test("a loop whose shell reports for it leaves no mark when you stop it there: the shell says nothing then, on purpose", async () => {
  startLoop();
  tab();
  speak();
  const sidebar = new Spaces();
  await sidebar.pollLoops();
  assert.deepEqual(sidebar.running.map((l) => l.silent), [false]);
  stopLoop([]);
  hush(); // your Ctrl-C: the prompt is back, and the status with it
  assert.equal(await sidebar.pollLoops(), true);
  assert.deepEqual([sidebar.running, stored()], [[], []]);
});

test("a loop whose shell reports stays spoken for while no tab shows its terminal: parked, or on its way to another space", async () => {
  startLoop();
  tab();
  speak();
  const sidebar = drawing();
  await sidebar.pollLoops();
  // Parked: the list of agents has it no more, and its shell reports on.
  Object.assign(host, { agents: [], panes: [] });
  await sidebar.pollLoops();
  assert.deepEqual(sidebar.running.map((l) => l.silent), [false]);
  // Meanwhile the loop has a line of its own.
  assert.deepEqual(sidebar.agentState([], host.terminals).unlisted.map((l) => [l.name, l.pane]), [[label(repo), null]]);
  // In a tab again: the row is the loop's own, with its name.
  tab();
  speak();
  await sidebar.pollLoops();
  const { list, unlisted } = sidebar.agentState([], host.terminals);
  assert.deepEqual([list.map((a) => [a.address, a.loop]), unlisted], [[["t1", "loop"]], []]);
});

test("a loop that ends while no tab shows its terminal is marked: its shell holds the end where no row shows it", async () => {
  startLoop();
  tab();
  speak();
  const sidebar = drawing();
  await sidebar.pollLoops();
  Object.assign(host, { agents: [], panes: [] }); // parked
  await sidebar.pollLoops();
  stopLoop([{ ts_end: END, signal: "done" }]);
  speak("done", false); // "loop stopped, press Enter", on a terminal with no pane
  await sidebar.pollLoops();
  assert.deepEqual(stored(), [done]);
  assert.deepEqual(sidebar.agentState([], host.terminals).unlisted.map((l) => [l.name, l.state, l.pane]), [[label(repo), "done", null]]);
});

test("with none of this computer's terminals listed, a loop on a terminal waits for the next read", async (t) => {
  // The app before saw the loop run, with its shell speaking. It stopped since, and the shell holds its end.
  startLoop();
  tab();
  speak();
  await new Spaces().pollLoops();
  stopLoop([{ ts_end: END, signal: "done" }]);
  speak("done");
  // Herdr's lists are empty until the core answers; another machine's terminals can come first.
  const loaded = { terminals: host.terminals, agents: host.agents, panes: host.panes, spaces: host.spaces };
  const sidebar = new Spaces();
  const writes = t.mock.method(globalThis.localStorage, "setItem");
  for (const terminals of [[], [{ address: "hall/t3", state: "live" }]]) {
    Object.assign(host, { terminals, agents: [], panes: [], spaces: [] });
    assert.equal(await sidebar.pollLoops(), false);
    assert.deepEqual([sidebar.running, writes.mock.callCount()], [undefined, 0]);
  }
  Object.assign(host, loaded);
  await sidebar.pollLoops();
  // The hold says how it ended: no mark beside it.
  assert.deepEqual([sidebar.running, stored()], [[], []]);

  // A loop that runs is not silent because a list was empty.
  startLoop();
  tab();
  speak();
  const next = new Spaces(), all = host.terminals;
  host.terminals = [];
  assert.equal(await next.pollLoops(), false);
  host.terminals = all;
  await next.pollLoops();
  assert.deepEqual(next.running.map((l) => l.silent), [false]);
});

test("the wait for a list of terminals ends after half a minute: this computer has none, and a loop that stopped gets its mark", async (t) => {
  // The app before saw the loop run, with its shell speaking. It stopped since, and the last tab of this computer was closed.
  startLoop();
  tab();
  speak();
  await new Spaces().pollLoops();
  stopLoop([{ ts_end: END, signal: "done" }]);
  Object.assign(host, { terminals: [{ address: "hall/t3", state: "live" }], agents: [], panes: [], spaces: [] });
  t.mock.timers.enable({ apis: ["Date"], now: 1000 });
  const sidebar = new Spaces();
  assert.equal(await sidebar.pollLoops(), false);
  t.mock.timers.tick(29999);
  assert.equal(await sidebar.pollLoops(), false);
  t.mock.timers.tick(1);
  assert.equal(await sidebar.pollLoops(), true);
  assert.deepEqual([sidebar.running, stored()], [[], [done]]);

  // A list that came back ends the wait: the next empty one waits anew.
  startLoop();
  tab();
  speak();
  const next = new Spaces(), all = host.terminals;
  host.terminals = [];
  assert.equal(await next.pollLoops(), false);
  t.mock.timers.tick(20000);
  host.terminals = all;
  await next.pollLoops();
  host.terminals = [];
  t.mock.timers.tick(20000);
  assert.equal(await next.pollLoops(), false);
  assert.deepEqual(next.running.map((l) => l.silent), [false]);
});

test("a loop that began outside Herdr needs no terminal list: it is read with none", async () => {
  startLoop();
  host.term = { 7: null };
  host.terminals = [];
  const sidebar = new Spaces();
  assert.equal(await sidebar.pollLoops(), true);
  assert.deepEqual(sidebar.running.map((l) => [l.terminal, l.silent]), [[null, true]]);
});

test("no mark while the shell holds the loop's end until Enter, also for a sidebar that starts during the hold", async () => {
  startLoop();
  speak();
  await new Spaces().pollLoops();
  stopLoop([{ ts_end: END, signal: "done" }]);
  speak("done");
  await new Spaces().pollLoops();
  assert.deepEqual(stored(), []);
});

test("a loop whose shell reports for it is marked when its terminal ends with it, or when nobody saw it stop", async () => {
  // A tab closed from elsewhere takes the loop with it: no shell is left to say so.
  startLoop();
  tab();
  speak();
  const sidebar = new Spaces();
  await sidebar.pollLoops();
  stopLoop([]);
  Object.assign(host, { agents: [], panes: [], terminals: [{ address: "t1", state: "finished" }, { address: "t9", state: "live" }] });
  await sidebar.pollLoops();
  assert.deepEqual(stored().map((m) => [m.terminal, m.state]), [["t1", "blocked"]]);

  // Herdr was closed when it stopped, and its shell holds nothing now.
  startLoop();
  tab();
  speak();
  await new Spaces().pollLoops();
  stopLoop([{ ts_end: END, signal: "done" }]);
  hush();
  const next = new Spaces();
  await next.pollLoops();
  assert.deepEqual(next.loopMarks(), [done]);
});

test("a loop that reported nothing once stays silent: what reports on its terminal later is another program", async () => {
  startLoop();
  const sidebar = drawing();
  await sidebar.pollLoops(); // left with tracon's q: the prompt is back
  speak("idle"); // an agent starts on that terminal
  await sidebar.pollLoops();
  assert.deepEqual(sidebar.running.map((l) => l.silent), [true]);
  tab();
  // While it runs: the agent keeps its row, without the loop's name, and the loop has a line beside it.
  let { list, unlisted } = sidebar.agentState([], [{ address: "t1", state: "live", labels: { "buvis.loop": "autoclaude" } }]);
  assert.deepEqual([list.map((a) => [a.address, a.status, a.loop]), unlisted.map((l) => [l.name, l.state, l.pane])], [[["t1", "idle", null]], [[label(repo), undefined, "p1"]]]);
  stopLoop([]);
  await sidebar.pollLoops();
  ({ list, unlisted } = sidebar.agentState([], []));
  assert.deepEqual([list.map((a) => [a.address, a.status, a.loop]), unlisted.map((l) => [l.name, l.state, l.pane])], [[["t1", "idle", null]], [[label(repo), "blocked", "p1"]]]);
});

test("a loop that an older build saw run is marked when it is gone: nothing says that its shell spoke", async () => {
  startLoop();
  speak("idle");
  saved.set("loops.log", JSON.stringify({ seen: [{ pid: 7, root: repo, ap_dir: apDir, started_at: START, terminal: "t1" }], ended: [] }));
  stopLoop([{ ts_end: END, signal: "done" }]);
  await new Spaces().pollLoops();
  assert.deepEqual(stored(), [done]);
});

// ---- a look ----

test("a look ends the mark: it stays while you are on its terminal and goes when you leave", async () => {
  startLoop();
  const sidebar = new Spaces();
  await sidebar.pollLoops();
  stopLoop([{ ts_end: END, signal: "done" }]);
  await sidebar.pollLoops();
  // In front, but nobody looks: the window is behind another app, or does not show.
  Object.assign(host, { front: "t1", active: false });
  assert.deepEqual(sidebar.loopMarks(), [done]);
  Object.assign(host, { active: true, visible: false });
  assert.deepEqual(sidebar.loopMarks(), [done]);
  host.visible = true;
  assert.deepEqual(sidebar.loopMarks(), [{ ...done, seen: true }]);
  host.front = "t2";
  assert.deepEqual([sidebar.loopMarks(), new Spaces().loopMarks()], [[], []]);
});

test("a look that changes no mark writes nothing, and a check takes no mark", async (t) => {
  startLoop();
  const sidebar = new Spaces();
  await sidebar.pollLoops();
  stopLoop([{ ts_end: END, signal: "done" }]);
  await sidebar.pollLoops();
  const writes = t.mock.method(globalThis.localStorage, "setItem");
  sidebar.loopMarks();
  sidebar.loopMarks();
  assert.equal(writes.mock.callCount(), 0);
  host.front = "t1";
  sidebar.loopMarks();
  sidebar.loopMarks();
  assert.equal(writes.mock.callCount(), 1);
  // A check draws with no terminal in front: that is not "you left".
  Object.assign(host, { checking: true, front: "t9" });
  assert.deepEqual([sidebar.loopMarks(), writes.mock.callCount()], [[{ ...done, seen: true }], 1]);
});

test("with no window and no focus the marks stay as they are", async () => {
  startLoop();
  const sidebar = new Spaces();
  await sidebar.pollLoops();
  stopLoop([{ ts_end: END, signal: "done" }]);
  Object.assign(host, { front: undefined, active: undefined });
  await sidebar.pollLoops();
  assert.deepEqual(sidebar.loopMarks(), [done]);
});

test("a look during the read of a stopped loop's files is kept", async () => {
  startLoop();
  const sidebar = new Spaces();
  await sidebar.pollLoops();
  stopLoop([{ ts_end: END, signal: "done" }]);
  await sidebar.pollLoops(); // the mark on t1
  // A second loop, on t2, stops. While its files are read, you go to t1.
  const other = join(homeDir, "other");
  host.alive.add("8");
  host.term = { 8: "t2" };
  entry(8, other, join(other, "autopilot"));
  await sidebar.pollLoops();
  host.alive.delete("8");
  rmSync(join(registry, "8.json"));
  let reached, go;
  const there = new Promise((resolve) => { reached = resolve; }), wait = new Promise((resolve) => { go = resolve; });
  host.gate = async (path) => { if (path.startsWith(other)) { reached(); await wait; } };
  const read = sidebar.pollLoops();
  await there;
  host.front = "t1";
  sidebar.loopMarks();
  go();
  await read;
  assert.deepEqual(stored().map((m) => [m.terminal, m.seen]), [["t1", true], ["t2", false]]);
});

// ---- where a mark sits ----

test("a loop that starts again where one stopped takes the mark's place", async () => {
  startLoop();
  const sidebar = new Spaces();
  await sidebar.pollLoops();
  stopLoop([{ ts_end: END, signal: "done" }]);
  await sidebar.pollLoops();
  assert.equal(sidebar.loopMarks().length, 1);
  host.alive.add("8");
  entry(8, join(homeDir, "other"));
  await sidebar.pollLoops();
  assert.deepEqual([sidebar.running.map((l) => l.pid), sidebar.loopMarks()], [[8], []]);
});

test("a loop that ran beside the one that stopped takes nothing: the mark keeps a line that goes to its pane", async () => {
  startLoop();
  const sidebar = drawing(), other = join(homeDir, "other");
  // Two loops on one terminal: one left with tracon's q, and the next one started there.
  host.alive.add("8");
  entry(8, other, join(other, "autopilot"));
  await sidebar.pollLoops();
  stopLoop([{ ts_end: END, signal: "done" }]);
  await sidebar.pollLoops();
  assert.deepEqual([sidebar.running.map((l) => l.pid), stored()], [[8], [done]]);
  tab();
  const ag = sidebar.agentState([], []);
  // One row for the terminal: the loop that runs has it.
  assert.deepEqual([ag.list.map((a) => [a.address, a.status, a.loop]), ag.unlisted.map((l) => [l.name, l.state, l.pane])],
    [[["t1", "working", "loop"]], [[label(repo), "done", "p1"]]]);
  sidebar.ag = { ...ag, scoped: ag.list, out: new Set(), missed: new Set() };
  const block = expand(sidebar.loopBlock({}));
  const line = walk(block).find((n) => n.calls.some(([name, args]) => name === "id" && args[0] === "loops-bare-0"));
  assert.match(norm(line), new RegExp(`^${label(repo)} shares a tab `));
  line.on.on_click({}, makeCx());
  assert.deepEqual([host.ran, stored()], [[["pane.focus", { pane: "p1" }]], [done]]);
});

test("a stopped loop whose tab you close without a look keeps a line of its own, until a click", async () => {
  startLoop();
  const sidebar = drawing();
  await sidebar.pollLoops();
  stopLoop([{ ts_end: END, signal: "done" }]);
  await sidebar.pollLoops();
  tab();
  assert.deepEqual(sidebar.agentState([], []).list.map((a) => [a.address, a.status]), [["t1", "done"]]);
  Object.assign(host, { panes: [], terminals: [{ address: "t9", state: "live" }] });
  await sidebar.pollLoops();
  const { list, unlisted } = sidebar.agentState([], []);
  assert.deepEqual([list.length, unlisted.map((l) => [l.name, l.state, l.at, l.pane])], [0, [[label(repo), "done", END * 1000, null]]]);
  sidebar.dropMark(unlisted[0]);
  assert.deepEqual([sidebar.loopMarks(), new Spaces().loopMarks()], [[], []]);
});

test("a loop that stops after its pane was closed keeps a line of its own", async () => {
  startLoop();
  const sidebar = drawing();
  await sidebar.pollLoops();
  // You closed its pane and the loop went on behind: no tab shows its terminal when it drains.
  host.terminals = [{ address: "t9", state: "live" }];
  stopLoop([{ ts_end: END, signal: "done" }]);
  await sidebar.pollLoops();
  const { list, unlisted } = sidebar.agentState([], []);
  assert.deepEqual([list.length, unlisted.map((l) => [l.name, l.state, l.at])], [0, [[label(repo), "done", END * 1000]]]);
});

test("a loop that began outside Herdr and stops keeps a line too", async () => {
  startLoop();
  host.term = { 7: null };
  const sidebar = new Spaces();
  await sidebar.pollLoops();
  assert.deepEqual(sidebar.running.map((l) => [l.terminal, l.silent]), [[null, true]]);
  host.front = null; // no terminal is in front: that is not "on its terminal"
  stopLoop([]);
  await sidebar.pollLoops();
  assert.deepEqual(sidebar.loopMarks().map((m) => [m.terminal, m.root, m.state]), [[null, repo, "blocked"]]);
});

test("a stopped loop shows in its space as a loop that is done", async () => {
  startLoop();
  const sidebar = drawing();
  await sidebar.pollLoops();
  stopLoop([{ ts_end: END, signal: "done" }]);
  await sidebar.pollLoops();
  tab();
  const [row] = sidebar.agentState([], []).list;
  assert.deepEqual([row?.address, row?.space, row?.status, row?.loop, row?.at], ["t1", "s1", "done", "loop", END * 1000]);
  // An agent that starts there reports for itself: the row is its own, and the stopped loop keeps a line beside it.
  speak();
  const { list, unlisted } = sidebar.agentState([], []);
  assert.deepEqual([list.map((a) => [a.address, a.status, a.loop]), unlisted.map((l) => [l.state, l.pane])], [[["t1", "working", null]], [["done", "p1"]]]);
});

test("the row of a loop that reports nothing shows the pin of its terminal: a right-click takes it off again", async () => {
  startLoop();
  const sidebar = drawing();
  await sidebar.pollLoops();
  tab();
  const pinned = (labels) => sidebar.agentState([], [{ address: "t1", state: "live", labels }]).list.map((a) => [a.address, a.pinned]);
  assert.deepEqual([pinned({ "herdr.pinned": "1" }), pinned({})], [[["t1", true]], [["t1", false]]]);
});

// ---- the loops block ----

const part =(tree, id) => walk(tree).find((n) => n.calls.some(([name, args]) => name === "id" && args[0] === id));

test("the loops block lists every loop, with or without a tab: what needs you first, then those at work", async () => {
  startLoop();
  const sidebar = drawing();
  // 7 runs on t1, which a tab shows. 8 began outside Herdr. 9 ran on a pane that was closed, and died.
  const [out, shut] = [join(homeDir, "out"), join(homeDir, "shut")];
  for (const pid of ["8", "9"]) host.alive.add(pid);
  host.term = { 8: null, 9: "t5" };
  entry(8, out);
  entry(9, shut, join(shut, "autopilot"));
  await sidebar.pollLoops();
  host.alive.delete("9");
  await sidebar.pollLoops();
  tab();
  sidebar.ag = sidebar.agentState([], []);
  assert.deepEqual(sidebar.loopLines().map((x) => [x.name, x.more, x.status]),
    [[label(shut), "no tab", "blocked"], ["repo", "step", "working"], [label(out), "no tab", "working"]]);
});

test("the loops block puts blocked first, then done, then at work, and in each the one that waits longest", () => {
  const sidebar = new Spaces();
  const line = (name, more) => ({ root: `/r/${name}`, name, terminal: null, pane: null, ...more });
  sidebar.ag = { list: [], unlisted: [line("work-new", { started_at: "2026-01-02T00:00:00Z" }), line("done-3", { state: "done", at: 3 }),
    line("blocked-5", { state: "blocked", at: 5 }), line("done-1", { state: "done", at: 1 }), line("work-old", { started_at: START })] };
  assert.deepEqual(sidebar.loopLines().map((x) => x.name), ["blocked-5", "done-1", "done-3", "work-old", "work-new"]);
});

test("a loop that waits goes after every other loop, the idle too: it asks for nothing, and the count of more takes it first", () => {
  const sidebar = new Spaces();
  const row = (address, more) => ({ address, loop: "autoclaude", space_name: address, status: "idle", at: 2, ...more });
  // The loop that waits stopped before the idle one: its place does not go by its age.
  sidebar.ag = { list: [row("waits", { status: "blocked", waiting: "the limit", at: 1 }), row("idle"), row("works", { status: "working", since: 3 })], unlisted: [] };
  assert.deepEqual(sidebar.loopLines().map((x) => x.key), ["works", "idle", "waits"]);
});

test("a finished session that still asks shows what it asks, until it works again", () => {
  const sidebar = drawing();
  tab();
  const row = (status) => {
    host.agents = [{ address: "t1", status, space: "s1", tab: "tb", since: 1, focused: false }];
    const [a] = sidebar.agentState([], [{ address: "t1", state: "live", labels: { "buvis.asks": "decide the merge" } }]).list;
    return expand(sidebar.stateSlot(a, INK));
  };
  const mark = part(row("done"), "asks-t1");
  assert.equal(norm(mark), "?");
  assert.ok(part(row("idle"), "asks-t1"));
  assert.ok(!norm(row("working")).includes("?"));
});

test("a loop in a helper's pane shows under its parent, and in the loops block", async () => {
  startLoop();
  const sidebar = drawing();
  await sidebar.pollLoops();
  tab();
  host.panes.push({ pane: "p2", terminal: "t2", tab: "tb", title: "claude", focused: false });
  host.agents = [{ address: "t2", status: "idle", space: "s1", tab: "tb", since: 1, focused: false }];
  // An agent on t2 started the loop's terminal, and you gave it a pane.
  sidebar.ag = sidebar.agentState([], [{ address: "t2", state: "live" }, { address: "t1", state: "live", parent: "t2" }]);
  assert.deepEqual([sidebar.ag.list.map((a) => a.address), sidebar.loopLines().map((x) => [x.key, x.more, x.status])], [["t2"], [["t1", "step", "working"]]]);
});

test("the plan runner is a loop: its row has the loop sign and a line in the loops block", () => {
  const sidebar = drawing();
  tab();
  host.agents = [{ address: "t1", app: "plan-runner", status: "working", space: "s1", tab: "tb", since: 1, focused: false }];
  sidebar.ag = sidebar.agentState([], [{ address: "t1", state: "live" }]);
  assert.equal(sidebar.ag.list[0].loop, "plan-runner");
  assert.deepEqual(sidebar.loopLines().map((x) => [x.key, x.status]), [["t1", "working"]]);
});

test("the plan runner does not look at work while its session is blocked", () => {
  const sidebar = drawing();
  tab();
  host.agents = [{ address: "t1", app: "plan-runner", status: "working", space: "s1", tab: "tb", since: 1, focused: false }];
  const state = (status) => {
    sidebar.ag = sidebar.agentState([], [{ address: "t1", state: "live" }, { address: "t2", state: "live", parent: "t1", name: "plan-ab", status }]);
    const [a] = sidebar.ag.list;

    return [a.rests, sidebar.loopLines()[0].status, part(expand(sidebar.stateSlot(a, INK)), "on-session-t1") !== undefined];
  };
  assert.deepEqual(state("blocked"), ["Waits for its session plan-ab, which is blocked", "waiting", true]);
  assert.deepEqual(state("working"), [null, "working", false]);
});

test("a blocked helper of an agent at work asks for you only after five minutes, and by its name", () => {
  const sidebar = drawing();
  tab();
  const state = (status, app) => {
    host.agents = [{ address: "t1", app, status, space: "s1", tab: "tb", since: 1, focused: false }];
    const [a] = sidebar.agentState([], [{ address: "t1", state: "live" }, { address: "t2", state: "live", parent: "t1", name: "bg-test", status: "blocked" }]).list;

    return [a.stuck, a.via];
  };
  assert.deepEqual(state("working"), [false, null]);
  assert.deepEqual(state("idle"), [true, "bg-test"]);
  assert.deepEqual(state("working", "plan-runner"), [true, null]);
  sidebar.jams.set("t2", Date.now() - 5 * 60000);
  assert.deepEqual(state("working"), [true, "bg-test"]);
});

test("the loops block draws one line for each loop: a click goes to its pane, or takes a stopped line away; its header folds it", async () => {
  startLoop();
  const sidebar = drawing();
  // 7 runs on t1, which a tab shows. 9 ran on a pane that was closed, and died.
  const shut = join(homeDir, "shut");
  host.alive.add("9");
  host.term = { 9: "t5" };
  entry(9, shut, join(shut, "autopilot"));
  await sidebar.pollLoops();
  host.alive.delete("9");
  await sidebar.pollLoops();
  tab();
  const draw = () => {
    const ag = sidebar.agentState([], []);
    sidebar.ag = { ...ag, scoped: ag.list, out: new Set(), missed: new Set() };

    return expand(sidebar.loopBlock({}));
  };
  let block = draw();
  assert.match(norm(block), /^↻ Loops ! 1 /);
  assert.match(norm(part(block, "loops-bare-0")), new RegExp(`^${label(shut)} no tab <1m !$`));
  assert.match(norm(part(block, "loops-t1")), /^repo step \d+d$/);
  part(block, "loops-t1").on.on_click({}, makeCx());
  assert.deepEqual(host.ran, [["pane.focus", { pane: "p1" }]]);
  // Folded: the head alone, with what the rows would say.
  part(block, "loops-fold").on.on_click({}, makeCx());
  block = draw();
  assert.deepEqual([norm(block), part(block, "loops-t1")], ["↻ Loops ! 1", undefined]);
  part(block, "loops-fold").on.on_click({}, makeCx());
  // A click on the stopped loop's line: you have seen it.
  part(draw(), "loops-bare-0").on.on_click({}, makeCx());
  block = draw();
  assert.deepEqual([sidebar.loopMarks(), part(block, "loops-bare-0")], [[], undefined]);
  assert.match(norm(block), /^↻ Loops 1 repo /);
});

// What an element was built with: the argument of its last call of `name`.
const built = (node, name) => node?.calls.findLast(([call]) => call === name)?.[1][0];
const INK = { foreground: "bright", muted: "muted", dim: "dim", blocked: "red", done: "blue", working: "yellow", idle: "grey", hover: "hover", border: "line" };

// Its measures are those of a folder's head and of a run's row, at every sidebar size: tests/mod-ports.test.mjs compares them.
test("the loops block has the parts of a folder of the tree: a head with a tile and a bold name, a row for each loop with its state last, a line under it, no frame", () => {
  saved.clear();
  const sidebar = new Spaces();
  sidebar.ag = { list: [], unlisted: [{ root: "/r/a", name: "r/a", terminal: null, pane: null, started_at: START }], scoped: [], out: new Set(), missed: new Set() };
  const block = expand(sidebar.loopBlock(INK)), head = part(block, "loops-fold"), row = part(block, "loops-bare-0");
  const [tile, name] = head.kids;
  // The head: a tile with the loop sign, the name in bold, the fold's chevron last.
  assert.deepEqual([norm(tile), norm(name)], ["↻", "Loops"]);
  assert.ok(name.calls.some(([call]) => call === "font_bold"));
  assert.equal(head.kids.at(-1).kids[0].path, "mods/workspace-chrome/chevron-down.svg");
  // The row: a step in from the head, its state last.
  assert.ok(built(row, "pl") > built(head, "px"));
  assert.ok(walk(row.kids.at(-1)).some((n) => n.path === "mods/workspace-chrome/spinner.svg"));
  // Head and row keep the same space at each side, and a line in the border's color comes last.
  assert.equal(built(head, "mx"), built(row, "mx"));
  assert.equal(built(block.kids.at(-1).kids[0], "bg"), "line");
  // No frame of its own: that was the card.
  assert.ok(!block.calls.some(([call]) => call === "border_1" || call === "bg"));
});

test("the heading shows only the most urgent state and counts every loop in it, even folded", () => {
  saved.clear();
  const sidebar = new Spaces();
  const loop = (address, status, waiting = null) => ({ address, status, waiting, loop: "autocodex", space_name: address });
  const work = loop("work", "working"), ended = loop("ended", "done"), stuck = loop("stuck", "blocked");
  const idle = loop("idle", "idle"), waits = loop("waits", "blocked", "a release");
  const head = (list, unlisted = []) => {
    sidebar.ag = { list, unlisted };
    const heading = part(expand(sidebar.loopBlock(INK)), "loops-fold"), badge = part(heading, "loops-status");

    return [norm(heading), built(badge, "text_color"), hasSpinner(heading), heading.kids.at(-1).kids[0].path.split("/").pop()];
  };
  assert.deepEqual(head([work, idle, waits]), ["↻ Loops 1", "yellow", true, "chevron-down.svg"]);
  assert.deepEqual(head([work, ended, waits]), ["↻ Loops 1", "blue", false, "chevron-down.svg"]);
  const second = { ...ended, address: "another", loop: "autoclaude" };
  assert.deepEqual(head([work, ended, second]), ["↻ Loops 2", "blue", false, "chevron-down.svg"]);
  assert.equal(built(part(expand(sidebar.loopBlock(INK)), "loops-status").kids[0], "bg"), "blue");
  const bare = [{ root: "/r/b", name: "b", state: "blocked" }];
  assert.deepEqual(head([work, ended, stuck, waits], bare), ["↻ Loops ! 2", "red", false, "chevron-down.svg"]);
  saved.set("loops.folded", "1");
  assert.deepEqual(head([work, ended, stuck, waits], bare), ["↻ Loops ! 2", "red", false, "chevron-right.svg"]);
  assert.deepEqual(head([work, ended]), ["↻ Loops 1", "blue", false, "chevron-right.svg"]);
  assert.deepEqual(head([work]), ["↻ Loops 1", "yellow", true, "chevron-right.svg"]);
  assert.deepEqual(head([idle, waits]), ["↻ Loops 1", "grey", false, "chevron-right.svg"]);
  sidebar.ag = { list: [waits], unlisted: [] };
  const badge = part(expand(sidebar.loopBlock(INK)), "loops-status");
  assert.equal(norm(badge), "1");
  assert.ok(walk(badge).some((n) => n.path === "mods/my-space-folders/hourglass.svg"));
  saved.delete("loops.folded");
});

test("loop rows give the space the launcher's room and keep distinct tab names", () => {
  saved.clear();
  const sidebar = new Spaces();
  const draw = (loop, tab_name, named = true) => {
    sidebar.ag = { list: [{ address: "t1", loop, named, tab_name, space_name: "checkup", status: "done" }], unlisted: [] };
    return part(expand(sidebar.loopBlock(INK)), "loops-t1");
  };
  for (const name of ["autoclaude", "autocodex", "autokiro", "autopilot"]) {
    for (const loop of [name, "loop"]) {
      const row = draw(loop, name);
      assert.equal(norm(row), "checkup");
      assert.equal(built(row, "tooltip"), `↻ ${name}`);
      assert.equal(row.kids.length, 4); // icon, space, age, status. No empty column.
    }
  }
  assert.equal(norm(draw("autoclaude", "1", false)), "checkup");
  assert.equal(norm(draw("autoclaude", "step-3")), "checkup step-3");
});

test("a loop's name in the block says its state as an agent's does in the tree: yellow at work, red when blocked, bright when it just finished", async () => {
  startLoop();
  const sidebar = drawing();
  await sidebar.pollLoops();
  tab();
  const now = Date.now(), loop = (name, more) => ({ root: `/r/${name}`, name, terminal: null, pane: null, ...more });
  const ag = sidebar.agentState([], []);
  sidebar.ag = { ...ag, scoped: ag.list, out: new Set(), missed: new Set(),
    unlisted: [loop("stuck", { state: "blocked", at: now }), loop("fresh", { state: "done", at: now }), loop("old", { state: "done", at: 1 })] };
  const block = expand(sidebar.loopBlock(INK));
  const ink = (key) => built(part(block, `loops-name-${key}`), "text_color");
  // A line's key is its place in `unlisted`: 0 stuck, 1 fresh, 2 old. t1: the row of the loop that runs.
  assert.deepEqual([ink("bare-0"), ink("bare-1"), ink("bare-2"), ink("t1")], ["red", "bright", "muted", "yellow"]);
});

// The loop of t1 stopped: its shell holds the end under the loop's label, and a tab shows it. `more`: its other labels, what the agent says of itself.
function heldLoop(labels = {}, more = {}) {
  noLoop();
  tab();
  speak("blocked");
  host.agents = host.agents.map((a) => ({ ...a, ...more }));
  const sidebar = drawing(), ag = sidebar.agentState([], [{ address: "t1", state: "live", labels: { "buvis.loop": "autoclaude", ...labels } }]);
  sidebar.ag = { ...ag, scoped: ag.list, out: new Set(), missed: new Set(), unlisted: [{ root: "/r/work", name: "work", terminal: null, pane: null, started_at: START }] };

  return sidebar;
}

test("a loop that you put to wait yields the badge to work, its line has the hourglass as its state, and it goes last", () => {
  const draw = (labels) => {
    const sidebar = heldLoop(labels), block = expand(sidebar.loopBlock(INK)), head = part(block, "loops-fold"), line = part(block, "loops-t1");

    return [sidebar.loopLines().map((x) => x.key), norm(head), built(part(head, "loops-status"), "text_color") ?? null,
      walk(line).some((n) => n.path === "mods/my-space-folders/hourglass.svg"), / !$/.test(norm(line)), built(head, "tooltip")];
  };
  assert.deepEqual(draw(), [["t1", "bare-0"], "↻ Loops ! 1", "red", false, true, "Loops: 1 blocked, 1 at work. Click to fold them."]);
  assert.deepEqual(draw({ "buvis.waiting": "the limit" }), [["bare-0", "t1"], "↻ Loops 1", "yellow", true, false, "Loops: 1 at work, 1 waiting. Click to fold them."]);
});

test("the hourglass of a loop that waits is its state, last on the line after its age, as in the tree, and says what the loop waits for", () => {
  const box = (labels) => {
    const sidebar = heldLoop(labels, { since: Date.now() - 5 * 60_000 }), line = part(expand(sidebar.loopBlock(INK)), "loops-t1"), mine = line.kids.at(-1);
    assert.equal(built(mine, "id"), "loops-wait-t1");
    assert.equal(norm(line.kids.at(-2)), "5m");
    // The tree's own part for the same agent: its state.
    const tree = expand(sidebar.stateSlot(sidebar.ag.list.find((a) => a.address === "t1"), INK));
    const look = (n) => [built(n, "w"), built(n, "text_color"), n.kids[0].path, built(n.kids[0], "size")];
    assert.deepEqual(look(mine), look(tree));
    assert.equal(built(mine, "w"), built(expand(sidebar.stateSlot({ status: "idle" }, INK)), "w"));

    return built(mine, "tooltip");
  };
  // "-" stands for a wait with no note (agents.js NO_NOTE).
  assert.deepEqual([box({ "buvis.waiting": "the limit" }), box({ "buvis.waiting": "-" })], ["Waiting: the limit", "Waiting"]);
});

test("the loop you are on has a lit line under its bright name, as its row in the tree; the line of another loop is not lit", () => {
  const block = expand(heldLoop({}, { focused: true }).loopBlock({ ...INK, selected: "lit" }));
  const look = (key) => [built(part(block, `loops-${key}`), "bg") ?? null, built(part(block, `loops-name-${key}`), "text_color")];
  assert.deepEqual([look("t1"), look("bare-0")], [["lit", "bright"], [null, "yellow"]]);
});

test("the state of a loop that finished long ago fades as a run's does in the tree; one that just finished, or is blocked, shows in full", () => {
  saved.clear();
  const sidebar = new Spaces(), now = Date.now(), long = now - 13 * 60 * 60 * 1000;
  const loop = (name, more) => ({ root: `/r/${name}`, name, terminal: null, pane: null, ...more });
  sidebar.ag = { list: [], scoped: [], out: new Set(), missed: new Set(),
    unlisted: [loop("old", { state: "done", at: long }), loop("fresh", { state: "done", at: now }), loop("stuck", { state: "blocked", at: long })] };
  const block = expand(sidebar.loopBlock(INK));
  const strength = (key) => built(part(block, `loops-${key}`).kids.at(-1), "opacity");
  assert.deepEqual([strength("bare-0"), strength("bare-1"), strength("bare-2")], [fade({ status: "done", at: long }, now), 1, 1]);
  assert.ok(strength("bare-0") < 1);
});

test("in a narrow sidebar the label of a loop's line gives way before its name: the name keeps a least width, the label has none", () => {
  saved.clear();
  const sidebar = new Spaces();
  sidebar.ag = { list: [], unlisted: [{ root: "/r/a", name: "r/a", terminal: null, pane: null, started_at: START }], scoped: [], out: new Set(), missed: new Set() };
  const [, name, label] = part(expand(sidebar.loopBlock(INK)), "loops-bare-0").kids;
  assert.ok(built(name, "min_w") > 0);
  assert.deepEqual([built(label, "min_w"), built(label, "flex_shrink")], [0, 1]);
});

test("in the narrowest open sidebar a loop's line still holds the least width of its name, its age and its state", () => {
  saved.clear();
  const sidebar = new Spaces();
  sidebar.ag = { list: [], unlisted: [{ root: "/r/a", name: "r/a", terminal: null, pane: null, started_at: START }], scoped: [], out: new Set(), missed: new Set() };
  const line = part(expand(sidebar.loopBlock(INK)), "loops-bare-0"), [icon, name] = line.kids, state = line.kids.at(-1);
  // Under 160 px the sidebar is a rail, with no block (model.js narrow). The widest age has four characters ("100d"): about 27 px of 11 px text.
  const OPEN = 160, AGE = 27;
  const room = OPEN - 2 * built(line, "mx") - built(line, "pl") - built(line, "pr");
  // A gap comes before each part after the name, also before a label that gave way.
  const least = built(icon, "w") + built(name, "min_w") + AGE + built(state, "w") + (line.kids.length - 1) * built(line, "gap");
  assert.ok(least <= room, `${least} px of parts in ${room} px`);
});

test("a click on a stopped loop's line takes that line and no other mark", () => {
  startLoop();
  const sidebar = drawing();
  const marks = [{ terminal: null, root: "/r/a", state: "done", at: 1, seen: false }, { terminal: "gone", root: "/r/b", state: "blocked", at: 2, seen: false }, done];
  saved.set("loops.log", JSON.stringify({ seen: [], ended: marks }));
  tab();
  const ag = sidebar.agentState([], []);
  sidebar.ag = { ...ag, scoped: ag.list, out: new Set(), missed: new Set() };
  const block = expand(sidebar.loopBlock({}));
  assert.match(norm(part(block, "loops-bare-0")), /^r\/a no tab /);
  part(block, "loops-bare-0").on.on_click({}, makeCx());
  assert.deepEqual(stored(), [marks[1], done]);
});

// The lines of loops with no row, as the block draws them.
const bareLines = (block) => walk(block).filter((n) => n.calls.some(([name, args]) => name === "id" && String(args[0]).startsWith("loops-bare-")));
// What the sidebar knows of `count` loops that run with no pane.
const paneless = (count) => ({ list: [], scoped: [], out: new Set(), missed: new Set(),
  unlisted: Array.from({ length: count }, (_, i) => ({ root: `/r/l${i}`, name: `r/l${i}`, terminal: null, pane: null, started_at: START })) });

test("the loops block shows eight lines and counts the rest; a loop that runs with no pane has no click", () => {
  startLoop();
  const sidebar = new Spaces();
  sidebar.ag = paneless(10);
  const block = expand(sidebar.loopBlock({})), lines = bareLines(block);
  assert.equal(lines.length, 8);
  assert.match(norm(block), /^↻ Loops 10 r\/l0 .* \+2 more$/);
  assert.ok(lines.every((n) => !n.on.on_click));
  // The count sits in the box of a line: its words start where the names do.
  const rest = part(block, "loops-rest");
  assert.deepEqual([built(rest, "mx"), built(rest, "pl")], [built(lines[0], "mx"), built(lines[0], "pl")]);
});

test("a click on the count of the rest shows every loop, a new sidebar keeps that, and Show fewer goes back to eight lines", () => {
  startLoop();
  const sidebar = new Spaces();
  sidebar.ag = paneless(10);
  const draw = (from = sidebar) => expand(from.loopBlock({}));
  let drawn = 0;
  const click = (block) => part(block, "loops-rest").on.on_click({}, { ...makeCx(), notify() { drawn += 1; } });
  click(draw());
  let block = draw();
  assert.deepEqual([bareLines(block).length, norm(part(block, "loops-rest"))], [10, "Show fewer"]);
  assert.match(norm(block), /r\/l9 .* Show fewer$/); // the last loop, then the way back
  // The choice is the person's, over a restart too.
  assert.equal(bareLines(draw(Object.assign(new Spaces(), { ag: sidebar.ag }))).length, 10);
  click(block);
  block = draw();
  assert.deepEqual([bareLines(block).length, norm(part(block, "loops-rest"))], [8, "+2 more"]);
  assert.equal(drawn, 2); // each click asks for the new picture
});

test("up to eight loops the block has no count and no Show fewer, also after a click that showed all; folded, it has neither", () => {
  startLoop();
  const sidebar = new Spaces();
  sidebar.ag = paneless(10);
  part(expand(sidebar.loopBlock({})), "loops-rest").on.on_click({}, makeCx());
  // Folded: the head alone.
  saved.set("loops.folded", "1");
  assert.equal(part(expand(sidebar.loopBlock({})), "loops-rest"), undefined);
  saved.set("loops.folded", "0");
  // Two loops stopped: eight are left, and all of them show.
  sidebar.ag = paneless(8);
  const block = expand(sidebar.loopBlock({}));
  assert.deepEqual([bareLines(block).length, part(block, "loops-rest")], [8, undefined]);
});

test("the ninth loop is counted: the count is the one way to it", () => {
  startLoop();
  const sidebar = new Spaces();
  sidebar.ag = paneless(9);
  const block = expand(sidebar.loopBlock({}));
  assert.deepEqual([bareLines(block).length, norm(part(block, "loops-rest"))], [8, "+1 more"]);
});

test("the loops block disappears when no loop matches the state toggles", async () => {
  startLoop();
  const sidebar = drawing();
  const draw = () => {
    sidebar.ag = sidebar.agentState([], []);
    return expand(sidebar.loopBlock({}));
  };
  assert.equal(draw(), null);
  await sidebar.pollLoops();
  tab();
  sidebar.setOff(["working", "waiting"]);
  assert.equal(draw(), null);
  sidebar.toggleState("working");
  assert.match(norm(draw()), /^↻ Loops 1 repo step \d+d$/);
});

// ---- when the registry is read ----

// A watch on the registry that the test answers. `fire`: something changed there. `end`: Herdr took the watch back. `fail`: it rejects.
function watching() {
  const calls = [];
  host.watch = (dir) => new Promise((resolve, reject) => { calls.push({ dir, resolve, reject }); });

  return {
    calls, fire: () => calls.at(-1).resolve([join(registry, "7.json")]), end: () => calls.at(-1).resolve([]),
    fail: (why = "too many watches") => calls.at(-1).reject(new Error(why)),
  };
}

// No loop runs yet.
function noLoop() {
  startLoop();
  host.alive.clear();
  rmSync(join(registry, "7.json"));
}

// The shell of t1 put the loop's label on it (it takes the label off at your Ctrl-C and at your Enter).
const wear = (labels = { "buvis.loop": "autoclaude" }) => { host.terminals = host.terminals.map((t) => (t.address === "t1" ? { ...t, labels } : t)); };

test("a change in the registry reads it at once, with the window hidden too: a loop that starts and stops there leaves its mark", async () => {
  noLoop();
  host.visible = false;
  const sidebar = new Spaces(), watch = watching(), cx = makeCx();
  sidebar.refreshLoops(cx); // the start: the read finds the registry and starts its watch, with no wait for a tick
  await settle();
  assert.deepEqual([watch.calls.map((c) => c.dir), sidebar.running], [[registry], []]);
  // A loop starts behind another window, in the first seconds...
  host.alive.add("7");
  entry(7);
  watch.fire();
  await settle();
  assert.deepEqual(sidebar.running.map((l) => l.pid), [7]);
  // ...and drains there.
  stopLoop([{ ts_end: END, signal: "done" }]);
  watch.fire();
  await settle();
  assert.deepEqual([sidebar.running, stored(), watch.calls.length], [[], [done], 3]);
});

test("one watch runs at a time, and one that is over waits for the next tick: no loop of tries", async () => {
  noLoop();
  const sidebar = new Spaces(), watch = watching(), cx = makeCx();
  await sidebar.pollLoops(); // the registry is there
  let reads = 0;
  sidebar.refreshLoops = () => { reads += 1; };
  const tick = async () => { sidebar.watchLoops(cx); await settle(); return watch.calls.length; };
  sidebar.watchLoops(cx);
  assert.equal(await tick(), 1);
  // Herdr took the watch back: that is no change in the registry.
  watch.end();
  await settle();
  assert.deepEqual([watch.calls.length, reads], [1, 0]);
  assert.equal(await tick(), 2);
  // No room for one more watch.
  watch.fail();
  await settle();
  assert.deepEqual([watch.calls.length, reads], [2, 0]);
  assert.equal(await tick(), 3);
});

test("a watch that Herdr refuses goes to the log once for each reason, and again after a watch that worked", async () => {
  noLoop();
  const sidebar = new Spaces(), watch = watching(), cx = makeCx();
  await sidebar.pollLoops();
  sidebar.refreshLoops = () => {};
  const refused = async (why) => { sidebar.watchLoops(cx); await settle(); watch.fail(why); await settle(); return host.notes.length; };
  assert.equal(await refused(), 1);
  assert.deepEqual(host.notes.map((n) => [n.level, n.title, n.body]), [["error", "Could not watch the autopilot loops", "too many watches"]]);
  assert.equal(await refused(), 1); // the same reason at the next tick: no more words
  assert.equal(await refused("the folder went"), 2);
  // A watch that worked, and the next one is refused: that is news again.
  sidebar.watchLoops(cx);
  await settle();
  watch.fire();
  await settle();
  watch.fail();
  await settle();
  assert.equal(host.notes.length, 3);
});

test("with no registry there is nothing to watch and no trouble; the read that finds one starts its watch, and a tick starts one that is over", async () => {
  noLoop();
  rmSync(registry, { recursive: true, force: true });
  const sidebar = new Spaces(), watch = watching(), cx = makeCx();
  sidebar.watchLoops(cx); // a tick, with no read yet
  sidebar.refreshLoops(cx); // the start: no folder
  await settle();
  sidebar.watchLoops(cx); // and the tick after it
  await settle();
  assert.deepEqual([watch.calls.length, host.notes], [0, []]);
  mkdirSync(registry, { recursive: true }); // the first loop on this computer made it
  sidebar.refreshLoops(cx);
  await settle();
  assert.deepEqual(watch.calls.map((c) => c.dir), [registry]);
  // Herdr took the watch back: the tick starts it again, with a registry that a read found before.
  watch.end();
  await settle();
  sidebar.watchLoops(cx);
  await settle();
  assert.deepEqual(watch.calls.map((c) => c.dir), [registry, registry]);
});

test("a copy that a reload replaced ends its watch without a word, and its flag is free again", async () => {
  noLoop();
  const sidebar = new Spaces(), watch = watching(), cx = makeCx();
  await sidebar.pollLoops();
  sidebar.watchLoops(cx);
  await settle();
  const before = TASK_ERRORS.length;
  sidebar.refreshLoops = () => { throw new Error("cx is no longer valid"); };
  watch.fire();
  await settle();
  // The task ends with that error (Herdr drops it), and nothing goes to the log.
  assert.deepEqual([TASK_ERRORS.slice(before).map((e) => e.message), host.notes], [["cx is no longer valid"], []]);
  sidebar.watchLoops(cx);
  await settle();
  assert.equal(watch.calls.length, 2);
});

test("a loop that is left with q while the window is hidden is marked when it drains there: a tick with no program sees its shell go quiet", async (t) => {
  startLoop();
  tab();
  speak();
  wear();
  const sidebar = new Spaces(), watch = watching(), cx = makeCx();
  sidebar.refreshLoops(cx);
  await settle();
  sidebar.watchLoops(cx);
  await settle();
  assert.deepEqual(sidebar.running.map((l) => l.silent), [false]);
  // The mark of another loop is there already: the tick keeps it.
  const other = { ...done, terminal: "t5", root: `${repo}-b` };
  sidebar.saveLoops({ ...sidebar.loopLog(), ended: [other] });
  // q in tracon, from the phone or just before the window went: the prompt is back, the label stays, the loop runs on.
  host.visible = false;
  hush();
  const writes = t.mock.method(globalThis.localStorage, "setItem"), asked = host.asked.length;
  sidebar.latchLoops(); // the tick of a hidden window
  sidebar.latchLoops(); // and the next: nothing new, nothing written
  assert.deepEqual([writes.mock.callCount(), host.asked.length - asked, sidebar.loopLog().seen.map((l) => l.silent), stored()], [1, 0, [true], [other]]);
  stopLoop([{ ts_end: END, signal: "done" }]);
  watch.fire();
  await settle();
  assert.deepEqual([sidebar.running, stored()], [[], [other, done]]);
});

test("your own stop while the window is hidden leaves no mark: the shell took the label off, so the tick does not read it as left behind", async () => {
  startLoop();
  tab();
  speak();
  wear();
  const sidebar = new Spaces(), watch = watching(), cx = makeCx();
  sidebar.refreshLoops(cx);
  await settle();
  sidebar.watchLoops(cx);
  await settle();
  // Ctrl-C from the phone: the loop goes, the shell takes the label off, the prompt is back. A tick comes before the read of the change.
  host.visible = false;
  stopLoop([]);
  wear({});
  hush();
  sidebar.latchLoops();
  watch.fire();
  await settle();
  assert.deepEqual([sidebar.running, stored()], [[], []]);
});

test("the tick of a hidden window runs no program, with a loop that runs and a registry to watch: it starts a watch that is over and reads what Herdr knows", async () => {
  startLoop();
  tab();
  speak();
  wear();
  const sidebar = new Spaces(), watch = watching(), cx = makeCx();
  sidebar.refreshLoops(cx); // the start
  await settle();
  assert.deepEqual([sidebar.running.map((l) => l.silent), watch.calls.length], [[false], 1]);
  host.visible = false;
  const asked = host.asked.length, programs = () => host.asked.length - asked;
  const tick = async () => { sidebar.loopTick(cx); await settle(); };
  await tick();
  assert.deepEqual([programs(), watch.calls.length], [0, 1]); // the watch runs: nothing to do
  // Herdr took the watch back: the tick starts it again, and reads nothing.
  watch.end();
  await settle();
  await tick();
  assert.deepEqual([programs(), watch.calls.length], [0, 2]);
  // q in tracon: the tick sees the shell go quiet under its label.
  hush();
  await tick();
  assert.deepEqual([programs(), sidebar.loopLog().seen.map((l) => l.silent)], [0, [true]]);
  // In view again: the tick reads the registry, and asks ps for the loop.
  host.visible = true;
  await tick();
  assert.deepEqual(host.asked.slice(asked).map(([cmd]) => cmd), ["ps"]);
});

test("a change that comes while a read is out is read once more after it: the entry of a loop comes in two steps", async () => {
  noLoop();
  const sidebar = new Spaces(), cx = makeCx(), poll = sidebar.pollLoops.bind(sidebar);
  let calls = 0, go;
  // The first read has seen the folder, with no entry in it, and is still out.
  sidebar.pollLoops = async () => {
    calls += 1;
    const news = await poll();

    if (calls === 1) await new Promise((resolve) => { go = resolve; });

    return news;
  };
  sidebar.refreshLoops(cx);
  await settle();
  host.alive.add("7");
  entry(7);
  sidebar.refreshLoops(cx); // the watch
  sidebar.refreshLoops(cx); // and a tick
  assert.equal(calls, 1);
  go();
  await settle();
  assert.deepEqual([calls, sidebar.running.map((l) => l.pid)], [2, [7]]);
});

// ---- reads that give no answer ----

test("a read with news draws again; one with none draws nothing and writes nothing", async (t) => {
  startLoop();
  const sidebar = new Spaces();
  let drawn = 0;
  const cx = { spawn: (body) => { Promise.resolve().then(() => body({ notify: () => { drawn += 1; }, spawn() {} })); } };
  sidebar.refreshLoops(cx);
  await settle();
  assert.equal(drawn, 1);
  const writes = t.mock.method(globalThis.localStorage, "setItem");
  sidebar.refreshLoops(cx);
  await settle();
  assert.deepEqual([drawn, writes.mock.callCount(), await sidebar.pollLoops()], [1, 0, false]);
});

test("a read that breaks is reported once for each reason, and again only after a read that worked", async (t) => {
  startLoop();
  const sidebar = new Spaces();
  const breaks = (reason) => async () => { throw new Error(reason); };
  const poll = t.mock.method(sidebar, "pollLoops", breaks("disk gone"));
  const tick = async (next) => { poll.mock.mockImplementation(next); sidebar.refreshLoops(makeCx()); await settle(); };
  await tick(breaks("disk gone"));
  await tick(breaks("disk gone"));
  await tick(breaks("no ps"));
  await tick(breaks("disk gone"));
  assert.deepEqual(host.notes.map((n) => n.body), ["disk gone", "no ps"]);
  // A slow read is still out at the next tick: that tick starts none beside it, and is not "a read that worked".
  let fail;
  await tick(() => new Promise((_, reject) => { fail = reject; }));
  await tick(breaks("disk gone"));
  assert.equal(poll.mock.callCount(), 5);
  fail(new Error("disk gone"));
  await settle();
  // The read that the tick asked for came after the slow one, with the same trouble.
  assert.deepEqual([poll.mock.callCount(), host.notes.length], [6, 2]);
  await tick(async () => false);
  await tick(breaks("disk gone"));
  assert.deepEqual(host.notes.map((n) => [n.level, n.body]), [["error", "disk gone"], ["error", "no ps"], ["error", "disk gone"]]);
});

test("a copy that closed during a read gets no error for that, and starts no watch", async (t) => {
  startLoop();
  const sidebar = new Spaces(), watch = watching();
  // The read found the registry and has news. The copy went meanwhile: each use of its cx throws.
  t.mock.method(sidebar, "pollLoops", async () => { sidebar.hasRegistry = true; return true; });
  const gone = () => { throw new Error("cx is no longer valid"); };
  sidebar.refreshLoops({ spawn: (body) => { Promise.resolve().then(() => body({ notify: gone, spawn: gone })).catch(() => {}); } });
  await settle();
  assert.deepEqual([host.notes, watch.calls.length, Boolean(sidebar.loopWatch)], [[], 0, false]);
});

test("a read of the registry that gives no answer marks no loop as stopped, and is reported", async (t) => {
  startLoop();
  const sidebar = new Spaces();
  await sidebar.pollLoops();
  const still = () => assert.deepEqual([sidebar.running.map((l) => l.terminal), sidebar.loopMarks(), stored()], [["t1"], [], []]);
  const ps = t.mock.method(globalThis.__herdr, "exec", async () => { throw new Error("ps did not start"); });
  await assert.rejects(sidebar.pollLoops(), /ps did not start/);
  still();
  // A ps that runs and fails knows nothing either: a word on stderr, another exit code, a word on stdout.
  for (const [answer, reason] of [[{ code: 1, stdout: "", stderr: "ps: illegal option" }, /illegal option/], [{ code: 2, stdout: "", stderr: "" }, /ps: exit 2/],
    [{ code: 1, stdout: "COMMAND", stderr: "" }, /ps: exit 1/]]) {
    ps.mock.mockImplementation(async () => answer);
    await assert.rejects(sidebar.pollLoops(), reason);
    still();
  }
  ps.mock.restore();
  // The folder itself gives no answer: that is not "no loop runs".
  const readdir = fsp.readdir;
  fsp.readdir = async () => { throw new Error("too many open files"); };
  syncBuiltinESMExports();
  t.after(() => { fsp.readdir = readdir; syncBuiltinESMExports(); });
  await assert.rejects(sidebar.pollLoops(), /too many open files/);
  still();
  sidebar.refreshLoops(makeCx());
  await settle();
  assert.deepEqual(host.notes.map((n) => n.body), ["too many open files"]);
});

test("a stopped loop whose files cannot be asked about is not marked yet: the next read asks again", async (t) => {
  startLoop();
  const sidebar = new Spaces();
  await sidebar.pollLoops();
  stopLoop([{ ts_end: END, signal: "done" }]);
  const exec = globalThis.__herdr.exec;
  const tail = t.mock.method(globalThis.__herdr, "exec", async (cmd, args) => { if (cmd === "tail") throw new Error("tail did not start"); return exec(cmd, args); });
  await assert.rejects(sidebar.pollLoops(), /tail did not start/);
  assert.deepEqual([sidebar.running.map((l) => l.pid), stored()], [[7], []]);
  tail.mock.restore();
  await sidebar.pollLoops();
  assert.deepEqual([sidebar.running, stored()], [[], [done]]);
});

test("the registry asks ps for the loop's command alone, with its environment, and tail for the last rows", async () => {
  startLoop();
  const sidebar = new Spaces();
  await sidebar.pollLoops();
  assert.deepEqual(host.asked, [["ps", ["eww", "-o", "command=", "-p", "7"]]]);
  stopLoop([{ ts_end: END, signal: "done" }]);
  host.asked = [];
  await sidebar.pollLoops();
  assert.deepEqual(host.asked.map(([cmd, args]) => [cmd, ...args.slice(0, -1), args.at(-1).replace(`${apDir}/`, "")]).sort(),
    [["tail", "-n", "20", "autocodex-metrics.jsonl"], ["tail", "-n", "20", "loop-metrics.jsonl"], ["test", "-e", "paused-by-operator"]]);
});

test("an entry that cannot be read is no stopped loop; one that is gone since the list is", async (t) => {
  startLoop();
  const sidebar = new Spaces();
  await sidebar.pollLoops();
  let act = () => { throw new Error("too many host tasks"); };
  breakReads(t, registry, (read) => act(read));
  // The file is there, and gives no answer.
  await assert.rejects(sidebar.pollLoops(), /too many host tasks/);
  assert.deepEqual([sidebar.running.map((l) => l.terminal), sidebar.loopMarks()], [["t1"], []]);
  // The loop removed it between the list and the read: it stopped.
  act = () => { stopLoop([{ ts_end: END, signal: "done" }]); throw new Error("no such file"); };
  await sidebar.pollLoops();
  assert.deepEqual([sidebar.running, sidebar.loopMarks()], [[], [done]]);
});

test("a file in the registry that is no entry of autopilot's is no loop", async () => {
  startLoop();
  writeFileSync(join(registry, "7.json.tmp.7"), JSON.stringify({ pid: 11, root: repo, started_at: START })); // the writer's own, before the rename
  writeFileSync(join(registry, "8.json"), "{");
  writeFileSync(join(registry, "9.json"), JSON.stringify({ pid: 9, started_at: START })); // no repo
  writeFileSync(join(registry, "10.json"), JSON.stringify({ pid: "10", root: repo, started_at: START })); // no process id
  for (const pid of ["8", "9", "10", "11"]) host.alive.add(pid);
  const sidebar = new Spaces();
  await sidebar.pollLoops();
  assert.deepEqual([sidebar.running.map((l) => l.pid), host.asked.map(([, args]) => args.at(-1))], [[7], ["7"]]);
});

test("with no registry folder no loop runs: that is an answer, and no error", async () => {
  startLoop();
  const sidebar = new Spaces();
  host.alive.clear();
  rmSync(registry, { recursive: true, force: true });
  await sidebar.pollLoops(); // it does not reject
  assert.deepEqual(sidebar.running, []);
});

test("marks that an older build wrote without a repo are dropped, and a store that is not this code's reads as empty", () => {
  startLoop();
  const sidebar = drawing();
  saved.set("loops.log", JSON.stringify({ seen: [{ root: repo }], ended: [{ terminal: "gone", state: "done", at: 1, seen: false }, done] }));
  assert.deepEqual([sidebar.loopMarks(), sidebar.loopLog().seen], [[done], []]);
  assert.equal(sidebar.agentState([], []).unlisted.length, 1); // it draws
  for (const text of ["{", "null", "{\"seen\":5}"]) {
    saved.set("loops.log", text);
    assert.deepEqual(sidebar.loopLog(), { seen: [], ended: [] }, text);
  }
});
