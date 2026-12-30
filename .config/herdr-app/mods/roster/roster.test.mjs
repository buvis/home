// The agent popup: its rows, its keys, and what a choice does.
// Run: node --test mods/roster/roster.test.mjs
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { expand, installHost, makeCx, norm, settle, walk } from "../../tests/harness.mjs";

let props, events, focused;
globalThis.__herdr = {
  appHome: () => "/herdr", home: () => "/home",
  readTextFile: async (path) => path.endsWith("plan-runner.json") ? readFileSync(new URL("../../plan-runner.json", import.meta.url), "utf8")
    : JSON.stringify({ defaultProvider: "llamacpp", defaultModel: "local" }),
  props: () => props, theme: () => new Proxy({}, { get: (_t, name) => name }),
  closeOverlay: (id) => { events.push(["close", id]); },
  setShared: (key, value) => { events.push(["shared", key, value]); },
  run: (name, args) => { events.push([name, args]); },
  spaces: () => [{ id: "s1", folder: "/repo", tabs: [{ id: "t1" }] }],
  panes: () => [{ pane: "p1", tab: "t1", cwd: "/repo" }],
};
installHost();
const { default: NewMenu } = await import("../my-new-menu/main.js");
const { withModel } = await import("./model-picker.js");
const { default: Roster } = await import("./main.js");

beforeEach(() => { events = []; focused = 0; });

const choice = (key, more = {}) => ({ key, name: key, icon: null, tint: false, via: "direct", disabled: false, tip: null,
  name_tab: `Tab ${key}`, argv: ["run-agent", key], task: `Work with ${key}`, ...more });
const THREE = [choice("claude"), choice("codex", { argv: ["run-agent", "codex", "--no-daemon"] }), choice("pi")];

// The popup, opened with the props that openRoster sends.
async function open(choices, more = {}) {
  props = { title: "Build", tips: [], choices, reply: null, folder: "/repo", on: null, paths: ["/repo"], overlay: "o1", ...more };
  const view = new Roster();
  const timers = [];
  let ready;
  view.init({}, { spawn: (fn) => { ready = fn({ notify() {} }); }, focus_handle: () => ({ focus() { focused++; } }), timer: { after: (ms, fn) => timers.push([ms, fn]) } });
  await ready;
  const tree = () => expand(view.render());
  const node = (id) => walk(tree()).find((n) => n.calls.some(([name, args]) => name === "id" && args[0] === id));
  const seen = { stopped: 0, notified: 0 };
  const cx = { stop_propagation() { seen.stopped++; }, notify() { seen.notified++; } };
  return {
    tree, timers, seen,
    row: (key) => node(`pick-${key}`),
    press: (key, { modifiers, ...more } = {}) => tree().on.on_key_down({ key, keystroke: key, ...(key.length === 1 ? { key_char: key } : {}),
      is_held: false, ...more, modifiers: { shift: false, alt: false, control: false, platform: false, function: false, ...modifiers } }, cx),
    click: (key) => node(`pick-${key}`).on.on_click({}, cx),
    // The rows with the highlight's background.
    lit: () => choices.map((c) => c.key).filter((key) => node(`pick-${key}`).calls.some(([name, args]) => name === "bg" && args[0] === "selected")),
    dim: (key) => node(`pick-${key}`).calls.some(([name, args]) => name === "opacity" && args[0] === 0.5),
  };
}
const startOf = (key, argv) => [["close", "o1"], ["space.select", { id: "s1" }],
  ["tab.new", { space: "s1", folder: "/repo", name: `Tab ${key}`, argv, task: `Work with ${key}` }]];

test("digit_starts_that_row", async () => {
  const popup = await open(THREE);
  assert.equal(norm(popup.tree()), "Build m Model e Effort 1 claude opus medium direct 2 codex gpt-6.2-sol medium direct 3 pi llamacpp/local medium direct No sandbox s", "each row shows its digit, the switch its s");
  popup.press("2");
  assert.deepEqual(events, startOf("codex", ["run-agent", "codex", "--no-daemon", "-m", "gpt-6.2-sol", "-c", 'model_reasoning_effort="medium"']), "the popup closes first, then the agent starts");
  assert.deepEqual(popup.seen, { stopped: 1, notified: 1 });

  const many = await open(Array.from({ length: 10 }, (_, i) => choice(`a${i + 1}`)));
  assert.match(norm(many.tree()), / 9 a9 direct a10 direct /, "a tenth row has no digit");
});

test("the_popup_takes_the_keyboard_when_it_opens_and_again_after_600_ms", async () => {
  const { timers, tree } = await open(THREE);
  assert.equal(focused, 1);
  assert.deepEqual(timers.map(([ms]) => ms), [600]);
  timers[0][1]();
  assert.equal(focused, 2);
  assert.ok(tree().calls.some(([name]) => name === "track_focus"), "the root follows the focus");
});

test("off_row_ignores_digit_enter_and_click", async () => {
  const popup = await open([choice("claude", { disabled: true, tip: "not ready" })], { tips: ["not ready"] });
  assert.deepEqual(popup.lit(), [], "no row to choose, no highlight");
  assert.ok(popup.dim("claude"));
  assert.match(norm(popup.tree()), /1 claude opus medium direct not ready No sandbox/, "the tip is under its row");
  popup.press("1");
  popup.press("enter");
  popup.press("down");
  popup.click("claude");
  popup.press("2");
  assert.deepEqual(events, [], "an off row, and a digit above the row count, do nothing");
});

test("a_tip_that_rows_share_shows_once_under_the_last_of_them", async () => {
  const popup = await open([choice("claude", { tip: "one queue" }), choice("codex", { tip: "one queue" }), choice("pi")], { tips: ["one queue"] });
  assert.equal(norm(popup.tree()), "Build m Model e Effort 1 claude opus medium direct 2 codex gpt-6.2-sol medium direct one queue 3 pi llamacpp/local medium direct No sandbox s");
});

test("arrows_skip_off_rows_and_wrap", async () => {
  const popup = await open([choice("claude"), choice("codex", { disabled: true }), choice("pi")]);
  assert.deepEqual(popup.lit(), ["claude"], "the highlight starts on the first row that is on");
  popup.press("down");
  assert.deepEqual(popup.lit(), ["pi"]);
  popup.press("down");
  assert.deepEqual(popup.lit(), ["claude"]);
  popup.press("up");
  assert.deepEqual(popup.lit(), ["pi"]);
  popup.press("up");
  assert.deepEqual(popup.lit(), ["claude"]);
  assert.deepEqual(events, []);
});

test("enter_starts_the_highlighted_row", async () => {
  const popup = await open([choice("claude", { disabled: true }), choice("codex"), choice("pi")]);
  assert.deepEqual(popup.lit(), ["codex"]);
  popup.press("down");
  popup.press("enter", { key_char: "\n" });
  assert.deepEqual(events, startOf("pi", ["run-agent", "pi", "--model", "llamacpp/local", "--thinking", "medium"]));
});

test("s_flips_no_sandbox_and_it_is_off_on_open", async () => {
  const popup = await open(THREE);
  const isOn = () => walk(popup.row("unbound")).some((n) => n.calls.some(([name, args]) => name === "bg" && args[0] === "blocked"));
  assert.equal(isOn(), false);
  popup.press("s");
  assert.equal(isOn(), true);
  popup.press("s");
  assert.equal(isOn(), false);
  popup.click("unbound");
  assert.equal(isOn(), true, "a click flips it too");
  assert.deepEqual(popup.lit(), ["claude"], "the highlight stays on a row that is still on");
  assert.equal((await open(THREE)).row("unbound").calls.some(([name, args]) => name === "text_color" && args[0] === "blocked"), false, "off again in the next popup");
  assert.deepEqual(events, []);
});

test("autocodex_stays_sandboxed", async () => {
  const popup = await open([choice("autocodex", { argv: ["autocodex", "--once"] }), choice("claude", { argv: ["/home/u/bin/run-agent", "claude"] })]);
  assert.deepEqual(popup.lit(), ["autocodex"]);
  popup.press("s");
  assert.match(norm(popup.row("autocodex")), /sandbox only$/);
  assert.ok(popup.dim("autocodex"));
  assert.ok(!popup.dim("claude"), "run-agent with its full path can leave the sandbox");
  assert.deepEqual(popup.lit(), ["claude"], "the highlight leaves the row");
  popup.press("1");
  popup.click("autocodex");
  assert.deepEqual(events, [], "its digit and a click start nothing");
  popup.press("up");
  assert.deepEqual(popup.lit(), ["claude"], "the arrows cannot reach it, so Enter cannot either");
  popup.press("s");
  popup.press("1");
  assert.deepEqual(events.at(-1)[1].argv, ["autocodex", "--once"], "in the sandbox it starts as sent");
});

test("reply_mode_answers_through_shared_state", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 10_000 });
  const plain = ({ key, name, icon, tint }) => ({ key, name, icon, tint, via: "" });
  const popup = await open(THREE.map(plain), { reply: "roster.pick.prs", folder: null, paths: [] });
  popup.press("s");
  assert.deepEqual(popup.lit(), ["claude"], "a choice without an argv is the opener's to start");
  popup.press("enter");
  assert.deepEqual(events, [["close", "o1"], ["shared", "roster.pick.prs", { key: "claude", unbound: true, model: "opus", effort: "medium", at: 10_000 }]], "no agent starts here");
});

test("direct_mode_adds_no_sandbox_after_run_agent", async () => {
  const popup = await open(THREE);
  popup.press("s");
  popup.click("codex");
  assert.deepEqual(events, startOf("codex", ["run-agent", "--no-sandbox", "codex", "--no-daemon", "-m", "gpt-6.2-sol", "-c", 'model_reasoning_effort="medium"']));
  assert.deepEqual(THREE[1].argv, ["run-agent", "codex", "--no-daemon"], "the choice itself is not changed");
});

test("escape_starts_nothing", async () => {
  const popup = await open(THREE);
  popup.press("escape");
  popup.press("x");
  assert.deepEqual(events, [], "Escape is Herdr's: it closes the popup without a choice");
  assert.deepEqual(popup.seen, { stopped: 0, notified: 0 }, "a key that the popup does not use goes on");
});

test("a_chord_is_no_choice_but_shift_is_allowed", async () => {
  for (const name of ["control", "alt", "platform"]) {
    const popup = await open(THREE);
    for (const key of ["1", "enter", "s", "down"]) popup.press(key, { modifiers: { [name]: true } });
    assert.deepEqual([events, popup.lit(), popup.seen], [[], ["claude"], { stopped: 0, notified: 0 }], name);
  }
  // A keyboard that types its digits with Shift.
  (await open(THREE)).press("+", { key_char: "2", modifiers: { shift: true } });
  assert.deepEqual(events, startOf("codex", ["run-agent", "codex", "--no-daemon", "-m", "gpt-6.2-sol", "-c", 'model_reasoning_effort="medium"']));
});

// The key that opened the popup, or a long press, must not choose an agent or flip the switch.
test("a_held_key_only_moves_the_highlight", async () => {
  const popup = await open(THREE);
  for (const key of ["1", "enter", "s"]) popup.press(key, { is_held: true });
  assert.deepEqual(events, []);
  assert.equal(popup.row("unbound").calls.some(([name, args]) => name === "text_color" && args[0] === "blocked"), false, "the switch is still off");
  popup.press("down", { is_held: true });
  assert.deepEqual(popup.lit(), ["codex"]);
  popup.press("up", { is_held: true });
  assert.deepEqual(popup.lit(), ["claude"]);
});

test("a_popup_acts_once", async () => {
  const popup = await open(THREE);
  popup.click("codex");
  popup.click("codex");
  popup.press("1");
  popup.press("enter");
  assert.deepEqual(events, startOf("codex", ["run-agent", "codex", "--no-daemon", "-m", "gpt-6.2-sol", "-c", 'model_reasoning_effort="medium"']), "a double click starts one agent");
});

// Runway's Implement: both drivers start through their own launcher.
test("with_no_row_that_can_leave_the_sandbox_s_turns_every_row_off", async () => {
  const popup = await open([choice("autoclaude", { argv: ["autoclaude"] }), choice("autocodex", { argv: ["autocodex"] })]);
  popup.press("s");
  assert.equal(norm(popup.tree()), "Build 1 autoclaude sandbox only 2 autocodex sandbox only No sandbox s");
  assert.deepEqual(popup.lit(), []);
  for (const key of ["1", "2", "enter", "down"]) popup.press(key);
  assert.deepEqual([events, popup.lit()], [[], []]);
  popup.press("s");
  assert.deepEqual(popup.lit(), ["autoclaude"], "off again: the first row has the highlight");
});

test("a fresh Codex choice pins both settings even after a previous Astra high session", async () => {
  const previous = await open(THREE);
  previous.click("codex-model");
  previous.click("codex-effort");
  assert.deepEqual(previous.lit(), ["codex"]);
  assert.deepEqual([previous.seen.stopped, events], [2, []], "model clicks cannot start the row");
  previous.press("enter");
  assert.deepEqual(events.at(-1)[1].argv.slice(-4), ["-m", "gpt-6.3-astra", "-c", 'model_reasoning_effort="high"']);
  events = [];
  const popup = await open(THREE);
  assert.match(norm(popup.row("codex")), /gpt-6\.2-sol medium/);
  popup.press("2");
  assert.deepEqual(events, startOf("codex", ["run-agent", "codex", "--no-daemon", "-m", "gpt-6.2-sol", "-c", 'model_reasoning_effort="medium"']));
});

test("the plan highlights its agent, m and e override only that row, and a reply carries both", async () => {
  const agent = { agent: "codex", model: "gpt-6.1-sol", effort: "low" };
  const popup = await open(THREE, { models: { agent }, reply: "roster.pick.issues" });
  assert.deepEqual(popup.lit(), ["codex"]);
  assert.match(norm(popup.row("codex")), /gpt-6\.1-sol low/);
  popup.press("m");
  popup.press("e");
  assert.match(norm(popup.row("codex")), /gpt-6-luna medium/);
  assert.match(norm(popup.row("claude")), /opus medium/);
  popup.press("enter");
  assert.deepEqual(events[1][2], { key: "codex", model: "gpt-6-luna", effort: "medium", unbound: false, at: events[1][2].at });
  assert.equal(agent.model, "gpt-6.1-sol");
});

test("profile sets all direct rows, local highlights Pi and Kiro skips unsupported medium", async () => {
  const rows = [...THREE, choice("kiro"), choice("claude-direct")];
  const popup = await open(rows, { models: { profile: "light" } });
  assert.match(norm(popup.row("codex")), /gpt-6-luna medium/);
  popup.click("codex-model");
  assert.match(norm(popup.row("codex")), /gpt-6\.1-terra medium/);
  popup.press("enter");
  assert.deepEqual(events.at(-1)[1].argv.slice(-4), ["-m", "gpt-6.1-terra", "-c", 'model_reasoning_effort="medium"']);
  assert.match(norm(popup.row("claude-direct")), /sonnet medium/);
  popup.click("kiro-effort");
  assert.match(norm(popup.row("kiro")), /claude-sonnet-5.5 xhigh/);
  const local = await open(rows, { models: { profile: "local" } });
  assert.deepEqual(local.lit(), ["pi"]);
  const deep = await open(rows, { models: { profile: "deep" } });
  assert.match(norm(deep.row("codex")), /gpt-6\.3-astra high/);
});

test("a new picker reads updated provider settings and keeps paid Pi opt-in", async (t) => {
  const host = globalThis.__herdr;
  t.after(() => { globalThis.__herdr = host; });
  const original = JSON.parse(await host.readTextFile("/herdr/plan-runner.json"));
  const light = {
    claude: ["sonnet-next", "high"], codex: ["gpt-next", "low"], kiro: ["claude-next", "xhigh"],
    copilot: ["claude-next", "medium"], pi: ["openrouter/anthropic/claude-next", "medium"],
  };
  const changed = { ...original, profiles: { ...original.profiles, light } };
  globalThis.__herdr = { ...host, readTextFile: async path => path.endsWith("plan-runner.json")
    ? JSON.stringify(changed) : host.readTextFile(path) };
  const popup = await open(Object.keys(light).map(key => choice(key)), { models: { profile: "light" } });
  for (const [agent, pair] of Object.entries(light)) {
    if (agent === "pi") {
      assert.match(norm(popup.row(agent)), /llamacpp\/local/);
      popup.click("pi-model");
    }
    assert.ok(norm(popup.row(agent)).includes(pair.join(" ").replace("openrouter/anthropic/", "OpenRouter / ")), agent);
  }
});

test("replace old model options, keep the launcher, permissions and prompt position", () => {
  const pick = { model: "other", effort: "high" };
  const base = ["run-agent", "codex", "--sandbox", "danger-full-access", "--ask-for-approval", "on-request", "-c", "a=1"];
  assert.deepEqual(withModel("codex-direct", [...base, "--model=old", "-c", 'model_reasoning_effort="low"'], pick),
    [...base, "--no-daemon", "-m", "other", "-c", 'model_reasoning_effort="high"']);
  assert.deepEqual(withModel("copilot", ["copilot", "--allow-all", "-i"], pick),
    ["copilot", "--allow-all", "--model", "other", "--reasoning-effort", "high", "-i"]);
  assert.deepEqual(withModel("kiro", ["kiro-cli", "chat", "--trust-all-tools"], pick),
    ["kiro-cli", "chat", "--trust-all-tools", "--model", "other", "--effort", "high"]);
  assert.throws(() => withModel("codex", base, { ...pick, model: "--evil" }), /Invalid model/);
});

test("new tab shows both settings and uses the changed pair on a digit", async (t) => {
  const host = globalThis.__herdr;
  const codex = { key: "codex", name: "Codex", installed: true, run: ["run-agent", "codex", "--sandbox", "danger-full-access"] };
  globalThis.__herdr = { ...host, props: () => ({ overlay: "plus" }), shared: () => null, keys: () => [], window: () => null,
    spaces: () => [{ id: "s1", active: true }], hc: async () => ({ code: 1 }), knownAgents: async () => [codex] };
  t.after(() => { globalThis.__herdr = host; });
  const menu = new NewMenu();
  menu.init({}, makeCx());
  await settle();
  const draw = () => expand(menu.render());
  assert.match(norm(draw()), /Codex gpt-6\.2-sol medium/);
  for (const id of ["pick-codex-model", "pick-codex-effort"])
    walk(draw()).find((n) => n.calls.some(([m, a]) => m === "id" && a[0] === id)).on.on_click({}, makeCx());
  assert.match(norm(draw()), /Codex gpt-6\.3-astra high/);
  draw().on.on_key_down({ key: "1", modifiers: {} });
  assert.deepEqual(events.at(-1), ["tab.new", { space: "s1", argv: [...codex.run, "--no-daemon", "-m", "gpt-6.3-astra", "-c", 'model_reasoning_effort="high"'] }]);
});

test("missing settings cannot launch Codex unpinned or switch Pi to a paid model by default", async (t) => {
  const host = globalThis.__herdr, alerts = [];
  t.after(() => { globalThis.__herdr = host; });
  globalThis.__herdr = { ...host, readTextFile: async () => null, notify: (n) => alerts.push(n) };
  const broken = await open(THREE);
  broken.press("2");
  assert.equal(alerts[0].level, "error");
  assert.deepEqual(events, []);
  globalThis.__herdr.readTextFile = (path) => path.endsWith("settings.json") ? null : host.readTextFile(path);
  const local = await open(THREE);
  local.press("3");
  assert.deepEqual(events, []);
  local.click("pi-model");
  local.press("enter");
  assert.deepEqual(events.at(-1)[1].argv.slice(-4), ["--model", "openrouter/anthropic/claude-sonnet-5.6", "--thinking", "medium"]);
});

test("specialist choices show supported effort and send the displayed pair", async () => {
  for (const [agent, model, effort, flag] of [
    ["copilot", "gemini-4-carbon", "high", "--reasoning-effort"],
    ["kiro", "grok-4.7", "xhigh", "--effort"],
  ]) {
    const popup = await open([choice(agent)], {models:{profile:"deep"}});
    popup.click(agent + "-model");
    assert.ok(norm(popup.row(agent)).includes(model + " " + effort));
    popup.click(agent);
    assert.ok(events.at(-1)[1].argv.join(" ").includes("--model " + model + " " + flag + " " + effort));
  }
  const popup = await open([choice("copilot")]);
  popup.click("copilot-model");
  popup.click("copilot-model");
  assert.match(norm(popup.row("copilot")), /kimi-k3.1-pro high/);
  popup.click("copilot-effort");
  assert.match(norm(popup.row("copilot")), /kimi-k3.1-pro low/);
});
