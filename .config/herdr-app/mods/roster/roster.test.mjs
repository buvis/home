// The agent popup: its rows, its keys, and what a choice does.
// Run: node --test mods/roster/roster.test.mjs
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { expand, installHost, norm, walk } from "../../tests/harness.mjs";

let props, events, focused;
globalThis.__herdr = {
  props: () => props, theme: () => new Proxy({}, { get: (_t, name) => name }),
  closeOverlay: (id) => { events.push(["close", id]); },
  setShared: (key, value) => { events.push(["shared", key, value]); },
  run: (name, args) => { events.push([name, args]); },
  spaces: () => [{ id: "s1", folder: "/repo", tabs: [{ id: "t1" }] }],
  panes: () => [{ pane: "p1", tab: "t1", cwd: "/repo" }],
};
installHost();
const { default: Roster } = await import("./main.js");

beforeEach(() => { events = []; focused = 0; });

const choice = (key, more = {}) => ({ key, name: key, icon: null, tint: false, via: "direct", disabled: false, tip: null,
  name_tab: `Tab ${key}`, argv: ["run-agent", key], task: `Work with ${key}`, ...more });
const THREE = [choice("claude"), choice("codex", { argv: ["run-agent", "codex", "--no-daemon"] }), choice("pi")];

// The popup, opened with the props that openRoster sends.
function open(choices, more = {}) {
  props = { title: "Build", tips: [], choices, reply: null, folder: "/repo", on: null, paths: ["/repo"], overlay: "o1", ...more };
  const view = new Roster();
  const timers = [];
  view.init({}, { focus_handle: () => ({ focus() { focused++; } }), timer: { after: (ms, fn) => timers.push([ms, fn]) } });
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

test("digit_starts_that_row", () => {
  const popup = open(THREE);
  assert.equal(norm(popup.tree()), "Build 1 claude direct 2 codex direct 3 pi direct No sandbox s", "each row shows its digit, the switch its s");
  popup.press("2");
  assert.deepEqual(events, startOf("codex", ["run-agent", "codex", "--no-daemon"]), "the popup closes first, then the agent starts");
  assert.deepEqual(popup.seen, { stopped: 1, notified: 1 });

  const many = open(Array.from({ length: 10 }, (_, i) => choice(`a${i + 1}`)));
  assert.match(norm(many.tree()), / 9 a9 direct a10 direct /, "a tenth row has no digit");
});

test("the_popup_takes_the_keyboard_when_it_opens_and_again_after_600_ms", () => {
  const { timers, tree } = open(THREE);
  assert.equal(focused, 1);
  assert.deepEqual(timers.map(([ms]) => ms), [600]);
  timers[0][1]();
  assert.equal(focused, 2);
  assert.ok(tree().calls.some(([name]) => name === "track_focus"), "the root follows the focus");
});

test("off_row_ignores_digit_enter_and_click", () => {
  const popup = open([choice("claude", { disabled: true, tip: "not ready" })], { tips: ["not ready"] });
  assert.deepEqual(popup.lit(), [], "no row to choose, no highlight");
  assert.ok(popup.dim("claude"));
  assert.match(norm(popup.tree()), /1 claude direct not ready No sandbox/, "the tip is under its row");
  popup.press("1");
  popup.press("enter");
  popup.press("down");
  popup.click("claude");
  popup.press("2");
  assert.deepEqual(events, [], "an off row, and a digit above the row count, do nothing");
});

test("a_tip_that_rows_share_shows_once_under_the_last_of_them", () => {
  const popup = open([choice("claude", { tip: "one queue" }), choice("codex", { tip: "one queue" }), choice("pi")], { tips: ["one queue"] });
  assert.equal(norm(popup.tree()), "Build 1 claude direct 2 codex direct one queue 3 pi direct No sandbox s");
});

test("arrows_skip_off_rows_and_wrap", () => {
  const popup = open([choice("claude"), choice("codex", { disabled: true }), choice("pi")]);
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

test("enter_starts_the_highlighted_row", () => {
  const popup = open([choice("claude", { disabled: true }), choice("codex"), choice("pi")]);
  assert.deepEqual(popup.lit(), ["codex"]);
  popup.press("down");
  popup.press("enter", { key_char: "\n" });
  assert.deepEqual(events, startOf("pi", ["run-agent", "pi"]));
});

test("s_flips_no_sandbox_and_it_is_off_on_open", () => {
  const popup = open(THREE);
  const isOn = () => walk(popup.row("unbound")).some((n) => n.calls.some(([name, args]) => name === "bg" && args[0] === "blocked"));
  assert.equal(isOn(), false);
  popup.press("s");
  assert.equal(isOn(), true);
  popup.press("s");
  assert.equal(isOn(), false);
  popup.click("unbound");
  assert.equal(isOn(), true, "a click flips it too");
  assert.deepEqual(popup.lit(), ["claude"], "the highlight stays on a row that is still on");
  assert.equal(open(THREE).row("unbound").calls.some(([name, args]) => name === "text_color" && args[0] === "blocked"), false, "off again in the next popup");
  assert.deepEqual(events, []);
});

test("autocodex_stays_sandboxed", () => {
  const popup = open([choice("autocodex", { argv: ["autocodex", "--once"] }), choice("claude", { argv: ["/home/u/bin/run-agent", "claude"] })]);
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

test("reply_mode_answers_through_shared_state", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 10_000 });
  const plain = ({ key, name, icon, tint }) => ({ key, name, icon, tint, via: "" });
  const popup = open(THREE.map(plain), { reply: "roster.pick.prs", folder: null, paths: [] });
  popup.press("s");
  assert.deepEqual(popup.lit(), ["claude"], "a choice without an argv is the opener's to start");
  popup.press("enter");
  assert.deepEqual(events, [["close", "o1"], ["shared", "roster.pick.prs", { key: "claude", unbound: true, at: 10_000 }]], "no agent starts here");
});

test("direct_mode_adds_no_sandbox_after_run_agent", () => {
  const popup = open(THREE);
  popup.press("s");
  popup.click("codex");
  assert.deepEqual(events, startOf("codex", ["run-agent", "--no-sandbox", "codex", "--no-daemon"]));
  assert.deepEqual(THREE[1].argv, ["run-agent", "codex", "--no-daemon"], "the choice itself is not changed");
});

test("escape_starts_nothing", () => {
  const popup = open(THREE);
  popup.press("escape");
  popup.press("x");
  assert.deepEqual(events, [], "Escape is Herdr's: it closes the popup without a choice");
  assert.deepEqual(popup.seen, { stopped: 0, notified: 0 }, "a key that the popup does not use goes on");
});

test("a_chord_is_no_choice_but_shift_is_allowed", () => {
  for (const name of ["control", "alt", "platform"]) {
    const popup = open(THREE);
    for (const key of ["1", "enter", "s", "down"]) popup.press(key, { modifiers: { [name]: true } });
    assert.deepEqual([events, popup.lit(), popup.seen], [[], ["claude"], { stopped: 0, notified: 0 }], name);
  }
  // A keyboard that types its digits with Shift.
  open(THREE).press("+", { key_char: "2", modifiers: { shift: true } });
  assert.deepEqual(events, startOf("codex", ["run-agent", "codex", "--no-daemon"]));
});

// The key that opened the popup, or a long press, must not choose an agent or flip the switch.
test("a_held_key_only_moves_the_highlight", () => {
  const popup = open(THREE);
  for (const key of ["1", "enter", "s"]) popup.press(key, { is_held: true });
  assert.deepEqual(events, []);
  assert.equal(popup.row("unbound").calls.some(([name, args]) => name === "text_color" && args[0] === "blocked"), false, "the switch is still off");
  popup.press("down", { is_held: true });
  assert.deepEqual(popup.lit(), ["codex"]);
  popup.press("up", { is_held: true });
  assert.deepEqual(popup.lit(), ["claude"]);
});

test("a_popup_acts_once", () => {
  const popup = open(THREE);
  popup.click("codex");
  popup.click("codex");
  popup.press("1");
  popup.press("enter");
  assert.deepEqual(events, startOf("codex", ["run-agent", "codex", "--no-daemon"]), "a double click starts one agent");
});

// Runway's Implement: both drivers start through their own launcher.
test("with_no_row_that_can_leave_the_sandbox_s_turns_every_row_off", () => {
  const popup = open([choice("autoclaude", { argv: ["autoclaude"] }), choice("autocodex", { argv: ["autocodex"] })]);
  popup.press("s");
  assert.equal(norm(popup.tree()), "Build 1 autoclaude sandbox only 2 autocodex sandbox only No sandbox s");
  assert.deepEqual(popup.lit(), []);
  for (const key of ["1", "2", "enter", "down"]) popup.press(key);
  assert.deepEqual([events, popup.lit()], [[], []]);
  popup.press("s");
  assert.deepEqual(popup.lit(), ["autoclaude"], "off again: the first row has the highlight");
});
