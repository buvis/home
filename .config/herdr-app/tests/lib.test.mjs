// The shared lib (lib/buvis-lib.js), loaded through the harness.
// Run: node --test tests/lib.test.mjs
import assert from "node:assert/strict";
import { test, beforeEach } from "node:test";
import { installHost, expand, walk, norm, hasSpinner } from "./harness.mjs";

let data, runs, execs;
globalThis.__herdr = new Proxy({}, {
  get: (_t, name) => (...args) => {
    if (name === "run") { runs.push(args); return; }
    if (name === "exec") { execs.push(args); return data.exec(...args); }
    return typeof data[name] === "function" ? data[name](...args) : data[name];
  },
});
installHost();
const lib = await import("../lib/buvis-lib.js");

beforeEach(() => {
  runs = [];
  execs = [];
  data = {
    window: { visible: true }, spaces: [], panes: [], home: "/home/u", appHome: "/home/u/.config/herdr-app",
    layout: { id: "root", children: [{ id: "panel", children: [{ id: "panel-body", active: "runway" }] }] },
    readTextFile: async () => null, exec: async () => ({ code: 0, stdout: "/remote", stderr: "" }),
  };
});

test("agent_argv_orders_sandbox_daemon_and_prompt_flags", () => {
  assert.deepEqual(lib.agentArgv({ key: "codex", run: ["codex"] }, { unbound: true }),
    ["run-agent", "--no-sandbox", "codex", "--no-daemon"]);
  assert.deepEqual(lib.agentArgv({ key: "codex", run: ["codex"] }), ["run-agent", "codex", "--no-daemon"]);
  assert.deepEqual(lib.agentArgv({ key: "copilot", run: ["/bin/run-agent", "copilot"] }, { prompt: true }),
    ["/bin/run-agent", "copilot", "-i"]);
  assert.deepEqual(lib.agentArgv({ key: "copilot", run: ["copilot"] }), ["run-agent", "copilot"], "no prompt flag unless asked");
  assert.deepEqual(lib.agentArgv({ key: "claude", run: ["run-agent", "--no-sandbox", "claude"] }, { unbound: true }),
    ["run-agent", "--no-sandbox", "claude"], "an argv that is unbound already gets no second flag");
  const run = ["codex", "--no-daemon"];
  lib.agentArgv({ key: "codex", run });
  assert.deepEqual(run, ["codex", "--no-daemon"], "the agent's own argv is not changed");
});

test("open_in_selects_space_or_makes_one", () => {
  data.spaces = [{ id: "s1", folder: "/repo", tabs: [{ id: "t1" }] }];
  data.panes = [{ pane: "p1", tab: "t1", cwd: "/repo" }];
  lib.openIn({ folder: "/repo", on: null, paths: ["/repo"], name: "Build", argv: ["claude"], task: "go" });
  assert.deepEqual(runs, [["space.select", { id: "s1" }], ["tab.new", { space: "s1", folder: "/repo", name: "Build", argv: ["claude"], task: "go" }]]);

  runs = [];
  lib.openIn({ folder: "/repo", on: null, paths: ["/repo"] });
  assert.deepEqual(runs, [["space.select", { id: "s1" }]], "no argv: only show the space");

  runs = [];
  lib.openIn({ folder: "/other", on: null, paths: [], name: "Build", argv: ["claude"] });
  assert.deepEqual(runs, [["space.new", { folder: "/other", machine: "", tab: "Build", argv: ["claude"] }]],
    "this computer is machine \"\", not an omitted machine");

  runs = [];
  lib.openIn({ folder: "/other", on: "vps" });
  assert.deepEqual(runs, [["space.new", { folder: "/other", machine: "vps" }]]);
});

test("open_roster_sends_height_and_props", () => {
  const opened = [];
  data.openOverlay = (spec) => { opened.push(spec); return "o7"; };
  const row = (key, tip = null) => ({ key, name: key, tip });
  const choices = [row("claude", "not ready"), row("codex"), row("pi", "not ready")];
  assert.equal(lib.openRoster({ title: "Build", choices, folder: "/repo", on: "vps", paths: ["/repo", "/wt"] }), "o7", "the overlay id");
  assert.deepEqual(opened[0], { mod: "roster", kind: "popup", width: 280, height: 40 + 3 * 31 + 34 + 38,
    props: { title: "Build", tips: ["not ready"], choices, reply: null, folder: "/repo", on: "vps", paths: ["/repo", "/wt"] } },
    "a tip that two rows share counts once");

  lib.openRoster({ title: "Solve", choices: [], reply: "roster.pick.issues" });
  assert.equal(opened[1].height, 40 + 31 + 38, "no choice still has its one line");
  assert.deepEqual(opened[1].props, { title: "Solve", tips: [], choices: [], reply: "roster.pick.issues", folder: null, on: null, paths: [] });

  lib.openRoster({ title: "Step", choices, tips: [] });
  assert.deepEqual([opened[2].props.tips, opened[2].height], [[], lib.rosterHeight(choices, [])], "the caller's own tips win");
});

test("local_worktree_directory_runs_no_program", async () => {
  data.readTextFile = async () => JSON.stringify({ worktrees: { directory: "~/trees/" } });
  assert.equal(await lib.worktreeDirectory(null), "/home/u/trees");
  assert.deepEqual(execs, [], "this computer reads the home from the host");

  data.readTextFile = async () => null;
  assert.equal(await lib.worktreeDirectory(null), "/home/u/.herdr/worktrees", "no setting: the Herdr default");

  data.readTextFile = async () => JSON.stringify({ worktrees: { directory: "~/trees" } });
  assert.equal(await lib.worktreeDirectory("vps"), "/remote/trees");
  assert.deepEqual(execs, [["sh", ["-c", 'printf %s "$HOME"'], { on: "vps" }]], "another machine asks its own home");
});

test("worktree_directory_refuses_a_relative_or_empty_setting", async () => {
  for (const directory of ["trees", "  ", 5]) {
    data.readTextFile = async () => JSON.stringify({ worktrees: { directory } });
    await assert.rejects(lib.worktreeDirectory(null), /worktree directory/, String(directory));
  }
  data.readTextFile = async () => JSON.stringify({ worktrees: { directory: "C:\\trees\\" } });
  assert.equal(await lib.worktreeDirectory(null), "C:/trees");
});

test("panel_shown_is_false_while_the_window_is_hidden", () => {
  assert.equal(lib.panelShown("runway"), true);
  assert.equal(lib.panelShown("issues"), false, "another panel is open");
  data.window = { visible: false };
  assert.equal(lib.panelShown("runway"), false, "a hidden window shows nothing");
  data.window = null; // herdr-app check: no window
  assert.equal(lib.panelShown("runway"), true);
});

test("mod_shown_needs_a_pane_of_the_mod_in_the_tab_on_screen", () => {
  data.spaces = [{ id: "s", active: true, tabs: [{ id: "t", active: true }] }];
  data.panes = [{ pane: "p", tab: "t", mod: "ship-it-review" }];
  assert.equal(lib.modShown("ship-it-review"), true);
  assert.equal(lib.modShown("ship-it-prs"), false);
  data.window = { visible: false };
  assert.equal(lib.modShown("ship-it-review"), false);
});

test("ring_is_the_shared_spinner_at_the_asked_size", () => {
  const node = expand(lib.ring({ working: "#abc" }, 13));
  assert.equal(node.path, "mods/workspace-chrome/spinner.svg");
  assert.deepEqual(node.calls, [["size", [13]], ["flex_none", []], ["text_color", ["#abc"]], ["spin", [900]]]);
  assert.deepEqual(expand(lib.ring({ working: "#abc" })).calls[0], ["size", [12]], "12 unless asked");
});

// ---- the kit

// Each color is its own name, so a test reads which color of the theme a part has.
const T = new Proxy({}, { get: (_t, name) => String(name) });
const last = (node, call) => node.calls.findLast(([name]) => name === call)?.[1][0];
// Clicks an element and says what happened, in order.
function clicked(build) {
  const seen = [];
  const node = expand(build((event) => seen.push(["act", event])));
  node.on.on_click?.("event", { stop_propagation: () => seen.push(["stop"]) });
  return seen;
}

test("kit_button_click_stops_propagation_then_acts", () => {
  assert.deepEqual(clicked((onClick) => lib.button(T, "go", "Go", { onClick })), [["stop"], ["act", "event"]]);
  assert.deepEqual(clicked((onClick) => lib.chip(T, "x", "x", { onClick })), [["stop"], ["act", "event"]], "a chip in a row, the same");
  assert.deepEqual(clicked(() => lib.chip(T, "x", "x")), [], "a chip with no action leaves the click to its row");
  assert.deepEqual(clicked((onClick) => lib.listRow(T, "r", { onClick })), [["act", "event"]]);
});

test("kit_disabled_button_does_not_act", () => {
  assert.deepEqual(clicked((onClick) => lib.button(T, "go", "Go", { disabled: true, onClick })), [["stop"]], "nor does the row below it");
  assert.equal(last(expand(lib.button(T, "go", "Go", { disabled: true })), "opacity"), 0.5);
  assert.equal(last(expand(lib.button(T, "go", "Go")), "opacity"), undefined);
});

test("kit_button_without_an_action_does_not_look_clickable", () => {
  const live = (options) => expand(lib.button(T, "go", "Go", options)).calls.map(([name]) => name).filter((name) => name === "cursor_pointer" || name === "hover");
  assert.deepEqual(live({}), [], "a sample in a help dialog");
  assert.deepEqual(live({ onClick() {}, disabled: true }), []);
  assert.deepEqual(live({ onClick() {} }), ["cursor_pointer", "hover"]);
});

test("kit_busy_button_shows_the_ring_and_keeps_its_label", () => {
  const icons = (node) => walk(node).filter((n) => n.path).map((n) => n.path);
  const busy = expand(lib.button(T, "go", "Go", { busy: true, icon: "go.svg" }));
  assert.ok(hasSpinner(busy));
  assert.equal(norm(busy), "Go");
  assert.equal(icons(busy).length, 1, "the ring takes the place of the icon, so the button keeps its width");
  assert.deepEqual(icons(expand(lib.button(T, "go", "Go", { icon: "go.svg" }))), ["go.svg"]);
});

test("kit_primary_button_is_the_filled_one", () => {
  const look = (options) => { const n = expand(lib.button(T, "go", "Go", options)); return [last(n, "bg"), last(n, "text_color")]; };
  assert.deepEqual(look({ primary: true }), ["solid", "solid_foreground"]);
  assert.deepEqual(look({ color: "#112233" }), ["#1122331a", "#112233"]);
  assert.deepEqual(look({}), ["foreground", "foreground"], "a color that is no #rrggbb takes no alpha");
});

test("kit_selected_chip_uses_the_selected_background", () => {
  const look = (options) => { const n = expand(lib.chip(T, "x", "x", options)); return [last(n, "bg"), last(n, "text_color"), last(n, "border_color")]; };
  assert.deepEqual(look({ selected: true }), ["selected", "foreground", "border"]);
  assert.deepEqual(look({ selected: false }), ["raised", "muted", "border"]);
  assert.deepEqual(look({ color: "#112233" }), ["#1122331a", "#112233", "#11223355"]);
});

test("kit_list_row_shows_the_chosen_the_open_and_the_parked_item", () => {
  const look = (options) => { const n = expand(lib.listRow(T, "r", options)); return [last(n, "bg"), last(n, "opacity")]; };
  assert.deepEqual(look({}), ["surface", undefined]);
  assert.deepEqual(look({ selected: true }), ["selected", undefined]);
  assert.deepEqual(look({ open: true }), ["hover", undefined]);
  assert.deepEqual(look({ dim: true }), ["surface", 0.6]);
});

test("kit_status_dot_shows_its_label", () => {
  const node = expand(lib.statusDot(T, "ansi3", "Checks running"));
  assert.equal(norm(node), "Checks running");
  assert.equal(last(node, "text_color"), "ansi3");
  assert.deepEqual([last(node.kids[0], "size"), last(node.kids[0], "bg")], [6, "ansi3"]);
});

test("kit_step_ring_fills_up_to_the_level", () => {
  const filled = (level) => expand(lib.stepRing(T, level, "accent")).kids.map((k) => last(k, "text_color") === "accent");
  assert.deepEqual(filled(0), [false, false, false, false]);
  assert.deepEqual(filled(2), [true, true, false, false]);
  assert.deepEqual(filled(4), [true, true, true, true]);
});

test("kit_header_shows_count_and_ring", () => {
  const header = (options) => expand(lib.panelHeader(T, "Runway", options));
  assert.equal(norm(header({ count: "8" })), "Runway 8");
  assert.equal(norm(header()), "Runway", "no count, no badge");
  assert.equal(hasSpinner(header({ busy: true })), true);
  assert.equal(hasSpinner(header({ count: "8" })), false);
  assert.equal(last(header({ count: "8", hot: true }).kids[1], "text_color"), "accent");
  assert.equal(last(header({ count: "0" }).kids[1], "text_color"), "muted");
  const right = ["a", "b"].map((x) => globalThis.__kit.div().child(x));
  assert.equal(norm(header({ busy: true, middle: globalThis.__kit.div().child("label"), right })), "Runway label a b", "the right side is last");
});
