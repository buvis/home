import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { test, beforeEach } from "node:test";

// Load the real mods against in-memory Herdr data, without running programs.
const calls = [];
let data, stored;
const cx = { timer: { every() {}, after() {} }, spawn() {}, notify() {} };
function element(kind) {
  const node = { kind, kids: [], styles: {}, events: {} };
  const proxy = new Proxy(node, {
    get(target, key) {
      if (key in target) return target[key];
      if (key === "then" || typeof key === "symbol") return undefined;
      return (...args) => {
        if (key === "child") node.kids.push(args[0]);
        else if (key === "children") node.kids.push(...args[0]);
        else if (key === "when") return args[0] ? args[1](proxy) : proxy;
        else if (key.startsWith("on_")) node.events[key] = args.at(-1);
        else node.styles[key] = args;
        return proxy;
      };
    },
  });
  return proxy;
}
const functions = ["agents", "terminals", "panes", "focused", "spaces", "run", "theme",
  "shared", "setShared", "setAgentOrder", "openOverlay", "closeOverlay", "props", "window",
  "layout", "layoutOptions", "settings", "machines", "exec", "hc", "watchFolder", "pickFolder", "pickFiles", "home",
  "nextCommand", "appHome", "checking", "keys", "notify", "knownAgents"];
globalThis.modPortTest = {
  element,
  call(name, ...args) {
    if (name === "shared") return data.shared[args[0]];
    if (name === "setShared") { data.shared[args[0]] = args[1]; return; }
    if ((name === "exec" || name === "hc") && data[name]) return data[name](...args);
    if (name in data) return data[name];
    calls.push([name, ...args]);
    // The real one always answers with a promise.
    if (name === "exec") return Promise.resolve({ code: 0, stdout: "", stderr: "" });
  },
};
const modules = {
  herdr: functions.map(name => `export const ${name} = (...args) => globalThis.modPortTest.call("${name}", ...args);`).join("\n"),
  "gpui-kit": `export class View {};
    export const div = () => globalThis.modPortTest.element("div"), image = div;
    export const svg = path => globalThis.modPortTest.element("svg").asset(path);`,
  "gpui-base": `export const v_flex = () => globalThis.modPortTest.element("column"), h_flex = () => globalThis.modPortTest.element("row");
    export const Scrollbar = { horizontal: () => h_flex() };
    // The card stays out of the fake tree: its trigger, the "i", is what shows.
    export const Popover = { new: () => { let icon;
      const card = { anchor: () => card, trigger: given => { icon = given; return card; }, content: () => icon };
      return card; } };
    export const ScrollHandle = { new: () => ({
      viewport_size: () => ({ height: 300 }), content_size: () => ({ height: 900 }),
      offset: () => ({ y: 0 }), scroll_to_item() {},
    }) };
    export const TextView = { markdown: (_id, text) => v_flex().child(text) };
    export const Input = { new: () => globalThis.modPortTest.element("input") };
    export const InputState = { new(given = {}) {
      let text = given.value ?? "";
      const on = {};
      return { value: () => text, set_value: value => { text = value; }, on: (name, fn) => { on[name] = fn; }, focus() {}, blur() {}, set_selected_range() {},
        fire: (name, cx) => on[name]?.({}, cx) };
    } };
    export const Textarea = { new: () => v_flex().id("reply-input") };
    export const TextareaState = { new() {
      let text = "";
      return { value: () => text, set_value: value => { text = value; }, on() {} };
    } };`,
};
const hooks = registerHooks({
  resolve(name, context, next) {
    return Object.hasOwn(modules, name)
      ? { url: `data:text/javascript,${encodeURIComponent(modules[name])}`, shortCircuit: true }
      : next(name, context);
  },
});
const [Agents, Tabs, Folders, Toast, Status, NewMenu, Pane] = await Promise.all(
  ["my-agents", "my-tabs", "my-space-folders", "my-toast", "my-status", "my-new-menu", "my-pane"]
    .map(async name => (await import(`../mods/${name}/main.js`)).default),
);
hooks.deregister();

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
  view.init?.({}, given);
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
const walk = root => root && typeof root === "object"
  ? [root, ...root.kids.flatMap(walk)] : [];
const find = (root, id) => walk(root).find(node => node.styles.id?.[0] === id);
const text = root => typeof root === "string" ? root : root?.kids?.map(text).join(" ") ?? "";

test("narrow tab bars keep the active tab and new-tab button reachable", () => {
  data.spaces = [{ active: true, tabs: [{ id: "tb1" }, { id: "tb2", active: true }] }];
  const tabs = start(Tabs);
  const scrolled = [];
  tabs.scroll = { viewport_size: () => ({ width: 250 }), scroll_to_item: index => scrolled.push(index) };
  let root = tabs.render();
  assert.deepEqual(scrolled, [1]);
  root.events.on_size_change({ width: 250 }, cx);
  root = tabs.render();
  assert.equal(find(root, "tab-scroll").kids.length, 2);
  assert.ok(root.kids.includes(find(root, "tab-new")));
  const panel = find(root, "panel-projects");
  assert.equal(text(panel).trim(), "");
  assert.equal(panel.styles.tooltip[0], "Projects");
  panel.events.on_click();
  assert.deepEqual(calls.at(-1), ["run", "layout.show", { id: "panel" }]);
  root.events.on_size_change({ width: 760 }, cx);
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
  const click = (view) => find(view.render(), "fold-parent").events.on_click(null, { ...cx, stop_propagation() {} });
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
  assert.equal(tab().styles.bg[0], "#eeeeee");
  assert.equal(tab().styles.text_color[0], "#000000");
  const header = start(Pane).render();
  assert.equal(header.styles.bg, undefined);
  assert.equal(find(header, "ph-name-p1").styles.text_color[0], "#000000");
  data.panes.push({ tab: "tb1", pane: "p2" });
  assert.equal(tab().styles.bg[0], data.theme.raised);
  Object.assign(pane, { zoomed: true, program_background: "#111111" });
  assert.equal(tab().styles.text_color[0], "#ffffff");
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
  const menu = new NewMenu();
  menu.agents = [{ key: "pi", name: "Pi", installed: true, run: ["pi"] }];
  const root = menu.render();
  find(root, "pi").events.on_click();
  root.events.on_key_down({ key: "1", modifiers: {} });
  assert.deepEqual(calls.filter(([cmd]) => cmd === "run"), Array(2).fill(
    ["run", "tab.new", { space: "s1", argv: ["pi"] }]));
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
  assert.equal(find(view.render(), "reply-decision").events.on_click, undefined);
  view.decisions.input.set_value("Tuesday.");
  find(view.render(), "reply-decision").events.on_click(null, context);
  await tasks.shift()(context);
  assert.deepEqual(commands, [["pending"], ["reply", "request", "2", "Tuesday."]]);
  assert.match(text(view.render()), /No decisions waiting/);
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
  button.events.on_click();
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
  assert.ok(walk(find(root, "sub-child")).some(n => n.styles.bg?.[0] === "green"));
});
test("unkept finished child stays idle and blocked child raises parent urgency", () => {
  assert.ok(walk(find(family("done", false), "sub-child")).some(n => n.styles.border_color?.[0] === "grey"));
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
    assert.equal(node.styles.truncate, undefined);
  }
  assert.deepEqual(root.styles.min_h, [70]);
  assert.equal(root.styles.size_full, undefined);
});
test("custom fixed-height toast keeps every line in a scrollable card", () => {
  data.props = { title: "Title", body: "first\nlast line" };
  const root = start(Toast).render();
  assert.deepEqual(root.styles.size_full, []);
  assert.ok(text(root).includes("first"));
  assert.ok(text(root).includes("last line"));
  assert.ok(walk(root).some(n => n.styles.overflow_y_scrollbar));
  assert.equal(walk(root).find(n => n.kids.includes(data.props.body)).styles.truncate, undefined);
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
  root.events.on_click();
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
  find(root, "older").events.on_click({}, cx);
  root = view.render();
  assert.ok(text(root).includes(`Notice #${firstPageSize}.`));
  assert.ok(!text(root).includes("Notice #0."));
  let copied, yields = 0;
  await find(root, "copy-all").events.on_click({}, {
    spawn: task => task({ sleep: async () => { yields++; }, write_to_clipboard: s => { copied = s; }, notify() {} }),
  });
  assert.ok(yields > 0);
  assert.deepEqual(copied.split("\n\n").map(line => line.split("error: ")[1]), entries.map(a => a.title));
  find(root, "newer").events.on_click({}, cx);
  assert.ok(text(view.render()).includes("Notice #0."));
  find(view.render(), "older").events.on_click({}, cx);
  data.shared["alerts.log"] = entries.slice(0, 1);
  assert.ok(text(view.render()).includes("Notice #0."));
});
test("scrolling beyond a history page continues at the adjacent notification", () => {
  data.props = { log: true };
  data.shared["alerts.log"] = Array.from({ length: 11 }, (_, i) => ({ level: "info", title: `Notice #${i}.`, at: i }));
  const view = start(Toast);
  const area = () => walk(view.render()).find(node => node.styles.overflow_y_scrollbar);
  const wheel = (y, x = 0) => area().events.on_scroll_wheel({ delta: { x, y } }, cx);
  const [scroll] = area().styles.track_scroll;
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
  find(root, "act-0").events.on_click();
  assert.deepEqual(calls, [["run", "agent.focus", { terminal: "t1" }], ["closeOverlay", "log"]]);
});
test("status shows one distinct severity icon and count per nonempty group", () => {
  data.shared["alerts.log"] = ["error", "error", "warning", "success", "info", "info", "info"].map(level => ({ level }));
  const root = start(Status).render();
  const icons = new Set();
  for (const [level, count, color] of [["error", 2, "red"], ["warning", 1, "amber"], ["success", 1, "green"], ["info", 3, "blue"]]) {
    const badge = find(root, `alerts-${level}`);
    assert.equal(text(badge).trim(), String(count));
    assert.deepEqual(badge.styles.text_color, [color]);
    assert.ok(badge.styles.tooltip[0].toLowerCase().includes(level));
    icons.add(walk(badge).find(node => node.kind === "svg").styles.asset[0]);
    badge.events.on_click();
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
  find(root, "dismiss-1").events.on_click();
  assert.deepEqual(data.shared["alerts.log"], [newer, first]);
  assert.deepEqual(calls, []);
});
test("dismiss removes just one duplicate and can leave an empty open history", () => {
  const entry = { at: 1, level: "error", title: "Same" };
  data.shared["alerts.log"] = [entry, structuredClone(entry)];
  data.props = { log: true, overlay: "history" };
  const view = start(Toast);
  find(view.render(), "dismiss-1").events.on_click();
  assert.deepEqual(data.shared["alerts.log"], [entry]);
  find(view.render(), "dismiss-0").events.on_click();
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
    assert.equal(find(root, "time-2").styles.tooltip[0], `${older.toLocaleDateString()} 23:59:00`);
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
    assert.ok(action.styles.accessibility_label?.[0], id);
    assert.ok(action.styles.tooltip?.[0], id);
    assert.equal(text(action), "", id);
  }
  let copied;
  find(root, "copy-0").events.on_click({}, { write_to_clipboard: value => { copied = value; }, notify() {} });
  assert.ok(copied.includes("Project / Task / Build"));
  assert.ok(!/\b(?:AM|PM)\b/.test(copied));
});
test("a gone terminal has a disabled crossed-out icon instead of text or navigation", () => {
  data.props = { log: true };
  data.shared["alerts.log"] = [{ at: 1, level: "info", title: "Notice", target: { terminal: "gone" } }];
  const root = start(Toast).render(), action = find(root, "go-0");
  assert.ok(action, "Keep the source action in its usual position");
  assert.deepEqual(action.styles.disabled, [true]);
  assert.deepEqual(action.styles.text_color, ["dim"]);
  assert.deepEqual(action.styles.tooltip, ["Source terminal is no longer available"]);
  assert.deepEqual(action.styles.accessibility_label, action.styles.tooltip);
  assert.equal(action.events.on_click, undefined);
  assert.equal(text(action), "");
  assert.ok(walk(action).some(node => node.styles.asset?.[0] === "mods/my-toast/terminal-off.svg"));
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
  find(root, "clear-routine").events.on_click();
  assert.deepEqual(data.shared["alerts.log"], [newWarning, error, warning]);
  assert.equal(find(view.render(), "clear-routine"), undefined);
  assert.deepEqual(calls, []);
});
test("login toast keeps copy action without dismissing or navigating", () => {
  data.props = { fitHeight: true, body: "vps needs login; run hc machine login vps" };
  const root = start(Toast).render();
  let copied, stopped = false;
  find(root, "toast-login-copy").events.on_click({}, {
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
  const press = (from, id) => find(from, id).events.on_click({}, { notify() {} });
  press(root, "agents-old");
  view.render();
  assert.deepEqual(order(), ["t2"]);
  press(view.render(), "agents-old");
  view.render();
  assert.equal(order().length, 3);
  find(view.render(), "agents-old").events.on_mouse_down({}, { notify() {}, stop_propagation() {} });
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

test("the filter button puts the filter row away, keeps filtering, and resets on right-click", () => {
  const { view, root } = sidebar([agent("t1", "s1", "tb1", "done", 1), agent("t2", "s2", "tb2", "done", Date.now())]);
  const order = () => calls.findLast(([name]) => name === "setAgentOrder")[1];
  const press = (from, id, event = "on_click") => find(from, id).events[event]({}, { notify() {}, stop_propagation() {} });
  press(root, "agents-old");
  press(view.render(), "agents-filters");
  assert.ok(!find(view.render(), "agents-states"));
  assert.equal(order().length, 1);
  press(view.render(), "agents-filters", "on_mouse_down");
  view.render();
  assert.equal(order().length, 2);
  press(view.render(), "agents-filters");
  assert.ok(find(view.render(), "agents-states"));
});

test("the agent list takes two lines a row only while all of it fits", () => {
  const list = (n) => {
    const { view, root } = sidebar(Array.from({ length: n }, (_, i) => agent(`t${i}`, "s1", "tb1", "done", 1)));
    find(root, "agents-view").events.on_click({}, { notify() {} });
    const height = find(view.render(), "agent-t0").styles.h[0];
    find(view.render(), "agents-view").events.on_click({}, { notify() {} });
    return height;
  };
  // The fake list is 300 high.
  assert.equal(list(3), 42);
  assert.equal(list(12), 26);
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
  const press = (from, id) => find(from, id).events.on_click({}, { notify() {} });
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
  find(root, "space-list").events.on_size_change({ width: 632, height: 800 }, { notify() {} });
  assert.equal(view.width, 300);
});

test("the list keeps the agent you are on, whatever the filters say", () => {
  const { view, root } = sidebar([agent("t1", "s1", "tb1", "working", 1), agent("t2", "s2", "tb2", "done", Date.now())]);
  const press = (from, id, event = "on_click") => find(from, id).events[event]({}, { notify() {}, stop_propagation() {} });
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
  const press = (from) => find(from, "agents-view").events.on_click({}, { notify() {} });
  assert.ok(find(root, "agent-t1").styles.bg);
  assert.equal(find(root, "space-s1").styles.bg, undefined, "the agent row has it");
  data.focused = { terminal: "shell", tab: "other" };
  assert.deepEqual(find(view.render(), "space-s1").styles.bg, ["selected"]);
  data.focused = { terminal: "shell", tab: "tb1" };
  data.agents = data.agents.map((a) => ({ ...a, focused: true }));
  assert.equal(find(view.render(), "space-s1").styles.bg, undefined, "the agent row has it");
  data.agents = data.agents.map((a) => ({ ...a, focused: false }));
  press(view.render());
  assert.ok(find(view.render(), "agent-t1").styles.bg);
  data.focused = { terminal: "shell", tab: "tb2" };
  assert.equal(find(view.render(), "agent-t1").styles.bg, undefined);
  press(view.render());
});

test("a line sits between folders, none over the first", () => {
  data.shared["space-folders"] = { "": { list: [{ id: "f1", name: "One" }, { id: "f2", name: "Two" }], of: { s1: "f1", s2: "f2" } } };
  const { root } = sidebar([]);
  assert.equal(walk(root).filter((node) => node.styles.h?.[0] === 9).length, 1);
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

const scheduled = () => ({ terminals: [{ address: "t2", state: "live", labels: { "herdr.space": "s2", automation: "Morning" } }] });

test("the list shows an automation's run only in a search or with Automations focused", () => {
  const { view, root } = sidebar([agent("t2", "s2", "tb2", "done", Date.now())], scheduled());
  const press = (from) => find(from, "agents-view").events.on_click({}, { notify() {} });
  press(root);
  assert.equal(find(view.render(), "agent-t2"), undefined);
  view.toggleFolderFocus(null, "automations");
  assert.ok(find(view.render(), "agent-t2"));
  view.toggleFolderFocus(null, "automations");
  press(view.render());
});

test("the sticky Automations header opens the runs", () => {
  const { view } = sidebar([agent("t2", "s2", "tb2", "blocked", 1)], scheduled());
  view.scroll = { ...view.scroll, offset: () => ({ y: 40 }) };
  find(view.render(), "sticky-head").events.on_click({}, { notify() {} });
  const [, options] = calls.findLast(([name]) => name === "openOverlay");
  assert.deepEqual(options.props, { runs: true });
});

test("the age button turns both views oldest first", () => {
  const { view, root } = sidebar([agent("t1", "s1", "tb1", "done", 1), agent("t2", "s2", "tb2", "done", 2), agent("t3", "s2", "tb3", "done", 3)]);
  const order = () => calls.findLast(([name]) => name === "setAgentOrder")[1];
  const press = (from, id) => find(from, id).events.on_click({}, { notify() {} });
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
  find(root, "agents-view").events.on_click({}, { notify() {} });
  const list = view.render();
  assert.ok(find(list, "group-blocked"));
  assert.equal(find(list, "needs-you"), undefined);
  assert.deepEqual(order(), ["t3", "t2", "t1"]);
  // A state switched off leaves the list too, but for the agent in front.
  data.agents = data.agents.map((a) => (a.address === "t2" ? { ...a, focused: true } : a));
  find(list, "show-done").events.on_click({}, { notify() {} });
  assert.equal(find(view.render(), "agent-t1"), undefined);
  assert.deepEqual(order(), ["t3", "t2"]);
  find(view.render(), "show-done").events.on_click({}, { notify() {} });
  find(list, "agents-view").events.on_click({}, { notify() {} });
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
test("the walk goes to a finished helper in another pane while you look at its parent", () => {
  const { view } = sidebar([{ ...agent("t2", "s2", "tb2", "working", 2), focused: true }, agent("h1", "s2", "tb3", "done", 30)], kin(["h1", "done"]));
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
  const { root } = sidebar([
    { ...agent("t1", "s1", "tb1", "working", 1), focused: true },
    agent("t2", "s2", "tb2", "working", 2), agent("t3", "s2", "tb3", "done", 3),
    agent("t4", "s3", "tb4", "working", 4),
  ]);
  // The agent you look at stays, whatever it does.
  assert.ok(find(root, "agent-t1"));
  // A space with an agent that needs you stays, without the rows of its other agents.
  assert.equal(find(root, "agent-t2"), undefined);
  assert.ok(find(root, "agent-t3"));
  assert.equal(find(root, "space-s3"), undefined);
  // agent.next and agent.prev go to the agents that show first.
  assert.deepEqual(calls.find(([name]) => name === "setAgentOrder")?.[1], ["t1", "t3"]);
});
test("a toggle per state shows and hides its agents, counts them, and is kept", () => {
  delete stored["hide.states"];
  const { view, root } = sidebar([agent("t2", "s2", "tb2", "working", 2), agent("t3", "s2", "tb3", "idle", 3)]);
  assert.equal(text(find(root, "show-working")).trim(), "1");
  assert.equal(find(root, "agent-t2"), undefined);
  find(root, "show-working").events.on_click({}, cx);
  find(view.render(), "show-idle").events.on_click({}, cx);
  const next = view.render();
  assert.ok(find(next, "agent-t2"));
  assert.equal(find(next, "agent-t3"), undefined);
  assert.equal(stored["hide.states"], "waiting,idle");
});
test("a right-click on a state toggle leaves only that state on; again brings back the filter from before, also after other right-clicks", () => {
  delete stored["hide.states"];
  const { view } = sidebar([agent("t2", "s2", "tb2", "working", 2)]);
  const right = (state) => find(view.render(), `show-${state}`).events.on_mouse_down({}, { ...cx, stop_propagation() {} });
  right("blocked");
  assert.equal(stored["hide.states"], "done,idle,working,waiting");
  right("done");
  right("idle");
  right("idle");
  assert.equal(stored["hide.states"], "working,waiting");
  // A change by hand is the new filter: that is what comes back.
  right("done");
  find(view.render(), "show-idle").events.on_click({}, cx);
  right("blocked");
  right("blocked");
  assert.equal(stored["hide.states"], "blocked,working,waiting");
});
test("after a right-click a bar names the one state and Back returns the filter; a click by hand drops the bar", () => {
  delete stored["hide.states"];
  const { view } = sidebar([agent("t2", "s2", "tb2", "working", 2)]);
  const right = (state) => find(view.render(), `show-${state}`).events.on_mouse_down({}, { ...cx, stop_propagation() {} });
  assert.equal(find(view.render(), "states-back"), undefined);
  right("blocked");
  assert.match(text(find(view.render(), "states-back")), /Only blocked/);
  find(view.render(), "states-back").events.on_click({}, cx);
  assert.equal(stored["hide.states"], "working,waiting");
  assert.equal(find(view.render(), "states-back"), undefined);
  right("blocked");
  find(view.render(), "show-done").events.on_click({}, cx);
  assert.equal(find(view.render(), "states-back"), undefined);
});

test("the reset button shows only while a state is off, and turns every state on", () => {
  const { view, root } = sidebar([agent("t2", "s2", "tb2", "working", 2)]);
  assert.equal(find(root, "states-reset"), undefined);
  find(root, "show-working").events.on_click({}, cx);
  find(view.render(), "states-reset").events.on_click({}, cx);
  assert.equal(stored["hide.states"], "");
  assert.ok(find(view.render(), "agent-t2"));
});
test("in a focused folder the toggles count only its agents, and a bar names it and shows all", () => {
  data.shared["space-folders"] = { "": { list: [{ id: "f1", name: "Helpers" }], of: { s2: "f1" } } };
  const { view } = sidebar([agent("t2", "s2", "tb2", "idle", 2), agent("t4", "s3", "tb4", "idle", 4)]);
  view.toggleFolderFocus(null, "f1");
  const root = view.render();
  assert.equal(text(find(root, "show-idle")).trim(), "1");
  assert.match(text(find(root, "focus-exit")), /Focusing Helpers/);
  find(root, "focus-exit").events.on_click({}, cx);
  assert.equal(text(find(view.render(), "show-idle")).trim(), "2");
});
test("a row under Needs you starts with the space name", () => {
  const { root } = sidebar([{ ...agent("t2", "s2", "tb2", "blocked", 2), space_name: "beta" }]);
  assert.equal(text(find(root, "needs-t2").kids[0]), "beta");
});
test("the working toggle spins only while an agent is at work", () => {
  const spins = (list) => walk(find(sidebar(list).root, "show-working")).some(node => node.styles.spin);
  assert.equal(spins([agent("t3", "s2", "tb3", "idle", 3)]), false);
  assert.equal(spins([agent("t2", "s2", "tb2", "working", 2)]), true);
});
test("the filter keeps an idle agent, which can take new work, but not one that waits for something else", () => {
  delete stored["hide.states"];
  const { root } = sidebar([agent("t2", "s2", "tb2", "idle", 2), agent("t3", "s2", "tb3", "working", 3), agent("t4", "s3", "tb4", "idle", 4)], {
    terminals: [{ address: "t4", state: "live", labels: { "buvis.waiting": "PR 252" } }],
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
  find(root, "agent-t2").events.on_mouse_down({}, click);
  assert.deepEqual(calls.findLast(([name]) => name === "run"), ["run", "terminal.pin", { terminal: "t2", pinned: false }]);
  for (const state of ["working", "waiting"]) view.toggleState(state);
  find(view.render(), "agent-t4").events.on_mouse_down({}, click);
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
  const { root } = sidebar([]);
  const heading = find(root, "folder-f1");
  assert.equal(text(heading).trim(), "Folder +");
  assert.ok(find(heading, "folder-add-f1"));
});
const three = () => sidebar([agent("t1", "s1", "tb1", "idle", 1), agent("t2", "s2", "tb2", "idle", 2), agent("t3", "s2", "tb3", "blocked", 3)]);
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
  const header = (collapsed) => sidebar.folderHead(saved.list[0], 0, null, [], data.theme, collapsed);
  assert.match(text(header(false)), /👩🏽‍🔬.*Lab/);
  assert.equal(text(header(true)), "👩🏽‍🔬");
  const hasDefaultIcon = (row) => walk(row).some(node => node.styles.asset?.[0] === "mods/workspace-chrome/folder.svg");
  assert.equal(hasDefaultIcon(header(false)), false);

  reopened.icon.set_value(" ");
  reopened.saveFolder();
  assert.equal(saved.list[0].icon, null);
  assert.equal(hasDefaultIcon(header(true)), true);
  assert.equal(hasDefaultIcon(sidebar.folderHead(folder, 0, null, [], data.theme, false)), true);
});

test("the focus button shows the checkout and its worktree, and the header restores folder folds", () => {
  const { view } = three();
  data.spaces[0].active = false;
  data.spaces[1].active = true;
  data.spaces[0].folder = "/repo";
  data.spaces[2].folder = "/tree";
  view.git = { '[null,"/repo"]': { name: "repo", repo: "r", linked: false }, '[null,"/tree"]': { name: "repo", repo: "r", linked: true } };
  const click = (id) => find(view.render(), id).events.on_click(null, { ...cx, stop_propagation() {} });
  const hover = (over) => find(view.render(), "space-s1").events.on_hover(over, cx);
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
  find(found, "folder-f1").events.on_click();
  find(found, "machine-vm").events.on_click({}, cx);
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
  find(type(view, "beta"), "agents-search").events.on_key_down({ key: "escape" }, keys);
  assert.ok(find(view.render(), "space-s1"));
  find(type(view, "beta"), "agents-search-clear").events.on_click({}, cx);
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
  assert.ok(!walk(head).some(node => node.styles.asset?.[0] === "mods/workspace-chrome/spinner.svg"));
  assert.equal(view.hovered, null);
  data.layout = { id: "sidebar", size: { px: 44 } };
  assert.notEqual(find(view.render(), "space-s1").kids.at(-1).styles.text_color[0], "amber");
});
test("the filter keeps an agent at work whose helper is blocked", () => {
  delete stored["hide.states"];
  const { root } = sidebar([agent("t2", "s2", "tb2", "working", 2), agent("t3", "s2", "tb3", "idle", 3)], {
    terminals: [{ address: "h1", parent: "t2", state: "live", status: "blocked" }],
  });
  assert.ok(find(root, "agent-t2"));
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
  assert.match(find(row, "wait-t2").styles.tooltip[0], /PR 252/);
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
test("a waiting agent with its own row also keeps the note on the hourglass", () => {
  const { root } = sidebar([agent("t2", "s2", "tb2", "idle", 2), agent("t3", "s2", "tb3", "idle", 3)], {
    terminals: [{ address: "t2", state: "live", labels: { "buvis.waiting": "PR 252" } }],
  });
  const row = find(root, "agent-t2");
  assert.doesNotMatch(text(row), /PR 252/);
  assert.match(find(row, "wait-t2").styles.tooltip[0], /PR 252/);
});
test("a space let go on another space's agent row lands as on that space, not out of its folder", () => {
  const { view, root } = sidebar([agent("t2", "s2", "tb2", "done", 2), agent("t3", "s2", "tb3", "blocked", 3)]);
  const drops = [];
  view.drop = (...args) => drops.push(args);
  view.pressed = 0;
  const row = find(root, "agent-t3");
  row.events.on_mouse_move({}, cx);
  assert.equal(view.over, 1);
  row.events.on_mouse_up({}, cx);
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
test("the focus button stays at the end of a hovered space row", () => {
  const { view, root } = sidebar([agent("t2", "s2", "tb2", "idle", 2)], {
    terminals: [{ address: "t2", state: "live", labels: { "buvis.waiting": "PR 252" } }],
  });
  find(root, "space-s2").events.on_hover(true, cx);
  const row = find(view.render(), "space-s2").kids[0];
  assert.equal(row.kids.at(-1), find(row, "focus-s2"));
});

test("the pointer on an agent offers to make it wait, but not while it works", () => {
  const { view } = sidebar([agent("t1", "s1", "tb1", "working", 1), agent("t4", "s3", "tb4", "done", 3)]);
  view.hovered = "t1";
  assert.equal(find(view.render(), "wait-t1"), undefined);
  view.hovered = "t4";
  find(view.render(), "wait-t4").events.on_click({}, { stop_propagation() {} });
  assert.deepEqual(calls.findLast(([name]) => name === "openOverlay")[1].props, { wait: "t4" });
});
test("the spaces list shows the decision count and opens the inbox dialog", () => {
  data.shared["decisions.pending"] = 2;
  const button = find(sidebar([]).root, "agent-decisions");
  assert.equal(text(button), "Decisions (2)");
  button.events.on_click();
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
