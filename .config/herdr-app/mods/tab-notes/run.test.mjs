// Run: node --test mods/tab-notes/run.test.mjs
// The play icon of a step: a new session of an agent works on that step. The person, 2026-12-24:
// "run plan step in new agent session from the sidebar plan. I need agents selection. Do not
// reinvent that." So the panel opens the agent popup that Runway and the Issues panel open, with
// the step as the task, and that popup starts the agent.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { beforeEach, test } from "node:test";

let clicks, opened, alerts, known, files;
// An element of the UI kit: takes any builder and keeps the click handler of each id.
const el = () => {
  let id = null;
  const proxy = new Proxy(() => {}, {
    get: (_target, name) => (typeof name === "symbol" || name === "then" ? undefined : (...args) => {
      if (name === "id") id = args[0];
      if (name === "on_click" && id !== null) clicks?.set(id, args[0]);
      if (name === "when" && args[0]) args[1](proxy);
      if (name === "hover") args[0](el());
      return proxy;
    }),
  });
  return proxy;
};
globalThis.runTest = {
  el,
  knownAgents: (options) => known(options),
  openOverlay: (spec) => { opened.push(spec); return "o1"; },
  notify: (alert) => { alerts.push(alert); },
  readTextFile: async (path) => files[path] ?? null,
};
const modules = {
  "gpui-kit": "const t = globalThis.runTest; export class View {} export const div = t.el, svg = t.el;",
  "gpui-base": `const t = globalThis.runTest;
    export const v_flex = t.el, h_flex = t.el, Editor = { new: t.el }, Input = { new: t.el }, Textarea = { new: t.el }, TextView = { markdown: t.el };
    export const ScrollHandle = { new: () => ({ scroll_to_item() {} }) };
    export const InputState = { new: () => ({ on() {} }) }, TextareaState = null, EditorState = null;`,
  herdr: `const t = globalThis.runTest;
    export const knownAgents = (...a) => t.knownAgents(...a), openOverlay = (...a) => t.openOverlay(...a), notify = (...a) => t.notify(...a);
    export const readTextFile = (...a) => t.readTextFile(...a), writeTextFile = async () => null, exec = async () => ({ code: 0, stdout: "", stderr: "" });
    export const theme = () => new Proxy({}, { get: () => "#112233" }), settings = () => ({}), appHome = () => "/home", focused = () => null, window = () => null;
    export const spaces = () => [], machines = () => [], panes = () => [], agents = () => [];`,
};
const hooks = registerHooks({
  resolve: (name, context, next) => (Object.hasOwn(modules, name)
    ? { url: `data:text/javascript,${encodeURIComponent(modules[name])}`, shortCircuit: true } : next(name, context)),
});
const { default: Notes } = await import("./main.js");
hooks.deregister();

const FILE = "/repo/docs/dev/project-management/plans/next-feature-x.md";
const PLAN = { root: "/repo", branch: "feature/x", git: true, on: null, file: FILE };
// Line 0 is finished, line 1 is the current step with details, line 5 is open.
const TEXT = "1. [x] Ship the fix\n>>> 2. [ ] Run PRD 00009 (attended)\n   PRD: `prds/wip/00009.md`.\n\n   Build attended.\n3. [ ] Write the guide\n";
const agent = (key, name, run, more = {}) => ({ key, name, run, installed: true, icon: `icons/${key}.svg`, tint: false, ...more });
const CLAUDE = agent("claude", "Claude", ["run-agent", "claude"], { tint: true });
const CODEX = agent("codex", "Codex", ["run-agent", "codex", "--sandbox", "danger-full-access"]);

beforeEach(() => { clicks = null; opened = []; alerts = []; files = { [FILE]: TEXT }; known = async () => [CODEX, CLAUDE]; });

// The panel on a file: the plan of a checkout, or the note of a tab (`plan` null).
function show(text, plan = PLAN) {
  const view = new Notes(), jobs = [];
  const cx = { spawn: (task) => { jobs.push(task(cx)); }, notify() {}, timer: { after() {}, every() {} }, stop_propagation() {}, write_to_clipboard() {} };
  view.init();
  // render() finds nothing new to look up: no tab, no agent turn, no machine came or went.
  Object.assign(view, { at: { file: plan?.file ?? "/home/tab-notes/tab1.md", tab: "tab1", label: "x", ...(plan && { plan }) },
    text, loaded: true, key: null, turn: "", seen: "[[],[]]" });
  const draw = () => { clicks = new Map(); view.render(cx); return clicks; };
  const click = (id) => draw().get(id)(null, cx);
  const settle = async () => { for (let i = 0; i < jobs.length; i++) await jobs[i]; };
  return { view, cx, draw, click, settle };
}
const runs = (drawn) => [...drawn.keys()].filter((id) => id.endsWith("-run"));

test("an open step of a plan has the run icon, and a finished step, a tab note and the old note of a tab have none", () => {
  assert.deepEqual(runs(show(TEXT).draw()), ["notes-row-1-run", "notes-row-5-run"]);
  assert.deepEqual(runs(show(TEXT, null).draw()), [], "a tab note is in no project: no checkout to start an agent in");
  const { view, draw } = show("1. [x] all done\n");
  view.old = "- [ ] a step of the old note\n";
  assert.deepEqual(runs(draw()), [], "the old note of the tab is not in the plan");
  const edit = show(TEXT);
  edit.view.draft = { line: 1, input: null, body: null, title: "Run PRD 00009 (attended)", had: null, warned: null };
  assert.deepEqual(runs(edit.draw()), ["notes-row-5-run"], "a step in its edit has text that is not saved: no run icon until the edit ends");
});

// The person, 2026-12-24: "let play be the last icon and edit the first one".
test("the icons of a row start with the edit icon and end with the run icon", () => {
  const ids = [...show(TEXT).draw().keys()];
  const icons = (line) => ids.filter((id) => id.startsWith(`notes-row-${line}-`));
  assert.deepEqual(icons(1), ["notes-row-1-pen", "notes-row-1-more", "notes-row-1-copy", "notes-row-1-run"], "an open step with details");
  assert.deepEqual(icons(5), ["notes-row-5-pen", "notes-row-5-copy", "notes-row-5-run"], "an open step");
  assert.deepEqual(icons(0), ["notes-row-0-pen", "notes-row-0-copy"], "a finished step");
});

test("run opens the agent popup of Runway with the installed agents, and each choice starts its agent on the step in the checkout", async () => {
  const asked = [];
  known = async (options) => {
    asked.push(options);
    return [CODEX, agent("pi", "Pi", ["run-agent", "pi"], { installed: false }), CLAUDE, agent("gemini", "Gemini", [])];
  };
  const { click, settle } = show(TEXT);
  click("notes-row-1-run");
  await settle();

  assert.deepEqual(asked, [{ on: null }], "the agents of the machine of the plan, listed at the click");
  assert.equal(opened.length, 1);
  const [{ props, ...frame }] = opened;
  assert.deepEqual(frame, { mod: "runway", kind: "popup", width: 280, height: 78 + 2 * 31 }, "the popup of Runway and Issues: title, two rows, the No sandbox switch");
  const { choices, ...rest } = props.picker;
  assert.deepEqual(rest, { title: "Run step 2 with", folder: "/repo", on: null, paths: [] }, "no reply key: the popup starts the agent, in the space of the checkout");
  const task = "Work on step 2 of the worktree plan docs/dev/project-management/plans/next-feature-x.md:\n\nRun PRD 00009 (attended)\n\nPRD: `prds/wip/00009.md`.\n\nBuild attended.";
  assert.deepEqual(choices, [
    { key: "claude", name: "Claude", icon: "icons/claude.svg", tint: true, via: "", name_tab: "Step 2 Claude", argv: ["run-agent", "claude"], task },
    { key: "codex", name: "Codex", icon: "icons/codex.svg", tint: false, via: "", name_tab: "Step 2 Codex", argv: ["run-agent", "codex", "--no-daemon", "--sandbox", "danger-full-access"], task },
  ], "installed agents with a start only, Claude first; the task is the step as its copy icon gives it, under one line that names the plan");
});

test("a plan on another machine lists and starts the agents of that machine", async () => {
  const asked = [];
  known = async (options) => { asked.push(options); return [CLAUDE]; };
  const { click, settle } = show(TEXT, { ...PLAN, on: "vps" });
  click("notes-row-5-run");
  await settle();
  assert.deepEqual(asked, [{ on: "vps" }]);
  assert.equal(opened[0].props.picker.on, "vps");
  assert.equal(opened[0].props.picker.title, "Run step 3 with");
});

// The popup's No sandbox switch works on a start whose first word is run-agent, and shows any
// other start as "sandbox only". Codex needs --no-daemon under run-agent, Copilot takes its
// first prompt after -i (the rules of the Issues panel's `issueStart`).
test("every start goes through run-agent, with the flags that Codex and Copilot need", async () => {
  known = async () => [agent("kiro", "Kiro", ["kiro-cli", "chat"]), agent("codex", "Codex", ["codex"]),
    agent("copilot", "Copilot", ["run-agent", "copilot", "--allow-all"]), agent("codex", "Codex", ["run-agent", "codex", "--no-daemon"])];
  const { click, settle } = show(TEXT);
  click("notes-row-1-run");
  await settle();
  assert.deepEqual(opened[0].props.picker.choices.map((c) => c.argv), [
    ["run-agent", "kiro-cli", "chat"],
    ["run-agent", "codex", "--no-daemon"],
    ["run-agent", "copilot", "--allow-all", "-i"],
    ["run-agent", "codex", "--no-daemon"],
  ]);
});

test("a step without a written number is named by its place in the list, and a suffixed label stays", async () => {
  const text = "- [x] a\n- [ ] b\n3a. [ ] c\n";
  files[FILE] = text;
  const { click, settle } = show(text);
  click("notes-row-1-run");
  click("notes-row-2-run");
  await settle();
  assert.deepEqual(opened.map((o) => o.props.picker.title), ["Run step 2 with"], "the second click came while the agents were listed");
  click("notes-row-2-run");
  await settle();
  assert.equal(opened[1].props.picker.title, "Run step 3a with");
  assert.equal(opened[1].props.picker.choices[0].name_tab, "Step 3a Claude");
});

test("a failed agent check goes to the alert log, opens no popup, and the next click works", async () => {
  known = async () => { throw new Error("the shell did not answer"); };
  const { click, settle } = show(TEXT);
  click("notes-row-1-run");
  await settle();
  assert.equal(opened.length, 0);
  assert.deepEqual(alerts.map((a) => [a.level, a.title, a.body]), [["error", "Listing agents: failed", "the shell did not answer"]]);
  known = async () => [CLAUDE];
  click("notes-row-1-run");
  await settle();
  assert.equal(opened.length, 1);
});

test("no popup opens for a plan that the person left while the agents were listed", async () => {
  const { view, click, settle } = show(TEXT);
  known = async () => { view.at = { file: "/other/plan.md", tab: "tab2", label: "y", plan: { ...PLAN, root: "/other", file: "/other/plan.md" } }; return [CLAUDE]; };
  click("notes-row-1-run");
  await settle();
  assert.equal(opened.length, 0, "a popup named after a step of the other plan would start an agent in the wrong project");
  known = async () => [CLAUDE];
  view.text = TEXT;
  click("notes-row-1-run");
  await settle();
  assert.equal(opened[0].props.picker.folder, "/other", "the next click works, on the plan that is shown");
});

// The panel goes to another plan: `at` is the new plan at once, and the rows of the plan before
// it stay drawn until the new file is read. A click on such a row has a step of the old plan.
test("a run icon that is still drawn while the panel goes to another plan starts nothing", async () => {
  const asked = [];
  known = async (options) => { asked.push(options); return [CLAUDE]; };
  const { view, cx, draw, settle } = show(TEXT);
  const run = draw().get("notes-row-1-run");
  Object.assign(view, { at: { file: "/other/plan.md", tab: "tab2", label: "y", plan: { ...PLAN, root: "/other", file: "/other/plan.md" } }, text: null, loaded: false });
  run(null, cx);
  await settle();
  assert.deepEqual([asked, opened], [[], []], "with the root of the new plan, the agent of the old step would start in the wrong project");
  view.at = { file: "/home/tab-notes/tab2.md", tab: "tab2", label: "y" };
  assert.doesNotThrow(() => run(null, cx), "the same on the way to a tab note, which has no plan");
});

// The popup is a mode of mods/runway (`props.picker`), which this mod cannot import. PRD 00010
// moves it to a mod of its own (`roster`): then `launch` in main.js must open that mod.
test("the popup that the panel opens is still the picker of Runway, with the fields that the panel sends", () => {
  const runway = readFileSync(new URL("../runway/main.js", import.meta.url), "utf8");
  for (const part of ["props()?.picker", "{ title, choices, reply, folder, on, paths } = this.picker", "name: c.name_tab", "task: c.task", "c.argv[0]"]) {
    assert.ok(runway.includes(part), `mods/runway/main.js no longer has "${part}": port launch() in mods/tab-notes/main.js to the new agent popup`);
  }
  // launch() has no tips, so its height is 40 + 38 = 78 and 31 for each row.
  assert.ok(runway.includes("40 + Math.max(1, choices.length) * 31 + choices.filter((c) => c.tip).length * 34 + (unbound ? 38 : 0)"),
    "the height of the picker of Runway changed: change the height in launch() of mods/tab-notes/main.js with it");
});
