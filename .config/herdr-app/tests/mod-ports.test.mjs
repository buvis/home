import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test, beforeEach } from "node:test";
import { installHost, element, NODE } from "./harness.mjs";

// Load the real mods against in-memory Herdr data, without running programs.
const calls = [];
let data, stored;
const cx = { timer: { every() {}, after() {} }, spawn() {}, notify() {} };
// Every herdr call goes to the in-memory data, or is recorded in `calls`.
function call(name, ...args) {
  if (name === "shared") return data.shared[args[0]];
  if (name === "setShared") { data.shared[args[0]] = args[1]; return; }
  if ((name === "exec" || name === "hc") && data[name]) return data[name](...args);
  if (name in data) return data[name];
  calls.push([name, ...args]);
  // The real one always answers with a promise.
  if (name === "exec") return Promise.resolve({ code: 0, stdout: "", stderr: "" });
}
const herdr = new Proxy({}, { get: (_t, name) => (...args) => call(name, ...args) });
const InputState = { new(given = {}) {
  let text = given.value ?? "";
  const on = {};
  return { value: () => text, set_value: value => { text = value; }, on: (name, fn) => { on[name] = fn; }, focus() {}, blur() {}, set_selected_range() {},
    fire: (name, cx) => on[name]?.({}, cx) };
} };
const kit = {
  Scrollbar: { horizontal: () => element("h_flex") },
  // The card stays out of the fake tree: its trigger, the "i", is what shows.
  Popover: { new: () => { let icon;
    const card = { anchor: () => card, trigger: given => { icon = given; return card; }, content: () => icon };
    return card; } },
  ScrollHandle: { new: () => ({
    viewport_size: () => ({ height: 300 }), content_size: () => ({ height: 900 }),
    offset: () => ({ y: 0 }), scroll_to_item() {},
  }) },
  TextView: { markdown: (id, text) => element("v_flex").id(id).child(text.replace(/\\([^\w\s])/g, "$1")) },
  Input: { new: () => element("input") },
  InputState,
  Textarea: { new: () => element("v_flex").id("reply-input") },
  TextareaState: { new: () => ({ ...InputState.new(), set_auto_grow() {} }) },
};
const host = installHost({ kit, herdr });
const [Agents, Tabs, Folders, Toast, Status, NewMenu, Pane] = await Promise.all(
  ["my-agents", "my-tabs", "my-space-folders", "my-toast", "my-status", "my-new-menu", "my-pane"]
    .map(async name => (await import(`../mods/${name}/main.js`)).default),
);
host.deregister();
// Tests read plain trees: every rendered element becomes its harness node, nested elements too.
const plain = value => {
  const node = value?.[NODE];
  return node ? { ...node, kids: node.kids.map(plain) } : value;
};
for (const Class of [Agents, Tabs, Folders, Toast, Status, NewMenu, Pane]) {
  const render = Class.prototype.render;
  Class.prototype.render = function (...args) { return plain(render.apply(this, args)); };
}

beforeEach(() => {
  calls.length = 0;
  stored = { "hide.states": "" };
  globalThis.localStorage = {
    getItem: key => stored[key] ?? null,
    setItem: (key, value) => { stored[key] = value; },
    removeItem: key => { delete stored[key]; },
  };
  data = { props: {}, layoutOptions: {}, checking: false, keys: [], agents: [], terminals: [], panes: [], spaces: [], machines: [],
    focused: {}, shared: {}, settings: { zoom: 1 }, window: { platform: "macos" },
    layout: { id: "sidebar", size: { px: 268 } },
    theme: { done: "green", idle: "grey", dim: "dim", selected: "selected", muted: "muted", blocked: "red", working: "amber", accent: "blue" } };
});
function start(Class, given = cx) {
  const view = new Class();
  // These independent async probes are not part of saved-state initialization.
  if (view.refreshMachines) view.refreshMachines = () => {};
  if (view.loadFolders) view.loadFolders = () => {};
  // The read of autopilot's registry has tests of its own (sidebar-loops).
  if (view.refreshLoops) view.refreshLoops = () => {};
  // The count of the Automations panel comes from a script: its test takes this stand-in off.
  if (view.refreshAutomations) view.refreshAutomations = () => {};
  view.init?.({}, given);
  if (view.refreshAutomations) view.autoSharedSpaces = [];
  return view;
}

for (const [name, Class] of [["agents", Agents], ["space folders", Folders], ["status", Status]]) {
  test(`${name}: checks render without launching background work`, () => {
    data.checking = true;
    const view = new Class();
    const unexpected = () => assert.fail("check started background work");
    view.init({}, { timer: { every: unexpected, after: unexpected }, spawn: unexpected });
    view.render();
    assert.ok(!calls.some(([name]) => ["exec", "hc"].includes(name)));
  });
}
// The last arguments of each builder call by name, as GPUI keeps the last one.
const style = node => Object.fromEntries(node.calls);
// The harness keeps an svg's path on the node.
const asset = node => node.kind === "svg" ? node.path : undefined;
const walk = root => root && typeof root === "object"
  ? [root, ...root.kids.flatMap(walk)] : [];
const find = (root, id) => walk(root).find(node => style(node).id?.[0] === id);
const text = root => typeof root === "string" ? root : root?.kids?.map(text).join(" ") ?? "";

test("narrow tab bars keep the active tab and new-tab button reachable", () => {
  data.spaces = [{ active: true, tabs: [{ id: "tb1" }, { id: "tb2", active: true }] }];
  const tabs = start(Tabs);
  const scrolled = [];
  tabs.scroll = { viewport_size: () => ({ width: 250 }), scroll_to_item: index => scrolled.push(index) };
  let root = tabs.render();
  assert.deepEqual(scrolled, [1]);
  root.on.on_size_change({ width: 250 }, cx);
  root = tabs.render();
  assert.equal(find(root, "tab-scroll").kids.length, 2);
  assert.ok(root.kids.includes(find(root, "tab-new")));
  const panel = find(root, "panel-projects");
  assert.equal(text(panel).trim(), "");
  assert.equal(style(panel).tooltip[0], "Projects");
  panel.on.on_click();
  assert.deepEqual(calls.at(-1), ["run", "layout.show", { id: "panel" }]);
  root.on.on_size_change({ width: 760 }, cx);
  assert.match(text(find(tabs.render(), "panel-projects")), /Projects/);
});

test("focus mode hides the right panel buttons and defers restoring a space's panel", () => {
  data.spaces = [{ id: "s1", active: true, tabs: [] }];
  data.layout = { children: [{ id: "panel", hidden: true, children: [{ id: "panel-body", active: "projects" }] }] };
  stored.panels = JSON.stringify({ s2: "automations" });
  const tabs = start(Tabs);
  let root = tabs.render();
  assert.ok(find(root, "panel-projects"));
  assert.ok(find(root, "panel-automations"));

  data.shared["focus.hidden"] = [];
  data.spaces = [{ id: "s2", active: true, tabs: [] }];
  root = tabs.render();
  assert.equal(find(root, "panel-projects"), undefined);
  assert.equal(find(root, "panel-automations"), undefined);
  assert.ok(find(root, "tab-new"));
  assert.equal(calls.some(([kind]) => kind === "run"), false);

  data.shared["focus.hidden"] = null;
  root = tabs.render();
  assert.ok(find(root, "panel-projects"));
  assert.ok(find(root, "panel-automations"));
  assert.deepEqual(calls.at(-1), ["run", "layout.show", { id: "panel" }]);
});

test("a manual helper fold survives reload and yields temporarily to blocked helpers", () => {
  family("working");
  data.layoutOptions.helpers = "folded";
  const click = (view) => find(view.render(), "fold-parent").on.on_click(null, { ...cx, stop_propagation() {} });
  let view = start(Agents);
  assert.equal(find(view.render(), "sub-child"), undefined);
  click(view);
  view = start(Agents);
  assert.ok(find(view.render(), "sub-child"));
  click(view);
  data.layoutOptions.helpers = "show";
  data.agents[1].status = "blocked";
  assert.ok(find(view.render(), "sub-child"));
  click(view);
  data.agents[1].status = "working";
  assert.equal(find(start(Agents).render(), "sub-child"), undefined);
});

test("both layouts set only the split gap and only the preview opts into program colors", () => {
  const json = name => JSON.parse(readFileSync(new URL("../" + name, import.meta.url), "utf8"));
  const node = (root, id) => root.id === id ? root : root.children?.map(child => node(child, id)).find(Boolean);
  for (const name of ["buvis", "buvis-preview"]) {
    const layout = json(`layouts/${name}.json`);
    const options = layout.options;
    assert.equal(options.helpers.default, "show");
    assert.equal(options.pane_gaps.default, "8");
    for (const gap of [0, 4, 8, 12]) assert.deepEqual(options.pane_gaps.set[gap], { main: { content: { pane: { gap } } } });
    const main = node(layout, "main");
    const pane = main.content.pane;
    assert.equal(Boolean(pane.header.program_background), name === "buvis-preview");
    if (pane.header.program_background) {
      assert.equal(pane.radius, undefined);
      assert.equal(pane.corners.outside, main.background);
    }
  }
  const keys = json("keys.json");
  assert.deepEqual(keys["layout:buvis-preview"], keys["layout:buvis"]);
});

test("only a lone or zoomed program colors its tab, with readable ink on its header", () => {
  data.spaces = [{ active: true, tabs: [{ id: "tb1", active: true }] }];
  const pane = { tab: "tb1", pane: "p1", focused: true, program_background: "#eeeeee" };
  data.panes = [pane];
  data.props = { pane: "p1" };
  const tabs = start(Tabs);
  const tab = () => find(tabs.render(), "tab-tb1");
  assert.equal(style(tab()).bg[0], "#eeeeee");
  assert.equal(style(tab()).text_color[0], "#000000");
  const header = start(Pane).render();
  assert.equal(style(header).bg, undefined);
  assert.equal(style(find(header, "ph-name-p1")).text_color[0], "#000000");
  data.panes.push({ tab: "tb1", pane: "p2" });
  assert.equal(style(tab()).bg[0], data.theme.raised);
  Object.assign(pane, { zoomed: true, program_background: "#111111" });
  assert.equal(style(tab()).text_color[0], "#ffffff");
});

test("unnamed tabs follow the running agent and return to the shell after exit", () => {
  const tab = { id: "tb1", name: "1", named: false };
  data.spaces = [{ active: true, tabs: [tab] }];
  const pane = { tab: tab.id, title: "✻ Review tests", terminal: "t1", program: { agent: true, name: "Claude" } };
  data.panes = [pane];
  const tabs = start(Tabs);
  const label = () => text(find(tabs.render(), "tab-tb1")).trim();
  assert.equal(label(), "Review tests");
  pane.title = "/repo";
  assert.equal(label(), "Claude");
  pane.program = { name: "zsh", shell: true };
  assert.equal(label(), "zsh");
  Object.assign(tab, { named: true, name: "tb3" });
  assert.equal(label(), "tb3");
});

test("agent launches by click and number both leave the tab unnamed", () => {
  data.spaces = [{ active: true, id: "s1" }];
  const menu = start(NewMenu, { ...cx, focus_handle: () => ({ focus() {} }) });
  menu.models.local = "llamacpp/local";
  menu.models.localEffort = "medium";
  menu.agents = [{ key: "pi", name: "Pi", installed: true, run: ["pi"] }];
  const root = menu.render();
  find(root, "pi").on.on_click();
  root.on.on_key_down({ key: "1", modifiers: {} });
  assert.deepEqual(calls.filter(([cmd]) => cmd === "run"), Array(2).fill(
    ["run", "tab.new", { space: "s1", argv: ["pi", "--model", "llamacpp/local", "--thinking", "medium"] }]));
});

test("status age uses the core time even for transitions missed while away", () => {
  const agents = start(Agents);
  const agent = { address: "t1", status: "done", since: 20 };
  agents.track([agent], 100);
  assert.equal(agents.since(agent), 20);
  agent.status = "idle";
  agents.track([agent], 110);
  assert.equal(agents.since(agent), 20);
  agent.since = 80;
  agents.track([agent], 120);
  assert.equal(agents.since(agent), 80);
  agent.since = null;
  agents.track([agent], 130);
  assert.equal(agents.since(agent), 80);
});

test("the decision dialog shows follow-ups and replies to the selected revision", async () => {
  const tasks = [];
  const commands = [];
  const context = { ...cx, spawn: (task) => tasks.push(task) };
  const request = { id: "request", title: "Rollout", messages: ["Choose a day.", "Tuesday has less traffic."], terminal: "t1", revision: 2 };
  data.props = { decisions: true, overlay: "decision-dialog" };
  data.exec = (_program, args) => {
    commands.push(args.slice(2));
    return { code: 0, stdout: JSON.stringify(args[2] === "pending" ? [request] : {}), stderr: "" };
  };
  const view = new Agents();
  view.init({}, context);
  await tasks.shift()(context);
  assert.match(text(view.render()), /Tuesday has less traffic/);
  assert.equal(find(view.render(), "reply-decision").on.on_click, undefined);
  view.decisions.input.set_value("Tuesday.");
  find(view.render(), "reply-decision").on.on_click(null, context);
  await tasks.shift()(context);
  assert.deepEqual(commands, [["pending"], ["reply", "request", "2", "Tuesday."]]);
  assert.deepEqual(calls.at(-1), ["closeOverlay", "decision-dialog"]);
});

// A mod cannot import from another folder: these copies must stay the same.
test("the decision dialog has the buttons of the other dialogs, and one size wherever it opens", async () => {
  const tasks = [], context = { ...cx, spawn: (task) => tasks.push(task) };
  const ask = (id) => ({ id, title: id, messages: ["Which day?\nTuesday"], terminal: "t1", revision: 1 });
  let waiting = [ask("one")];
  data.props = { decisions: true, overlay: "decision-dialog" };
  data.exec = () => ({ code: 0, stdout: JSON.stringify(waiting), stderr: "" });
  const open = async () => { const view = new Agents(); view.init({}, context); await tasks.shift()(context); view.decisions.input.set_value("Yes"); return view.render(); };
  const look = (node) => node.calls.filter(([name]) => !["id", "tooltip", "hover"].includes(name));
  const alone = await open(), { dialogButton } = await import("../mods/my-space-folders/model.js");
  for (const [id, primary] of [["reply-decision", true], ["dismiss-decision", false]]) {
    assert.deepEqual(look(find(alone, id)), look(plain(dialogButton(call("theme"), id, "x", primary, () => {}))), id);
  }
  assert.match(text(alone), /Which day\? {2}\nTuesday/, "a line break of the agent stays one");
  assert.equal(find(alone, "decision-list"), undefined, "one question needs no list");
  assert.equal(find(alone, "decision-source").on.on_click, undefined, "its terminal is gone");
  waiting = [ask("one"), ask("two")];
  data.panes = [{ terminal: "t1", tab: "tb1" }];
  data.spaces = [{ name: "ferry", tabs: [{ id: "tb1" }] }];
  const two = await open();
  assert.equal(find(two, "decision-list"), undefined, "a second question never takes width from the first");
  assert.ok(find(two, "decision-next") && find(two, "decision-source").on.on_click);
  assert.equal(text(find(two, "decision-source")), "ferry");
  const sizes = ["my-agents/open-decisions.js", "my-space-folders/open-decisions.js", "tab-notes/runner.js"].map((file) =>
    /mod: "my-agents", kind: "dialog", (.*?), props: \{ decisions: true/.exec(readFileSync(new URL(`../mods/${file}`, import.meta.url), "utf8"))?.[1]);
  assert.deepEqual(sizes, Array(3).fill("width: 920, height: 0.8"));
});

async function openQuestions(ids, selected, sessions = []) {
  const tasks = [], commands = [], copied = [];
  // What `hc get` says of the session of a plan step.
  const session = { state: "live", status: { state: "done", kind: null } };
  let poll;
  const context = { ...cx, spawn: task => tasks.push(task), write_to_clipboard: value => copied.push(value),
    timer: { every: (_ms, task) => { poll = task; }, after: (_ms, task) => task(context) } };
  const questions = ids.map(id => ({ id, title: "Same long title", messages: [`Question ${id}`], revision: 1 }));
  data.props = { decisions: true, request: selected, sessions, overlay: "questions" };
  data.exec = (program, args) => {
    commands.push(program === "hc" ? ["hc", ...args] : args.slice(2));
    return { code: 0, stdout: JSON.stringify(program === "hc" ? session : args[2] === "pending" ? questions : {}), stderr: "" };
  };
  const start = calls.length;
  const view = new Agents();
  view.init({}, context);
  const flush = () => tasks.shift()(context);
  assert.ok(!calls.slice(start).some(([name]) => name === "closeOverlay"), "wait for the initial read");
  await flush();
  const root = () => view.render();
  const click = id => find(root(), id).on.on_click({}, { ...context, stop_propagation() {} });
  const type = value => { view.decisions.input.set_value(value); view.decisions.input.fire("change", context); };
  return { root, click, type, input: view.decisions.input, commands, copied, session, flush, questions, refresh: () => { poll(context); return flush(); } };
}

test("Needs you embeds the selected live terminal, keeps navigation and closes only the overlay", () => {
  const { root } = sidebar([agent("t2", "s2", "tb2", "blocked", 1)], {
    terminals: [{ address: "t2", state: "live", status: "blocked" }],
    panes: [{ terminal: "t2", tab: "tb2", title: "Check permission" }],
  });
  find(root, "needs-t2").on.on_click();
  const [, spec] = calls.at(-1);
  assert.equal(spec.kind, "dialog");
  const [header, body] = spec.layout.children;
  assert.equal(body.content.terminal, "t2");
  assert.equal(header.content.props.session, "t2");
  data.props = { ...header.content.props, overlay: "live" };
  const page = start(Agents).render();
  assert.match(text(page), /beta.*Check permission/s);
  assert.equal(find(page, "reply-input"), undefined);
  assert.equal(find(page, "session-prompt"), undefined);
  find(page, "close-decisions").on.on_click();
  assert.deepEqual(calls.at(-1), ["closeOverlay", "live"]);
  assert.ok(!calls.some(([name]) => name === "run" || name === "exec"));
});

test("an inbox refresh never redirects typing into a terminal when the last question closes", async () => {
  const { questions, refresh } = await openQuestions(["gone"], "gone", ["t2"]);
  data.terminals = [{ address: "t2", state: "live" }];
  questions.length = 0;
  await refresh();
  assert.ok(calls.some(([name]) => name === "closeOverlay"));
  assert.ok(!calls.some(([name]) => name === "openOverlay"));
});

test("paging into a terminal and back restores the inbox draft without sending keys", async () => {
  const { click, type, commands } = await openQuestions(["draft"], "draft", ["t2", "t3"]);
  data.terminals = ["t2", "t3"].map(address => ({ address, state: "live" }));
  type("Keep this draft");
  click("decision-next");
  const showHeader = address => {
    const [, spec] = calls.at(-1);
    const [header, body] = spec.layout.children;
    assert.equal(body.content.terminal, address);
    data.props = { ...header.content.props, overlay: address };
    return start(Agents).render();
  };
  data.shared["decisions.list"] = [{ id: "draft" }];
  find(showHeader("t2"), "decision-next").on.on_click({}, cx);
  find(showHeader("t3"), "decision-prev").on.on_click({}, cx);
  find(showHeader("t2"), "decision-prev").on.on_click({}, cx);
  const [, spec] = calls.at(-1);
  assert.equal(spec.props.request, "draft");
  assert.deepEqual(spec.props.sessions, ["t2", "t3"]);
  assert.deepEqual(commands, [["pending"]]);
  assert.ok(!calls.some(([name]) => name === "run"));
  const reopened = await openQuestions(["draft"], spec.props.request, spec.props.sessions);
  assert.equal(reopened.input.value(), "Keep this draft");
});

test("Needs you keeps unavailable terminal previews compact and shows only a current blocked message", () => {
  const { root } = sidebar([agent("t2", "s2", "tb2", "blocked", 1)]);
  find(root, "needs-t2").on.on_click();
  const [, overlay] = calls.at(-1);
  assert.ok(overlay.height > 1 && overlay.height <= 260 && overlay.width <= 640);
  data.props = overlay.props;
  const live = { address: "t2", state: "live", status: "blocked" };
  data.terminals = [live];
  const view = start(Agents);
  assert.match(text(view.render()), /No prompt text.*Open session/s);
  const reported = { ...live, report: { msg: "Allow the build?" } };
  data.terminals = [reported];
  assert.match(text(view.render()), /Allow the build.*Open session/s);
  assert.equal(find(view.render(), "reply-decision"), undefined);
  data.terminals = [{ ...reported, status: "done" }];
  assert.doesNotMatch(text(view.render()), /Allow the build/);
  data.terminals = [];
  assert.equal(find(view.render(), "open-session"), undefined);
});

test("Needs you pages between saved answers and terminal prompts without sending text", async () => {
  const { root, click, type, input, commands } = await openQuestions(["q"], "q", ["t2"]);
  data.panes = [{ terminal: "t2", tab: "tb2", title: "Check permission" }];
  type("Only for the inbox");
  click("decision-next");
  assert.match(text(root()), /Check permission.*Open session/);
  assert.equal(find(root(), "reply-input"), undefined);
  assert.equal(find(root(), "reply-decision"), undefined);
  root().on.on_key_down({ key: "enter", modifiers: { platform: true } }, cx);
  click("decision-prev");
  assert.equal(input.value(), "Only for the inbox");
  click("decision-next");
  data.panes = [];
  assert.equal(find(root(), "open-session"), undefined);
  data.terminals = [{ address: "t2", state: "live", name: "helper" }];
  click("open-session");
  assert.deepEqual(calls.at(-1), ["run", "terminal.peek", { terminal: "t2" }]);
  assert.deepEqual(commands, [["pending"]]);
});

test("retry questions lead with the decision and keep the handoff and draft available", async () => {
  const { questions, refresh, root, click, type, input } = await openQuestions(["retry", "new"]);
  const plan = "\n\nPlan: /repo/docs/dev/project-management/plans/next.md";
  const reason = "The review is open. " + "Read the report. ".repeat(20) + "Keep every check.";
  questions[0].revision++;
  questions[1].revision++;
  const review = "PRD 12 is open. Review cycle 4 of 4 ended KEEP OPEN. Fix all 12 unresolved findings.";
  questions[0].title = "Plan step 12: Repair";
  questions[0].messages = [`2 sessions tried this step and did not finish it. The last reason: ${review} ${reason}\n\nSay what the next session must do differently, or finish the step yourself and tick it.${plan}`];
  questions[1].title = "Plan step 3: Test";
  questions[1].messages = [`What should the next session do differently?\n\nOne session tried this step. It is still open.\n\n${reason}${plan}`, "Keep this follow-up visible."];
  await refresh();
  assert.match(text(root()), /What should the next session do differently\?.*2 sessions.*Review 4 left the step open.*12 unresolved findings/s);
  assert.doesNotMatch(text(root()), /Keep every check/);
  type("Check the repair first");
  click("retry-details");
  assert.match(text(root()), /Keep every check/);
  assert.equal(input.value(), "Check the repair first");
  click("decision-next");
  assert.match(text(root()), /One session.*Keep this follow-up visible/s);
  assert.doesNotMatch(text(root()), /Keep every check/);
  click("retry-details");
  assert.match(text(root()), /Keep every check/);
  click("retry-details");
  assert.doesNotMatch(text(root()), /Keep every check/);
});

test("the saved repair suggestion is editable and never sends or replaces an answer", async () => {
  const { questions, refresh, root, click, type, input, commands } = await openQuestions(["repair"]);
  const reason = "Review cycle 4 of 4 ended KEEP OPEN. Resume autopilot from that state in the repair phase. Fix all 12 unresolved findings. Never include these notes in a reply.";
  questions[0].revision++;
  questions[0].title = "Plan step 12: Run PRD 00042 mask-secrets";
  questions[0].messages = [`2 sessions tried this step and did not finish it. The last reason: ${reason}\n\nSay what the next session must do differently, or finish the step yourself and tick it.\n\nPlan: /repo/docs/dev/project-management/plans/next.md`];
  await refresh();
  assert.equal(input.value(), "");
  assert.match(text(root()), /PRD 00042 · mask secrets/);
  assert.doesNotMatch(text(root()), /finish the step yourself/);
  const draft = text(find(root(), "retry-suggestion"));
  assert.match(draft, /saved.*findings.*review/s);
  assert.doesNotMatch(draft, /Never include/);
  click("use-suggestion");
  assert.equal(input.value(), draft);
  type("My edits");
  assert.equal(find(root(), "use-suggestion"), undefined);
  click("retry-details");
  assert.match(text(root()), /Never include/);
  assert.equal(input.value(), "My edits");
  assert.ok(commands.every(([verb]) => verb === "pending"));
  type("");
  questions[0].revision++;
  questions[0].messages.push("Wait for a new decision.");
  await refresh();
  assert.equal(find(root(), "use-suggestion"), undefined);
});

test("an empty inbox closes on open and when another client resolves the last question", async () => {
  await openQuestions([]);
  assert.deepEqual(calls.at(-1), ["closeOverlay", "questions"]);
  calls.length = 0;
  const { questions, refresh } = await openQuestions(["one"]);
  questions.pop();
  await refresh();
  assert.deepEqual(calls.filter(([name]) => name === "closeOverlay"), [["closeOverlay", "questions"]]);
});

test("a failed first read leaves the dialog open to retry", async () => {
  const tasks = [];
  const context = { ...cx, spawn: task => tasks.push(task) };
  data.props = { decisions: true, overlay: "questions" };
  data.exec = () => ({ code: 1, stderr: "Unavailable" });
  const view = new Agents();
  view.init({}, context);
  await tasks.shift()(context);
  assert.ok(!calls.some(([name]) => name === "closeOverlay"));
  assert.match(text(view.render()), /could not be read/);
});

test("only a successful removal of the final question closes the inbox", async () => {
  const { click, flush } = await openQuestions(["one"]);
  click("dismiss-decision");
  const exec = data.exec;
  data.exec = () => ({ code: 1, stderr: "Unavailable" });
  click("confirm-remove");
  await flush();
  assert.ok(!calls.some(([name]) => name === "closeOverlay"));
  data.exec = exec;
  click("confirm-remove");
  await flush();
  assert.deepEqual(calls.at(-1), ["closeOverlay", "questions"]);
});

// The person, 2026-12-28: "after sending reply nothing happened". my-toast only logs an error.
test("an answer that does not arrive says so in the dialog", async () => {
  const { root, click, type, flush } = await openQuestions(["lost"]);
  type("Yes");
  data.exec = () => ({ code: 1, stderr: "The request changed." });
  click("reply-decision");
  await flush();
  assert.match(text(find(root(), "decision-failed")), /The request changed/);
});

// The person, 2026-12-28: "Ask me to decide, or put it back to inbox." Two ways out, and an icon that deletes.
test("a question offers two ways out, and says what its icon deletes", async () => {
  const { root } = await openQuestions(["one"]);
  const words = ["dismiss-decision", "close-decisions", "reply-decision"].map(id => find(root(), id));
  assert.deepEqual(words.map(node => text(node).trim()), ["", "", "Answer"]);
  assert.match(style(words[1]).tooltip[0], /Back to inbox/);
  assert.match(style(words[0]).tooltip[0], /Delete this question/);
});

test("a click on an option chooses it, and only Answer sends it, with the words of the person", async () => {
  const { root, click, type, commands, copied, flush, refresh, questions } = await openQuestions(["one", "two"]);
  const ask = "Restart CI?\n\n1. **Recommended.** Retry.\n   `gh run rerun 1`\n2. Wait.";
  Object.assign(questions[0], { messages: [ask], revision: 2 });
  questions.splice(0, 1, { ...questions[0] });
  await refresh();
  commands.length = 0;
  assert.equal(find(root(), "reply-decision").on.on_click, undefined, "nothing is chosen yet");
  click("option-2");
  click("option-1");
  click("copy-1");
  assert.deepEqual([copied, commands], [["gh run rerun 1"], []]);
  assert.equal(find(root(), "copy-2"), undefined, "it names no command");
  click("option-1");
  assert.equal(find(root(), "reply-decision").on.on_click, undefined, "a second click takes the choice back");
  click("option-1");
  click("decision-next");
  assert.equal(find(root(), "option-1"), undefined);
  click("decision-prev");
  type("but only macOS");
  questions.splice(0, 1, { ...questions[0], messages: [ask, "Or this?\n\n1. Stop.\n2. Go on."], revision: 3 });
  await refresh();
  assert.match(text(root()), /Retry[^]*Follow-up[^]*Stop/);
  commands.length = 0;
  click("reply-decision");
  await flush();
  assert.deepEqual(commands, [["reply", "one", "3", "but only macOS"]], "option 1 is another one now, so it does not count");
});

const STEP = "c2a7f441-cff7-405d-b0b5-575baa3d0615";
// A question of the plan runner in t1 about step 4, whose session is open in t2.
async function openStep() {
  const opened = await openQuestions([STEP]);
  opened.questions[0] = { ...opened.questions[0], title: "Plan step 4: Fix CI", terminal: "t1", revision: 2,
    messages: ["Restart CI?\n\n1. Yes\n2. No\n\nSession: t2. Plan: /git/ferry/docs/dev/project-management/plans/next.md"] };
  data.terminals = [{ address: "t1", state: "live" }, { address: "t2", parent: "t1", state: "live", labels: { "buvis.step": "step-4" } }];
  data.panes = [{ terminal: "t2", tab: "tb2" }];
  await opened.refresh();
  opened.commands.length = 0;
  // A choice that could not be sent is still there at the next open.
  const answer = () => { if (!find(opened.root(), "reply-decision").on.on_click) opened.click("option-1"); opened.click("reply-decision"); return opened.flush(); };
  return { ...opened, answer, sent: () => opened.commands.map(([program, verb]) => (program === "hc" ? verb : program)) };
}

test("the decision header names the runner when the step has no live recipient", async () => {
  const { root, click, questions, refresh } = await openStep();
  data.spaces = [{ id: "s1", name: "checkup", tabs: [{ id: "tb1", named: true, name: "plan-runner" }] },
    { id: "s2", name: "work", tabs: [{ id: "tb2", named: true, name: "repair" }] }];
  data.shared["space.colors"] = { s1: "ansi2", s2: "#abc123" };
  data.panes.push({ terminal: "t1", tab: "tb1", app: "plan-runner" });
  data.terminals[1].argv = ["run-agent", "codex"];
  assert.match(text(find(root(), "decision-agent")), /Codex/);
  assert.match(text(find(root(), "decision-source")), /work.*repair/);
  assert.match(text(find(root(), "reply-route")), /work › repair and save in the inbox/);
  assert.deepEqual(style(find(root(), "decision-space")).text_color, ["#abc123"]);
  data.terminals[1].labels["buvis.step"] = "step-3";
  assert.match(text(find(root(), "decision-source")), /checkup.*plan-runner/);
  click("decision-source");
  assert.deepEqual(calls.at(-1), ["run", "pane.focus", { terminal: "t1" }]);
  questions[0].messages = ["Try again?\n\nPlan: /git/checkup/docs/dev/project-management/plans/next.md"];
  questions[0].revision++;
  await refresh();
  assert.deepEqual(style(find(root(), "decision-agent")).accessibility_label, ["Plan runner"]);
  assert.doesNotMatch(text(find(root(), "decision-agent")), /Plan runner/);
  assert.match(text(find(root(), "reply-route")), /checkup › plan-runner via the inbox/);
  assert.match(text(find(root(), "decision-source")), /checkup.*plan-runner.*step 4/);
  assert.deepEqual(style(find(root(), "decision-space")).text_color, ["#3fae6a"]);
});

test("the answer about an open plan step goes into its session, and then into the inbox", async () => {
  const { root, click, commands, answer } = await openStep();
  assert.match(text(root()), /ferry · step 4 Fix CI/);
  assert.doesNotMatch(text(root()), /Session:|next\.md/);
  click("decision-source");
  assert.deepEqual(calls.slice(-2), [["closeOverlay", "questions"], ["run", "pane.focus", { terminal: "t2" }]]);
  await answer();
  assert.deepEqual([commands[0], commands[1].slice(0, 3), commands[2]], [["hc", "get", "t2", "--json"], ["hc", "send", "t2"], ["reply", STEP, "2", "1"]]);
  assert.match(commands[1][3], new RegExp(`read ${STEP} The answer: 1$`));
  assert.doesNotMatch(commands[1][3], /Restart CI/, "no text of an agent goes into a tab");
});

test("no answer goes into a terminal that is not the open session of that step", async () => {
  for (const change of [
    () => { data.terminals[1].labels["buvis.step"] = "step-3"; },
    () => { data.terminals[1].parent = "t9"; data.terminals.push({ address: "t9", state: "live" }); },
    () => { data.terminals[1].state = "finished"; },
    () => { data.panes = []; },
  ]) {
    const { answer, sent } = await openStep();
    change();
    await answer();
    assert.deepEqual(sent(), ["reply"], String(change));
  }
  const { answer, sent } = await openStep();
  data.terminals[1].parent = "t0";
  await answer();
  assert.deepEqual(sent(), ["get", "send", "reply"], "its runner ended, and the next one asks");
});

test("an answer that cannot reach the session stays with the person", async () => {
  for (const status of [null, { state: "blocked", kind: "permission" }]) {
    const { answer, sent, session, root } = await openStep();
    session.status = status;
    await answer();
    assert.deepEqual(sent(), ["get"], "a shell and a permission prompt get no text");
    assert.equal(calls.findLast(([name]) => name === "notify")[1].level, "error");
    assert.ok(find(root(), "reply-decision").on.on_click, "the question and the choice are still there");
  }
  const { answer, sent, session } = await openStep();
  session.status = { state: "blocked", kind: "question" };
  await answer();
  assert.deepEqual(sent(), ["get", "keys", "send", "reply"], "a question on its screen is closed first");
});

test("an answer that reached the session counts, also when the runner closed the question first", async () => {
  for (const [state, closes] of [["dismissed", 1], ["pending", 0]]) {
    const { answer } = await openStep(), exec = data.exec;
    data.exec = (program, args) => args[2] === "reply" ? { code: 1, stderr: "The request changed." }
      : args[2] === "read" ? { code: 0, stdout: JSON.stringify({ state }), stderr: "" } : exec(program, args);
    calls.length = 0;
    await answer();
    assert.equal(calls.filter(([name]) => name === "closeOverlay").length, closes, state);
  }
});

test("the inbox pages through identical titles and keeps each draft with its question", async () => {
  const { root, click, type, input, commands, flush, refresh, questions } = await openQuestions(["one", "two", "three"], "two");
  assert.match(text(root()), /2 of 3/);
  assert.match(text(root()), /Question two/);
  assert.doesNotMatch(text(root()), /Question one|Question three/);
  type("Tuesday");
  click("decision-next");
  assert.equal(input.value(), "");
  assert.equal(find(root(), "decision-next").on.on_click, undefined);
  type("Wednesday");
  click("decision-prev");
  assert.equal(input.value(), "Tuesday");
  questions.shift();
  await refresh();
  assert.match(text(root()), /1 of 2/);
  assert.equal(find(root(), "decision-prev").on.on_click, undefined);
  click("reply-decision");
  await flush();
  assert.deepEqual(commands.at(-1), ["reply", "two", "1", "Tuesday"]);
  assert.equal(find(root(), "decision-next"), undefined);
  assert.doesNotMatch(text(root()), /1 of 1|Pending|Closing keeps/);
  assert.ok(!calls.some(([name]) => name === "closeOverlay"));
  assert.equal(input.value(), "Wednesday");
});

test("glancing, closing and cancelling removal all leave the decision pending", async () => {
  const { root, click, commands, type } = await openQuestions(["glance"]);
  assert.doesNotMatch(text(root()), /Esc/, "everybody knows that key");
  assert.match(style(find(root(), "close-decisions")).tooltip[0], /Back to inbox/);
  type("draft");
  click("dismiss-decision");
  assert.match(text(root()), /Delete this question\? The agent gets no answer/);
  root().on.on_key_down({ key: "enter", modifiers: { platform: true } }, { stop_propagation() {} });
  click("keep-decision");
  assert.equal(find(root(), "confirm-remove"), undefined);
  click("close-decisions");
  assert.deepEqual(calls.at(-1), ["closeOverlay", "questions"]);
  assert.deepEqual(commands, [["pending"]]);
  assert.equal((await openQuestions(["glance"])).input.value(), "draft");
});

test("removal requires a separate confirmation of the question's current revision", async () => {
  const { root, click, commands, flush, refresh, questions } = await openQuestions(["a", "b"]);
  click("dismiss-decision");
  questions[0] = { ...questions[0], messages: ["New question"], revision: 2 };
  await refresh();
  assert.equal(find(root(), "confirm-remove"), undefined);
  click("dismiss-decision");
  click("confirm-remove");
  await flush();
  assert.deepEqual(commands, [["pending"], ["pending"], ["dismiss", "a", "2"]]);
  assert.match(text(root()), /Question b/);
  assert.equal(find(root(), "confirm-remove"), undefined);
});

test("the decision count opens the inbox and polls only while visible", async () => {
  const tasks = [];
  const timers = [];
  const context = { ...cx, spawn: (task) => tasks.push(task), timer: { every: (_ms, task) => timers.push(task) } };
  data.window.visible = false;
  data.exec = () => ({ code: 0, stdout: '[{"id":"request","revision":1}]', stderr: "" });
  const view = new Agents();
  view.init({}, context);
  tasks.shift(); // The command listener is independent of polling.
  timers[0](context);
  assert.equal(tasks.length, 0);
  data.window.visible = true;
  timers[0](context);
  await tasks.shift()(context);
  const button = find(view.render(context), "agent-decisions");
  assert.equal(text(button), "Decisions (1)");
  button.on.on_click();
  assert.equal(calls.find(([name]) => name === "openOverlay")?.[1].props.decisions, true);
});

for (const value of ["{bad", "null", "false", "7", '"wrong"', "[]"]) {
  test(`agent and panel maps recover from invalid saved state: ${value}`, () => {
    stored = { changed: value, panels: value };
    const agents = start(Agents);
    assert.deepEqual(agents.changed, {});
    agents.track([{ address: "t1", status: "working" }], 100);
    assert.equal(agents.since({ address: "t1" }), 100);
    const tabs = start(Tabs);
    assert.deepEqual(tabs.panels, {});
    tabs.syncPanel({ id: "s1" }, { hidden: false }, { active: "files" }, ["files"]);
    assert.equal(JSON.parse(stored.panels).s1, "files");
  });
}
for (const value of ["{bad", "null", "false", "7", '"wrong"', "{}"]) {
  test(`pin and folded-machine lists recover from invalid saved state: ${value}`, () => {
    stored = { pins: value, "machines.folded": value };
    assert.deepEqual(start(Agents).pendingPins, []);
    assert.deepEqual([...start(Folders).folded], []);
  });
}
test("valid saved choices survive initialization", () => {
  stored = { changed: '{"t1":{"s":"working","at":12}}', pins: '["t2"]',
    panels: '{"s1":"runway"}', "machines.folded": '["vps"]' };
  const agents = start(Agents);
  assert.equal(agents.since({ address: "t1" }), 12);
  assert.deepEqual(agents.pendingPins, ["t2"]);
  assert.equal(start(Tabs).panels.s1, "runway");
  assert.deepEqual([...start(Folders).folded], ["vps"]);
});

function family(status, kept = true) {
  const parent = { address: "parent", status: "working", space: "s1", tab: "tab1", seq: 1 };
  const child = { address: "child", status, parent: "parent", state: "live", seq: 2 };
  data.agents = kept ? [parent, child] : [parent];
  data.terminals = [parent, child];
  return start(Agents).render(cx);
}
test("kept finished child displays Done while its working parent stays Working", () => {
  const root = family("done");
  assert.ok(find(root, "sec-2"));
  assert.equal(find(root, "sec-3"), undefined);
  assert.ok(walk(find(root, "sub-child")).some(n => style(n).bg?.[0] === "green"));
});
test("unkept finished child stays idle and blocked child raises parent urgency", () => {
  assert.ok(walk(find(family("done", false), "sub-child")).some(n => style(n).border_color?.[0] === "grey"));
  assert.ok(find(family("error", false), "sec-4"));
  assert.ok(find(family("blocked"), "sec-4"));
});
test("local hold-in-Done remains until focus leaves the finished agent", () => {
  const view = start(Agents);
  const done = { address: "t1", focused: true, status: "done" };
  view.hold([done]);
  const idle = { ...done, status: "idle" };
  view.hold([idle]);
  assert.equal(view.rank(idle), 3);
  view.hold([]);
  assert.equal(view.rank(idle), 1);
});

test("expanded toast retains every line and sizes to its content", () => {
  data.props = { fitHeight: true, title: "Title\nsecond title line", body: "first\nlast line", overlay: "test" };
  const root = start(Toast).render();
  for (const value of [data.props.title, data.props.body]) {
    const node = walk(root).find(n => n.kids.includes(value));
    assert.ok(node, value);
    assert.equal(style(node).truncate, undefined);
  }
  assert.deepEqual(style(root).min_h, [70]);
  assert.equal(style(root).size_full, undefined);
});
test("custom fixed-height toast keeps every line in a scrollable card", () => {
  data.props = { title: "Title", body: "first\nlast line" };
  const root = start(Toast).render();
  assert.deepEqual(style(root).size_full, []);
  assert.ok(text(root).includes("first"));
  assert.ok(text(root).includes("last line"));
  assert.ok(walk(root).some(n => style(n).overflow_y_scrollbar));
  assert.equal(style(walk(root).find(n => n.kids.includes(data.props.body))).truncate, undefined);
});
test("errors still enter the full log while attention warnings remain toasts", () => {
  data.props = { level: "error", title: "Failure", body: "first\nlast", overlay: "error" };
  start(Toast);
  assert.equal(data.shared["alerts.log"][0].body, "first\nlast");
  assert.deepEqual(calls, [["closeOverlay", "error"]]);
  calls.length = 0;
  data.props = { level: "warning", title: "Needs you", action: { name: "agent.focus", args: { terminal: "t1" } }, overlay: "attention" };
  const root = start(Toast).render();
  assert.equal(data.shared["alerts.log"].length, 2);
  assert.deepEqual(calls, []);
  root.on.on_click();
  assert.deepEqual(calls, [["run", "agent.focus", { terminal: "t1" }], ["closeOverlay", "attention"]]);
});

for (const level of [undefined, "info", "success", "warning", "error"]) {
  test(`notification history records ${level ?? "default info"} with full text`, () => {
    data.props = { overlay: "notification", title: "Result", body: "first\nlast", ...(level ? { level } : {}) };
    start(Toast);
    const [entry] = data.shared["alerts.log"];
    assert.equal(entry.level, level ?? "info");
    assert.equal(entry.body, "first\nlast");
    assert.equal(entry.title, "Result");
    assert.deepEqual(calls, ["error", "warning"].includes(level) ? [["closeOverlay", "notification"]] : []);
  });
}
test("routine notifications cannot evict older errors or warnings", () => {
  data.shared["alerts.log"] = [
    { level: "error", title: "Unresolved error", at: 1 },
    { level: "warning", title: "Unresolved warning", at: 2 },
  ];
  for (let i = 0; i < 60; i++) {
    data.props = { overlay: `n${i}`, title: `Info ${i}` };
    start(Toast);
  }
  const history = data.shared["alerts.log"];
  assert.equal(history.length, 52);
  assert.equal(history[0].title, "Info 59");
  assert.ok(history.some(a => a.title === "Unresolved error"));
  assert.ok(history.some(a => a.title === "Unresolved warning"));
  assert.ok(!history.some(a => a.title === "Info 9"));
});
test("log inspection and mod checks do not generate notifications", () => {
  const entries = [{ level: "error", title: "Existing", at: 1 }];
  data.shared["alerts.log"] = entries;
  data.props = { log: true };
  assert.ok(text(start(Toast).render()).includes("Notifications (1)"));
  data.props = { overlay: "check", title: "Check", level: "error" };
  data.checking = true;
  start(Toast);
  assert.equal(data.shared["alerts.log"], entries);
  assert.deepEqual(calls, []);
});
test("large history renders one page, keeps older entries reachable and copies every page", async () => {
  const reads = new Set();
  const entries = Array.from({ length: 510 }, (_, i) => ({
    level: "error", title: `Notice #${i}.`, get at() { reads.add(i); return i; },
  }));
  data.props = { log: true };
  data.shared["alerts.log"] = entries;
  const view = start(Toast);
  let root = view.render();
  const firstPageSize = find(root, "alerts-list").kids.length;
  assert.ok(firstPageSize > 0 && firstPageSize < entries.length);
  assert.equal(reads.size, firstPageSize, "Off-page timestamps must stay unread during render");
  find(root, "older").on.on_click({}, cx);
  root = view.render();
  assert.ok(text(root).includes(`Notice #${firstPageSize}.`));
  assert.ok(!text(root).includes("Notice #0."));
  let copied, yields = 0;
  await find(root, "copy-all").on.on_click({}, {
    spawn: task => task({ sleep: async () => { yields++; }, write_to_clipboard: s => { copied = s; }, notify() {} }),
  });
  assert.ok(yields > 0);
  assert.deepEqual(copied.split("\n\n").map(line => line.split("error: ")[1]), entries.map(a => a.title));
  find(root, "newer").on.on_click({}, cx);
  assert.ok(text(view.render()).includes("Notice #0."));
  find(view.render(), "older").on.on_click({}, cx);
  data.shared["alerts.log"] = entries.slice(0, 1);
  assert.ok(text(view.render()).includes("Notice #0."));
});
test("scrolling beyond a history page continues at the adjacent notification", () => {
  data.props = { log: true };
  data.shared["alerts.log"] = Array.from({ length: 11 }, (_, i) => ({ level: "info", title: `Notice #${i}.`, at: i }));
  const view = start(Toast);
  const area = () => walk(view.render()).find(node => style(node).overflow_y_scrollbar);
  const wheel = (y, x = 0) => area().on.on_scroll_wheel({ delta: { x, y } }, cx);
  const [scroll] = style(area()).track_scroll;
  const landings = [];
  scroll.scroll_to_item = row => landings.push(row);
  scroll.offset = () => ({ y: 100 });
  wheel(-50);
  assert.ok(text(area()).includes("Notice #0."));
  scroll.offset = () => ({ y: 600 });
  wheel(-2, 20);
  assert.ok(text(area()).includes("Notice #0."));
  wheel(-5);
  assert.ok(text(area()).includes("Notice #10."));
  wheel(-5);
  assert.ok(text(area()).includes("Notice #10."));
  scroll.offset = () => ({ y: 0 });
  wheel(5);
  assert.ok(text(area()).includes("Notice #9."));
  wheel(5);
  assert.ok(text(area()).includes("Notice #0."));
  assert.deepEqual(landings, [0, 9]);
});
test("history keeps the captured source and action after focus changes", () => {
  data.panes = [{ pane: "p1", terminal: "t1", tab: "tab1" }];
  data.spaces = [{ id: "s1", name: "Project", tabs: [{ id: "tab1", name: "Task" }] }];
  data.props = { overlay: "success", title: "Complete", level: "success",
    action: { name: "agent.focus", args: { terminal: "t1" } } };
  start(Toast);
  data.focused = { terminal: "t2" };
  data.props = { log: true, overlay: "log" };
  const root = start(Toast).render();
  assert.equal(data.shared["alerts.log"][0].where, "Project / Task / t1");
  find(root, "act-0").on.on_click();
  assert.deepEqual(calls, [["run", "agent.focus", { terminal: "t1" }], ["closeOverlay", "log"]]);
});
test("status shows one distinct severity icon and count per nonempty group", () => {
  data.shared["alerts.log"] = ["error", "error", "warning", "success", "info", "info", "info"].map(level => ({ level }));
  const root = start(Status).render();
  const icons = new Set();
  for (const [level, count, color] of [["error", 2, "red"], ["warning", 1, "amber"], ["success", 1, "green"], ["info", 3, "blue"]]) {
    const badge = find(root, `alerts-${level}`);
    assert.equal(text(badge).trim(), String(count));
    assert.deepEqual(style(badge).text_color, [color]);
    assert.ok(style(badge).tooltip[0].toLowerCase().includes(level));
    icons.add(asset(walk(badge).find(node => node.kind === "svg")));
    badge.on.on_click();
  }
  assert.equal(icons.size, 4);
  assert.ok(!text(root).includes("Notifications"));
  assert.equal(calls.filter(([name]) => name === "openOverlay").length, 4);
});
test("status hides empty severity groups and removes the final badge", () => {
  data.shared["alerts.log"] = [{ level: "warning" }];
  const root = start(Status).render();
  for (const level of ["error", "success", "info"]) assert.equal(find(root, `alerts-${level}`), undefined);
  data.shared["alerts.log"] = [];
  assert.equal(find(start(Status).render(), "alerts-warning"), undefined);
});
test("dismiss removes only its notification despite newer arrivals and keeps history open", () => {
  const first = { at: 1, level: "error", title: "First" }, second = { at: 2, level: "warning", title: "Second" };
  data.shared["alerts.log"] = [first, second];
  data.props = { log: true, overlay: "history" };
  const root = start(Toast).render();
  const newer = { at: 3, level: "info", title: "New" };
  data.shared["alerts.log"] = structuredClone([newer, first, second]);
  find(root, "dismiss-1").on.on_click();
  assert.deepEqual(data.shared["alerts.log"], [newer, first]);
  assert.deepEqual(calls, []);
});
test("dismiss removes just one duplicate and can leave an empty open history", () => {
  const entry = { at: 1, level: "error", title: "Same" };
  data.shared["alerts.log"] = [entry, structuredClone(entry)];
  data.props = { log: true, overlay: "history" };
  const view = start(Toast);
  find(view.render(), "dismiss-1").on.on_click();
  assert.deepEqual(data.shared["alerts.log"], [entry]);
  find(view.render(), "dismiss-0").on.on_click();
  assert.deepEqual(data.shared["alerts.log"], []);
  assert.ok(text(view.render()).includes("No notifications"));
  assert.deepEqual(calls, []);
});
for (const now of [new Date(2026, 0, 1, 0, 30), new Date(2026, 2, 30, 0, 30)]) {
  test(`history dates use local calendar days across ${now.toDateString()}`, (t) => {
    t.mock.method(Date, "now", () => now.getTime());
    const today = new Date(now); today.setMinutes(5);
    const yesterday = new Date(now); yesterday.setDate(now.getDate() - 1); yesterday.setHours(0, 15);
    const older = new Date(now); older.setDate(now.getDate() - 2); older.setHours(23, 59);
    data.props = { log: true };
    data.shared["alerts.log"] = [today, yesterday, older].map(at => ({ at: +at, level: "info", title: "Notice" }));
    const root = start(Toast).render();
    assert.equal(text(find(root, "time-0")), "00:05:00");
    assert.equal(text(find(root, "time-1")), "Yesterday 00:15:00");
    assert.equal(text(find(root, "time-2")), `${older.toLocaleDateString()} 23:59:00`);
    assert.equal(style(find(root, "time-2")).tooltip[0], `${older.toLocaleDateString()} 23:59:00`);
  });
}
test("history actions use icons with labels and copying keeps the captured pane name", () => {
  data.panes = [{ pane: "p1", terminal: "t1", tab: "tab1", name: "Build", title: "bash" }];
  data.spaces = [{ id: "s1", name: "Project", tabs: [{ id: "tab1", name: "Task" }] }];
  data.props = { overlay: "notice", title: "Complete", action: { name: "agent.focus", args: { terminal: "t1" } } };
  start(Toast);
  data.panes[0] = { ...data.panes[0], name: "Renamed" };
  data.props = { log: true };
  const root = start(Toast).render();
  assert.ok(text(root).includes("from Project / Task / Build"));
  for (const id of ["copy-all", "clear", "close", "act-0", "go-0", "copy-0", "dismiss-0"]) {
    const action = find(root, id);
    assert.ok(walk(action).some(node => node.kind === "svg"), id);
    assert.ok(style(action).accessibility_label?.[0], id);
    assert.ok(style(action).tooltip?.[0], id);
    assert.equal(text(action), "", id);
  }
  let copied;
  find(root, "copy-0").on.on_click({}, { write_to_clipboard: value => { copied = value; }, notify() {} });
  assert.ok(copied.includes("Project / Task / Build"));
  assert.ok(!/\b(?:AM|PM)\b/.test(copied));
});
test("a gone terminal has a disabled crossed-out icon instead of text or navigation", () => {
  data.props = { log: true };
  data.shared["alerts.log"] = [{ at: 1, level: "info", title: "Notice", target: { terminal: "gone" } }];
  const root = start(Toast).render(), action = find(root, "go-0");
  assert.ok(action, "Keep the source action in its usual position");
  assert.deepEqual(style(action).disabled, [true]);
  assert.deepEqual(style(action).text_color, ["dim"]);
  assert.deepEqual(style(action).tooltip, ["Source terminal is no longer available"]);
  assert.deepEqual(style(action).accessibility_label, style(action).tooltip);
  assert.equal(action.on.on_click, undefined);
  assert.equal(text(action), "");
  assert.ok(walk(action).some(node => asset(node) === "mods/my-toast/terminal-off.svg"));
  assert.ok(!text(root).includes("terminal gone"));
});
test("legacy history can show the current pane name without changing saved entries", () => {
  data.panes = [{ pane: "p1", terminal: "t1", name: "Build" }];
  const entry = { at: 1, level: "info", title: "Old", where: "Project / Task", target: { terminal: "t1" } };
  data.shared["alerts.log"] = [entry];
  data.props = { log: true };
  assert.ok(text(start(Toast).render()).includes("from Project / Task / Build"));
  assert.equal(data.shared["alerts.log"][0], entry);
});
test("bulk routine dismissal keeps every error and warning, including new arrivals", () => {
  const error = { at: 1, level: "error", title: "Error" }, warning = { at: 2, level: "warning", title: "Warning" };
  data.shared["alerts.log"] = [error, { at: 3, level: "info" }, warning, { at: 4, level: "success" }];
  data.props = { log: true };
  const view = start(Toast), root = view.render();
  const newWarning = { at: 5, level: "warning", title: "New warning" };
  data.shared["alerts.log"] = [newWarning, ...data.shared["alerts.log"], { at: 6, level: "info" }];
  find(root, "clear-routine").on.on_click();
  assert.deepEqual(data.shared["alerts.log"], [newWarning, error, warning]);
  assert.equal(find(view.render(), "clear-routine"), undefined);
  assert.deepEqual(calls, []);
});
test("login toast keeps copy action without dismissing or navigating", () => {
  data.props = { fitHeight: true, body: "vps needs login; run hc machine login vps" };
  const root = start(Toast).render();
  let copied, stopped = false;
  find(root, "toast-login-copy").on.on_click({}, {
    stop_propagation() { stopped = true; }, write_to_clipboard(value) { copied = value; }, notify() {},
  });
  assert.equal(copied, "hc machine login vps");
  assert.equal(stopped, true);
  assert.deepEqual(calls, []);
});

// The one-list sidebar: agents show in the spaces tree (tests/sidebar-agents.test.mjs has the order rules).
const agent = (address, space, tab, status, since) => ({ address, pane: `p-${address}`, space, tab, tab_name: tab, status, since });
function sidebar(list, more = {}, given = cx) {
  data.spaces = [
    { id: "s1", name: "alpha", active: true, tabs: [{ id: "tb1", named: true }] },
    { id: "s2", name: "beta", tabs: [{ id: "tb2", named: true }, { id: "tb3", named: true }] },
    { id: "s3", name: "gamma", tabs: [{ id: "tb4", named: true }] },
  ];
  Object.assign(data, { agents: list }, more);
  const view = start(Folders, given);
  return { view, root: view.render() };
}
test("the narrowest open sidebar wraps controls before search, counts or reset disappear", () => {
  data.layout = { id: "sidebar", size: { px: 160 } };
  stored["hide.states"] = "working";
  const { root } = sidebar([]);
  const search = find(root, "agents-search");
  const header = walk(root).find((n) => n.kids.includes(search));
  const states = find(root, "agents-states");
  assert.ok(style(header).flex_wrap && !style(header).h, "the search and add buttons can take a second line");
  assert.ok(style(search).min_w[0] >= 70, "room for the search icon, text and clear button");
  assert.ok(find(header, "space-new") && find(header, "folder-new"));
  assert.ok(style(states).flex_wrap && find(states, "agents-old") && find(states, "states-reset"));
  assert.ok(style(find(states, "show-done")).min_w[0] >= 32, "room for the mark and two digits");
});

test("the filter controls, search and add buttons fit the default sidebar header", () => {
  const { root } = sidebar([]);
  const search = find(root, "agents-search");
  const header = walk(root).find((n) => n.kids.includes(search));
  const [controls, , add] = header.kids;
  assert.ok(find(controls, "agents-filters"));
  assert.equal(find(controls, "agents-filter-row"), undefined);
  assert.ok(find(add, "folder-new") && find(add, "space-new"));
  const width = (group, size) => group.kids.reduce((sum, item) => sum +
    (style(item)[size]?.[0] ?? 2 * style(item).px[0] + 2 + style(item.kids[0]).size[0]), 0)
    + (group.kids.length - 1) * style(group).gap[0];
  const minimum = 2 * style(header).px[0] + 2 * style(header).gap[0] + width(controls, "w")
    + style(search).min_w[0] + width(add, "size");
  assert.ok(minimum <= data.layout.size.px, `header requires ${minimum} px at the default width`);
});

test("program filters wrap at 160 px and reset brings hidden agents back", () => {
  data.layout = { id: "sidebar", size: { px: 160 } };
  const list = ["claude", "codex", "kiro", "copilot", "pi"].map((key, i) => ({
    ...agent(`t${i}`, "s2", "tb2", "done", Date.now()), program: { agent: true, key, icon: `${key}.svg` },
  }));
  const { root, view } = sidebar(list);
  const apps = find(root, "agents-apps");
  assert.ok(style(apps).flex_wrap);
  assert.ok(style(find(apps, "app-codex")).min_w[0] >= 34);
  find(apps, "app-codex").on.on_click({}, cx);
  const filtered = view.render();
  assert.ok(!find(filtered, "agent-t1") && find(filtered, "agent-t0"));
  find(filtered, "states-reset").on.on_click({}, cx);
  assert.ok(find(view.render(), "agent-t1"));
});

test("the program chips add up to the state chips: what is no agent program gets a chip of its own", () => {
  data.layout = { id: "sidebar", size: { px: 240 } };
  const list = [
    { ...agent("t0", "s2", "tb2", "done", Date.now()), program: { agent: true, key: "claude", icon: "claude.svg" } },
    { ...agent("t1", "s2", "tb2", "idle", Date.now()), program: { agent: true, key: "codex", icon: "codex.svg" } },
    { ...agent("t2", "s2", "tb2", "working", Date.now()), app: "plan-runner", program: { agent: false, key: "program", name: "plan-runner" } },
  ];
  const { root } = sidebar(list);
  const count = (id) => Number(text(find(root, id)).match(/\d+/)?.[0] ?? 0);
  const states = ["blocked", "done", "idle", "working", "waiting"].reduce((n, s) => n + count(`show-${s}`), 0);
  const apps = ["app-claude", "app-codex", "app-other"].reduce((n, id) => n + count(id), 0);
  assert.equal(apps, states);
  assert.equal(count("app-other"), 1);
  assert.match(find(root, "app-other").calls.find(([k]) => k === "tooltip")[1][0], /plan-runner/);
  assert.equal(find(root, "app-other").on?.on_click, undefined, "no filter takes it");
});

test("marking an agent with an expired mark makes it unavailable until cleared", async () => {
  const { view } = sidebar([]);
  const saved = globalThis.__herdr;
  let text = JSON.stringify({ codex: { since: 1, until: 2 }, pi: { since: 1, until: null } });
  try {
    globalThis.__herdr = {
      home: () => "/home", readTextFile: async () => text,
      writeTextFile: async (_path, next, expected) => { assert.equal(expected, text); text = next; },
    };
    await view.markApp("codex", cx);
    assert.deepEqual(view.marked, ["codex", "pi"]);
    assert.equal(JSON.parse(text).codex.until, null);
    await view.markApp("codex", cx);
    assert.deepEqual(view.marked, ["pi"]);
  } finally { globalThis.__herdr = saved; }
});

test("an unreadable availability file or a refused write never repeats a toggle", async () => {
  const { view } = sidebar([]);
  const saved = globalThis.__herdr;
  try {
    for (const text of ["{", "[]", "{}"]) {
      const errors = [];
      let writes = 0;
      globalThis.__herdr = {
        home: () => "/home", readTextFile: async () => text, notify: (e) => errors.push(e),
        writeTextFile: async () => { if (++writes === 1) throw new Error("file changed"); },
      };
      await view.markApp("codex", cx);
      assert.equal(writes, text === "{}" ? 1 : 0, text);
      assert.deepEqual(errors.map((e) => e.level), ["error"]);
    }
  } finally { globalThis.__herdr = saved; }
});

test("every agent gets a row of its own under its space, in the order agent.next walks", () => {
  const { root } = sidebar([agent("t1", "s1", "tb1", "working", 1), agent("t2", "s2", "tb2", "done", 2), agent("t3", "s2", "tb3", "blocked", 3)]);
  assert.ok(find(root, "agent-t1"));
  assert.ok(find(root, "agent-t2"));
  assert.ok(find(root, "agent-t3"));
  // Spaces keep their place; within one, the youngest is first.
  assert.deepEqual(calls.find(([name]) => name === "setAgentOrder")?.[1], ["t1", "t3", "t2"]);
});

test("the clock filter hides agents older than 4 hours, or on right-click keeps only them, in both views", () => {
  const now = Date.now(), long = now - 5 * 60 * 60 * 1000;
  const { view, root } = sidebar([agent("t1", "s1", "tb1", "done", long), agent("t2", "s2", "tb2", "done", now), agent("t3", "s2", "tb3", "idle", long)]);
  const order = () => calls.findLast(([name]) => name === "setAgentOrder")[1];
  const press = (from, id) => find(from, id).on.on_click({}, { notify() {} });
  press(root, "agents-old");
  view.render();
  assert.deepEqual(order(), ["t2"]);
  press(view.render(), "agents-old");
  view.render();
  assert.equal(order().length, 3);
  find(view.render(), "agents-old").on.on_mouse_down({}, { notify() {}, stop_propagation() {} });
  view.render();
  assert.deepEqual(order(), ["t1", "t3"]);
  press(view.render(), "agents-view");
  view.render();
  assert.deepEqual(order().toSorted(), ["t1", "t3"]);
  // It is a filter: the reset beside the states clears it.
  press(view.render(), "states-reset");
  view.render();
  assert.equal(order().length, 3);
  press(view.render(), "agents-view");
});

test("the funnel reveals working-only spaces and resumes the same state, age and program filters", () => {
  const now = Date.now();
  stored["hide.states"] = "working";
  stored["agents.old"] = "hide";
  stored["hide.apps"] = "codex";
  const { view, root } = sidebar([
    agent("t1", "s2", "tb2", "working", now),
    agent("t2", "s3", "tb4", "done", now - 5 * 60 * 60 * 1000),
    { ...agent("t3", "s3", "tb4", "idle", now), program: { agent: true, key: "codex" } },
  ]);
  const press = (from, id, event = "on_click") => find(from, id).on[event]({}, { ...cx, stop_propagation() {} });
  const visible = (tree) => ["space-s2", "agent-t1", "agent-t2", "agent-t3"].map((id) => Boolean(find(tree, id)));
  const filterPrefs = { ...stored };
  assert.deepEqual(visible(root), [false, false, false, false]);

  press(root, "agents-filters");
  const paused = view.render();
  assert.deepEqual(visible(paused), [true, true, true, true]);
  assert.equal(find(paused, "agents-states"), undefined);
  assert.match(style(find(paused, "agents-filters")).tooltip[0], /Resume/);
  assert.deepEqual(stored, filterPrefs);

  press(paused, "agents-filters");
  const resumed = view.render();
  assert.deepEqual(visible(resumed), [false, false, false, false]);
  assert.deepEqual(stored, filterPrefs);

  assert.ok(find(resumed, "agents-states"));
  press(view.render(), "agents-filters");
  press(view.render(), "agents-filters", "on_mouse_down");
  assert.deepEqual(visible(view.render()), [true, true, true, true]);
  assert.equal(find(view.render(), "states-reset"), undefined);
  press(view.render(), "show-working");
  assert.equal(find(view.render(), "space-s2"), undefined);
});

test("the funnel folds both filter rows and restores their saved selections", () => {
  const now = Date.now();
  Object.assign(stored, { "hide.states": "working", "agents.old": "only", "hide.apps": "codex" });
  const { view, root } = sidebar([
    { ...agent("t1", "s2", "tb2", "working", now), program: { agent: true, key: "codex" } },
    { ...agent("t2", "s3", "tb4", "done", now - 5 * 60 * 60 * 1000), program: { agent: true, key: "claude" } },
  ]);
  const press = (from, id) => find(from, id).on.on_click({}, cx);
  const chip = (from, id) => style(find(from, id));
  assert.equal(chip(root, "show-working").opacity[0], 0.5);
  assert.equal(chip(root, "app-codex").opacity[0], 0.5);
  assert.equal(chip(root, "agents-old").border_color[0], "blue");

  press(root, "agents-filters");
  const folded = view.render();
  assert.equal(find(folded, "agents-states"), undefined);
  assert.equal(find(folded, "agents-apps"), undefined);
  press(folded, "agents-filters");
  const resumed = view.render();
  assert.equal(chip(resumed, "show-working").opacity[0], 0.5);
  assert.equal(chip(resumed, "app-codex").opacity[0], 0.5);
  assert.equal(chip(resumed, "agents-old").border_color[0], "blue");
  press(resumed, "agents-filters");
  assert.equal(find(view.render(), "agents-states"), undefined);
});

test("the funnel can fold and reopen the controls with all filters clear", () => {
  Object.assign(stored, { "hide.states": "", "agents.filters": "hidden" });
  const { view, root } = sidebar([]);
  assert.ok(find(root, "agents-states"), "an old hidden-row preference leaves the controls accessible");
  const funnel = find(root, "agents-filters");
  assert.notDeepEqual(style(funnel).disabled, [true]);
  funnel.on.on_click({}, cx);
  const folded = view.render();
  assert.equal(find(folded, "agents-states"), undefined);
  find(folded, "agents-filters").on.on_click({}, cx);
  assert.ok(find(view.render(), "agents-states"));
});

test("the flat list keeps space and session on separate lines even when it scrolls", () => {
  const space = "feature-00029-fix-long-worktree-names";
  const session = "compare-checkout-with-release-branch";
  for (const n of [12, 3]) {
    const { view } = sidebar(Array.from({ length: n }, (_, i) => ({
      ...agent(`t${i}`, "s1", "tb1", "done", 1), space_name: space, tab_name: session,
    })));
    view.flat = true;
    const row = find(view.render(), "agent-t0");
    assert.ok(style(row).h[0] >= 42, "room for two lines");
    const names = row.kids.find((node) => node.kind === "v_flex");
    assert.deepEqual(names.kids.map(text), [space, session], "fit both names to the actual width");
    assert.ok(names.kids.every((node) => style(node).text_ellipsis_middle), "keep both ends visible");
    const details = row.kids.at(-1);
    assert.equal(details.kind, "v_flex");
    assert.ok(find(details, "card-press-t0"), "the info button shares the age column");
  }
});

test("a finished agent stays done while you are on it, and turns idle when you leave", () => {
  const { view } = sidebar([agent("t1", "s1", "tb1", "done", 1), agent("t2", "s2", "tb2", "idle", 1)]);
  const look = (status, on) => {
    data.agents = data.agents.map((a) => ({ ...a, status: a.address === "t1" ? status : a.status, focused: on === a.address }));
    data.focused = { terminal: on };
    view.render();
    return view.ag.list.map((a) => a.status);
  };
  assert.deepEqual(look("idle", "t1"), ["done", "idle"]);
  assert.deepEqual(look("idle", "t1"), ["done", "idle"]);
  assert.deepEqual(look("idle", "t2"), ["idle", "idle"]);
  assert.deepEqual(look("idle", "t1"), ["idle", "idle"]);
  // A new prompt ends it too.
  look("done", "t2");
  assert.deepEqual(look("idle", "t1")[0], "done");
  assert.deepEqual(look("working", "t1")[0], "working");
  assert.deepEqual(look("idle", "t1")[0], "idle");
});

test("the list names a blocked agent its filters leave out, and the chips count what the clock leaves", () => {
  const { view, root } = sidebar([agent("t1", "s1", "tb1", "blocked", 1), agent("t2", "s2", "tb2", "done", 1), agent("t3", "s2", "tb3", "done", Date.now())]);
  const press = (from, id) => find(from, id).on.on_click({}, { notify() {} });
  press(root, "agents-view");
  assert.ok(!find(view.render(), "needs-you"), "the list shows it itself");
  press(view.render(), "agents-old");
  const hidden = view.render();
  assert.ok(find(hidden, "needs-you"));
  assert.equal(text(find(hidden, "show-done")).trim(), "1");
  press(view.render(), "agents-old");
  press(view.render(), "agents-view");
});

test("names are fitted to the list's width in unzoomed px", () => {
  const { view, root } = sidebar([]);
  data.settings = { zoom: 2 };
  find(root, "space-list").on.on_size_change({ width: 632, height: 800 }, { notify() {} });
  assert.equal(view.width, 300);
});

test("the list keeps the agent you are on, whatever the filters say", () => {
  const { view, root } = sidebar([agent("t1", "s1", "tb1", "working", 1), agent("t2", "s2", "tb2", "done", Date.now())]);
  const press = (from, id, event = "on_click") => find(from, id).on[event]({}, { notify() {}, stop_propagation() {} });
  press(root, "agents-view");
  press(view.render(), "agents-old", "on_mouse_down");
  press(view.render(), "show-done");
  assert.ok(!find(view.render(), "agent-t2"));
  data.agents = data.agents.map((a) => ({ ...a, focused: a.address === "t2" }));
  data.focused = { terminal: "t2" };
  assert.ok(find(view.render(), "agent-t2"), "neither its state nor its age takes it away");
  press(view.render(), "states-reset");
  press(view.render(), "agents-view");
});

test("in a shell beside an agent, the agent of that tab is lit, else the space", () => {
  const { view, root } = sidebar([agent("t1", "s1", "tb1", "done", 1)], { focused: { terminal: "shell", tab: "tb1" } });
  const press = (from) => find(from, "agents-view").on.on_click({}, { notify() {} });
  assert.ok(style(find(root, "agent-t1")).bg);
  assert.equal(style(find(root, "space-s1")).bg, undefined, "the agent row has it");
  data.focused = { terminal: "shell", tab: "other" };
  assert.deepEqual(style(find(view.render(), "space-s1")).bg, ["selected"]);
  data.focused = { terminal: "shell", tab: "tb1" };
  data.agents = data.agents.map((a) => ({ ...a, focused: true }));
  assert.equal(style(find(view.render(), "space-s1")).bg, undefined, "the agent row has it");
  data.agents = data.agents.map((a) => ({ ...a, focused: false }));
  press(view.render());
  assert.ok(style(find(view.render(), "agent-t1")).bg);
  data.focused = { terminal: "shell", tab: "tb2" };
  assert.equal(style(find(view.render(), "agent-t1")).bg, undefined);
  press(view.render());
});

test("a line sits between folders, none over the first", () => {
  data.shared["space-folders"] = { "": { list: [{ id: "f1", name: "One" }, { id: "f2", name: "Two" }], of: { s1: "f1", s2: "f2" } } };
  const { root } = sidebar([]);
  assert.equal(walk(root).filter((node) => style(node).h?.[0] === 9).length, 1);
});

test("a focused folder keeps the machines it takes in", () => {
  data.shared["space-folders"] = { "": { list: [{ id: "f1", name: "Remote", match: "vps" }], of: {} } };
  const { view } = sidebar([], {
    machines: [{ name: null, layout: "ready" }, { name: "vps", layout: "ready" }],
    spaces: [{ id: "vps/r1", machine: "vps", name: "delta", active: true, tabs: [] }],
  });
  view.toggleFolderFocus(null, "f1");
  assert.ok(find(view.render(), "space-vps/r1"));
});

test("a repo heading is searched and dragged out by the folder kept for its repo", () => {
  data.shared["space-folders"] = { "": { list: [{ id: "f1", name: "Helpers" }], of: {}, repos: { "/r/.git": "f1" } } };
  const { view } = sidebar([]);
  data.spaces = [{ id: "s9", name: "leaf", folder: "/wt/leaf", tabs: [] }];
  view.git[JSON.stringify([null, "/wt/leaf"])] = { repo: JSON.stringify([null, "/r/.git"]), linked: true, name: "r", branch: "leaf" };
  assert.ok(find(type(view, "Helpers"), "space-s9"), "the folder's name finds it");
  type(view, "");
  view.pressed = 0;
  assert.ok(find(view.render(), "folder-out"));
});

const automationAttention = (failed, reports) => [
  ...Array.from({ length: failed }, (_, i) => ({ id: `failed-${i}`, name: `Failed ${i}`, status: "failed" })),
  ...Array.from({ length: reports }, (_, i) => ({ id: `review-${i}`, name: `Report ${i}`, status: "review" })),
];

const scheduled = () => ({ terminals: [{ address: "t2", state: "live", labels: { "herdr.space": "s2", automation: "Morning" } }] });

test("only the recorded automation space moves into Automations when sessions share a name and folder", async () => {
  const cwd = "/home/bob/briefings";
  const { view } = sidebar([
    agent("t2", "s2", "tb2", "done", Date.now()),
    agent("t3", "s3", "tb4", "done", Date.now()),
  ], {
    spaces: [
      { id: "s2", name: "briefings", folder: cwd, tabs: [{ id: "tb2" }] },
      { id: "s3", name: "briefings", folder: cwd, tabs: [{ id: "tb4" }] },
    ],
    terminals: [
      { address: "t2", cwd, state: "live", labels: { "herdr.space": "s2" } },
      { address: "t3", cwd, state: "live", labels: { "herdr.space": "s3" } },
    ],
  });
  assert.ok(find(view.render(), "agent-t2"));
  data.exec = async () => ({ code: 0, stdout: JSON.stringify({ needs: [], spaces: [["s2", "Morning"]], sharedSpaces: [] }), stderr: "" });
  await view.readAutomations(cx);
  let root = view.render();
  assert.ok(find(root, "folder-automations"));
  if (!find(root, "run-s2")) {
    find(root, "folder-automations").on.on_click();
    root = view.render();
  }
  assert.match(text(find(root, "run-s2")), /Morning/);
  assert.equal(find(root, "agent-t2"), undefined);
  assert.ok(find(root, "agent-t3"));
  assert.equal(find(root, "run-s3"), undefined);
});

test("a run in a configured existing project space leaves that space in the project tree", async () => {
  const { view } = sidebar([
    agent("t2", "s2", "tb2", "done", Date.now()),
    agent("t3", "s2", "tb3", "done", Date.now()),
  ], scheduled());
  delete view.autoSharedSpaces;
  assert.equal(find(view.render(), "folder-automations"), undefined);
  data.exec = async () => ({
    code: 0, stdout: JSON.stringify({ needs: [], spaces: [["s2", "Morning"]], sharedSpaces: ["s2"] }),
  });
  await view.readAutomations(cx);
  const root = view.render();
  assert.ok(find(root, "agent-t2") && find(root, "agent-t3"));
  assert.equal(find(root, "folder-automations"), undefined);
});

test("expanding Automations shows the items counted by its badge before the open sessions", async () => {
  const { view } = sidebar([agent("t2", "s2", "tb2", "done", Date.now())], scheduled());
  data.exec = async () => ({ code: 0, stdout: JSON.stringify({ needs: [
    { id: "night-1", name: "Night", status: "failed" },
    { id: "morning-1", name: "Morning", status: "review" },
  ], spaces: [], sharedSpaces: [] }) });
  await view.readAutomations(cx);
  let root = view.render();
  assert.equal(text(find(root, "folder-status-automations")).trim(), "! 2");
  if (!find(root, "automation-attention-night-1")) {
    find(root, "folder-automations").on.on_click();
    root = view.render();
  }
  const order = walk(root);
  const failure = find(root, "automation-attention-night-1");
  const report = find(root, "automation-attention-morning-1");
  assert.match(text(failure), /Night.*Failed/s);
  assert.match(text(report), /Morning.*Review/s);
  assert.ok(order.indexOf(failure) < order.indexOf(report) && order.indexOf(report) < order.indexOf(find(root, "run-s2")));
  const searched = type(view, "Night");
  assert.equal(text(find(searched, "folder-status-automations")).trim(), "! 1");
  assert.ok(find(searched, "automation-attention-night-1"));
  assert.equal(find(searched, "automation-attention-morning-1"), undefined);
  view.toggleView();
  assert.ok(find(view.render(), "automation-attention-night-1"));
  failure.on.on_click();
  assert.equal(data.shared["automations.open-inbox"], true);
});

test("the list shows an automation's run only in a search or with Automations focused", () => {
  const { view, root } = sidebar([agent("t2", "s2", "tb2", "done", Date.now())], scheduled());
  const press = (from) => find(from, "agents-view").on.on_click({}, { notify() {} });
  press(root);
  assert.equal(find(view.render(), "agent-t2"), undefined);
  view.toggleFolderFocus(null, "automations");
  assert.ok(find(view.render(), "agent-t2"));
  view.toggleFolderFocus(null, "automations");
  press(view.render());
});

test("Automations stays above the scroll area, and a click folds or opens its runs", () => {
  const { view } = sidebar([agent("t2", "s2", "tb2", "blocked", 1)], scheduled());
  for (const y of [0, 40, 1000]) {
    view.scroll = { ...view.scroll, offset: () => ({ y }) };
    const root = view.render();
    assert.equal(find(find(root, "space-list"), "folder-automations"), undefined);
    assert.equal(walk(root).filter(n => style(n).id?.[0] === "folder-automations").length, 1);
    assert.ok(!text(find(root, "sticky-head")).includes("Automations"));
  }
  find(view.render(), "folder-automations").on.on_click({}, cx);
  assert.equal(calls.some(([name]) => name === "openOverlay"), false, "no popup of the runs here");
  view.toggleView();
  assert.ok(find(view.render(), "folder-automations"));
});

test("the Automations heading counts what its panel lists under Needs you, also with no run open", async () => {
  const { view } = sidebar([]);
  assert.equal(find(view.render(), "folder-automations"), undefined, "no run and no count: no heading");
  // The count comes from the panel's script: the real read, with a cx that runs it.
  delete view.refreshAutomations;
  const tasks = [], work = { ...cx, spawn: (task) => { tasks.push(task(work)); } };
  const read = async (answer) => { data.exec = async (...ran) => { read.ran = ran; return answer; }; view.refreshAutomations(work); await Promise.all(tasks); };
  await read({ code: 0, stdout: JSON.stringify({ needs: automationAttention(0, 2), spaces: [], sharedSpaces: [] }), stderr: "" });
  assert.deepEqual([read.ran[0], ...read.ran[1].map((path) => path.replace(/^.*\/mods\//, "mods/"))], ["node", "mods/automations/needs-you.mjs"]);
  const reports = find(view.render(), "folder-status-automations");
  assert.equal(text(reports).trim(), "? 2");
  assert.deepEqual(style(reports).text_color, ["blue"]);
  assert.equal(style(reports).tooltip[0], "Automations need you: 2 to review");
  await read({ code: 0, stdout: JSON.stringify({ needs: automationAttention(1, 2), spaces: [], sharedSpaces: [] }), stderr: "" });
  const failed = find(view.render(), "folder-status-automations");
  assert.equal(text(failed).trim(), "! 3", "the count of the panel: failures and reports");
  assert.deepEqual(style(failed).text_color, ["red"]);
  assert.equal(style(failed).tooltip[0], "Automations need you: 1 failed, 2 to review");
  await read({ code: 1, stdout: "", stderr: "Error: no scheduler\n" });
  await read({ code: 1, stdout: "", stderr: "Error: no scheduler\n" });
  assert.deepEqual(calls.filter(([name]) => name === "notify").map(([, note]) => note.body), ["Error: no scheduler"], "a failed read is said once");
  assert.equal(text(find(view.render(), "folder-status-automations")).trim(), "! 3", "and the last count stays");
  await read({ code: 0, stdout: '{"needs":[],"spaces":[],"sharedSpaces":[]}', stderr: "" });
  assert.equal(find(view.render(), "folder-automations"), undefined);
});

test("with nothing to count, the Automations heading shows only the runs at work", () => {
  const runs = ["t1", "t2", "t3"].map((address, i) => ({ address, state: "live", labels: { "herdr.space": "s" + (i + 1), automation: address } }));
  const list = [agent("t1", "s1", "tb1", "done", 1), agent("t2", "s2", "tb2", "blocked", 2), agent("t3", "s3", "tb4", "working", 3)];
  const { view, root } = sidebar(list, { terminals: runs });
  const badge = find(root, "folder-status-automations");
  assert.equal(text(badge).trim(), "1");
  assert.deepEqual(style(badge).text_color, ["amber"]);
  assert.equal(style(badge).tooltip[0], "Runs: 1 at work", "a session that is done or blocked is no count: the panel lists what needs the person");
  data.agents = list.slice(0, 2);
  const quiet = view.render();
  assert.equal(find(quiet, "folder-status-automations"), undefined);
  assert.ok(find(quiet, "folder-automations"), "the heading stays while a run is open");
});

test("the sidebar reads the Automations count again when its panel signals a change, and not while the window is hidden", () => {
  const timers = [], given = { ...cx, timer: { every: (_ms, fn) => timers.push(fn), after() {} } };
  const { view } = sidebar([], {}, given);
  let reads = 0;
  view.refreshAutomations = () => { reads++; };
  // The timers of this count only: the other polls have tests of their own.
  const mine = timers.filter((fn) => String(fn).includes("refreshAutomations"));
  const tick = () => { reads = 0; for (const fn of mine) fn(given); return reads; };
  assert.equal(tick(), 1, "the poll");
  data.shared["automations.needs"] = "ecc-27";
  assert.equal(tick(), 2, "the panel's list changed: one more read, at once");
  assert.equal(tick(), 1, "a signal is taken once");
  data.window = { platform: "macos", visible: false };
  data.shared["automations.needs"] = "ecc-27 gallery-27";
  assert.equal(tick(), 0, "hidden: no read");
  data.window = { platform: "macos", visible: true };
  assert.equal(tick(), 2, "back: the change that came while the window was hidden is read");
});

test("a request for the Automations count during a read makes one more read after it", async () => {
  const { view } = sidebar([]);
  delete view.refreshAutomations;
  const tasks = [], work = { ...cx, spawn: (task) => { tasks.push(task(work)); } };
  const answers = [], settled = () => new Promise((done) => setImmediate(done));
  data.exec = () => new Promise((answer) => answers.push(answer));
  const say = (failed) => answers.shift()({ code: 0, stdout: JSON.stringify({ needs: automationAttention(failed, 0), spaces: [], sharedSpaces: [] }), stderr: "" });
  view.refreshAutomations(work);
  view.refreshAutomations(work); // the panel signals a change while the first read is out
  view.refreshAutomations(work);
  assert.equal(answers.length, 1, "one read at a time");
  say(0);
  await settled();
  assert.equal(answers.length, 1, "one more read for the requests that came meanwhile");
  say(2);
  await Promise.all(tasks);
  assert.deepEqual([view.autoNeeds.length, answers.length], [2, 0], "the last answer is the count, and no read is left");
  data.exec = async () => { throw new Error("no answer"); };
  view.refreshAutomations(work);
  await Promise.all(tasks);
  data.exec = async () => ({ code: 3, stdout: "", stderr: "" });
  view.refreshAutomations(work);
  await Promise.all(tasks);
  assert.deepEqual(calls.filter(([name]) => name === "notify").map(([, note]) => note.body), ["no answer", "The count script ended with code 3"],
    "each reason is said, also for a script that ends with no word");
  data.exec = async () => ({ code: 0, stdout: JSON.stringify({ needs: automationAttention(0, 1), spaces: [], sharedSpaces: [] }), stderr: "" });
  view.refreshAutomations(work);
  await Promise.all(tasks);
  assert.deepEqual(view.autoNeeds, automationAttention(0, 1), "a failed read does not block the next one");
});

test("the count of this computer's scheduler makes no Automations heading under another machine", () => {
  data.shared["space-folders"] = { vm: { list: [{ id: "automations", name: "Automations" }], of: {} } };
  const { view } = sidebar([]);
  data.spaces.push({ id: "vm/s9", name: "delta", machine: "vm", tabs: [{ id: "tb9", named: true }] });
  view.shown.add("vm/s9");
  view.autoNeeds = automationAttention(1, 0);
  const root = view.render();
  assert.ok(find(root, "machine-vm"), "the other machine has its section");
  assert.equal(walk(root).filter((node) => style(node).id?.[0] === "folder-automations").length, 1, "one heading: this computer's");
});

test("a folded folder counts each space once, even with multiple agents, and hides the badge on open", () => {
  data.shared["space-folders"] = { "": { list: [{ id: "f1", name: "Work", folded: true }], of: { s1: "f1", s2: "f1", s3: "f1" } } };
  const { view, root } = sidebar([agent("t1", "s1", "tb1", "working", 1), agent("t2", "s2", "tb2", "done", 2), agent("t3", "s2", "tb3", "done", 3)]);
  const badge = find(root, "folder-status-f1");
  assert.equal(text(badge).trim(), "1");
  assert.deepEqual(style(badge).text_color, ["green"]);
  assert.match(style(badge).tooltip[0], /1 done, 1 at work/);
  find(root, "folder-f1").on.on_click();
  assert.equal(find(view.render(), "folder-status-f1"), undefined);
});

test("a space contributes only its most urgent state to the folder totals", () => {
  data.shared["space-folders"] = { "": { list: [{ id: "f1", name: "Work", folded: true }], of: { s2: "f1" } } };
  const { root } = sidebar([agent("t2", "s2", "tb2", "blocked", 1), agent("t3", "s2", "tb3", "working", 2)]);
  assert.equal(style(find(root, "folder-status-f1")).tooltip[0], "Spaces: 1 blocked");
});

test("a folded helper badge counts only busy helpers when others are idle and yields to a blocked helper", () => {
  data.layoutOptions.helpers = "folded";
  const terminals = ["working", "idle", "working"].map((status, i) => ({ address: "h" + i, parent: "t2", state: "live", status }));
  const { view, root } = sidebar([agent("t2", "s2", "tb2", "working", 1)], { terminals });
  const badge = find(root, "helper-status-t2");
  assert.equal(text(badge).trim(), "2");
  assert.ok(walk(badge).some(n => asset(n) === "mods/workspace-chrome/spinner.svg"));
  assert.match(style(badge).tooltip[0], /2 at work, 1 idle/);
  terminals[0].status = "blocked";
  const open = view.render();
  assert.equal(find(open, "helper-status-t2"), undefined);
  assert.ok(find(open, "sub-h0"));
});

test("pinned headings align their tiles, labels, badges and actions before and during hover", () => {
  // Where the age of an agent ends, from the right edge of its row: padding, state, gap.
  // The person, 2026-12-27: "the badges are too far to left which is weird when you compare to agents in spaces".
  const agentRow = find(sidebar([agent("t2", "s2", "tb2", "blocked", 1)]).root, "agent-t2");
  const ages = style(agentRow).pr[0] + style(agentRow.kids.at(-1)).w[0] + style(agentRow).gap[0];
  const { view } = sidebar([agent("t2", "s2", "tb2", "blocked", 1)], scheduled());
  view.running = [{ pid: 7, root: "/r/a", terminal: "t9" }];
  view.autoNeeds = automationAttention(1, 0); // Automations has a badge only with a count of its panel
  const root = view.render();
  const frame = style(find(root, "needs-you"));
  assert.ok(frame.border_1);
  assert.deepEqual(frame.border_color, [data.theme.blocked]);
  assert.equal(frame.mx[0] + 1 + (style(find(root, "needs-fold")).mx?.[0] ?? 0), style(find(root, "loops-fold")).mx[0]);
  const dividers = node => walk(node).filter(n => style(n).h?.[0] === 9);
  assert.equal(dividers(root).length, 2);
  assert.equal(dividers(find(root, "space-list")).length, 0);
  for (const id of ["needs-fold", "loops-fold", "folder-automations"]) {
    const head = find(root, id);
    assert.deepEqual(style(head).h, [31], id);
    head.on.on_hover(true, cx);
    const hovered = find(view.render(), id);
    // On hover the focus button lies over the end of the badge, which keeps its room.
    const [shown] = head.kids[2].kids, [hidden, buttons] = hovered.kids[2].kids, focus = buttons.kids.at(-1);
    assert.match(style(focus).tooltip[0], /^Focus /, id);
    assert.deepEqual([style(focus).size, style(buttons).right, style(hidden).opacity, style(shown).opacity], [[16], [0], [0], undefined], id);
    assert.equal(text(hidden), text(shown), id);
    for (const row of [head, hovered]) {
      // The fold ends every heading, and the badge has its column just before it.
      assert.equal(row.kids.length, 4, id);
      const [tile, title, { kids: [badge] }, action] = row.kids;
      assert.match(asset(action.kids[0]), /chevron-/, id);
      assert.deepEqual([style(row).px, style(row).pr], [[8], undefined], id);
      assert.deepEqual(style(row).gap, [9], id);
      assert.deepEqual(style(tile).size, [20], id);
      assert.ok(style(title).font_bold, id);
      assert.deepEqual(style(badge).h, [20], id);
      const { w, mx } = style(action);
      assert.equal(style(row).px[0] + w[0] + 2 * (mx?.[0] ?? 0) + style(row).gap[0], ages, id);
    }
    head.on.on_hover(false, cx);
  }
});

test("each sidebar count stands close to its mark, with one gap in headings and filters, and no boxes", () => {
  const { view } = sidebar([agent("t2", "s2", "tb2", "done", 1)], scheduled());
  view.running = [{ pid: 7, root: "/r/a", terminal: "t9" }];
  view.autoNeeds = automationAttention(0, 1); // Automations has a badge only with a count of its panel
  data.shared["decisions.pending"] = 1;
  const root = view.render();
  const question = find(root, "needs-status");
  assert.equal(text(question).trim(), "? 1");
  const blocked = sidebar(Array.from({ length: 10 }, (_, i) => agent("b" + i, "s1", "tb1", "blocked", 1))).root;
  const urgent = find(blocked, "needs-status");
  assert.equal(text(urgent).trim(), "! 11");
  for (const count of [urgent, question, find(root, "loops-status"), find(root, "folder-status-automations")]) {
    assert.equal(style(count).bg, undefined);
    assert.equal(style(count).px, undefined);
    const digits = style(count.kids.at(-1));
    // No room kept for a second digit: it would part one digit from its mark (the person, 2026-12-28: "bring them closer").
    assert.equal(digits.min_w, undefined);
    // The mark says the state in color. The number is gray and as small as an age.
    assert.deepEqual([digits.text_color, digits.text_size], [[data.theme.muted], [11]]);
  }
  // One look for a state: the mark of a row is the mark of the counts.
  const mark = (node) => ["bg", "w", "text_size", "text_color"].map((name) => style(node)[name]);
  assert.deepEqual(mark(find(blocked, "agent-b0").kids.at(-1).kids[0]), mark(urgent.kids[0]));
  assert.deepEqual(mark(find(root, "agent-decisions").kids[0]), mark(question.kids[0]));
  const filter = find(blocked, "show-blocked");
  assert.ok(style(filter).border_1);
  for (const count of [urgent, question, filter]) {
    assert.equal(style(count.kids[0]).bg, undefined);
    assert.deepEqual(style(count).gap, [2]);
  }
});

test("Needs you keeps the terminal-style tint when folded and divides only the open list", () => {
  const { root, view } = sidebar([agent("t2", "s2", "tb2", "blocked", 1)]);
  const head = find(root, "needs-fold");
  assert.deepEqual(style(head).bg, [data.theme.blocked + "33"]);
  assert.deepEqual(style(head).border_b, [1]);
  assert.deepEqual(style(head).border_color, [data.theme.blocked]);
  assert.equal(style(find(root, "needs-t2")).bg, undefined);
  head.on.on_click({}, cx);
  const folded = style(find(view.render(), "needs-fold"));
  assert.deepEqual(folded.bg, style(head).bg);
  assert.equal(folded.border_b, undefined);
});

test("Needs you keeps the count while folded and restores the fold after a reload", () => {
  data.layout = { id: "sidebar", size: { px: 160 } };
  data.shared["decisions.pending"] = 2;
  const { view, root } = sidebar([agent("t2", "s2", "tb2", "blocked", 1)]);
  find(root, "needs-fold").on.on_click({}, cx);
  for (const folded of [view.render(), start(Folders).render()]) {
    const frame = style(find(folded, "needs-you"));
    assert.ok(frame.border_1);
    assert.deepEqual(frame.border_color, [data.theme.blocked]);
    assert.equal(text(find(folded, "needs-status")).trim(), "! 2");
    assert.equal(find(folded, "needs-t2"), undefined);
    assert.equal(find(folded, "agent-decisions"), undefined);
  }
  data.shared["decisions.pending"] = 0;
  const folded = view.render();
  assert.equal(text(find(folded, "needs-status")).trim(), "! 1");
  find(folded, "needs-fold").on.on_click({}, cx);
  assert.ok(find(view.render(), "needs-t2"));
});

test("the age button turns both views oldest first", () => {
  const { view, root } = sidebar([agent("t1", "s1", "tb1", "done", 1), agent("t2", "s2", "tb2", "done", 2), agent("t3", "s2", "tb3", "done", 3)]);
  const order = () => calls.findLast(([name]) => name === "setAgentOrder")[1];
  const press = (from, id) => find(from, id).on.on_click({}, { notify() {} });
  press(root, "agents-age");
  view.render();
  assert.deepEqual(order(), ["t1", "t2", "t3"]);
  press(view.render(), "agents-view");
  view.render();
  assert.deepEqual(order(), ["t1", "t2", "t3"]);
  press(view.render(), "agents-age");
  view.render();
  assert.deepEqual(order(), ["t3", "t2", "t1"]);
  press(view.render(), "agents-view");
});

test("the view button switches between spaces and the list by state and age", () => {
  const { view, root } = sidebar([agent("t1", "s1", "tb1", "done", 1), agent("t2", "s2", "tb2", "done", 2), agent("t3", "s2", "tb3", "blocked", 3)]);
  const order = () => calls.findLast(([name]) => name === "setAgentOrder")[1];
  find(root, "agents-view").on.on_click({}, { notify() {} });
  const list = view.render();
  assert.ok(find(list, "group-blocked"));
  assert.equal(find(list, "needs-you"), undefined);
  assert.deepEqual(order(), ["t3", "t2", "t1"]);
  // A state switched off leaves the list too, but for the agent in front.
  data.agents = data.agents.map((a) => (a.address === "t2" ? { ...a, focused: true } : a));
  find(list, "show-done").on.on_click({}, { notify() {} });
  assert.equal(find(view.render(), "agent-t1"), undefined);
  assert.deepEqual(order(), ["t3", "t2"]);
  find(view.render(), "show-done").on.on_click({}, { notify() {} });
  find(list, "agents-view").on.on_click({}, { notify() {} });
  view.render();
  assert.deepEqual(order(), ["t1", "t3", "t2"]);
});
test("working agents show elapsed time where the core provides a start time", () => {
  const since = Date.now() - 49 * 60 * 60 * 1000;
  const { root } = sidebar([
    agent("t1", "s1", "tb1", "working", since),
    agent("t2", "s2", "tb2", "working", since),
    agent("t3", "s2", "tb3", "working", null),
  ]);
  assert.match(text(find(root, "agent-t1")), /2d/);
  assert.match(text(find(root, "agent-t2")), /2d/);
  assert.equal(text(find(root, "agent-t3")).trim(), "tb3");
});
test("the walk goes to the agent that has waited longest, and the header does not count the agents that need you", () => {
  const { view, root } = sidebar([agent("t1", "s1", "tb1", "working", 1), agent("t2", "s2", "tb2", "done", 50), agent("t4", "s3", "tb4", "done", 20)]);
  assert.equal(find(root, "agents-attend"), undefined);
  view.attend();
  assert.deepEqual(calls.findLast(([name]) => name === "run"), ["run", "pane.focus", { pane: "p-t4" }]);
});
const kin = (...kids) => ({ terminals: kids.map(([address, status]) => ({ address, parent: "t2", state: "live", status })) });
test("a kept helper that finished unseen makes its parent need you: since that helper finished, and the walk goes to it", () => {
  // Of its helpers that need you, the finished ones come first (a look ends that), the longest wait first.
  const { view } = sidebar([agent("t2", "s2", "tb2", "working", 2), agent("h1", "s2", "tb2", "blocked", 10), agent("h2", "s2", "tb2", "done", 30), agent("h3", "s2", "tb2", "done", 20)],
    kin(["h1", "blocked"], ["h2", "done"], ["h3", "done"]));
  // Not since the parent began its work: that would put it before agents that waited longer.
  assert.equal(view.ag.list.find(a => a.address === "t2").at, 20);
  view.attend();
  assert.deepEqual(calls.findLast(([name]) => name === "run"), ["run", "pane.focus", { terminal: "h3" }]);
});
function openSessionFromForm(terminal) {
  const [name, overlay] = calls.at(-1);
  assert.equal(name, "openOverlay");
  const content = overlay.layout?.children[0].content ?? overlay;
  assert.equal(content.mod, "my-agents");
  assert.equal(content.props.session, terminal);
  if (overlay.layout) assert.equal(overlay.layout.children[1].content.terminal, terminal);
  const previous = data;
  data = { ...data, props: content.props, panes: [{ terminal, tab: "tb2", title: "Review prompt" }] };
  const page = start(Agents).render();
  assert.equal(find(page, "reply-input"), undefined);
  find(page, "open-session").on.on_click();
  assert.deepEqual(calls.at(-1), ["run", "pane.focus", { terminal }]);
  data = previous;
}

test("a blocked helper in the same tab makes its finished parent need you", () => {
  for (const [status, needs] of [["blocked", true], ["done", false]]) {
    calls.length = 0;
    const { view, root } = sidebar([agent("t2", "s2", "tb2", "done", 2), agent("h1", "s2", "tb2", status, 30)], kin(["h1", status]));
    const row = find(root, "needs-t2");
    assert.equal(Boolean(row), needs, status);
    if (!needs) continue;
    assert.equal(text(row.kids[1]), "tb2 › h1");
    row.on.on_click({}, cx);
    openSessionFromForm("h1");
    view.attend();
    assert.deepEqual(calls.findLast(([name]) => name === "run"), ["run", "pane.focus", { terminal: "h1" }]);
  }
});
test("the walk goes to a finished helper in another pane while you look at its parent", () => {
  const { view } = sidebar([{ ...agent("t2", "s2", "tb2", "working", 2), focused: true }, agent("h1", "s2", "tb2", "done", 30)], kin(["h1", "done"]));
  view.attend();
  assert.deepEqual(calls.findLast(([name]) => name === "run"), ["run", "pane.focus", { terminal: "h1" }]);
});
test("on a helper that stays blocked, with nothing else in need, the walk says that no other agent needs you", () => {
  const { view } = sidebar([agent("t2", "s2", "tb2", "working", 2), { ...agent("h1", "s2", "tb3", "blocked", 30), focused: true }],
    { ...kin(["h1", "blocked"]), focused: { terminal: "h1" } });
  view.attend();
  assert.equal(calls.findLast(([name]) => name === "notify")?.[1].title, "No other agent needs you");
  assert.ok(!calls.some(([name]) => name === "run"));
});
test("the filter keeps an agent at work while its helper's pane is in front, a helper that is no agent too", () => {
  delete stored["hide.states"];
  const { root } = sidebar([agent("t2", "s2", "tb2", "working", 2)], {
    terminals: [{ address: "h1", parent: "t2", state: "live", status: "idle" }],
    focused: { terminal: "h1" },
  });
  assert.ok(find(root, "agent-t2"));
  assert.ok(find(root, "sub-h1"));
});
test("the filter leaves out an agent at work, and a space without an agent that shows", () => {
  delete stored["hide.states"];
  const list = [
    { ...agent("t1", "s1", "tb1", "working", 1), focused: true },
    agent("t2", "s2", "tb2", "working", 2), agent("t3", "s2", "tb3", "done", 3),
    agent("t4", "s3", "tb4", "working", 4),
  ];
  const { view, root } = sidebar(list, {
    terminals: list.map(({ address }) => ({ address, state: "live" })),
    panes: list.map(({ address, pane, tab }) => ({ terminal: address, pane, tab })),
  });
  // The agent you look at stays, whatever it does.
  assert.ok(find(root, "agent-t1"));
  // A space with an agent that needs you stays, without the rows of its other agents.
  assert.equal(find(root, "agent-t2"), undefined);
  assert.ok(find(root, "agent-t3"));
  assert.equal(find(root, "space-s3"), undefined);
  // agent.next and agent.prev go to the agents that show first.
  assert.deepEqual(calls.find(([name]) => name === "setAgentOrder")?.[1], ["t1", "t3"]);
  find(root, "show-working").on.on_click({}, cx);
  assert.ok(find(view.render(), "space-s3"));
});
test("a toggle per state shows and hides its agents, counts them, and is kept", () => {
  delete stored["hide.states"];
  const { view, root } = sidebar([agent("t2", "s2", "tb2", "working", 2), agent("t3", "s2", "tb3", "idle", 3)]);
  assert.equal(text(find(root, "show-working")).trim(), "1");
  assert.equal(find(root, "agent-t2"), undefined);
  find(root, "show-working").on.on_click({}, cx);
  find(view.render(), "show-idle").on.on_click({}, cx);
  const next = view.render();
  assert.ok(find(next, "agent-t2"));
  assert.equal(find(next, "agent-t3"), undefined);
  assert.equal(stored["hide.states"], "waiting,idle");
});
test("a right-click on a state toggle leaves only that state on; again brings back the filter from before, also after other right-clicks", () => {
  delete stored["hide.states"];
  const { view } = sidebar([agent("t2", "s2", "tb2", "working", 2)]);
  const right = (state) => find(view.render(), `show-${state}`).on.on_mouse_down({}, { ...cx, stop_propagation() {} });
  right("blocked");
  assert.equal(stored["hide.states"], "done,idle,working,waiting");
  right("done");
  right("idle");
  right("idle");
  assert.equal(stored["hide.states"], "working,waiting");
  // A change by hand is the new filter: that is what comes back.
  right("done");
  find(view.render(), "show-idle").on.on_click({}, cx);
  right("blocked");
  right("blocked");
  assert.equal(stored["hide.states"], "blocked,working,waiting");
});
test("after a right-click a bar names the one state and Back returns the filter; a click by hand drops the bar", () => {
  delete stored["hide.states"];
  const { view } = sidebar([agent("t2", "s2", "tb2", "working", 2)]);
  const right = (state) => find(view.render(), `show-${state}`).on.on_mouse_down({}, { ...cx, stop_propagation() {} });
  assert.equal(find(view.render(), "states-back"), undefined);
  right("blocked");
  assert.match(text(find(view.render(), "states-back")), /Only blocked/);
  find(view.render(), "states-back").on.on_click({}, cx);
  assert.equal(stored["hide.states"], "working,waiting");
  assert.equal(find(view.render(), "states-back"), undefined);
  right("blocked");
  find(view.render(), "show-done").on.on_click({}, cx);
  assert.equal(find(view.render(), "states-back"), undefined);
});

test("the reset button shows only while a state is off, and turns every state on", () => {
  const { view, root } = sidebar([agent("t2", "s2", "tb2", "working", 2)]);
  assert.equal(find(root, "states-reset"), undefined);
  find(root, "show-working").on.on_click({}, cx);
  find(view.render(), "states-reset").on.on_click({}, cx);
  assert.equal(stored["hide.states"], "");
  assert.ok(find(view.render(), "agent-t2"));
});
// The loops button went when the loops block came (2026-12-25).
test("the filter row has no loops button, and the loops-only choice that the old button saved filters nothing", () => {
  stored["agents.loops"] = "only";
  const { root } = sidebar([agent("t1", "s1", "tb1", "idle", 1), agent("t2", "s2", "tb2", "idle", 2)],
    { terminals: [{ address: "t2", labels: { "buvis.loop": "autoclaude" } }] });
  assert.equal(find(root, "agents-loops"), undefined);
  // The loop has its row, and the agent that is no loop keeps its own.
  assert.match(text(find(root, "agent-t2")), /↻ autoclaude/);
  assert.ok(find(root, "agent-t1"));
  // The toggles count all agents, and nothing is filtered: no reset.
  assert.equal(text(find(root, "show-idle")).trim(), "2");
  assert.equal(find(root, "states-reset"), undefined);
});
function focusSection(view, id) {
  const head = find(view.render(), id + "-fold");
  assert.equal(find(head, id + "-focus"), undefined);
  head.on.on_hover(true, cx);
  let stopped = false;
  find(view.render(), id + "-focus").on.on_click({}, { ...cx, stop_propagation() { stopped = true; } });
  assert.ok(stopped, "focusing must not fold the heading");
  return view.render();
}

test("Needs you focus shows all blocked agents and Decisions, then restores the saved fold", () => {
  stored["needs.folded"] = "1";
  data.shared["decisions.pending"] = 2;
  const blocked = Array.from({ length: 7 }, (_, i) => agent("b" + i, "s1", "tb1", "blocked", i + 1));
  const { view } = sidebar([...blocked, agent("t2", "s2", "tb2", "working", 9)], scheduled());
  const root = focusSection(view, "needs");
  assert.match(text(find(root, "focus-exit")), /Focusing Needs you/);
  assert.ok(find(root, "agent-decisions"));
  assert.ok(find(root, "needs-b6"));
  assert.doesNotMatch(text(root), /more/);
  assert.equal(find(root, "space-list"), undefined);
  assert.equal(find(root, "folder-automations"), undefined);
  assert.deepEqual(calls.findLast(([name]) => name === "setAgentOrder")[1], blocked.map(a => a.address));
  find(root, "focus-exit").on.on_click({}, cx);
  assert.ok(find(view.render(), "space-list"));
  assert.equal(find(view.render(), "needs-b6"), undefined);
  assert.equal(stored["needs.folded"], "1");
});

test("the remaining count in Needs you opens the full list and respects the selected agent", () => {
  const { root, view } = sidebar(Array.from({ length: 6 }, (_, i) => agent("b" + i, "s1", "tb1", "blocked", i + 1)));
  assert.equal(find(root, "needs-b5"), undefined);
  find(root, "needs-more").on.on_click({}, cx);
  find(view.render(), "needs-b5").on.on_click();
  const overlay = calls.at(-1)[1];
  openSessionFromForm("b5");
  data.props = overlay.props;
  const dialog = start(Agents);
  find(dialog.render(), "decision-prev").on.on_click({}, cx);
  assert.equal(dialog.decisions.selected.terminal, overlay.props.sessions[4]);
});

test("Automations focus hides the other two sections until Show all", () => {
  const { view } = sidebar([agent("t2", "s2", "tb2", "blocked", 1)], scheduled());
  view.running = [{ pid: 7, root: "/r/a", terminal: "t9" }];
  view.toggleFolderFocus(null, "automations");
  const root = view.render();
  assert.equal(find(root, "needs-you"), undefined);
  assert.equal(find(root, "loops-all"), undefined);
  find(root, "focus-exit").on.on_click({}, cx);
  assert.ok(find(view.render(), "needs-you"));
  assert.ok(find(view.render(), "loops-all"));
});

test("Loops filters working and waiting rows before counting, folding or focusing them", () => {
  stored["hide.states"] = "working,waiting";
  const { view } = sidebar([agent("t2", "s2", "tb2", "working", 1), agent("t3", "s2", "tb3", "blocked", 2)], {
    terminals: [
      { address: "t2", labels: { "buvis.loop": "autocodex" } },
      { address: "t3", labels: { "buvis.loop": "autoclaude", "buvis.waiting": "a release" } },
    ],
  });
  view.running = Array.from({ length: 8 }, (_, i) => ({ pid: i + 1, root: "/r/" + i, terminal: null }));
  assert.equal(find(view.render(), "loops-all"), undefined);
  find(view.render(), "show-waiting").on.on_click({}, cx);
  const root = view.render();
  assert.ok(find(root, "loops-t3"));
  assert.equal(style(find(root, "loops-fold")).tooltip[0], "Loops: 1 waiting. Click to fold them.");
  assert.equal(find(root, "loops-rest"), undefined);
  const focused = focusSection(view, "loops");
  assert.ok(find(focused, "loops-t3"));
  assert.equal(find(focused, "loops-t2"), undefined);
  find(focused, "focus-exit").on.on_click({}, cx);
  find(view.render(), "states-reset").on.on_click({}, cx);
  assert.equal(text(find(view.render(), "loops-rest")).trim(), "+2 more");
});

test("Loops focus shows every matching loop despite a search and restores the list when the last loop goes", () => {
  const { view } = sidebar([agent("t2", "s2", "tb2", "blocked", 1)]);
  view.running = Array.from({ length: 10 }, (_, i) => ({ pid: i + 1, root: "/r/" + i, terminal: "x" + i }));
  type(view, "no match");
  const root = focusSection(view, "loops");
  assert.match(text(find(root, "focus-exit")), /Focusing Loops/);
  assert.ok(find(root, "loops-bare-9"));
  assert.equal(find(root, "loops-rest"), undefined);
  assert.equal(find(root, "needs-you"), undefined);
  assert.equal(find(root, "space-list"), undefined);
  view.running = [];
  const back = view.render();
  assert.equal(find(back, "focus-exit"), undefined);
  assert.ok(find(back, "space-list"));
  assert.equal(view.typed, "no match");
});

test("Needs you focus includes agents normally shown in the flat list and ends when resolved", () => {
  data.shared["decisions.pending"] = 1;
  const { view } = sidebar([agent("t2", "s2", "tb2", "blocked", 1)]);
  view.toggleView();
  assert.ok(find(focusSection(view, "needs"), "needs-t2"));
  data.shared["decisions.pending"] = 0;
  assert.ok(find(view.render(), "needs-t2"));
  data.agents = [];
  assert.equal(find(view.render(), "focus-exit"), undefined);
  assert.ok(view.flat);
});

test("in a focused folder the toggles count only its agents, and a bar names it and shows all", () => {
  data.shared["space-folders"] = { "": { list: [{ id: "f1", name: "Helpers" }], of: { s2: "f1" } } };
  const { view } = sidebar([agent("t2", "s2", "tb2", "idle", 2), agent("t4", "s3", "tb4", "idle", 4)]);
  view.toggleFolderFocus(null, "f1");
  const root = view.render();
  assert.equal(text(find(root, "show-idle")).trim(), "1");
  assert.match(text(find(root, "focus-exit")), /Focusing Helpers/);
  find(root, "focus-exit").on.on_click({}, cx);
  assert.equal(text(find(view.render(), "show-idle")).trim(), "2");
});
test("Needs you shows the space in its color and the session in monospace, with both names on hover", () => {
  data.shared["space.colors"] = { s2: "#5b8def" };
  const tab = "prd-00004-certificates-and-renewal";
  const { root } = sidebar([{ ...agent("t2", "s2", "tb2", "blocked", 2), space_name: "beta", tab_name: tab }]);
  const row = find(root, "needs-t2");
  const [heading, session] = row.kids;
  const space = heading.kids[1];
  assert.equal(text(space), "beta");
  assert.ok(style(space).font_semibold);
  assert.deepEqual(style(space).text_color, ["#5b8def"]);
  assert.deepEqual(style(session).font_family, ["JetBrains Mono"]);
  assert.deepEqual(style(row).tooltip, [`Space: beta\nSession: ${tab}`]);
  assert.deepEqual(style(row).accessibility_label, style(row).tooltip);
});
test("a live Warrant wait stays actionable across work reports, with a host command fallback", async () => {
  const now = Date.now(), id = "a".repeat(32), other = "b".repeat(32);
  const labels = { "buvis.waiting": "old note", [`buvis.warrant.${id}`]: `review:${now - 60000}:${now}`,
    [`buvis.warrant.${other}`]: `reject:${now}:${now}` };
  const { root, view } = sidebar([agent("t2", "s2", "tb2", "working", 1)], {
    terminals: [{ address: "t2", state: "live", labels }], hc: async () => ({}),
  });
  assert.equal(find(root, "needs-you"), undefined);
  assert.match(text(find(root, "warrants")), /Review.*Show 1 more/);
  assert.doesNotMatch(text(find(root, "warrants")), /aaaaaaaa|bbbbbbbb/);
  assert.equal(find(root, `warrant-t2-${other}`), undefined);
  find(root, "warrants-more").on.on_click({}, cx);
  const expanded = view.render();
  assert.match(text(find(expanded, "warrants")), /1m/);
  assert.match(text(find(root, "warrants-status")), /2/);
  const review = find(expanded, `warrant-t2-${id}`), reject = find(expanded, `warrant-t2-${other}`);
  assert.equal(find(find(expanded, "warrants"), `warrant-t2-${id}`), review);
  assert.doesNotMatch(text(find(expanded, "warrants")), /Copy|sandbox|PIN/);
  assert.match(text(find(expanded, "warrants")), /aaaaaaaa/);
  assert.match(text(reject), /Reject/);
  assert.equal(style(reject).role[0], "button");
  assert.match(style(reject).tooltip[0], new RegExp(other));
  calls.length = 0;
  reject.on.on_click({}, cx);
  const overlay = calls.find(([name]) => name === "openOverlay")[1];
  assert.equal(overlay.kind, "dialog");
  assert.equal(overlay.props.warrant.id, other);
  data.props = overlay.props;
  data.exec = async (_, args) => {
    assert.deepEqual(args.slice(1), ["--review", other]);
    return { code: 0, stdout: JSON.stringify({ [other]: { reason: "Publish", effects: ["Check branch"], scope: "Command only",
      exe: "/bin/bash", program: "bash", cwd: "/notes" } }) };
  };
  const tasks = [];
  const dialog = start(Folders, { ...cx, spawn: task => tasks.push(task(cx)) });
  assert.equal(find(dialog.render(), "review-copy"), undefined);
  await Promise.all(tasks);
  const body = dialog.render(), copy = find(body, "review-copy");
  const close = find(body.kids[0], "review-close");
  assert.deepEqual(style(close).accessibility_label, ["Close"]);
  assert.equal(find(body.kids.at(-1), "review-close"), undefined);
  assert.match(text(body), /Reject this obsolete request.*What the agent said.*Publish.*Keyword check.*Check branch.*Request.*Folder/);
  assert.match(style(copy).accessibility_label[0], /Copy to reject.*empty PIN/);
  assert.equal(find(body, "review-session").kids.length > 0, true, "the header links to the session");
  assert.equal(walk(body).filter(n => /^(Open session|Copy command)$/.test(text(n).trim())).length, 0, "no footer buttons beside the answer");
  let copied;
  calls.length = 0;
  copy.on.on_click({}, { write_to_clipboard(s) { copied = s; } });
  assert.equal(copied, `~/bin/warrant approve ${other}`);
  assert.ok(calls.every(([name]) => ["notify", "closeOverlay"].includes(name)));
  delete labels[`buvis.warrant.${other}`];
  copy.on.on_click({}, { ...cx, write_to_clipboard: assert.fail });
  assert.equal(find(dialog.render(), "review-copy"), undefined);
  data.props = {};
  view.flat = true;
  assert.ok(find(view.render(), `warrant-t2-${id}`));
  delete labels[`buvis.warrant.${id}`];
  assert.equal(find(view.render(), "needs-t2"), undefined);
});
test("Warrants show the session instead of wrapping the reason in the sidebar", async () => {
  const now = Date.now(), id = "c".repeat(32);
  const { view, root } = sidebar([agent("t2", "s2", "tb2", "working", 1), agent("t3", "s2", "tb3", "blocked", 2)], {
    terminals: [{ address: "t2", state: "live", labels: { [`buvis.warrant.${id}`]: `review:${now}:${now}` } }],
    exec: async (_, args) => {
      assert.deepEqual(args.slice(1), [id]);
      return { code: 0, stdout: JSON.stringify({ [id]: { reason: "Push notes", program: "bash push.sh", cwd: "/notes" } }) };
    },
  });
  assert.equal(text(find(root, "needs-status")).trim(), "! 1");
  assert.ok(find(root, "needs-t3"));
  assert.equal(find(root, "needs-t2"), undefined);
  const tasks = [];
  view.render({ ...cx, spawn: task => tasks.push(task(cx)) });
  await Promise.all(tasks);
  const compact = text(find(view.render(), "warrants"));
  assert.match(compact, /Review.*tb2/);
  assert.doesNotMatch(compact, /Push notes/);
  assert.doesNotMatch(compact, /bash push.sh/);
  find(root, "warrants-fold").on.on_click({}, cx);
  assert.equal(find(view.render(), `warrant-t2-${id}`), undefined);
  assert.ok(find(view.render(), "needs-t3"));
  view.focusSection("Warrants", cx);
  const full = view.render();
  const row = find(full, `warrant-t2-${id}`);
  assert.match(text(row), /tb2/);
  assert.doesNotMatch(text(row), /Push notes/);
  assert.match(style(row).tooltip[0], /Push notes.*bash push.sh/s);
  assert.equal(find(full, "needs-you"), undefined);
});
test("a warrant shows only after its intent check, and its dialog leads with that verdict", async () => {
  const now = Date.now(), id = "f".repeat(32), key = `buvis.warrant.${id}`, labels = { [key]: `check:${now}:${now}` };
  const runs = [];
  const { view, root } = sidebar([agent("t2", "s2", "tb2", "working", 1)], {
    terminals: [{ address: "t2", state: "live", labels }], home: "/Users/x",
    exec: async (command, args) => {
      runs.push([command, ...args]);
      return command === "/usr/bin/sandbox-exec"
        ? { code: 0, stdout: JSON.stringify({ verdict: "mismatch", effects: ["Pushes to master."],
          concerns: ["The purpose names another branch."], risk: "medium", risks: [], model: "Qwen3.5-9B" }) }
        : { code: 0, stdout: JSON.stringify({ [id]: { reason: "Push feature", effects: ["A push may publish commits."],
          scope: "Command only", exe: "git", program: "git …", cwd: "/r" } }) };
    },
  });
  assert.equal(find(root, "warrants"), undefined, "no row while the check runs");
  const tasks = [];
  view.render({ ...cx, spawn: task => tasks.push(task(cx)) });
  await Promise.all(tasks);
  const checks = runs.filter(a => a[0] === "/usr/bin/sandbox-exec");
  assert.equal(checks.length, 1);
  assert.deepEqual(checks[0].slice(1, 3), ["-f", "/Users/x/.config/seatbelt/ai-agents.sb"]);
  assert.ok(checks[0].at(-3).endsWith("/mods/my-space-folders/intent-check.mjs"));
  assert.deepEqual(checks[0].slice(-2), [id, "--mark"]);
  labels[key] = `review:${now}:${Date.now()}`;
  calls.length = 0;
  find(view.render(), `warrant-t2-${id}`).on.on_click({}, cx);
  const overlay = calls.find(([name]) => name === "openOverlay")[1];
  assert.equal(overlay.props.warrant.intent.verdict, "mismatch");
  data.props = overlay.props;
  runs.length = 0;
  const jobs = [];
  const dialog = start(Folders, { ...cx, spawn: task => jobs.push(task(cx)) });
  await Promise.all(jobs);
  const body = dialog.render();
  const card = find(body, "warrant-verdict");
  assert.match(text(card), /Check closely before you approve.*Purpose.*Goes beyond what the agent said.*Risk.*Medium.*another branch.*Qwen3\.5-9B on this computer · advice only/s);
  assert.match(text(body), /Check closely.*Push feature.*What the command does.*Pushes to master/s);
  assert.doesNotMatch(text(body), /Local keyword check|Other possible effects/);
  for (const id of ["said-text", "does-text-0", "concern-text-0", "fact-host"]) assert.deepEqual(style(find(body, id)).selectable, [true], id);
  const title = walk(card).find(n => text(n) === "Check closely before you approve");
  assert.deepEqual(style(title).text_color, [data.theme.blocked]);
  assert.ok(style(title).font_semibold && style(title).text_size[0] > 15, "the verdict outweighs the section names");
  assert.deepEqual(style(walk(find(card, "verdict-risk")).find(n => /^Medium/.test(text(n)))).text_color, [data.theme.ansi3]);
  // A rogue agent that says what it does: the purpose matches, the risk keeps the card red.
  data.props = { warrant: { ...overlay.props.warrant, intent: { verdict: "match", effects: [], concerns: [], risk: "high",
    risks: ["Deletes the home folder or the whole disk"], model: "m", local: true } } };
  const rogueView = start(Folders, { ...cx, spawn: task => jobs.push(task(cx)) });
  await Promise.all(jobs);
  const rogue = find(rogueView.render(), "warrant-verdict");
  assert.match(text(rogue), /Check closely before you approve.*Matches what the agent said.*High.*Deletes the home folder/s);
  assert.deepEqual(style(walk(rogue).find(n => text(n) === "Check closely before you approve")).text_color, [data.theme.blocked]);
  data.props = { warrant: { ...overlay.props.warrant, intent: { verdict: "match", effects: [], concerns: [], model: "m", local: true } } };
  const unrated = start(Folders, { ...cx, spawn: task => jobs.push(task(cx)) });
  await Promise.all(jobs);
  assert.match(text(find(unrated.render(), "warrant-verdict")), /Approve with care.*Matches what the agent said.*Not rated/s);
  assert.equal(runs.filter(a => a[0] === "/usr/bin/sandbox-exec").length, 0, "the dialog reuses the sidebar's check");
  data.props = {};
});
test("a warrant row from an older broker gets its intent check before the dialog opens", async () => {
  const now = Date.now(), id = "9".repeat(32), runs = [];
  const { view } = sidebar([agent("t2", "s2", "tb2", "working", 1)], {
    terminals: [{ address: "t2", state: "live", labels: { [`buvis.warrant.${id}`]: `review:${now}:${now}` } }], home: "/Users/x",
    exec: async (command, args) => {
      runs.push(command);
      return { code: 0, stdout: command === "/usr/bin/sandbox-exec" ? JSON.stringify({ verdict: "match", effects: [], concerns: [], model: "m" }) : "{}" };
    },
  });
  const tasks = [];
  view.render({ ...cx, spawn: task => tasks.push(task(cx)) });
  await Promise.all(tasks);
  assert.equal(runs.filter(c => c === "/usr/bin/sandbox-exec").length, 1);
  calls.length = 0;
  find(view.render(), `warrant-t2-${id}`).on.on_click({}, cx);
  assert.equal(calls.find(([name]) => name === "openOverlay")[1].props.warrant.intent.verdict, "match");
});
test("rejection verifies the broker ID even when a long review scrolls its heading away", async () => {
  const id = "e".repeat(32), now = Date.now(), jobs = [], keys = [];
  const context = { ...cx, spawn: fn => jobs.push(fn(cx)) };
  data.terminals = [{ address: "t2", state: "live", labels: { ["buvis.warrant." + id]: `reject:${now}:${now}` } }];
  data.props = { warrant: { source: "t2", id }, overlay: "review" };
  data.home = "/home";
  data.exec = async () => ({ code: 0, stdout: "{}" });
  let actual = "a".repeat(32);
  data.hc = async ([cmd, terminal, key]) => {
    if (cmd === "get") return { code: 0, stdout: JSON.stringify({ address: "t42", state: "live",
      status: { app: "warrant", state: "blocked" }, argv: ["/usr/bin/env", "WARRANT_DIALOG=1",
        "/opt/homebrew/opt/python3/bin/python3", "-I", "/home/bin/warrant", "approve", actual] }) };
    if (cmd === "read") return { code: 0, stdout: "Type the warrant PIN to EXECUTE (empty rejects, Ctrl-C leaves pending): " };
    if (cmd === "keys" && key === "enter") keys.push(terminal);
    return { code: 0, stdout: '{"address":"t42"}' };
  };
  const dialog = start(Folders, context);
  await Promise.all(jobs);
  find(dialog.render(), "review-approve").on.on_click({}, context);
  await Promise.all(jobs);
  assert.deepEqual(keys, []);
  actual = id;
  find(dialog.render(), "review-approve").on.on_click({}, context);
  await Promise.all(jobs);
  assert.deepEqual(keys, ["t42"]);
  assert.ok(!data.shared["warrant.peek"]);
});
test("a failed broker leaves the review open with a retry and a host command", async () => {
  const id = "e".repeat(32), now = Date.now(), jobs = [];
  const context = { ...cx, spawn: fn => jobs.push(fn(cx)) };
  data.terminals = [{ address: "t2", state: "live", labels: { ["buvis.warrant." + id]: `review:${now}:${now}` } }];
  data.props = { warrant: { source: "t2", id }, overlay: "review" };
  data.exec = async () => ({ code: 0, stdout: "{}" });
  data.hc = async ([cmd]) => cmd === "run" ? { code: 0, stdout: '{"address":"t42"}' }
    : { code: 1, stderr: "terminal exited" };
  const dialog = start(Folders, context);
  await Promise.all(jobs);
  find(dialog.render(), "review-approve").on.on_click({}, context);
  await Promise.all(jobs);
  assert.ok(!calls.some(([name]) => name === "closeOverlay"));
  assert.ok(find(dialog.render(), "review-approve"));
  assert.ok(find(dialog.render(), "review-copy"));
  assert.match(text(dialog.render()), /Cannot open the PIN prompt/);
  assert.ok(!data.shared["warrant.peek"]);
});
test("the sidebar keeps the PIN handoff while the terminal list catches up and reports failed focus", async () => {
  const { watchBrokers } = await import("../mods/my-space-folders/warrant-review.js");
  const id = "e".repeat(32), view = {}, jobs = [];
  const context = { ...cx, spawn: fn => jobs.push(fn(cx)) };
  data.hc = async args => { calls.push(["hc", ...args]); return { code: 0 }; };
  data.shared["warrant.peek"] = { terminal: "t42", id, at: 0 };
  data.terminals = [];
  watchBrokers(view, context, 100);
  data.terminals = [{ address: "t42", state: "live", status: "blocked", report: { app: "warrant" },
    argv: ["/usr/bin/env", "WARRANT_DIALOG=1", "/py", "-I", "/home/bin/warrant", "approve", id] }];
  for (const at of [200, 1250, 2300, 3350, 4400]) watchBrokers(view, context, at);
  await Promise.all(jobs);
  assert.equal(calls.filter(([name, cmd]) => name === "run" && cmd === "terminal.peek").length, 3);
  assert.equal(calls.filter(([name, n]) => name === "notify" && n.level === "error").length, 1);
  assert.deepEqual(calls.filter(([name]) => name === "hc"), [["hc", "keys", "t42", "ctrl+c"]]);
});
test("only a click for a live local warrant opens its broker in a peek that takes the keyboard", async () => {
  const id = "e".repeat(32), now = Date.now(), key = "buvis.warrant." + id;
  const labels = { [key]: `review:${now}:${now}` };
  const jobs = [], starts = [], context = { ...cx, spawn: fn => jobs.push(fn(cx)) };
  data.terminals = [{ address: "t2", state: "live", labels }];
  data.props = { warrant: { source: "t2", id, pane: "p2", session: "test" }, overlay: "review" };
  data.home = "/home";
  data.exec = async () => ({ code: 0, stdout: "{}" });
  data.hc = async args => {
    if (args[0] === "wait") return { code: 0, stdout: "" };
    if (args[0] === "get") return { code: 0, stdout: JSON.stringify({ address: "t42", state: "live",
      status: { app: "warrant", state: "blocked" }, argv: ["launcher", "run", "--", ...starts[0].slice(starts[0].indexOf("--") + 1)] }) };
    starts.push(args);
    return { code: 0, stdout: JSON.stringify({ address: "t42" }) };
  };
  const dialog = start(Folders, context);
  await Promise.all(jobs);
  assert.deepEqual(starts, []);
  const button = find(dialog.render(), "review-approve");
  assert.ok(button);
  delete labels[key];
  button.on.on_click({}, context);
  assert.deepEqual(starts, []);
  labels[key] = `review:${now}:${now}`;
  button.on.on_click({}, context);
  button.on.on_click({}, context);
  await Promise.all(jobs);
  assert.equal(starts.length, 1);
  assert.deepEqual(starts[0].slice(starts[0].indexOf("--") + 1),
    ["/usr/bin/env", "WARRANT_DIALOG=1", "/opt/homebrew/opt/python3/bin/python3", "-I", "/home/bin/warrant", "approve", id]);
  // The sidebar opens the peek once this dialog has gone: a peek opened under a dialog closes with it.
  assert.equal(data.shared["warrant.peek"].terminal, "t42");
  assert.ok(!calls.some(([name, command]) => name === "openOverlay" || (name === "run" && command === "terminal.peek")));
  assert.ok(calls.some(([name, id]) => name === "closeOverlay" && id === "review"));
  // Again, while that prompt still waits: show it, and start no second broker (it would refuse).
  data.terminals.push({ address: "t42", state: "live", status: "blocked", report: { app: "warrant" },
    argv: ["/usr/bin/env", "WARRANT_DIALOG=1", "/py", "-I", "/home/bin/warrant", "approve", id] });
  data.shared["warrant.peek"] = null;
  const again = start(Folders, context);
  await Promise.all(jobs);
  find(again.render(), "review-approve").on.on_click({}, context);
  await Promise.all(jobs);
  assert.equal(starts.length, 1);
  assert.equal(data.shared["warrant.peek"].terminal, "t42");
  data.props.warrant = { source: "remote/t2", id };
  data.terminals = [{ address: "remote/t2", state: "live", labels }];
  assert.equal(find(start(Folders, context).render(), "review-approve"), undefined);
});
test("the sidebar closes the PIN peek when the command starts, and leaves an abandoned prompt pending", async () => {
  const { watchBrokers } = await import("../mods/my-space-folders/warrant-review.js");
  const broker = (address, status, app = "warrant") => ({ address, state: "live", status, report: { app },
    argv: ["/usr/bin/env", "WARRANT_DIALOG=1", "/py", "-I", "/h/bin/warrant", "approve", "a".repeat(32)] });
  const view = {}, jobs = [], ctx = { ...cx, spawn: fn => jobs.push(fn(cx)) };
  data.hc = async args => { calls.push(["hc", ...args]); return { code: 0 }; };
  data.terminals = [broker("t42", "blocked"), { address: "t7", state: "live", status: "blocked", report: { app: "warrant" }, argv: ["bash"] }];
  const act = () => calls.filter(([name, command]) => name === "hc" || (name === "run" && command === "overlay.close"));
  const peeks = () => calls.filter(([name, command]) => name === "run" && command === "terminal.peek");
  data.focused = { terminal: "t7" };
  data.shared["warrant.peek"] = { terminal: "t42", at: 0 };
  calls.length = 0;
  const asked = {};
  watchBrokers(asked, ctx, 100);
  watchBrokers(asked, ctx, 600);
  assert.deepEqual(peeks(), [["run", "terminal.peek", { terminal: "t42" }]]);
  assert.equal(data.shared["warrant.peek"], null);
  watchBrokers(asked, ctx, 1200);
  data.focused = { terminal: "t42" };
  watchBrokers(asked, ctx, 2400);
  watchBrokers(asked, ctx, 3600);
  assert.equal(peeks().length, 2, "a peek that did not take the keyboard is opened again, and not once it has");
  calls.length = 0;
  data.focused = { terminal: "t7" };
  watchBrokers(view, ctx, 0);
  watchBrokers(view, ctx, 5000);
  assert.deepEqual(act(), [], "a prompt that never had the keyboard is left alone, and so is any other terminal");
  data.focused = { terminal: "t42" };
  watchBrokers(view, ctx, 6000);
  data.terminals[0] = broker("t42", "working");
  watchBrokers(view, ctx, 6100);
  watchBrokers(view, ctx, 6200);
  assert.deepEqual(act(), [["run", "overlay.close"]]);
  assert.ok(calls.some(([name, n]) => name === "notify" && n.title === "PIN accepted"));
  const left = {};
  data.terminals = [broker("t43", "blocked")];
  data.focused = { terminal: "t43" };
  calls.length = 0;
  watchBrokers(left, ctx, 0);
  data.focused = { terminal: "t7" };
  watchBrokers(left, ctx, 1000);
  assert.deepEqual(act(), [], "a short look elsewhere keeps the prompt");
  watchBrokers(left, ctx, 2000);
  watchBrokers(left, ctx, 9000);
  await Promise.all(jobs);
  assert.deepEqual(act(), [["hc", "keys", "t43", "ctrl+c"]], "an abandoned prompt gets Ctrl-C once, so the request stays pending");
  delete data.focused;
  delete data.hc;
});
test("a missing local request offers neither a PIN nor a stale copy command", async () => {
  const id = "e".repeat(32), now = Date.now(), jobs = [];
  data.terminals = [{ address: "t2", state: "live", labels: { ["buvis.warrant." + id]: `review:${now}:${now}` } }];
  data.props = { warrant: { source: "t2", id }, overlay: "review" };
  data.exec = async () => ({ code: 0, stdout: JSON.stringify({ [id]: null }) });
  const dialog = start(Folders, { ...cx, spawn: task => jobs.push(task(cx)) });
  await Promise.all(jobs);
  const body = dialog.render();
  assert.match(text(body), /no longer active/);
  assert.equal(find(body, "review-copy"), undefined);
  assert.equal(find(body, "review-approve"), undefined);
});
test("stale, malformed and exited Warrant waits never offer a command, including for ordinary blocks", () => {
  const now = Date.now(), old = now - 60000, id = "b".repeat(32);
  const labels = { [`buvis.warrant.${id}`]: `review:${old}:${old}`,
    [`buvis.warrant.${id}; echo oops`]: `review:${now}:${now}` };
  const { root } = sidebar([agent("t2", "s2", "tb2", "blocked", 1), agent("t3", "s2", "tb3", "working", 2)], {
    terminals: [{ address: "t2", state: "live", labels },
      { address: "t3", state: "exited", labels: { [`buvis.warrant.${id}`]: `review:${now}:${now}` } }],
  });
  assert.ok(find(root, "needs-t2"));
  assert.doesNotMatch(text(find(root, "needs-you")), /warrant/i);
  assert.equal(find(root, "needs-t3"), undefined);
});
test("a quiet sidebar drops an interrupted helper's Warrant command without another status report", t => {
  const now = Date.now(), id = "c".repeat(32);
  const clock = t.mock.method(Date, "now", () => now);
  const { view } = sidebar([agent("t2", "s2", "tb2", "working", 1)], {
    terminals: [{ address: "helper", parent: "t2", state: "live", labels: { [`buvis.warrant.${id}`]: `review:${now}:${now}` } }],
  });
  let wake, redraw;
  const root = view.render({ timer: { after(ms, fn) { assert.equal(ms, 35000); wake = fn; } } });
  const action = find(root, `warrant-t2-${id}`);
  assert.ok(action);
  assert.match(style(action).tooltip[0], /cccccccc/);
  clock.mock.mockImplementation(() => now + 35000);
  wake({ notify() { redraw = view.render(); } });
  assert.equal(find(redraw, "warrants"), undefined);
  assert.equal(find(redraw, "needs-t2"), undefined);
  action.on.on_click({}, { stop_propagation() {}, notify() {}, write_to_clipboard: assert.fail });
});
test("a Warrant wait takes precedence over a spinner on both its pane and its tab", () => {
  const now = Date.now(), key = "buvis.warrant." + "a".repeat(32);
  data.spaces = [{ active: true, tabs: [{ id: "tb1", active: true, status: "working" }] }];
  data.panes = [{ tab: "tb1", pane: "p1", terminal: "t1", status: "working" }];
  data.props = { pane: "p1" };
  data.terminals = [{ address: "t1", state: "live", labels: { [key]: `review:${now}:${now}` } }];
  assert.match(text(start(Pane).render()), /Review warrant/);
  assert.ok(walk(find(start(Tabs).render(), "tab-tb1")).some(n => style(n).bg?.[0] === "red"));
});
test("resuming work keeps the warrant actionable and restores the working mark across heartbeats", () => {
  const now = Date.now(), at = now - 60000, resumed = now - 20000, id = "a".repeat(32);
  const key = "buvis.warrant." + id, session = "aa101010-1010-1010-1010-101010101010";
  const spins = root => walk(root).some(n => style(n).spin);
  for (const status of ["working", "blocked"]) {
    // Codex can accept another prompt in the same turn without sending working again.
    const since = status === "blocked" ? at + 1000 : resumed;
    const labels = { [key]: `review:${at}:${now - 10000}`, "revive.session": session,
      ...(status === "blocked" && { "buvis.warrant-prompt": `${session}:${resumed}` }) };
    const terminal = { address: "t2", state: "live", labels, status, status_ms: null,
      report: { app: status === "blocked" ? "codex" : "kiro-cli", state: status } };
    const { view } = sidebar([agent("t2", "s2", "tb2", status, since)], { terminals: [terminal] });
    labels[key] = `review:${at}:${now}`;
    const tree = view.render();
    assert.ok(spins(find(tree, "agent-t2")), status);
    assert.equal(view.ag.listed.get("t2"), "working");
    assert.equal(view.ag.list[0].at, resumed);
    assert.equal(find(tree, "needs-t2"), undefined);
    assert.doesNotMatch(text(start(Status).render()), /needs you/);
    find(tree, `warrant-t2-${id}`).on.on_click({}, cx);
    assert.equal(calls.findLast(([name]) => name === "openOverlay")[1].props.warrant.id, id);
    data.props = { pane: "p2" };
    data.panes = [{ tab: "tb2", pane: "p2", terminal: "t2", status }];
    data.spaces = [{ active: true, tabs: [{ id: "tb2", active: true, status }] }];
    assert.ok(spins(start(Pane).render()));
    assert.ok(spins(find(start(Tabs).render(), "tab-tb2")));
    data.panes.push({ tab: "tb2", pane: "p3", terminal: "t3", status: "blocked" });
    data.spaces[0].tabs[0].status = "blocked";
    assert.ok(walk(find(start(Tabs).render(), "tab-tb2")).some(n => style(n).bg?.[0] === "red"));
  }
});
test("accepted requests leave the sidebar and the needs count when execution starts on either device", () => {
  const now = Date.now(), id = "a".repeat(32), key = "buvis.warrant." + id;
  const k = { address: "t2", state: "live", status: "blocked", report: { app: "codex" },
    labels: { [key]: `review:${now - 10000}:${now}` } };
  const broker = { address: "t42", state: "live", status: "working", report: { app: "warrant" },
    argv: ["/usr/bin/env", "WARRANT_DIALOG=1", "/py", "-I", "/home/bin/warrant", "approve", id] };
  const agent2 = agent("t2", "s2", "tb2", "blocked", now - 9000);
  for (const terminals of [[k, broker], [{ ...k, labels: { [key]: `running:${now - 500}:${now}` } }]]) {
    const { view, root } = sidebar([agent2], { terminals });
    assert.equal(find(root, "warrants"), undefined);
    assert.equal(view.ag.list[0].status, "working");
    assert.doesNotMatch(text(start(Status).render()), /needs you/);
    data.props = { pane: "p2" };
    data.panes = [{ tab: "tb2", pane: "p2", terminal: "t2", status: "blocked" }];
    data.spaces = [{ active: true, tabs: [{ id: "tb2", active: true, status: "blocked" }] }];
    for (const surface of [start(Pane).render(), find(start(Tabs).render(), "tab-tb2")])
      assert.ok(walk(surface).some(n => style(n).spin));
    data.terminals = [{ ...terminals[0], report: { app: "codex", kind: "permission" } }, ...terminals.slice(1)];
    assert.ok(find(view.render(), "needs-t2"));
  }
  for (const other of [{ status: "blocked" }, { report: { app: "shell" } }, { address: "remote/t42" }]) {
    const { view, root } = sidebar([agent2], { terminals: [k, { ...broker, ...other }] });
    assert.ok(find(root, "warrants"));
    assert.equal(view.ag.list[0].status, "blocked");
  }
});
test("a background shell, an old report or a new block cannot dismiss a warrant wait", () => {
  const now = Date.now(), at = now - 10000, id = "a".repeat(32), key = "buvis.warrant." + id;
  const labels = { [key]: `review:${at}:${now}` };
  const base = { address: "t2", state: "live", status: "working", status_ms: now - 1000, labels };
  const session = "aa101010-1010-1010-1010-101010101010";
  const prompt = { ...labels, "revive.session": session, "buvis.warrant-prompt": `${session}:${now - 500}` };
  for (const extra of [
    { status_ms: at }, { status_ms: null }, { status_ms: now + 60000 },
    { report: { app: "claude-code", msg: "1 shell still running" } },
    { status: "idle", labels: prompt }, { status: "done", labels: prompt },
    { status: "blocked", labels: prompt, report: { app: "codex", kind: "permission" } },
    { status: "blocked", labels: prompt, report: { app: "codex", msg: "Answer in the terminal" } },
    { status: "blocked", labels: prompt, report: { app: "codex" }, status_ms: now },
    { status: "blocked", labels: { ...prompt, "revive.session": "two" }, report: { app: "codex" } },
    { labels: { ...labels, ["buvis.warrant." + "b".repeat(32)]: `reject:${now}:${now}` } },
  ]) {
    const k = { ...base, ...extra };
    const { view, root } = sidebar([agent("t2", "s2", "tb2", k.status, k.status_ms)], { terminals: [k] });
    assert.equal(view.ag.list[0].status, "blocked", JSON.stringify(extra));
    assert.ok(find(root, "warrants"));
    if (k.report?.kind) {
      assert.ok(find(root, "needs-t2"), "an independent permission prompt still needs an answer");
      data.props = { pane: "p2" };
      data.panes = [{ pane: "p2", terminal: "t2", status: k.status }];
      assert.match(text(start(Pane).render()), /Needs you/);
    }
  }
});
test("a reopened wait restores the block and the previous prompt cannot mask it", t => {
  const now = Date.now(), key = "buvis.warrant." + "a".repeat(32);
  const session = "aa101010-1010-1010-1010-101010101010";
  const clock = t.mock.method(Date, "now", () => now);
  const k = { address: "t2", state: "live", status: "blocked", report: { app: "codex" },
    labels: { [key]: `review:${now - 30000}:${now}`, "revive.session": session,
      "buvis.warrant-prompt": `${session}:${now - 1000}` } };
  const { view } = sidebar([agent("t2", "s2", "tb2", "blocked", now - 10000)], { terminals: [k] });
  assert.equal(view.ag.list[0].status, "working");
  data.terminals = [{ ...k, labels: { ...k.labels, [key]: `reject:${now}:${now}` } }];
  assert.ok(find(view.render(), "warrants"));
  assert.equal(view.ag.list[0].warrants[0].action, "Reject warrant (empty PIN)");
  assert.equal(view.ag.list[0].status, "blocked");
  assert.match(text(start(Status).render()), /1 needs you/);
  clock.mock.mockImplementation(() => now + 35000);
  const root = view.render();
  assert.equal(find(root, "warrants"), undefined);
  assert.ok(find(root, "needs-t2"), "an expired wait cannot override the agent");
});
test("a resumed helper releases its runner and returns to blocked while the same warrant waits", () => {
  const now = Date.now(), id = "a".repeat(32), key = "buvis.warrant." + id;
  const runner = { ...agent("t2", "s2", "tb2", "working", 1), app: "plan-runner" };
  const step = agent("t3", "s2", "tb3", "working", now - 1000);
  const k = { address: "t3", state: "live", parent: "t2", status: step.status, status_ms: step.since,
    labels: { [key]: `review:${now - 60000}:${now}` } };
  const { view } = sidebar([runner, step], { terminals: [k] });
  assert.equal(view.ag.list[0].rests, null);
  for (const status of ["idle", "done", "blocked"]) {
    data.terminals = [{ ...k, status, status_ms: now }];
    data.agents = [runner, { ...step, status, since: now }];
    assert.ok(find(view.render(), `warrant-t3-${id}`));
    assert.match(view.ag.list[0].rests, /blocked/);
    assert.equal(view.ag.list[1].status, "blocked");
  }
});
test("Needs you shows the longest wait first, and follows the age button once it is clicked", () => {
  // The list was put to youngest first before "Needs you" had an order: that is no choice for it.
  const blocked = [agent("t2", "s2", "tb2", "blocked", 2), agent("t4", "s3", "tb4", "blocked", 1), agent("t3", "s2", "tb3", "blocked", 3)];
  const order = (root) => walk(root).map((node) => /^needs-(t\d)$/.exec(style(node).id?.[0] ?? "")?.[1]).filter(Boolean);
  stored["agents.age"] = "youngest";
  const { view, root } = sidebar(blocked);
  assert.deepEqual(order(root), ["t4"]);
  const click = () => { find(view.render(), "agents-age").on.on_click({}, { notify() {} }); return order(view.render()); };
  assert.deepEqual(click(), ["t4"]);
  assert.deepEqual(click(), ["t3"]);
  assert.deepEqual(order(focusSection(view, "needs")), ["t3", "t2", "t4"]);
  assert.deepEqual(order(sidebar(blocked).root), ["t3"], "the choice is kept");
});
test("a blocked step in its own tab asks once and its runner shows the hourglass", () => {
  const { root, view } = sidebar([{ ...agent("t2", "s2", "tb2", "working", 2), app: "plan-runner" }, agent("t3", "s2", "tb3", "blocked", 3)],
    { terminals: [{ address: "t2", state: "live" }, { address: "t3", state: "live", parent: "t2" }] });
  assert.equal(find(root, "needs-t2"), undefined);
  assert.ok(find(root, "on-session-t2"));
  const row = find(root, "needs-t3");
  assert.equal(text(row.kids[1]), "tb3");
  row.on.on_click({}, cx);
  openSessionFromForm("t3");
  view.attend();
  assert.deepEqual(calls.at(-1), ["run", "pane.focus", { pane: "p-t3" }]);
});
test("a_finished_session_of_a_working_runner_does_not_need_you", () => {
  const session = { address: "t3", state: "live", parent: "t2" };
  for (const [status, needs] of [["working", false], ["blocked", true]]) {
    const { root, view } = sidebar([{ ...agent("t2", "s2", "tb2", status, 2), app: "plan-runner" }, agent("t3", "s2", "tb3", "done", 3)],
      { terminals: [{ address: "t2", state: "live" }, session] });
    assert.equal(Boolean(find(root, "needs-t2")), needs, status);
    assert.equal(view.ag.list.find(a => a.address === "t3").status, needs ? "done" : "idle");
  }
});
// The second title is that of a run that started before the words changed (2026-12-27).
for (const title of ["Plan runner: The session of step 4 (t3) waits for your answer in its tab: Paste there what Decisions sh...",
  "Plan runner: Step 4 needs your answer in the tab of its session (t3): Paste there what Decisions shows"])
test(`Needs you and Alt-Shift-Down target the step that needs an answer after its turn ends (${title.slice(13, 32)})`, () => {
  const runner = { ...agent("t2", "s2", "tb2", "blocked", 2), app: "plan-runner", tab_name: "plan-runner", title };
  const step = { ...agent("t3", "s2", "tb3", "done", 1), tab_name: "step-4" };
  const { root, view } = sidebar([runner, step], { terminals: [{ address: "t2", state: "live" },
    { address: "t3", state: "live", parent: "t2", labels: { "buvis.step": "step-4" } }] });
  const row = find(root, "needs-t2");
  assert.equal(text(row.kids[1]), "step-4");
  const focus = ["run", "pane.focus", { terminal: "t3" }];
  row.on.on_click({}, cx);
  openSessionFromForm("t3");
  view.attend();
  assert.deepEqual(calls.at(-1), focus);
  data.agents = [runner, { ...step, status: "idle" }];
  find(root, "agents-view").on.on_click({}, cx);
  const flat = find(view.render(), "agent-t2");
  assert.match(text(flat), /step-4/);
  flat.on.on_click({}, cx);
  assert.deepEqual(calls.at(-1), focus);
  data.agents = [runner];
  data.panes = [{ terminal: "t3", tab: "tb3", pane: "p-t3" }];
  find(view.render(), "agent-t2").on.on_click({}, cx);
  assert.deepEqual(calls.at(-1), focus, "the tab still takes an answer without agent status");
});
test("a runner keeps its own target for a closed step or a request to accept plan changes", () => {
  const runner = { ...agent("t2", "s2", "tb2", "blocked", 2), app: "plan-runner" };
  const step = agent("t3", "s2", "tb3", "done", 1);
  const terminals = [{ address: "t3", state: "live", parent: "t2", labels: { "buvis.step": "step-4" } }];
  for (const title of ["Plan runner: The session of step 4 (t9) waits for your answer in its tab: Reply",
    "Plan runner: The session of step 5 (t3) waits for your answer in its tab: Reply",
    "Plan runner: Step 4 needs your answer in the tab of its session (t9): Reply",
    "Plan runner: Step 5 needs your answer in the tab of its session (t3): Reply",
    "Plan runner: Accept the new steps in the Plan panel"]) {
    const { root } = sidebar([{ ...runner, title }, step], { terminals });
    find(root, "needs-t2").on.on_click({}, cx);
    openSessionFromForm("t2");
  }
});
test("a_waiting_plan_runner_has_the_hourglass_on_its_row_and_no_busy_ring", () => {
  for (const [title, waits] of [["Plan runner: Step 1: works", false], ["Plan runner waits: Each model is at a usage limit", true]]) {
    const { root } = sidebar([{ ...agent("t2", "s2", "tb2", "working", 2), app: "plan-runner", title }], { terminals: [{ address: "t2", state: "live" }] });
    for (const id of ["agent-t2", "loops-t2"]) {
      const nodes = walk(find(root, id) ?? root);
      assert.equal(nodes.some((n) => asset(n)?.endsWith("spinner.svg")), !waits, `${id}: ${title}`);
      assert.equal(nodes.some((n) => asset(n)?.endsWith("hourglass.svg")), waits, `${id}: ${title}`);
    }
  }
});
test("only direct sessions of a visible plan runner group below it, in age and keyboard order", () => {
  const runner = { ...agent("run", "s2", "tb2", "working", 2), app: "plan-runner" };
  const step = (id, age) => agent(id, "s2", id, "idle", age);
  const { root, view } = sidebar([runner, step("first", 1), step("later", 4), step("handoff", 3)], {
    terminals: ["first", "later", "handoff"].map(address => ({
      address, state: "live", parent: address === "handoff" ? "first" : "run",
    })),
  });
  const indent = (tree, id) => style(find(tree, `agent-${id}`)).pl[0];
  const base = indent(root, "run"), inset = indent(root, "first");
  assert.deepEqual(view.order, ["handoff", "run", "later", "first"]);
  assert.equal(indent(root, "handoff"), base);
  assert.ok(inset > base && inset <= base + 16);
  assert.equal(indent(root, "later"), inset);
  assert.equal(find(root, "fold-run"), undefined);
  find(root, "agent-first").on.on_click();
  assert.deepEqual(calls.pop(), ["run", "pane.focus", { pane: "p-first" }]);
  view.oldest = true;
  view.render();
  assert.deepEqual(view.order, ["run", "first", "later", "handoff"]);
  view.off = ["working"];
  const filtered = view.render();
  assert.deepEqual(view.order, ["first", "handoff", "later"]);
  assert.equal(indent(filtered, "first"), base);
});
test("generated plan IDs stay in the tooltip and leave the tab name visible", () => {
  const step = (id) => ({ ...agent(id, "s2", id, "working", 2), tab_name: "☰ step-12" });
  const { view } = sidebar([step("tb2"), { ...step("tb3"), pane_name: "plan-51ef43daf2" }], {
    terminals: [{ address: "tb2", state: "live", name: "plan-2ae6255287" }],
  });
  view.width = 256;
  const root = view.render();
  for (const [tab, id] of [["tb2", "plan-2ae6255287"], ["tb3", "plan-51ef43daf2"]]) {
    const row = find(root, "agent-" + tab);
    assert.doesNotMatch(text(row), /plan-/);
    assert.ok(walk(row).some(n => text(n) === "☰ step-12" && style(n).tooltip?.[0] === "☰ step-12 · " + id));
  }
});
test("repeated runner steps give up detail width before the step number", () => {
  const step = (id) => ({ ...agent(id, "s2", id, "working", 2), tab_name: "☰ step-12" });
  const { view } = sidebar([{ ...agent("run", "s2", "run", "working", 1), app: "plan-runner" }, step("tb2"), step("tb3")], {
    terminals: ["tb2", "tb3"].map(address => ({ address, parent: "run", state: "live", name: `plan-1234567${address}` })),
  });
  view.width = 284;
  const row = find(view.render(), "agent-tb2");
  const detail = walk(row).find(n => style(n).text_ellipsis_middle);
  assert.ok(view.width - style(row).pl[0] - style(detail).max_w[0] >= 180);
  assert.match(text(row), /☰ step-12.*plan-1234567tb2/);
});
test("at minimum width a runner step keeps its number and the line uses the margin", () => {
  const { view } = sidebar([{ ...agent("t2", "s2", "tb2", "working", 2), app: "plan-runner" },
    { ...agent("t3", "s2", "tb3", "working", 3), tab_name: "☰ step-12" }], {
    terminals: [{ address: "t3", state: "live", parent: "t2" }],
  });
  view.width = 144;
  const root = view.render(), row = find(root, "agent-t3");
  assert.deepEqual(style(row).pl, style(find(root, "agent-t2")).pl);
  assert.ok(walk(row).some(n => style(n).border_l && style(n).border_b));
  assert.ok(walk(row).some(n => text(n) === "12" && style(n).tooltip?.[0] === "☰ step-12"));
});
test("a session with its own tab stays level with its launcher and lights independently", () => {
  const { view } = sidebar([agent("t2", "s2", "tb2", "working", 2),
    { ...agent("t3", "s2", "tb3", "working", 3), tab_name: "step tb3", focused: true }], {
    terminals: [{ address: "t2", state: "live" }, { address: "t3", state: "live", parent: "t2", name: "plan-00011" }],
    panes: [{ terminal: "t3", tab: "tb3", pane: "p-t3" }],
    focused: { terminal: "t3", tab: "tb3" },
  });
  data.spaces = data.spaces.map((s) => ({ ...s, active: s.id === "s2", tabs: s.tabs.map((b) => ({ ...b, name: `step ${b.id}` })) }));
  const root = view.render();
  assert.ok(find(root, "agent-t3"));
  assert.match(text(find(root, "agent-t3")), /step tb3/);
  assert.deepEqual(style(find(root, "agent-t3")).pl, style(find(root, "agent-t2")).pl);
  assert.equal(find(root, "sub-t3"), undefined);
  assert.equal(find(root, "fold-t2"), undefined);
  assert.equal(view.highlighted?.id, "t3");
  assert.deepEqual(view.order, ["t3", "t2"]);
  view.off = ["working"];
  const filtered = view.render();
  assert.equal(find(filtered, "agent-t2"), undefined);
  assert.ok(find(filtered, "agent-t3"));
});
test("folding a chain without tabs keeps the working count and stops at another tab", () => {
  data.layoutOptions.helpers = "folded";
  const { view, root } = sidebar([agent("t2", "s2", "tb2", "idle", 2), agent("t3", "s2", "tb3", "done", 3)], {
    terminals: [
      { address: "map", parent: "t2", state: "live", status: "done" },
      { address: "build", parent: "map", state: "live", status: "working" },
      { address: "t3", parent: "build", state: "live", status: "done" },
      { address: "check", parent: "t3", state: "live", status: "working" },
    ],
  });
  assert.equal(find(root, "sub-map"), undefined);
  assert.ok(find(root, "agent-t3"));
  assert.match(style(find(root, "helper-status-t2")).tooltip[0], /1 at work, 1 idle/);
  assert.equal(text(find(root, "helper-status-t3")).trim(), "1");
  find(root, "fold-t2").on.on_click({}, { ...cx, stop_propagation() {} });
  const open = view.render();
  assert.equal(find(open, "sub-t3"), undefined);
  assert.equal(find(open, "sub-check"), undefined);
  find(open, "sub-build").on.on_click();
  assert.deepEqual(calls.at(-1), ["run", "terminal.peek", { terminal: "build" }]);
});
test("a same-step handoff shows the successor by its session name and still opens its tab", () => {
  const step = "☰ step-16";
  const list = [agent("t2", "s2", "tb2", "idle", 2), agent("t3", "s2", "tb3", "done", 3)]
    .map((a) => ({ ...a, tab_name: step }));
  const { root, view } = sidebar(list, {
    spaces: [{ id: "s2", name: "beta", tabs: list.map((a) => ({ id: a.tab, named: true, name: step })) }],
    panes: list.map((a) => ({ terminal: a.address, tab: a.tab, pane: a.pane })),
    terminals: [{ address: "t2", state: "live" }, { address: "t3", state: "live", parent: "t2", name: "bim-retirement-build" }],
  });
  assert.match(text(find(root, "agent-t2")), /☰ step-16/);
  const row = find(root, "agent-t3");
  assert.match(text(row), /☰ step-16.*bim-retirement-build/);
  row.on.on_click();
  assert.deepEqual(calls.at(-1), ["run", "pane.focus", { pane: "p-t3" }]);
  view.width = 160;
  view.typed = "retirement";
  const narrow = view.render();
  assert.equal(find(narrow, "agent-t2"), undefined);
  assert.ok(walk(find(narrow, "agent-t3")).some(n => style(n).tooltip?.[0] === "☰ step-16 · bim-retirement-build"));
});
test("the working toggle spins only while an agent is at work", () => {
  const spins = (list) => walk(find(sidebar(list).root, "show-working")).some(node => style(node).spin);
  assert.equal(spins([agent("t3", "s2", "tb3", "idle", 3)]), false);
  assert.equal(spins([agent("t2", "s2", "tb2", "working", 2)]), true);
});
test("the filter keeps an idle agent, which can take new work, but not one that waits for something else", () => {
  delete stored["hide.states"];
  const { root } = sidebar([agent("t2", "s2", "tb2", "idle", 2), agent("t3", "s2", "tb3", "working", 3), agent("t4", "s3", "tb4", "idle", 4)], {
    terminals: [{ address: "t4", state: "live", labels: { "buvis.waiting": "PR 252" } }],
    panes: [{ terminal: "t4", pane: "p-t4", tab: "tb4" }],
  });
  assert.ok(find(root, "agent-t2"));
  assert.equal(find(root, "agent-t3"), undefined);
  assert.equal(find(root, "space-s3"), undefined);
});
test("the filter takes away a space with no agents and a folder whose spaces all went, but not the space in front nor a folder with no spaces", () => {
  delete stored["hide.states"];
  data.shared["space-folders"] = { "": { list: [{ id: "f1", name: "Folder" }, { id: "f2", name: "New" }], of: { s2: "f1" } } };
  const { view, root } = sidebar([]);
  assert.ok(find(root, "space-s1"));
  assert.equal(find(root, "space-s2"), undefined);
  assert.equal(find(root, "folder-f1"), undefined);
  // A folder made with the filter on must show, or nothing can go in it.
  assert.ok(find(root, "folder-f2"));
  // The search wants a match: a folder with no spaces has none.
  assert.equal(find(type(view, "alpha"), "folder-f2"), undefined);
});
test("a live revive-labeled pane without status gets an agent row and follows the working filter", () => {
  stored["hide.states"] = "";
  const { view, root } = sidebar([], {
    terminals: [
      { address: "shell", state: "live" },
      { address: "t4", state: "live", labels: { "revive.agent": "claude", "revive.session": "session-4" } },
    ],
    panes: [
      { terminal: "shell", tab: "tb2", program: { agent: false, key: "shell" } },
      { pane: "p-t4", terminal: "t4", tab: "tb4", title: "Agoge audit step 23 run", program: { agent: false, key: "shell" }, status: null },
    ],
  });
  assert.ok(view.ag.list.some((a) => a.address === "t4"));
  assert.ok(find(root, "space-s2"));
  assert.ok(find(root, "space-s3"));
  assert.ok(find(root, "agent-t4"));
  view.setOff(["working"]);
  const filtered = view.render();
  assert.equal(find(filtered, "space-s2"), undefined);
  assert.equal(find(filtered, "space-s3"), undefined);
  assert.equal(find(filtered, "agent-t4"), undefined);
});
test("the filter and the search together: a space the search finds shows only when an agent in it shows", () => {
  delete stored["hide.states"];
  const { view } = sidebar([agent("t2", "s2", "tb2", "working", 2), agent("t4", "s3", "tb4", "done", 4)]);
  assert.equal(find(type(view, "beta"), "space-s2"), undefined);
  assert.ok(find(type(view, "gamma"), "space-s3"));
});
test("a right-click pins an agent, and a pinned agent stays in view with the filter on", () => {
  delete stored["hide.states"];
  let stopped = 0;
  const click = { stop_propagation() { stopped++; } };
  const { view, root } = sidebar([{ ...agent("t2", "s2", "tb2", "working", 2), pinned: true }, agent("t3", "s2", "tb3", "working", 3), agent("t4", "s3", "tb4", "idle", 4)]);
  assert.ok(find(find(root, "agent-t2"), "pin-t2"));
  assert.equal(find(root, "agent-t3"), undefined);
  find(root, "agent-t2").on.on_mouse_down({}, click);
  assert.deepEqual(calls.findLast(([name]) => name === "run"), ["run", "terminal.pin", { terminal: "t2", pinned: false }]);
  for (const state of ["working", "waiting"]) view.toggleState(state);
  find(view.render(), "agent-t4").on.on_mouse_down({}, click);
  assert.deepEqual(calls.findLast(([name]) => name === "run"), ["run", "terminal.pin", { terminal: "t4", pinned: true }]);
  // Neither click reaches the space's row: its menu does not open.
  assert.equal(stopped, 2);
});
test("the sidebar keeps repo labels and branch search without displaying commit counts", () => {
  const { view } = sidebar([agent("t4", "s3", "tb4", "idle", 4)]);
  data.spaces[2].folder = "/repo";
  view.git = { '[null,"/repo"]': { name: "my-repo", branch: "topic", repo: "r", linked: false, ahead: 2, behind: 3 } };
  const row = find(view.render(), "space-s3");
  assert.match(text(row), /my-repo/);
  assert.doesNotMatch(text(row), /topic|[↑↓]/);
  assert.ok(find(type(view, "topic"), "space-s3"));
});
const type = (view, words) => { view.search.set_value(words); view.search.fire("change", cx); return view.render(); };
test("folder headings keep the add button and omit the space count", () => {
  data.shared["space-folders"] = { "": { list: [{ id: "f1", name: "Folder" }], of: { s1: "f1" } } };
  const { view, root } = sidebar([]);
  const heading = find(root, "folder-f1");
  assert.equal(text(heading).trim(), "Folder");
  // As on a space, the button shows under the pointer.
  assert.equal(find(heading, "folder-add-f1"), undefined);
  heading.on.on_hover(true, cx);
  let stopped = false;
  find(view.render(), "folder-add-f1").on.on_click({}, { ...cx, stop_propagation() { stopped = true; } });
  assert.ok(stopped, "adding a space must not fold the folder");
  assert.ok(calls.some(([name, command]) => name === "run" && command === "space.new"));
});
const three = () => sidebar([agent("t1", "s1", "tb1", "idle", 1), agent("t2", "s2", "tb2", "idle", 2), agent("t3", "s2", "tb3", "blocked", 3)]);

test("jumps reveal the highlighted space or session once, even within a space", () => {
  const { view } = three(), moves = [];
  view.scroll.scroll_to_item = i => moves.push(i);
  const jump = (space, tab, terminal, expected) => {
    data.spaces = data.spaces.map(s => ({ ...s, active: s.id === space }));
    data.agents = data.agents.map(a => ({ ...a, focused: a.address === terminal }));
    data.focused = { space, tab, terminal };
    const list = find(view.render(), "space-list");
    const at = list.kids.findIndex(row => style(row).id?.[0] === expected);
    assert.ok(at >= 0, expected);
    assert.deepEqual(moves.splice(0), [at], expected);
    view.render();
    assert.deepEqual(moves, [], "leave manual scrolling alone");
  };
  jump("s3", "tb4", "shell", "space-s3");
  jump("s2", "tb2", "t2", "agent-t2");
  jump("s2", "tb3", "t3", "agent-t3");
  view.toggleView();
  jump("s2", "tb2", "t2", "agent-t2");
  data.layout = { id: "sidebar", size: { px: 44 } };
  jump("s1", "tb1", "t1", "space-s1");
});

test("late rows keep a visible selection in view but never undo a manual scroll away", () => {
  const { view } = three(), moves = [];
  view.scroll = { ...view.scroll, viewport_size: () => ({ height: 100 }), scroll_to_item: i => moves.push(i) };
  data.spaces = data.spaces.map(s => ({ ...s, active: s.id === "s2" }));
  view.render();
  assert.deepEqual(moves.splice(0), [2]);
  data.agents = [...data.agents, agent("t4", "s1", "tb1", "idle", 4)];
  view.render();
  assert.deepEqual(moves.splice(0), [3], "a row loaded above the selection");
  view.scroll.offset = () => ({ y: 180 });
  view.render();
  data.agents = [...data.agents, agent("t5", "s1", "tb1", "idle", 5)];
  view.render();
  assert.deepEqual(moves, []);
});

test("an upward jump leaves room for the sticky folder header above the session", () => {
  const { view } = three(), moves = [];
  data.shared["space-folders"] = { "": { list: [{ id: "f", name: "Work" }], of: { s2: "f" } } };
  data.spaces = data.spaces.map(s => ({ ...s, active: s.id === "s2" }));
  data.focused = { space: "s2", tab: "tb2", terminal: "t2" };
  view.scroll = { ...view.scroll, offset: () => ({ y: 120 }), scroll_to_item: i => moves.push(i) };
  const rows = find(view.render(), "space-list").kids;
  const at = rows.findIndex(row => style(row).id?.[0] === "agent-t2");
  assert.equal(style(rows[at - 1]).h[0], 26, "one preceding session is shorter than the header");
  assert.deepEqual(moves, [at - 2]);
});

test("the search shows a space that has the typed words with all its agents, and nothing else", () => {
  const { view, root } = three();
  assert.ok(find(root, "agents-search"));
  const found = type(view, "BETA");
  assert.ok(find(found, "agent-t2"));
  assert.ok(find(found, "agent-t3"));
  assert.equal(find(found, "space-s1"), undefined);
  assert.equal(find(found, "space-s3"), undefined);
  assert.equal(text(find(type(view, "nowhere"), "agents-none")), "No matches");
});
test("the search shows an agent that has the typed words, in its space, without the space's other agents", () => {
  const { view } = three();
  // Every word counts, the space's and the agent's together; a state is a word too.
  for (const words of ["tb3", "beta tb3", "blocked"]) {
    calls.length = 0;
    const found = type(view, words);
    assert.ok(find(found, "space-s2"), words);
    assert.ok(find(found, "agent-t3"), words);
    assert.equal(find(found, "agent-t2"), undefined, words);
    assert.equal(find(found, "space-s1"), undefined, words);
    assert.deepEqual(calls.find(([name]) => name === "setAgentOrder")?.[1], ["t3"], words);
  }
});
test("a folder's emoji is saved separately from its name and replaces its icon on the rail and in the sidebar", () => {
  const folder = { id: "lab", name: "Lab", folded: true, color: "red" };
  const automations = { id: "automations", name: "Automations", folded: false };
  data.shared["space-folders"] = { "": { list: [folder, automations], of: {} } };
  data.props = { edit: folder.id, overlay: "editor" };
  let saved;
  data.exec = async (_program, args) => { saved = JSON.parse(args.at(-1)); };

  const editor = start(Folders);
  assert.match(text(editor.render()), /Icon \(emoji or image\)/);
  editor.icon.set_value("  👩🏽‍🔬  ");
  editor.icon.fire("submit");
  assert.deepEqual(saved.list, [{ ...folder, icon: "👩🏽‍🔬", path: null, match: null }, automations]);

  const reopened = start(Folders);
  assert.equal(reopened.icon.value(), "👩🏽‍🔬");
  data.props = {};
  const sidebar = start(Folders);
  const header = (collapsed) => plain(sidebar.folderHead(saved.list[0], 0, null, [], data.theme, collapsed));
  assert.match(text(header(false)), /👩🏽‍🔬.*Lab/);
  assert.equal(text(header(true)), "👩🏽‍🔬");
  const hasDefaultIcon = (row) => walk(row).some(node => asset(node) === "mods/workspace-chrome/folder.svg");
  assert.equal(hasDefaultIcon(header(false)), false);

  reopened.icon.set_value(" ");
  reopened.saveFolder();
  assert.equal(saved.list[0].icon, null);
  assert.equal(hasDefaultIcon(header(true)), true);
  assert.equal(hasDefaultIcon(plain(sidebar.folderHead(folder, 0, null, [], data.theme, false))), true);
});

test("the focus button shows the checkout and its worktree, and the header restores folder folds", () => {
  const { view } = three();
  data.spaces[0].active = false;
  data.spaces[1].active = true;
  data.spaces[0].folder = "/repo";
  data.spaces[2].folder = "/tree";
  view.git = { '[null,"/repo"]': { name: "repo", repo: "r", linked: false }, '[null,"/tree"]': { name: "repo", repo: "r", linked: true } };
  const click = (id) => find(view.render(), id).on.on_click(null, { ...cx, stop_propagation() {} });
  const hover = (over) => find(view.render(), "space-s1").on.on_hover(over, cx);
  assert.equal(find(view.render(), "focus-s1"), undefined);
  hover(true);
  assert.ok(find(view.render(), "focus-s1"));
  assert.equal(find(view.render(), "focus-s2"), undefined);
  hover(false);
  assert.equal(find(view.render(), "focus-s1"), undefined);
  hover(true);
  click("focus-s1");
  hover(false);
  assert.ok(find(view.render(), "focus-s1"));
  assert.deepEqual(calls.findLast(([name]) => name === "run"), ["run", "space.select", { id: "s1" }]);
  data.shared["space-folders"] = { "": { list: [{ id: "f1", name: "Parked", folded: true }], of: { s1: "f1" } } };
  for (const state of ["working", "waiting"]) view.toggleState(state);
  const focused = view.render();
  assert.ok(find(focused, "space-s1"));
  assert.ok(find(focused, "space-s3"));
  assert.equal(find(focused, "space-s2"), undefined);
  assert.equal(find(focused, "folder-f1"), undefined);
  for (const state of ["working", "waiting"]) view.toggleState(state);
  click("focus-exit");
  const restored = view.render();
  assert.ok(find(restored, "space-s2"));
  assert.ok(find(restored, "folder-f1"));
  assert.equal(find(restored, "space-s1"), undefined);
});

test("the search looks into a folded folder, finds spaces by their folder's name, and takes away a folder without a match", () => {
  data.shared["space-folders"] = { "": { list: [{ id: "f1", name: "Parked", folded: true }], of: { s2: "f1" } } };
  const { view, root } = three();
  assert.equal(find(root, "space-s2"), undefined);
  for (const words of ["beta", "parked"]) {
    const found = type(view, words);
    assert.ok(find(found, "folder-f1"), words);
    assert.ok(find(found, "space-s2"), words);
  }
  assert.equal(find(type(view, "alpha"), "folder-f1"), undefined);
});
test("the search finds a worktree under its checkout, and Enter goes to the worktree, not to the checkout that stays above it", () => {
  const { view } = three();
  data.spaces[0].folder = "/repo";
  data.spaces[2].folder = "/tree";
  view.git = { '[null,"/repo"]': { name: "repo", repo: "r", linked: false }, '[null,"/tree"]': { name: "repo", repo: "r", linked: true } };
  const found = type(view, "gamma");
  assert.ok(find(found, "space-s1"));
  assert.ok(find(found, "space-s3"));
  assert.equal(find(found, "space-s2"), undefined);
  view.search.fire("submit", cx);
  assert.deepEqual(calls.findLast(([name]) => name === "run"), ["run", "space.select", { id: "s3" }]);
});
test("the filter and the search take away another machine with nothing left to show, find its spaces by the folder that takes it in, and a search does not fold", () => {
  data.shared["space-folders"] = { "": { list: [{ id: "f1", name: "Clients", match: "vm" }], of: {} } };
  data.exec = () => Promise.resolve({ code: 0 });
  const { view } = three();
  data.spaces.push({ id: "vm/s9", name: "delta", machine: "vm", tabs: [{ id: "tb9", named: true }] });
  view.shown.add("vm/s9");
  const found = type(view, "clients");
  assert.ok(find(found, "folder-f1"));
  assert.ok(find(found, "space-vm/s9"));
  // Every head shows open in a search: a click on one must not fold what the search then hides.
  find(found, "folder-f1").on.on_click();
  find(found, "machine-vm").on.on_click({}, cx);
  assert.ok(!data.shared["space-folders"][""].list[0].folded);
  assert.ok(!view.folded.has("vm"));
  assert.equal(find(type(view, "alpha"), "machine-vm"), undefined);
  // The filter: no agent on that machine needs you, so it goes, and the folder that held only it.
  view.clearSearch();
  assert.ok(find(view.render(), "machine-vm"));
  for (const state of ["working", "waiting"]) view.toggleState(state);
  const quiet = view.render();
  assert.equal(find(quiet, "machine-vm"), undefined);
  assert.equal(find(quiet, "folder-f1"), undefined);
});
test("Enter in an empty search box goes nowhere", () => {
  const { view } = three();
  view.search.fire("submit", cx);
  assert.ok(!calls.some(([name]) => name === "run"));
});
test("Enter in the search goes to the space it found, or to the agent it found", () => {
  const { view } = three();
  type(view, "gamma");
  view.search.fire("submit", cx);
  assert.deepEqual(calls.findLast(([name]) => name === "run"), ["run", "space.select", { id: "s3" }]);
  type(view, "tb3");
  view.search.fire("submit", cx);
  assert.deepEqual(calls.findLast(([name]) => name === "run"), ["run", "pane.focus", { pane: "p-t3" }]);
});
test("Escape and the box's cross empty the search, and the rail, which has no box, shows all spaces", () => {
  const { view } = three();
  const keys = { stop_propagation() {}, notify() {} };
  find(type(view, "beta"), "agents-search").on.on_key_down({ key: "escape" }, keys);
  assert.ok(find(view.render(), "space-s1"));
  find(type(view, "beta"), "agents-search-clear").on.on_click({}, cx);
  assert.ok(find(view.render(), "space-s1"));
  type(view, "beta");
  data.layout = { id: "sidebar", size: { px: 44 } };
  assert.ok(find(view.render(), "space-s1"));
});
test("the search command gives the box the keyboard, again 60 ms and 300 ms later, and unfolds the rail first as the sidebar button does", async () => {
  // Through the mod's own command loop, with a timer that fires at once.
  let deliver;
  Object.defineProperty(data, "nextCommand", { get: () => new Promise(resolve => { deliver = resolve; }) });
  const live = { timer: { every() {}, after: (ms, again) => { calls.push(["after", ms]); again(); } }, notify() {}, spawn: task => { task(live); } };
  const { view } = sidebar([agent("t1", "s1", "tb1", "idle", 1)], {}, live);
  view.search.focus = () => calls.push(["focus"]);
  const search = async () => {
    calls.length = 0;
    deliver("my-space-folders.search");
    await new Promise(setImmediate);
    return [...calls];
  };
  // The early one is for the rail: its box is drawn only a frame after the unfold.
  const taken = [["focus"], ["after", 60], ["focus"], ["after", 300], ["focus"]];
  assert.deepEqual(await search(), taken);
  data.layout = { id: "sidebar", size: { px: 44 } };
  assert.deepEqual(await search(), [["run", "layout.resize", { id: "sidebar", px: 268 }], ...taken]);
  data.shared["sidebar.width"] = 300;
  assert.deepEqual(await search(), [["run", "layout.resize", { id: "sidebar", px: 300 }], ...taken]);
});
test("the filter keeps the space in front, without its agent at work that you do not look at", () => {
  delete stored["hide.states"];
  const { root } = sidebar([agent("t1", "s1", "tb1", "working", 1)]);
  assert.ok(find(root, "space-s1"));
  assert.equal(find(root, "agent-t1"), undefined);
});
test("the filter keeps an agent at work whose kept helper is in front, with the helper's row", () => {
  delete stored["hide.states"];
  const { root } = sidebar([agent("t2", "s2", "tb2", "working", 2), { ...agent("h1", "s2", "tb2", "idle", 3), focused: true }], {
    terminals: [{ address: "h1", parent: "t2", state: "live", status: "idle" }],
  });
  assert.ok(find(root, "agent-t2"));
  assert.ok(find(root, "sub-h1"));
});
test("with the filter on, a folded folder and the rail do not report work, and a row that went has no pointer on it", () => {
  delete stored["hide.states"];
  data.shared["space-folders"] = { "": { list: [{ id: "f1", name: "Folder", folded: true }], of: { s2: "f1" } } };
  // Pinned, the agent at work keeps its space, and so its folder, in view.
  const { view } = sidebar([{ ...agent("t1", "s1", "tb1", "working", 1), focused: true }, { ...agent("t2", "s2", "tb2", "working", 2), pinned: true }]);
  for (const space of data.spaces.slice(0, 2)) space.status = "working";
  view.hovered = "t2";
  const head = find(view.render(), "folder-f1");
  assert.ok(head);
  assert.ok(!walk(head).some(node => asset(node) === "mods/workspace-chrome/spinner.svg"));
  assert.equal(view.hovered, null);
  data.layout = { id: "sidebar", size: { px: 44 } };
  assert.notEqual(style(find(view.render(), "space-s1").kids.at(-1)).text_color[0], "amber");
});
test("the filter keeps an agent at work whose helper has been blocked for long, not one that just blocked", () => {
  delete stored["hide.states"];
  const show = (helper) => find(sidebar([agent("t2", "s2", "tb2", "working", 2), agent("t3", "s2", "tb3", "idle", 3), ...helper], {
    terminals: [{ address: "h1", parent: "t2", state: "live", status: "blocked" }],
  }).root, "agent-t2");
  assert.ok(show([agent("h1", "s2", "tb2", "blocked", 1)]));
  assert.equal(show([]), undefined);
});
test("a waiting agent shows its note only on the hourglass and stays out of the walk until it works again", () => {
  const labels = [];
  const waiting = agent("t2", "s2", "tb2", "done", 2);
  const { view, root } = sidebar([waiting], {
    terminals: [{ address: "t2", state: "live", labels: { "buvis.waiting": "PR 252" } }],
    hc: (args) => { labels.push(args); return Promise.resolve({ code: 0 }); },
  });
  view.attend();
  assert.equal(calls.findLast(([name]) => name === "notify")[1].title, "No other agent needs you");
  const row = find(root, "agent-t2");
  assert.doesNotMatch(text(row), /PR 252/);
  assert.match(style(find(row, "wait-t2")).tooltip[0], /PR 252/);
  assert.deepEqual(labels, []);
  waiting.status = "working";
  assert.equal(find(view.render(), "wait-t2"), undefined);
  view.render();
  assert.deepEqual(labels, [["label", "t2", "buvis.waiting="]]);
  // The mark is still there (the removal failed): the next turn of work tries again.
  waiting.status = "done";
  view.render();
  waiting.status = "working";
  view.render();
  assert.equal(labels.length, 2);
});
test("a waiting agent keeps its age, and its hourglass is the state at the end of the row: a click ends the wait", () => {
  const labels = [];
  const { view } = sidebar([agent("t2", "s2", "tb2", "idle", Date.now() - 5 * 60_000)], {
    terminals: [{ address: "t2", state: "live", labels: { "buvis.waiting": "PR 252" } }],
    hc: (args) => { labels.push(args); return Promise.resolve({ code: 0 }); },
  });
  // Under the pointer too: the button that makes an agent wait has no use here.
  for (const hovered of [null, "t2"]) {
    view.hovered = hovered;
    const row = find(view.render(), "agent-t2");
    assert.match(text(row), /5m/);
    assert.equal(row.kids.at(-1), find(row, "wait-t2"));
  }
  find(view.render(), "wait-t2").on.on_click({}, { stop_propagation() {} });
  assert.deepEqual(labels, [["label", "t2", "buvis.waiting="]]);
});
test("a waiting agent with its own row also keeps the note on the hourglass", () => {
  const { root } = sidebar([agent("t2", "s2", "tb2", "idle", 2), agent("t3", "s2", "tb3", "idle", 3)], {
    terminals: [{ address: "t2", state: "live", labels: { "buvis.waiting": "PR 252" } }],
  });
  const row = find(root, "agent-t2");
  assert.doesNotMatch(text(row), /PR 252/);
  assert.match(style(find(row, "wait-t2")).tooltip[0], /PR 252/);
});
test("a space let go on another space's agent row lands as on that space, not out of its folder", () => {
  const { view, root } = sidebar([agent("t2", "s2", "tb2", "done", 2), agent("t3", "s2", "tb3", "blocked", 3)]);
  const drops = [];
  view.drop = (...args) => drops.push(args);
  view.pressed = 0;
  const row = find(root, "agent-t3");
  row.on.on_mouse_move({}, cx);
  assert.equal(view.over, 1);
  row.on.on_mouse_up({}, cx);
  assert.equal(drops.length, 1);
  assert.equal(drops[0][0], 0);
  assert.deepEqual(calls.findLast(([name]) => name === "run"), ["run", "space.move", { id: "s1", index: 2 }]);
  assert.equal(view.pressed, null);
});
test("with only the agent in front in need, the walk says that no other agent needs you", () => {
  const { view } = sidebar([{ ...agent("t1", "s1", "tb1", "blocked", 1), focused: true }]);
  view.attend();
  assert.equal(calls.findLast(([name]) => name === "notify")[1].title, "No other agent needs you");
});
test("the fold ends a folder's heading, and focus shows just before it, in the focus column of the spaces", () => {
  data.shared["space-folders"] = { "": { list: [{ id: "f1", name: "Folder" }], of: { s1: "f1" } } };
  const { view, root } = sidebar([], scheduled());
  for (const id of ["f1", "automations"]) {
    const head = find(root, "folder-" + id);
    head.on.on_hover(true, cx);
    const row = find(view.render(), "folder-" + id);
    const focus = find(row, "folder-focus-" + id);
    assert.ok(focus);
    const buttons = row.kids.at(-2).kids.at(-1), add = find(row, "folder-add-" + id);
    assert.deepEqual(buttons.kids, [add, focus]);
    assert.deepEqual(style(buttons).right, [0]);
    // The same width holds the columns while the buttons are away: nothing moves under the pointer.
    assert.equal(head.kids.length, row.kids.length);
    const both = style(add).size[0] + style(buttons).gap[0] + style(focus).size[0];
    assert.deepEqual([style(head.kids.at(-2)).min_w, style(row.kids.at(-2)).min_w], [[both], [both]]);
    assert.deepEqual([style(head).pr, style(row).pr, style(row).px], [undefined, undefined, [8]]);
    head.on.on_hover(false, cx);
  }
  const fold = find(root, "folder-f1").kids.at(-1);
  assert.match(asset(fold.kids[0]), /chevron-down/);
  // A space has no fold: it leaves that column empty, so its focus button is under the headings' one.
  find(root, "space-s1").on.on_hover(true, cx);
  const heading = find(root, "folder-f1"), space = find(view.render(), "space-s1");
  assert.deepEqual(style(space).pr, [style(heading).px[0] + style(fold).w[0] + style(heading).gap[0]]);
  // Its + is just before focus too, in a repo that has a worktree button as well.
  const line = plain(view.row({ w: data.spaces[0], i: 0, g: { name: "repo", linked: false } }, data.theme)).kids[0];
  assert.deepEqual(line.kids.slice(-3), ["worktree-s1", "tab-s1", "focus-s1"].map((id) => find(line, id)));
  assert.deepEqual(style(line).gap, [9]);
});

test("space focus stays in its column while the merge button keeps its position", () => {
  const { view } = sidebar([]);
  const draw = () => plain(view.row({ w: data.spaces[1], i: 1, twin: "s1" }, data.theme));
  const idle = draw();
  idle.on.on_hover(true, cx);
  const hovered = draw(), row = hovered.kids[0];
  assert.equal(row.kids.at(-1), find(row, "focus-s2"));
  assert.equal(row.kids.at(-2), find(row, "merge-s2"));
  assert.deepEqual(style(idle).pr, [style(hovered).pr[0] + style(row).gap[0] + style(find(row, "focus-s2")).size[0]]);
});

test("the focus button stays at the end of a hovered space row", () => {
  const { view, root } = sidebar([agent("t2", "s2", "tb2", "idle", 2)], {
    terminals: [{ address: "t2", state: "live", labels: { "buvis.waiting": "PR 252" } }],
  });
  find(root, "space-s2").on.on_hover(true, cx);
  const row = find(view.render(), "space-s2").kids[0];
  assert.equal(row.kids.at(-1), find(row, "focus-s2"));
});

test("the pointer on an agent offers to make it wait, but not while it works", () => {
  const { view } = sidebar([agent("t1", "s1", "tb1", "working", 1), agent("t4", "s3", "tb4", "done", 3)]);
  view.hovered = "t1";
  assert.equal(find(view.render(), "wait-t1"), undefined);
  view.hovered = "t4";
  find(view.render(), "wait-t4").on.on_click({}, { stop_propagation() {} });
  assert.deepEqual(calls.findLast(([name]) => name === "openOverlay")[1].props, { wait: "t4" });
});
test("Needs you keeps the question count in the Decisions label and leaves the age column empty", () => {
  data.shared["decisions.pending"] = 3;
  const { root, view } = sidebar([agent("t2", "s2", "tb2", "blocked", 2)]);
  const [header, inbox, more] = find(root, "needs-you").kids;
  more.on.on_click({}, cx);
  const expanded = view.render();
  const blocked = find(expanded, "needs-t2");
  assert.equal(text(header).trim().replace(/ +/g, " "), "Needs you ! 2");
  assert.equal(inbox, find(root, "agent-decisions"));
  assert.deepEqual(inbox.kids.map(text), ["?", "Decisions (3)"]);
  assert.deepEqual(style(inbox.kids[0]).text_color, [data.theme.accent]);
  assert.deepEqual(style(inbox.kids[1]).text_color, [data.theme.accent]);
  assert.ok(style(inbox.kids[1]).font_semibold);
  assert.equal(style(inbox).bg, undefined);
  assert.deepEqual(style(inbox).h, style(blocked.kids[0]).h);
  assert.deepEqual(style(inbox).px, style(blocked).px);
  assert.equal(walk(root).filter(node => style(node).id?.[0] === "agent-decisions").length, 1);
  blocked.on.on_click();
  openSessionFromForm("t2");
  find(expanded, "focus-exit").on.on_click({}, cx);
  find(root, "agents-view").on.on_click({}, cx);
  const list = view.render();
  assert.ok(find(list, "agent-decisions"));
  assert.ok(find(list, "agent-t2"));
  assert.equal(find(list, "needs-t2"), undefined);
  data.shared["decisions.pending"] = 0;
  assert.equal(find(view.render(), "needs-you"), undefined);
});
test("each question of the decision inbox is its own row, and a session that asks one is not counted again", () => {
  data.shared["decisions.pending"] = 2;
  data.shared["decisions.list"] = [
    { id: "q1", title: "Run PRD 00040", step: "10", project: "claude-checkup", terminals: ["t9"] },
    { id: "q2", title: "Pick a name", step: "12", project: "claude-checkup", terminals: ["t9", "t3"] },
  ];
  const { root, view } = sidebar([agent("t3", "s2", "tb2", "blocked", 2), agent("t4", "s2", "tb2", "blocked", 2)]);
  const [header, next, more] = find(root, "needs-you").kids;
  assert.match(text(next), /Answer.*Run PRD 00040/);
  assert.equal(text(more), "Show 2 more");
  assert.equal(find(root, "decision-q2"), undefined);
  more.on.on_click({}, cx);
  const expanded = view.render();
  const rows = find(expanded, "needs-you").kids;
  assert.equal(text(header).trim().replace(/ +/g, " "), "Needs you ! 3", "two questions and t4: t3 asks q2, so it is q2's row");
  assert.deepEqual(rows.map((n) => style(n).id?.[0]), ["decision-q1", "decision-q2", "needs-t4"]);
  assert.equal(find(root, "agent-decisions"), undefined, "no group row over them");
  const [source, title] = find(expanded, "decision-q1").kids;
  assert.equal(text(source), "? claude-checkup Step 10");
  assert.equal(text(title), "Run PRD 00040");
  assert.ok(style(title).whitespace_normal);
  assert.ok(style(find(root, "needs-you")).overflow_y_scroll);
  find(expanded, "needs-t4").on.on_click();
  assert.equal(calls.at(-1)[1].height, 0.8, "mixed pages need room for the reply form");
  find(expanded, "decision-q2").on.on_click();
  assert.equal(calls.at(-1)[0], "openOverlay");
  assert.deepEqual(calls.at(-1)[1].props, { decisions: true, request: "q2", sessions: ["t4"] });
  delete data.shared["decisions.list"];
  data.shared["decisions.pending"] = 0;
});
test("the Decisions row keeps its name in a narrow list and uses the short label on the rail", () => {
  data.shared["decisions.pending"] = 2;
  const { view, root } = sidebar([agent("t2", "s2", "tb2", "blocked", 2)]);
  find(root, "space-list").on.on_size_change({ width: 160, height: 800 }, cx);
  assert.equal(text(find(view.render(), "agent-decisions")), "? Decisions (2)");
  data.layout = { id: "sidebar", size: { px: 44 } };
  const rail = view.render();
  assert.equal(find(rail, "needs-you"), undefined);
  assert.equal(text(find(rail, "agent-decisions")), "! 2");
});
test("Needs you opens the inbox even when no agent is blocked", () => {
  data.shared["decisions.pending"] = 2;
  const block = find(sidebar([]).root, "needs-you");
  assert.equal(text(block).trim().replace(/ +/g, " "), "Needs you ? 1 ? Decisions (2)");
  find(block, "agent-decisions").on.on_click();
  const opened = calls.find(([name]) => name === "openOverlay")?.[1];
  assert.equal(opened.mod, "my-agents");
  assert.equal(opened.props.decisions, true);
});
test("the unseen inbox copy of the agents mod keeps the decision count and publishes no agent order", async () => {
  const tasks = [];
  const context = { ...cx, spawn: (task) => tasks.push(task) };
  data.props = { inbox: true };
  data.exec = () => ({ code: 0, stdout: '[{"id":"request","revision":1}]', stderr: "" });
  // The count of the last run does not show until this run has read the inbox.
  data.shared["decisions.pending"] = 5;
  const view = new Agents();
  view.init({}, context);
  assert.equal(data.shared["decisions.pending"], 0);
  await tasks.shift()(context);
  assert.equal(data.shared["decisions.pending"], 1);
  assert.equal(data.shared["decisions.waiting"].length, 1);
  assert.deepEqual(data.shared["decisions.list"], [{ id: "request", title: undefined, step: null, project: null, terminals: [] }], "the sidebar gets one row for each question");
  delete data.shared["decisions.list"];
  view.render(context);
  assert.ok(!calls.some(([name]) => name === "setAgentOrder"));
});
test("both layouts show one list: the agents block is the unseen decision inbox, and a key goes to what needs you", () => {
  const json = name => JSON.parse(readFileSync(new URL("../" + name, import.meta.url), "utf8"));
  const node = (root, id) => root.id === id ? root : root.children?.map(child => node(child, id)).find(Boolean);
  for (const name of ["buvis", "buvis-preview"]) {
    const block = node(json(`layouts/${name}.json`), "agents");
    assert.deepEqual(block.content, { mod: "my-agents", props: { inbox: true } });
    assert.deepEqual(block.size, { px: 0 });
    assert.equal(json("keys.json")[`layout:${name}`]["alt-shift-down"], "my-space-folders.attend");
  }
  // The walk and the search box have no button: the palette reaches them.
  const palette = json("mods/my-space-folders/mod.json").palette.map(entry => entry.command);
  for (const command of ["attend", "search"]) assert.ok(palette.includes(`my-space-folders.${command}`), command);
});

// The loops of the sidebar (tests/sidebar-loops.test.mjs has the rules): here, what main.js does with them.
test("the loops are read every ten seconds while the window shows and not while it is hidden, and a look counts when no render saw it", () => {
  const timers = [];
  const kept = { ...cx, timer: { every: (ms, tick) => timers.push([ms, tick]), after() {} } };
  const fire = ms => { for (const [every, tick] of timers) if (every === ms) tick(kept); };
  const view = new Folders();
  let reads = 0, watches = 0, latches = 0;
  view.refreshMachines = () => {};
  view.loadFolders = () => {};
  view.refreshLoops = () => { reads += 1; };
  view.watchLoops = () => { watches += 1; };
  view.latchLoops = () => { latches += 1; };
  view.init({}, kept);
  assert.deepEqual([reads, watches, latches], [1, 0, 0]); // at the start: a read. The watch is that read's to start: it must find the registry.
  fire(10000);
  assert.deepEqual([reads, watches, latches], [2, 1, 0]); // the tick asks for the watch too: it starts one that is over
  // Polls stop while the window is hidden. There the tick still starts the watch again, and reads what needs no program.
  data.window = { platform: "macos", visible: false, active: false };
  fire(10000);
  assert.deepEqual([reads, watches, latches], [2, 2, 1]);
  // A stopped loop on t1, and you go there while the sidebar is folded away: nothing renders.
  stored["loops.log"] = JSON.stringify({ seen: [], ended: [{ terminal: "t1", root: "/r/a", state: "done", at: 1, seen: false }] });
  data.window = { platform: "macos", visible: true, active: true };
  data.focused = { terminal: "t1" };
  fire(150);
  assert.equal(JSON.parse(stored["loops.log"]).ended[0].seen, true);
});

test("the loops block shows with no filter on, keeps its lines under a search and a space focus, and the rail has none", () => {
  const { view } = sidebar([]);
  view.running = [{ pid: 7, root: "/r/a", started_at: "2026-01-01T00:00:00Z", terminal: "t9", silent: true }];
  data.panes = [{ pane: "p9", terminal: "t9", tab: "tb1" }];
  assert.match(text(find(view.render(), "loops-all")), /^↻\s*Loops/);
  assert.ok(find(type(view, "nowhere"), "loops-t9"));
  type(view, "");
  view.toggleFocus("s2");
  assert.ok(find(view.render(), "loops-t9"));
  data.layout = { id: "sidebar", size: { px: 44 } };
  assert.equal(find(view.render(), "loops-all"), undefined);
});

test("the loops block has the measures of the list's own parts at every sidebar size: the head of a folder, and the row of an automation's run", () => {
  const measures = (node, names) => names.map((name) => style(node)[name]?.[0] ?? null);
  for (const sidebar_size of ["compact", "normal", "roomy"]) {
    data.layoutOptions = { sidebar_size };
    const { view } = sidebar([agent("t2", "s2", "tb2", "working", 1)], scheduled());
    view.running = [{ pid: 7, root: "/r/a", started_at: "2026-01-01T00:00:00Z", terminal: "t9", silent: true }];
    data.panes = [{ pane: "p9", terminal: "t9", tab: "tb1" }];
    const root = view.render(), list = find(root, "space-list");
    const t = { ...data.theme, dim: data.theme.muted }; // the theme as render hands it to its parts
    // The head: a folder's, with its tile and its bold name. It starts where a folder's does in the list.
    const head = find(root, "loops-fold"), folder = plain(view.folderHead({ id: "f1", name: "Work", folded: false }, 0, null, [], t, false));
    assert.deepEqual(measures(head, ["h", "gap", "rounded"]), measures(folder, ["h", "gap", "rounded"]), sidebar_size);
    assert.deepEqual(measures(head, ["mx", "px"]), [style(list).px[0], style(folder).pl[0]], sidebar_size);
    assert.deepEqual(measures(head.kids[0], ["size", "rounded", "bg"]), measures(folder.kids[0], ["size", "rounded", "bg"]), sidebar_size);
    assert.equal(style(head.kids[0].kids[0]).text_color[0], style(folder.kids[0].kids[0]).text_color[0], sidebar_size);
    assert.deepEqual([measures(head.kids[1], ["text_size"]), "font_bold" in style(head.kids[1])], [measures(folder.kids[1], ["text_size"]), true], sidebar_size);
    // A line: the row of a run, the name in the same color for the same state, and the state in the same slot at the end.
    const [a] = view.ag.bySpace.get("s2");
    const line = find(root, "loops-t9"), ran = plain(view.runRows({ w: data.spaces[1], folder: "automations", nested: false }, t, a)[0]);
    assert.deepEqual(measures(line, ["h", "pl", "pr", "gap", "rounded"]), measures(ran, ["h", "pl", "pr", "gap", "rounded"]), sidebar_size);
    assert.equal(style(line).mx[0], style(list).px[0], sidebar_size);
    assert.deepEqual([a.status, style(find(line, "loops-name-t9")).text_color[0]], ["working", style(ran.kids[0]).text_color[0]], sidebar_size);
    assert.deepEqual(measures(line.kids.at(-1), ["w", "opacity"]), measures(ran.kids.at(-1), ["w", "opacity"]), sidebar_size);
  }
});
