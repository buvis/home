// Run: node --test mods/tab-notes/runner.test.mjs
// The icons and the bar of the plan runner in the Notes panel: what it shows for each state of a run, and which
// order each click sends. The builders are looked up in the type file, as in render.test.mjs.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { beforeEach, test } from "node:test";
import { installHost } from "../../tests/harness.mjs";

let clicks, said, looks, used, files, ran, commands, visible, answer, meanwhile, waiting;
// As in the app: an element takes no builder after it got a parent.
const owned = new WeakSet();
const own = (e) => { if (e === null || typeof e !== "function") return; assert.ok(!owned.has(e), "an element was added to a parent twice"); owned.add(e); };
const el = () => {
  let id = null;
  const proxy = new Proxy(() => {}, {
    get: (_target, name) => (typeof name === "symbol" || name === "then" ? undefined : (...args) => {
      assert.ok(!owned.has(proxy), `${name}() on an element that has a parent`);
      used.add(name);
      if (name === "child") own(args[0]);
      if (name === "children") args[0].forEach(own);
      if (name === "id") id = args[0];
      if (name === "on_click") clicks.set(id, args[0]);
      if (name === "child" && typeof args[0] === "string") said.push(args[0]);
      if (name === "when" && args[0]) args[1](proxy);
      return proxy;
    }),
  });
  return proxy;
};
globalThis.__herdr = {
  home: () => "/home", appHome: () => "/app", window: () => ({ visible }), spaces: () => [{ id: "s1" }, { id: "s2", active: true }],
  readTextFile: async (path) => { if (path in files) return files[path]; throw new Error("no such file"); },
  shared: (key) => (key === "decisions.waiting" ? waiting : undefined),
  openOverlay: (o) => { commands.push(["openOverlay", o.mod, o.props]); },
  exec: async (...a) => { ran.push(a); meanwhile?.(); return answer; }, run: (...a) => { commands.push(a); },
};
const hooks = installHost({ kit: { div: el, v_flex: el, h_flex: el } });
const { PlanRunner, stateFile } = await import("./runner.js");
hooks.deregister();

const PLAN = { root: "/repo", file: "/repo/next.md", on: null }, T = new Proxy({}, { get: (_t, name) => name });
const state = (more = {}) => ({ version: 1, root: "/repo", terminal: "t9", status: "running", line: "Step 2, claude: works", paused: null, beat: Date.now(), held: [], active: null,
  log: [{ at: Date.now(), step: "1", action: "done", why: "Its check passed", judge: null }, { at: Date.now(), step: "2", action: "started", why: "small work", judge: "claude opus" }], ...more });
const ACTIVE = { terminal: "t5", label: "2", agent: "claude", model: "sonnet", effort: "low", why: "small work" };
beforeEach(() => { waiting = null; meanwhile = null; files = {}; ran = []; commands = []; used = new Set(); visible = true; answer = { code: 0, stdout: "", stderr: "" }; });

// The bar for a state file. `look` draws it; `click` clicks in what was drawn last.
const hues = new Map();
async function bar(saved, { open = true, free = true, plan = PLAN } = {}) {
  if (saved) files[stateFile("/repo")] = JSON.stringify(saved);
  const r = new PlanRunner(), drawn = { count: 0 }, jobs = [], failed = [];
  const cx = { notify() { drawn.count++; }, spawn: (work) => { jobs.push(work(cx)); } };
  // As in the app: the context of a click is dead once the click is over, and the task has its own.
  const act = (_label, _cx, work) => { jobs.push(work(cx).catch((e) => { failed.push(e.message); })); };
  const clicked = () => { let over = false; queueMicrotask(() => { over = true; }); const live = (f) => (...a) => { if (over) throw new Error("cx is no longer valid"); return f(...a); }; return { notify: live(cx.notify), spawn: live(cx.spawn) }; };
  // `looks`: the color of each button, of the chip that says the state, and of the line.
  const ui = { chip: (label, c) => { said.push(label); looks.set("chip", c); return el(); }, ring: el, button: (id, label, c, _tip, run) => { said.push(label); looks.set(id.replace("notes-runner-", ""), c); return el().id(id).on_click((_e, cx) => run(cx)); } };
  // `hues`: the color of each icon of the header, and if its ground is lit.
  ui.tool = (id, icon, c, tip, run, on = false) => { hues.set(id.replace("notes-runner-", ""), on ? `${c}, lit` : c); assert.ok(existsSync(new URL(`../../${icon}`, import.meta.url)), icon); assert.ok(tip, "an icon says in its tooltip what it does"); return el().id(id).on_click((_e, cx) => run(cx)); };
  const look = () => { clicks = new Map(); said = []; looks = new Map(); hues.clear(); const o = { plan, open, free, ui, act }; r.controls(T, o); drawn.bar = r.bar(T, o) !== null; return [...clicks.keys()].map((id) => id.replace("notes-runner-", "")); };
  const settle = async () => { while (jobs.length) await jobs.shift(); };
  await r.read(plan, cx);
  return { r, cx, look, drawn, failed, settle, click: async (id) => { clicks.get(`notes-runner-${id}`)(null, clicked()); await settle(); } };
}
const orders = () => ran.map(([cmd, args, options]) => [cmd, ...args, options.cwd]);

test("a plan with open steps and no run offers a run, in the shown space", async () => {
  const b = await bar(null);
  assert.deepEqual(b.look(), ["start"]);
  await b.click("start");
  assert.deepEqual(orders(), [["node", "/app/bin/plan-run.mjs", "start", "--space", "s2", "/repo"]]);
});

test("a start that works is not reported as failed, although the click is long over", async () => {
  const b = await bar(null);
  b.look();
  meanwhile = () => { files[stateFile("/repo")] = JSON.stringify(state()); };
  await b.click("start");
  assert.deepEqual(b.failed, []);
  assert.ok(b.look().includes("pause"), "the new run shows at once");
});

test("no row below the header while there is nothing to say: only its icons are in the header", async () => {
  for (const saved of [null, state({ status: "finished", line: "Every step of the plan is done." })]) {
    const b = await bar(saved);
    b.look();
    assert.equal(b.drawn.bar, false);
    if (!saved) continue;
    await b.click("log");
    b.look();
    assert.ok(b.drawn.bar && said.includes("Last run: Every step of the plan is done."));
  }
});

test("no bar for a finished plan or a plan on another machine", async () => {
  assert.deepEqual((await bar(null, { open: false })).look(), []);
  assert.deepEqual((await bar(state(), { plan: { ...PLAN, on: "vps" } })).look(), []);
});

test("a live run shows its session, its line and its orders", async () => {
  const b = await bar(state({ active: ACTIVE }));
  assert.deepEqual(b.look(), ["pause", "stop", "log", "session"]);
  assert.ok(said.includes("Running") && said.includes("Step 2: claude sonnet low") && said.includes("Step 2, claude: works"));
  await b.click("session");
  assert.deepEqual(commands, [["pane.focus", { terminal: "t5" }]]);
  await b.click("pause");
  await b.click("stop");
  assert.deepEqual(orders().map((o) => o.slice(2)), [["pause", "/repo"], ["stop", "/repo"]]);
});

test("parallel buttons focus their own session and acknowledge only the selected long step", async () => {
  const jobs = [{ label: "2", active: ACTIVE, in_session: true }, { label: "3", active: { ...ACTIVE, terminal: "t6" }, long: true }];
  const b = await bar(state({ batch: { jobs } }));
  assert.deepEqual(b.look(), ["pause", "stop", "log", "job-t5", "job-t6"]);
  assert.ok(said.includes("Answer step 2") && said.includes("Look at step 3"));
  await b.click("job-t5");
  await b.click("job-t6");
  assert.deepEqual(commands, [["pane.focus", { terminal: "t5" }], ["pane.focus", { terminal: "t6" }]]);
  assert.deepEqual(orders().map((o) => o.slice(2)), [["looked:t6", "/repo"]]);
});

test("steps on hold wait for a click that accepts them", async () => {
  const b = await bar(state({ status: "person", held: ["A new step", "Another"] }));
  assert.ok(b.look().includes("accept"));
  assert.ok(said.includes("Accept 2 new steps") && said.includes("Needs you"));
  await b.click("accept");
  assert.equal(orders()[0][2], "accept");
  assert.ok(!b.look().includes("accept"), "sending the order finishes before the runner reads it");
});

test("Accept stays hidden through old polls and returns for a later edit of the same step", async () => {
  const saved = state({ held: ["Review"], started_at: 1 }), b = await bar(saved);
  b.look();
  await b.click("accept");
  const poll = async (change) => {
    files[stateFile(PLAN.root)] = JSON.stringify({ ...saved, ...change });
    b.r.poll(PLAN, b.cx);
    await b.settle();
    return b.look().includes("accept");
  };
  assert.equal(await poll({ beat: saved.beat + 1 }), false, "a heartbeat is no reply");
  assert.equal(await poll({ held: [] }), false);
  assert.equal(await poll({}), true, "the same title can need acceptance again");
  await b.click("accept");
  assert.equal(await poll({ log: [{ action: "accepted", at: Date.now() }] }), true, "the polls can miss the empty list");
});

test("returning to the checkout keeps Accept hidden until the runner reports a failure", async () => {
  const saved = state({ held: ["Review"] }), b = await bar(saved);
  b.look();
  await b.click("accept");
  await b.r.read({ root: "/other" }, b.cx);
  await b.r.read(PLAN, b.cx);
  assert.ok(!b.look().includes("accept"));
  files[stateFile(PLAN.root)] = JSON.stringify({ ...saved, log: [{ action: "error", at: Date.now() }] });
  await b.r.read(PLAN, b.cx);
  assert.ok(b.look().includes("accept"), "the person can retry");
});

test("a new batch, a new run and a refused order each leave Accept available", async () => {
  const saved = state({ held: ["Review"], started_at: 1 });
  for (const change of [{ held: ["Ship"] }, { started_at: 2 }]) {
    const b = await bar(saved);
    b.look();
    meanwhile = () => { files[stateFile(PLAN.root)] = JSON.stringify({ ...saved, ...change }); };
    await b.click("accept");
    assert.ok(b.look().includes("accept"));
  }
  meanwhile = null;
  const b = await bar(saved);
  b.look();
  answer = { code: 1, stderr: "Order refused" };
  await b.click("accept");
  assert.deepEqual(b.failed, ["Order refused"]);
  assert.ok(b.look().includes("accept"));
});

test("a question of the runner has a button that opens it, also while its line speaks of something else", async () => {
  const steps = { a: { title: "Ship it", question: { id: "q1", why: "w" } }, b: { title: "Done", question: null } };
  const b = await bar(state({ status: "person", steps }));
  assert.ok(b.look().includes("answer"));
  assert.ok(said.includes("Answer"));
  await b.click("answer");
  assert.deepEqual(commands, [["openOverlay", "my-agents", { decisions: true, request: "q1" }]]);
  files = {};
  const two = await bar(state({ steps: { ...steps, b: { title: "Second", question: { id: "q2" } } } }));
  two.look();
  assert.ok(said.includes("Answer 2 questions"));
  waiting = ["q2"];
  two.look();
  await two.click("answer");
  assert.equal(commands.at(-1)[2].request, "q2", "an answered question is not offered again");
  waiting = [];
  assert.ok(!two.look().includes("answer"));
  assert.ok(!(await bar(state({ steps: { b: steps.b } }))).look().includes("answer"));
});

test("the open question of a live run about a manual check is found by its step and its check, and takes one answer", async () => {
  const question = { id: "q1", why: "w", wait: "the look\nask: Look", manual: true }, wait = { title: "Ship it ", who: "the look", check: "ask: Look" }, steps = { a: { title: "Ship it", question } };
  const b = await bar(state({ status: "person", steps }));
  assert.deepEqual(b.r.asked(PLAN, wait), question);
  for (const other of [{ check: "ask: Look again" }, { who: "another look" }, { title: "Other" }]) assert.equal(b.r.asked(PLAN, { ...wait, ...other }), null, JSON.stringify(other));
  assert.equal(b.r.asked({ ...PLAN, root: "/other" }, wait), null);
  answer.stdout = JSON.stringify({ state: "pending", revision: 3 });
  await b.r.answer(question, "Succeeded");
  assert.deepEqual(ran.map(([, args]) => args.slice(1).join(" ")), ["/app/bin/decision-inbox.mjs read q1", "/app/bin/decision-inbox.mjs reply q1 3 Succeeded"]);
  ran = [];
  answer.stdout = JSON.stringify({ state: "answered", revision: 3 });
  await assert.rejects(b.r.answer(question, "Succeeded"), /was answered before/, "the person learns that the click did not count");
  assert.equal(ran.length, 1, "an answered question gets no second answer");
  answer = { code: 1, stdout: "", stderr: "Request not found.\n" };
  await assert.rejects(b.r.answer(question, "Succeeded"), /Request not found\./);
  files = {};
  const dead = await bar(state({ status: "person", steps, beat: Date.now() - 120000 }));
  assert.equal(dead.r.asked(PLAN, wait), null, "no runner would read the answer");
});

// The person, 2026-12-27: "it isn't the plan runner that is waiting, but the session it started".
test("when a session waits for the person, the bar names the session and not the run, and its button goes there", async () => {
  const b = await bar(state({ status: "person", in_session: true, active: ACTIVE, line: "The session of step 2 (t5) asks you for a permission" }));
  assert.ok(b.look().includes("session"));
  assert.ok(said.includes("Its session waits for you") && !said.includes("Needs you"));
  assert.ok(said.includes("Answer in its tab") && !said.includes("Step 2: claude sonnet low"));
  await b.click("session");
  assert.deepEqual(commands, [["pane.focus", { terminal: "t5" }]]);
});

test("when a session works for long, one click goes to its tab and tells the run that the person looked", async () => {
  const b = await bar(state({ status: "person", long: true, active: ACTIVE, line: "Step 2, claude sonnet: works for more than 4 hours. Look at its tab." }));
  b.look();
  assert.ok(said.includes("Look at its tab"));
  await b.click("session");
  assert.deepEqual(commands, [["pane.focus", { terminal: "t5" }]]);
  assert.deepEqual(orders(), [["node", "/app/bin/plan-run.mjs", "looked", "/repo"]]);
});

// The person, 2026-12-27, on a red and then on a filled button here: the controls of a panel have one look.
test("each button of the bar looks as the other buttons of the panel, and a run that waits is not red", async () => {
  const steps = { a: { title: "Ship it", question: { id: "q1", why: "w" } } };
  (await bar(state({ status: "person", in_session: true, active: ACTIVE, held: ["A new step"], steps }))).look();
  assert.deepEqual(Object.fromEntries(looks), { chip: "accent", session: "accent", answer: "accent", accept: "accent" });
  for (const [status, chip] of [["running", "working"], ["waiting", "muted"], ["paused", "muted"], ["person", "accent"]]) {
    (await bar(state({ status, active: ACTIVE }))).look();
    assert.deepEqual(Object.fromEntries(looks), { chip, session: "accent" }, status);
  }
  (await bar(state({ status: "person", fault: true, line: "The plan file is gone." }))).look();
  assert.deepEqual(Object.fromEntries(looks), { chip: "blocked" }, "a fault of the run is red");
});

// docs/ui-design.md, the table of actions.
test("the icons of a run say by their color what they do: green starts or goes on, yellow pauses, red ends it, blue shows", async () => {
  const log = [{ at: Date.now(), action: "start", why: "w" }], look = async (saved) => { const b = await bar(saved); b.look(); return b; };
  await look(null);
  assert.deepEqual(Object.fromEntries(hues), { start: "ansi2" });
  const live = await look(state({ status: "running", active: ACTIVE, log }));
  assert.deepEqual(Object.fromEntries(hues), { pause: "ansi3", stop: "blocked", log: "accent" });
  await live.click("log");
  live.look();
  assert.equal(hues.get("log"), "accent, lit", "the log icon is lit while the log shows");
  await look(state({ status: "paused", paused: true, log }));
  assert.deepEqual(Object.fromEntries(hues), { resume: "ansi2", stop: "blocked", log: "accent" });
});

test("the chip says Needs you when the run itself asks, also in the tab of a session or after a click on Pause", async () => {
  (await bar(state({ status: "person", in_session: true, own: true, active: ACTIVE }))).look();
  assert.ok(said.includes("Needs you") && said.includes("Answer in its tab") && !said.includes("Its session waits for you"));
  (await bar(state({ status: "person", paused: "You paused it.", active: ACTIVE }))).look();
  // The person, 2026-12-28: "pause request not well shown in UI". Only the icon had changed.
  assert.ok(said.includes("Needs you") && said.includes("Paused after this step"), "the pause shows next to it");
  (await bar(state({ status: "person", in_session: true, paused: "You paused it.", active: ACTIVE }))).look();
  assert.ok(said.includes("Its session waits for you") && said.includes("Paused after this step"));
  (await bar(state({ status: "person", paused: "You paused it.", line: "The plan file is gone." }))).look();
  assert.ok(said.includes("Needs you") && said.includes("Paused"));
  (await bar(state({ status: "paused", paused: "You dismissed the question.", active: ACTIVE }))).look();
  assert.ok(said.includes("Paused") && !said.includes("Paused after this step"), "the run stands still already");
});

test("a paused run goes on with Resume, and says that its session still works", async () => {
  const b = await bar(state({ paused: "You paused it.", active: ACTIVE }));
  assert.deepEqual(b.look(), ["resume", "stop", "log", "session"]);
  assert.ok(said.includes("Paused after this step"));
});

test("no order while another action of the panel runs", async () => {
  assert.deepEqual((await bar(state({ active: ACTIVE, held: ["x"] }), { free: false })).look(), ["log", "session"]);
  files = {};
  assert.deepEqual((await bar(null, { free: false })).look(), []);
});

test("a runner that writes no more is not shown as live, and a new run can start", async () => {
  const b = await bar(state({ beat: Date.now() - 120000 }));
  assert.deepEqual(b.look(), ["start", "log"]);
  assert.ok(said.includes("The last run ended without a word"));
});

test("Decisions shows each decision with its reason, newest first", async () => {
  const b = await bar(state());
  b.look();
  await b.click("log");
  b.look();
  const lines = said.filter((s) => /^\d\d:\d\d /.test(s));
  assert.match(lines[0], /step 2 started: small work \(Dredd, claude opus\)$/);
  assert.match(lines[1], /step 1 done: Its check passed$/);
});

test("a refused order says why", async () => {
  answer = { code: 1, stdout: "", stderr: "plan-run: no runner works for this checkout\n" };
  const b = await bar(state());
  b.look();
  await b.click("pause");
  assert.deepEqual(b.failed, ["plan-run: no runner works for this checkout"]);
});

test("the state of another checkout, and a file that is no state, count as no run", async () => {
  assert.deepEqual((await bar(state({ root: "/re/po" }))).look(), ["start"]);
  files[stateFile("/repo")] = "half a fi";
  assert.deepEqual((await bar(null)).look(), ["start"]);
});

test("the poll draws again only for a change, and reads nothing while the window is hidden", async () => {
  const b = await bar(state()), was = b.drawn.count;
  b.r.poll(PLAN, b.cx);
  await b.settle();
  assert.equal(b.drawn.count, was, "nothing changed");
  files[stateFile("/repo")] = JSON.stringify(state({ line: "Step 3" }));
  visible = false;
  b.r.poll(PLAN, b.cx);
  await b.settle();
  assert.equal(b.drawn.count, was, "hidden");
  visible = true;
  b.r.poll(PLAN, b.cx);
  await b.settle();
  assert.equal(b.drawn.count, was + 1);
});

test("after a switch to another checkout, the live run of the first one is not drawn", async () => {
  const b = await bar(state({ active: ACTIVE }));
  clicks = new Map();
  const o = { plan: { ...PLAN, root: "/other" }, open: true, free: true, ui: { chip: el, ring: el, button: (id) => el().id(id).on_click(() => {}), tool: (id) => el().id(id).on_click(() => {}) }, act() {} };
  b.r.controls(T, o);
  assert.equal(b.r.bar(T, o), null);
  assert.deepEqual([...clicks.keys()], ["notes-runner-start"]);
});

test("every builder of the bar is in the type file", async () => {
  const b = await bar(state({ active: ACTIVE, held: ["x"] }));
  b.look();
  await b.click("log");
  b.look();
  (await bar(state({ beat: 0 }))).look();
  const types = readFileSync(new URL("../../gpui-kit.d.ts", import.meta.url), "utf8");
  assert.deepEqual([...used].filter((name) => !new RegExp(`\\b${name}[<(]`).test(types)), []);
});
