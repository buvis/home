import {readFileSync} from "node:fs";
import assert from "node:assert/strict";
import {test} from "node:test";
import {NODE, TASK_ERRORS, expand, hasSpinner, installHost, makeCx, norm, settle, textOf, walk} from "../../tests/harness.mjs";

installHost({kit: {Scrollbar: {horizontal: () => globalThis.__kit.h_flex()}}});
const {default: Roster} = await import("../roster/main.js");

// A fake world: checkouts per machine (the first is the repo's main), spaces, and the focused pane.
const SECTIONS = ["backlog", "wip", "hold", "done", "intake"];
function listing(c) {
  const lines = SECTIONS.flatMap((s) => [`@${s}`, ...(c[s] ?? [])]);
  return [...lines, "@pm", "@specflow", c.specflow ? JSON.stringify({specsDir: "docs/specs"}) : ""].join("\n");
}
const inside = (path, root) => path === root || path?.startsWith(`${root}/`);
const PM = "docs/dev/project-management";
const TITLES = {"00005-old.md": "Old thing", "00010-alpha.md": "Queue alpha", "00011-beta.md": "Queue beta",
  "00012-gamma.md": "Gamma work", "00030-paused.md": "Paused thing", "00040-done.md": "Done thing",
  "00022-late": "Late idea", "00020-remote.md": "Remote thing", "00021-delta.md": "Delta work",
  "00009-cross-host-validation": "cross host validation"};
// Every file the reader may ask for: PRD texts, intake ideas and autopilot state; anything else is null.
function filesOf(checkouts) {
  const files = {};
  for (const c of checkouts) {
    for (const s of ["backlog", "wip", "hold", "done"]) {
      for (const f of c[s] ?? []) files[`${c.path}/${PM}/prds/${s}/${f}`] = c.texts?.[f] ?? `# ${TITLES[f]}\n\nBody.\n`;
    }
    for (const f of c.intake ?? []) files[`${c.path}/${PM}/intake/new/${f}/idea.md`] = `# ${TITLES[f]}\n`;
    if (c.state) files[`${c.path}/${PM}/autopilot/state.json`] = JSON.stringify(c.state);
  }
  return files;
}
const PANEL = {id: "root", children: [{id: "panel", hidden: false, children: [{id: "panel-body", active: "runway",
  children: [{id: "runway", content: {mod: "runway"}}]}]}]};
const DIM = "#111111";
const MUTED = "#222222";

// `specflowDirs`: folders `test -d` finds; a checkout's `specflow` list is its validate_spec.py status.
// `passing`: eligibility commands that `/bin/sh -c` passes; any other fails.
// `present`: paths `test -e` finds, and "path:pattern" a `grep -q` finds (eligibility looks run at load).
function world({on = null, checkouts, spaces, focusedPane, agents, specflowDirs = [], passing = [], present = []}) {
  const calls = {exec: [], run: [], knownAgents: [], readTextFile: [], overlay: [], notify: []};
  const files = filesOf(checkouts);
  // Reads and git calls answer only on the fixture's machine, so dropped `on` plumbing fails.
  const here = (options) => (options?.on ?? null) === on;
  const owner = (where) => checkouts.filter((c) => inside(where, c.path)).sort((a, b) => b.path.length - a.path.length)[0];
  const ok = (stdout) => ({code: 0, stdout, stderr: ""});
  const panes = spaces.flatMap((s) => s.tabs.map((t) => ({pane: t.pane, terminal: `${t.id}-term`, tab: t.id,
    title: "sh", cwd: t.cwd, branch: null, status: null, app: null, focused: t.pane === focusedPane, zoomed: false})));
  const focus = panes.find((p) => p.focused);
  const focusSpace = spaces.find((s) => s.tabs.some((t) => t.id === focus.tab));
  globalThis.__herdr = {
    exec: async (command, args = [], options = {}) => {
      calls.exec.push({command, args, options});
      const where = args.includes("-C") ? args[args.indexOf("-C") + 1] : options.cwd;
      const at = (p) => (String(p).startsWith("/") ? p : `${options.cwd}/${p}`);
      if (command === "test") return {code: specflowDirs.includes(args[1]) || present.includes(at(args[1])) ? 0 : 1, stdout: "", stderr: ""};
      if (command === "grep") return {code: present.includes(`${at(args.at(-1))}:${args[args.indexOf("-e") + 1]}`) ? 0 : 1, stdout: "", stderr: ""};
      if (!here(options)) return {code: 255, stdout: "", stderr: `ssh: wrong machine ${options?.on}`};
      if (command === "/bin/sh" && args[0] === "-c") {
        return passing.includes(args[1]) ? ok("") : {code: 1, stdout: "", stderr: "no such file"};
      }
      if (command === "sh" && String(args[1]).includes("HOME")) return ok(on ? "/srv/home" : "/home/u");
      if (command === "sh" && args[1] === 'test -f "$1"') return {code: specflowDirs.length ? 0 : 1, stdout: "", stderr: ""};
      const c = owner(where) ?? checkouts.find((k) => args.some((a) => String(a).includes(k.path)));
      if (command === "python3" && c?.specflow) return ok(JSON.stringify({specs: c.specflow}));
      if (command === "git" && args.includes("rev-parse") && c) {
        return ok(`${args.includes("--git-common-dir") ? `${checkouts[0].path}/.git` : c.path}\n`);
      }
      if (command === "git" && args.includes("worktree") && c) {
        return ok(checkouts.map((k) => `worktree ${k.path}\nHEAD ${"a".repeat(40)}\nbranch refs/heads/${k.branch}\n`).join("\n"));
      }
      if (command === "git" && args.includes("config") && args.includes("--get-regexp")) {
        return {code: 1, stdout: "", stderr: ""};
      }
      if (c && command !== "git") return ok(listing(c));
      return {code: 128, stdout: "", stderr: `fatal: not handled: ${command} ${args.join(" ")}`};
    },
    readTextFile: async (path, options) => {
      if (path.endsWith("/plan-runner.json")) return readFileSync(new URL("../../plan-runner.json", import.meta.url), "utf8");
      if (path.endsWith("/.pi/agent/settings.json")) return JSON.stringify({defaultProvider: "llamacpp", defaultModel: "local"});
      calls.readTextFile.push({path, options});
      return here(options) ? files[path] ?? null : null;
    },
    knownAgents: (options) => { calls.knownAgents.push(options); return agents(); },
    run: (name, args) => { calls.run.push([name, args]); return null; },
    spaces: () => spaces.map((s, index) => ({id: s.id, index, name: s.id, named: false, folder: s.folder,
      machine: s.machine ?? null, branch: null, active: s === focusSpace, status: null,
      tabs: s.tabs.map((t, i) => ({id: t.id, index: i + 1, name: String(i + 1), named: false, active: true,
        status: null, panes: 1, zoomed: false, settled: false}))})),
    panes: () => panes,
    focused: () => ({space: focusSpace.id, tab: focus.tab, pane: focus.pane, terminal: focus.terminal, shown: null,
      agent: null, cwd: focus.cwd}),
    machines: () => [{name: null, layout: "ready"}, ...(on ? [{name: on, layout: "ready"}] : [])],
    home: () => "/home/u", appHome: () => "/home/u/.config/herdr-app", checking: () => false,
    theme: () => new Proxy({}, {get: (_t, k) => (k === "dim" ? DIM : k === "muted" ? MUTED : "#808080")}),
    settings: () => ({dark: true}),
    agents: () => [], terminals: () => [],
    layout: () => PANEL, layouts: () => [], keys: () => [], commands: () => [],
    props: () => ({}), shared: () => undefined, setShared: () => null, setAgentOrder: () => null,
    nextCommand: () => new Promise(() => {}), watchFolder: () => Object.assign(new Promise(() => {}), {cancel() {}}),
    notify: (n) => { calls.notify.push(n); return null; },
    openOverlay: (spec) => { calls.overlay.push(spec); return "o1"; }, closeOverlay: () => null, setWindowTitle: () => null,
    window: () => ({platform: "macos", active: true, visible: true}),
  };
  return (globalThis.__calls = calls);
}

let generation = 0;
async function openPanel() {
  TASK_ERRORS.length = 0;
  const {default: Runway} = await import(new URL(`./main.js?case=${++generation}`, import.meta.url));
  const view = new Runway({});
  view.init?.({}, makeCx());
  await settle();
  return {render: () => expand(view.render(makeCx())), Runway};
}
// The popup's key hints (1-9, s) are left out of the tree: mods/roster/roster.test.mjs tests them.
const isHint = (n) => Boolean(n.calls?.some(([m, a]) => m === "id" && /^pick-(key-|.+-(model|effort)$)/.test(a[0])));
const unhinted = (n) => (typeof n === "string" ? n : {...n, kids: n.kids.filter((k) => !isHint(k)).map(unhinted)});
// The popup an openOverlay spec opens: the roster mod, given the spec's props.
async function popupViewOf(spec) {
  assert.equal(spec.mod, "roster");
  const props = globalThis.__herdr.props;
  globalThis.__herdr.props = () => ({...spec.props, overlay: "o1"});
  const view = new Roster();
  view.init({}, makeCx());
  await settle();
  globalThis.__herdr.props = props;
  return {render: () => unhinted(expand(view.render(makeCx())))};
}
const popupOf = async (spec) => (await popupViewOf(spec)).render();

const agent = (key, name, run) => ({key, name, run, installed: true, icon: null, tint: false, tile: null,
  color: null, shell: false, agent: true});
const CLAUDE = agent("claude", "Claude", ["claude"]);
const CODEX = agent("codex", "Codex", ["codex", "--no-daemon"]);
const PI = agent("pi", "Pi", ["pi"]);

// This computer: main /work/app with a space; worktree /wt/gamma without one, whose lowest wip name
// (00005-old.md) is done on main: its card is dropped, yet autopilot there still picks it.
// 00040-done.md is finished per state: no label.
const LOCAL = {
  checkouts: [
    {path: "/work/app", branch: "master", backlog: ["00011-beta.md", "00010-alpha.md"], hold: ["00030-paused.md"],
      done: ["00005-old.md"], intake: ["00022-late"]},
    {path: "/wt/gamma", branch: "feature/gamma", wip: ["00005-old.md", "00012-gamma.md", "00040-done.md"],
      state: {prd: "00040-done.md", phase: "done"}},
  ],
  spaces: [
    {id: "s2", folder: "/elsewhere", tabs: [{id: "t2", pane: "p2", cwd: "/elsewhere"}]},
    {id: "s1", folder: "/work/app", tabs: [{id: "t1", pane: "p1", cwd: "/work/app/src"}]},
  ],
  focusedPane: "p1",
};

// Machine vps: main /srv/app with a space there; worktree /srv/wt/delta without one.
const REMOTE = {
  on: "vps",
  checkouts: [
    {path: "/srv/app", branch: "master", backlog: ["00020-remote.md"]},
    {path: "/srv/wt/delta", branch: "feature/delta", wip: ["00021-delta.md"]},
  ],
  spaces: [{id: "vps/r1", machine: "vps", folder: "/srv/app",
    tabs: [{id: "vps/rt1", pane: "vps/rp1", cwd: "/srv/app"}]}],
  focusedPane: "vps/rp1",
};

const ALL_TITLES = Object.values(TITLES);
// A card: the largest clickable node holding its title and no other card's title.
function cardOf(tree, title) {
  const found = walk(tree).filter((n) => n.on.on_click && norm(n).includes(title) &&
    ALL_TITLES.every((t) => t === title || !norm(n).includes(t)));
  assert.ok(found.length, `card "${title}" is rendered and clickable in: ${norm(tree)}`);
  return found.sort((a, b) => norm(b).length - norm(a).length)[0];
}
// A button: the outermost node inside the popup whose text is the agent name, maybe plus its workflow.
const buttonRe = (name) => new RegExp(`^${name}( (autopilot|specflow|direct))?$`);
const buttonOf = (card, name) => walk(card).slice(1).find((n) => buttonRe(name).test(norm(n)));
const agentButtons = (card) => [CLAUDE, CODEX, PI, KIRO].map((a) => a.name).filter((n) => buttonOf(card, n));
// Clicks `node`; with `parent` (the card) given, the click bubbles to it unless stopped.
async function click(node, parent) {
  const handler = walk(node).map((n) => n.on.on_click).find(Boolean);
  let stopped = false;
  if (handler) handler({}, {...makeCx(), stop_propagation() { stopped = true; }});
  if (parent && !stopped) parent.on.on_click?.({}, makeCx());
  await settle();
  return Boolean(handler);
}
const dimmed = (n) => walk(n).some((k) => k.calls.some(([m, a]) =>
  (m === "opacity" && a[0] < 1) || (m === "text_color" && (a[0] === DIM || a[0] === MUTED))));
const KIRO = agent("kiro", "Kiro", ["kiro-cli", "chat"]);
const AGENTS = () => Promise.resolve([CODEX, PI, {...KIRO, installed: false}, {...CLAUDE, run: null},
  CLAUDE, agent("copilot", "Copilot", null)]);
const clean = () => assert.deepEqual(TASK_ERRORS, [], "no task rejected");
const plain = (number, title, rel, stage, label) => `Work on PRD ${number} "${title}" in ${rel}. Its stage is ` +
  `${stage}. Do only this next stage: ${label}. Follow the repository's workflow documents. Stop when that stage is done.`;

// The card's own button: its id starts with "start-" (the next stage) or "action-" (Elicit, Resume).
const stepOf = (card, kind = "start") => walk(card).find((node) =>
  node.calls.some(([method, args]) => method === "id" && String(args[0]).startsWith(`${kind}-`)));
// Clicks the card's step button and gives the agent popup it opened, or null when none opened.
async function pickAgent(panel, title, kind = "start") {
  const card = cardOf(panel.render(), title);
  const trigger = stepOf(card, kind);
  assert.ok(trigger, `${title} offers its ${kind} button: ${norm(card)}`);
  const overlays = globalThis.__calls.overlay;
  const before = overlays.length;
  await click(trigger, card);
  if (overlays.length === before) return null;
  const spec = overlays.at(-1);
  assert.equal(spec.mod, "roster");
  assert.equal(spec.kind, "popup", "the picker is a popup at the pointer");
  return popupOf(spec);
}

test("runway_start_opens_roster", async () => {
  const calls = world({...LOCAL, agents: AGENTS});
  const panel = await openPanel();
  await pickAgent(panel, "Queue beta");
  const {props, height, ...frame} = calls.overlay.at(-1);
  const {choices, ...rest} = props;
  const tip = "autopilot 0.10.0 starts 00010-alpha.md first";
  assert.deepEqual(frame, {mod: "roster", kind: "popup", width: 550});
  assert.deepEqual(rest, {title: "Start build · 00011", tips: [tip], reply: null, folder: "/work/app", on: null,
    paths: ["/work/app", "/wt/gamma"]}, "no reply key: the popup starts the agent in the card's checkout");
  assert.deepEqual(choices.map((c) => [c.key, c.via, c.disabled, c.tip]), [["claude", "autopilot", true, tip],
    ["claude-direct", "direct", false, null], ["codex", "direct", false, null], ["pi", "direct", false, null]]);
  assert.equal(height, 40 + 4 * 31 + 34 + 38, "title, four rows, one tip, the switch");

  // Implement opens the same popup with the two queue drivers.
  await click(walk(panel.render()).find((n) => n.on.on_click && norm(n) === "Implement"));
  const queue = calls.overlay.at(-1);
  assert.equal(queue.mod, "roster");
  assert.deepEqual(queue.props.choices.map((c) => c.argv), [["autoclaude"], ["autocodex"]]);
  clean();
});

test("the stage button is the action and opens a popup of installed agents, Claude first, each with its workflow", async () => {
  const calls = world({...LOCAL, agents: AGENTS});
  const panel = await openPanel();
  const closed = cardOf(panel.render(), "Queue alpha");
  assert.deepEqual(agentButtons(closed), [], "no agent list inside the card");
  assert.equal(norm(stepOf(closed)), "Build", "the button names the action");
  assert.doesNotMatch(norm(closed), /Send to agent|Choose an agent/);
  const alpha = await pickAgent(panel, "Queue alpha");
  const text = norm(alpha);
  assert.match(text, /^Start build · 00010/, "the popup says what it starts");
  assert.deepEqual(calls.run, [], "opening the popup starts nothing and does not open the card");
  assert.deepEqual(agentButtons(alpha), ["Claude", "Codex", "Pi"], "not installed or no run: no button");
  assert.ok(text.indexOf("Claude") < text.indexOf("Codex") && text.indexOf("Claude") < text.indexOf("Pi"));
  assert.equal(norm(buttonOf(alpha, "Claude")), "Claude autopilot");
  assert.equal(norm(buttonOf(alpha, "Codex")), "Codex direct", "autocodex drains the whole queue: on a PRD card Codex is direct");
  assert.equal(norm(buttonOf(alpha, "Pi")), "Pi direct", "a plain prompt is marked direct, like the direct rows");
  assert.doesNotMatch(text, /ungated/);
  assert.equal(calls.knownAgents.length, 1, "the panel lists no agents until a popup is asked for");
  assert.equal(calls.knownAgents[0]?.on ?? null, null);
  clean();
});

test("the No sandbox switch starts the chosen agent through run-agent --no-sandbox and is off on every open", async () => {
  const calls = world({...LOCAL, agents: AGENTS});
  const panel = await openPanel();
  const switchOf = (tree) => walk(tree).find((n) => n.calls.some(([m, a]) => m === "id" && a[0] === "pick-unbound"));
  await pickAgent(panel, "Queue alpha");
  const popup = await popupViewOf(calls.overlay.at(-1));
  assert.equal(norm(switchOf(popup.render())), "No sandbox");
  await click(switchOf(popup.render()));
  const on = popup.render();
  assert.equal(norm(buttonOf(on, "Claude")), "Claude autopilot");
  await click(buttonOf(on, "Claude"));
  assert.deepEqual(calls.run, [
    ["space.select", {id: "s1"}],
    ["tab.new", {space: "s1", folder: "/work/app", name: "00010 Claude", argv: ["run-agent", "--no-sandbox", "claude", "--model", "opus", "--effort", "medium"],
      task: "/autopilot:run-autopilot 00010-alpha.md"}],
  ]);
  calls.run.length = 0;
  // A new popup is sandboxed again.
  await click(buttonOf(await pickAgent(panel, "Queue alpha"), "Pi"));
  assert.deepEqual(calls.run[1][1].argv, ["run-agent", "pi", "--model", "llamacpp/local", "--thinking", "medium"]);
  clean();
});

test("every popup lists the agents installed now, so an uninstalled agent is gone without a restart", async () => {
  let installed = [CLAUDE, PI];
  const calls = world({...LOCAL, agents: () => Promise.resolve(installed)});
  const panel = await openPanel();
  assert.deepEqual(agentButtons(await pickAgent(panel, "Queue alpha")), ["Claude", "Pi"]);
  installed = [CLAUDE];
  assert.deepEqual(agentButtons(await pickAgent(panel, "Queue alpha")), ["Claude"]);
  assert.deepEqual(agentButtons(await pickAgent(panel, "Gamma work")), ["Claude"]);
  assert.equal(calls.knownAgents.length, 3, "one listing per popup");
  clean();
});

test("each agent row shows the agent's icon before its name", async () => {
  const icons = [{...CLAUDE, icon: "icons/claude.svg"}, {...CODEX, icon: "icons/codex.svg", tint: true}];
  world({...LOCAL, agents: () => Promise.resolve(icons)});
  const panel = await openPanel();
  const popup = await pickAgent(panel, "Queue alpha");
  const drawn = (name) => walk(buttonOf(popup, name)).filter((n) => n.path).map((n) => [n.kind, n.path]);
  assert.deepEqual(drawn("Claude"), [["image", "icons/claude.svg"]], "a picture icon in full color");
  assert.deepEqual(drawn("Codex"), [["svg", "icons/codex.svg"]], "a one-color glyph is tinted");
  clean();
});

test("off-pick card dims autopilot rows, shows each tip under its row and starts nothing on click", async () => {
  const calls = world({...LOCAL, agents: AGENTS});
  const panel = await openPanel();
  const beta = await pickAgent(panel, "Queue beta");
  const text = norm(beta);
  const tip = "autopilot 0.10.0 starts 00010-alpha.md first";
  // The tip follows the row it explains, so it never reads as a note about another row.
  assert.ok(text.includes(`Claude autopilot ${tip} Claude direct`), `tip under Claude's autopilot row: ${text}`);
  assert.ok(!dimmed(buttonOf(beta, "Codex")), "Codex is direct on a card, so the pick does not stop it");
  assert.ok(text.endsWith("Pi direct No sandbox"), "the switch stays last");
  for (const name of ["Claude"]) {
    const button = buttonOf(beta, name);
    assert.ok(button, `${name} button shown`);
    assert.ok(dimmed(button), `${name} is dimmed`);
    await click(button);
    assert.deepEqual(calls.run, [], `disabled ${name} runs nothing`);
  }
  assert.ok(!dimmed(buttonOf(beta, "Pi")), "the plain-prompt Pi stays enabled");
  // The pick itself carries no tip.
  assert.ok(!norm(await pickAgent(panel, "Queue alpha")).includes(tip));
  clean();
});

test("idea, parked and finished cards get no stage buttons", async () => {
  world({...LOCAL, agents: AGENTS});
  const panel = await openPanel();
  // Parked and Ideas are folded: unfold them through their headers.
  for (const label of [/^▸ Parked \(1\)$/, /^▸ Ideas \(1\)$/]) {
    const header = walk(panel.render()).find((n) => n.on.on_click && label.test(norm(n)));
    assert.ok(header, `${label} group header`);
    await click(header);
  }
  const tree = panel.render();
  for (const title of ["Late idea", "Paused thing", "Done thing"]) {
    const card = cardOf(tree, title);
    assert.deepEqual(agentButtons(card), [], `${title}: no agent buttons`);
    assert.equal(stepOf(card), undefined, `${title}: no stage button`);
    assert.ok(!hasSpinner(card), `${title}: no busy ring`);
    assert.doesNotMatch(norm(card), /Build|Resume|Finish|Could not list agents/);
  }
  const faded = (title) => cardOf(tree, title).calls.some(([m, a]) => m === "opacity" && a[0] === 0.6);
  assert.deepEqual(["Late idea", "Paused thing"].map(faded), [false, true], "only the parked card is dim");
  // Their absence counts only once the labelled card shows the loaded agents.
  assert.deepEqual(agentButtons(await pickAgent(panel, "Queue alpha")), ["Claude", "Codex", "Pi"], "agents loaded");
  clean();
});

test("the clicked card shows the shared busy ring while agents are listed, then reports a failed listing and can retry", async () => {
  const fails = [];
  const calls = world({...LOCAL, agents: () => new Promise((_ok, no) => { fails.push(no); })});
  const panel = await openPanel();
  assert.ok(!hasSpinner(cardOf(panel.render(), "Queue alpha")), "no ring before a click");
  assert.equal(fails.length, 0, "no listing before a click");
  assert.equal(await pickAgent(panel, "Queue alpha"), null, "no popup before the agents are known");
  const tree = panel.render();
  assert.ok(hasSpinner(cardOf(tree, "Queue alpha")), "busy ring while knownAgents is pending");
  assert.ok(!hasSpinner(cardOf(tree, "Queue beta")), "the ring is on the clicked card only");
  assert.equal(await pickAgent(panel, "Queue alpha"), null);
  assert.equal(fails.length, 1, "a second click while listing asks nothing more");
  fails[0](new Error("shell exited 1"));
  await settle();
  assert.ok(!hasSpinner(cardOf(panel.render(), "Queue alpha")), "ring gone after the failure");
  assert.deepEqual(calls.notify, [{title: "Runway", body: "Could not list agents", level: "error"}]);
  assert.equal(await pickAgent(panel, "Queue alpha"), null);
  assert.equal(fails.length, 2, "the next click asks again");
  assert.deepEqual(calls.run, [], "nothing starts");
  clean();
});

test("button in a checkout with a space selects it and opens the agent tab there", async () => {
  const calls = world({...LOCAL, agents: AGENTS});
  const panel = await openPanel();
  await click(buttonOf(await pickAgent(panel, "Queue alpha"), "Claude"));
  assert.deepEqual(calls.run, [
    ["space.select", {id: "s1"}],
    ["tab.new", {space: "s1", folder: "/work/app", name: "00010 Claude", argv: ["run-agent", "claude", "--model", "opus", "--effort", "medium"],
      task: "/autopilot:run-autopilot 00010-alpha.md"}],
  ]);
  calls.run.length = 0;
  // Codex on a card starts direct on this PRD, never the queue-draining autocodex.
  await click(buttonOf(await pickAgent(panel, "Queue alpha"), "Codex"));
  assert.deepEqual(calls.run[1][1].argv, ["run-agent", "codex", "--no-daemon", "-m", "gpt-6.2-sol", "-c", 'model_reasoning_effort="medium"']);
  assert.match(calls.run[1][1].task, /^Work on PRD 00010 /);
  clean();
});

test("a waiting PRD folds into Waiting, the next one becomes the pick, and a condition is checked at the click", async () => {
  const waits = `ls ${PM}/prds/done/00009-*`, check = "python3 tools/ready.py";
  const fm = (line, title) => `---\neligibility: ${line}\n---\n# ${title}\n`;
  const [main, wt] = LOCAL.checkouts;
  const checkouts = [{...main, texts: {"00010-alpha.md": fm(waits, "Queue alpha"), "00011-beta.md": fm(check, "Queue beta")}}, wt];
  let calls = world({...LOCAL, checkouts, agents: AGENTS});
  let panel = await openPanel();
  const folded = panel.render();
  assert.match(norm(folded), /Waiting \(1\)/);
  assert.ok(!norm(folded).includes("Queue alpha"), "a waiting PRD stays folded away");
  const toggle = walk(folded).find((n) => n.on.on_click && norm(n) === "▸ Waiting (1)");
  await click(toggle);
  const alpha = cardOf(panel.render(), "Queue alpha");
  assert.match(norm(alpha), /waits for 00009/);
  assert.equal(stepOf(alpha), undefined, "no Build on a waiting PRD");

  // autopilot skips 00010, so 00011 is the pick: its gated rows are enabled, each with a direct row below.
  assert.equal(await pickAgent(panel, "Queue beta"), null, "a failed condition opens no popup");
  assert.equal(calls.notify.at(-1).title, "Runway: 00011 is not ready");
  assert.match(calls.notify.at(-1).body, /python3 tools\/ready\.py/);
  assert.ok(calls.exec.some((e) => e.command === "/bin/sh" && e.args[1] === check && e.options.cwd === "/work/app"));
  assert.deepEqual(calls.run, [], "nothing starts");

  calls = world({...LOCAL, checkouts, agents: AGENTS, passing: [check]});
  panel = await openPanel();
  const beta = await pickAgent(panel, "Queue beta");
  assert.ok(beta, "a passing condition opens the agent popup");
  assert.ok(!dimmed(buttonOf(beta, "Claude")), "the pick's autopilot row is enabled");
  const direct = walk(beta).slice(1).find((n) => norm(n) === "Claude direct");
  assert.ok(direct, `Claude has a direct row: ${norm(beta)}`);
  await click(direct);
  assert.deepEqual(calls.run[1], ["tab.new", {space: "s1", folder: "/work/app", name: "00011 Claude", argv: ["run-agent", "claude", "--model", "opus", "--effort", "medium"],
    task: plain("00011", "Queue beta", `${PM}/prds/backlog/00011-beta.md`, "backlog", "Start build")}]);
  clean();
});

// The person, 2026-12-27: "waiting isn't an error, so this better be styled differently" (docs/ui-design.md).
test("a wait is gray and not red", async () => {
  const [main, wt] = LOCAL.checkouts, texts = {"00010-alpha.md": `---\neligibility: ls ${PM}/prds/done/00009-*\n---\n# Queue alpha\n`};
  world({...LOCAL, checkouts: [{...main, texts}, wt], agents: AGENTS});
  globalThis.__herdr.theme = () => new Proxy({}, {get: (_t, k) => `<${String(k)}>`});
  const panel = await openPanel();
  await click(walk(panel.render()).find((n) => n.on.on_click && norm(n) === "▸ Waiting (1)"));
  const wait = walk(panel.render()).find((n) => n.calls.some(([m, a]) => m === "id" && String(a[0]).startsWith("wait-")));
  const inks = walk(wait).flatMap((n) => n.calls.filter(([m]) => m === "text_color").map(([, a]) => a[0]));
  assert.deepEqual(inks, ["<muted>", "<muted>"], "the clock and its words");
});

test("a file or grep condition is answered at load, and a program condition settles when its badge is clicked", async () => {
  const fm = (line, title) => `---\neligibility: ${line}\n---\n# ${title}\n`;
  const [main, wt] = LOCAL.checkouts;
  const script = "python3 tools/ready.py";
  const checkouts = [{...main, texts: {"00010-alpha.md": fm("test -f src/naive.py && grep -q tz src/naive.py", "Queue alpha"),
    "00011-beta.md": fm(script, "Queue beta")}}, wt];
  // The file is missing: alpha waits for it without anything run, and sits folded in Waiting.
  let calls = world({...LOCAL, checkouts, agents: AGENTS});
  let panel = await openPanel();
  assert.match(norm(panel.render()), /Waiting \(1\)/);
  assert.ok(!calls.exec.some((e) => e.command === "/bin/sh"), "no eligibility program ran at load");
  await click(walk(panel.render()).find((n) => n.on.on_click && norm(n) === "▸ Waiting (1)"));
  assert.match(norm(cardOf(panel.render(), "Queue alpha")), /waits for naive\.py/);
  // Beta runs a script: a quiet pill until clicked; a failed run moves it to Waiting too.
  const pill = () => walk(cardOf(panel.render(), "Queue beta")).find((n) => n.on.on_click && norm(n) === "checked at Build");
  assert.ok(pill(), "beta shows the pill");
  await click(pill());
  assert.ok(calls.exec.some((e) => e.command === "/bin/sh" && e.args[1] === script), "the click ran the check");
  assert.deepEqual(calls.run, [], "a badge click starts nothing");
  assert.match(norm(cardOf(panel.render(), "Queue beta")), /not ready: its check failed/);
  assert.match(norm(panel.render()), /Waiting \(2\)/);
  clean();

  // With the file and its text there, alpha has no condition left; a passing check drops beta's pill.
  calls = world({...LOCAL, checkouts, agents: AGENTS, present: ["/work/app/src/naive.py", "/work/app/src/naive.py:tz"], passing: [script]});
  panel = await openPanel();
  assert.doesNotMatch(norm(cardOf(panel.render(), "Queue alpha")), /waits|checked/);
  await click(pill());
  assert.doesNotMatch(norm(cardOf(panel.render(), "Queue beta")), /checked at Build|not ready/);
  clean();
});

test("stale done-on-main wip name still blocks gated starts, because autopilot reads the raw wip folder", async () => {
  const calls = world({...LOCAL, agents: AGENTS});
  const panel = await openPanel();
  const gamma = await pickAgent(panel, "Gamma work");
  assert.match(norm(gamma), /Start build/);
  assert.match(norm(gamma), /autopilot 0\.10\.0 starts 00005-old\.md first/);
  assert.ok(dimmed(buttonOf(gamma, "Claude")), "Claude dimmed: autopilot in /wt/gamma enters 00005-old.md");
  await click(buttonOf(gamma, "Claude"), gamma);
  assert.deepEqual(calls.run, [], "a gated start off the raw pick runs nothing");
  await click(buttonOf(gamma, "Pi"), gamma);
  assert.deepEqual(calls.run, [["space.new", {folder: "/wt/gamma", tab: "00012 Pi", machine: "", argv: ["run-agent", "pi", "--model", "llamacpp/local", "--thinking", "medium"],
    task: plain("00012", "Gamma work", `${PM}/prds/wip/00012-gamma.md`, "wip", "Start build")}]]);
  assert.equal(calls.run[0][1].machine, "", "explicitly target this computer");
  clean();
});

test("remote cards list agents on their machine and start there, Codex with a plain prompt", async () => {
  const calls = world({...REMOTE, agents: () => Promise.resolve([CODEX, CLAUDE])});
  const panel = await openPanel();
  const main = await pickAgent(panel, "Remote thing");
  assert.equal(norm(buttonOf(main, "Codex")), "Codex direct", "no autopilot mark: autocodex is local only, so it starts direct");
  assert.equal(norm(buttonOf(main, "Claude")), "Claude autopilot");
  await click(buttonOf(main, "Codex"));
  const rel = `${PM}/prds/backlog/00020-remote.md`;
  assert.deepEqual(calls.run, [
    ["space.select", {id: "vps/r1"}],
    ["tab.new", {space: "vps/r1", folder: "/srv/app", name: "00020 Codex", argv: ["run-agent", "codex", "--no-daemon", "-m", "gpt-6.2-sol", "-c", 'model_reasoning_effort="medium"'],
      task: plain("00020", "Remote thing", rel, "backlog", "Start build")}],
  ]);
  calls.run.length = 0;
  await click(buttonOf(await pickAgent(panel, "Delta work"), "Claude"));
  assert.deepEqual(calls.run, [["space.new", {folder: "/srv/wt/delta", tab: "00021 Claude", machine: "vps",
    argv: ["run-agent", "claude", "--model", "opus", "--effort", "medium"], task: "/autopilot:run-autopilot 00021-delta.md"}]]);
  assert.deepEqual(calls.knownAgents.map((o) => o?.on), ["vps", "vps"], "each popup lists on vps");
  clean();
});

test("All repos starts a local card locally while a remote space is focused", async () => {
  const calls = world({...LOCAL, spaces: REMOTE.spaces, focusedPane: REMOTE.focusedPane, agents: AGENTS});
  const read = globalThis.__herdr.readTextFile;
  globalThis.__herdr.readTextFile = (path, options) => path === "/home/u/.config/gita/repos.csv"
    ? Promise.resolve("/work/app,app\n") : read(path, options);
  const panel = await openPanel();
  const scope = walk(panel.render()).find((n) => n.calls.some(([name, args]) =>
    name === "id" && args[0] === "runway-scope-chip"));
  assert.ok(scope, "scope control exists");
  await click(scope);
  const alpha = await pickAgent(panel, "Queue alpha");
  assert.deepEqual(agentButtons(alpha), ["Claude", "Codex", "Pi"]);
  assert.equal(globalThis.__herdr.spaces().find((s) => s.active).machine, "vps");
  assert.deepEqual(calls.knownAgents, [{on: null}], "All repos discovers local agents");
  await click(buttonOf(alpha, "Claude"));
  assert.deepEqual(calls.run, [["space.new", {folder: "/work/app", tab: "00010 Claude", machine: "",
    argv: ["run-agent", "claude", "--model", "opus", "--effort", "medium"], task: "/autopilot:run-autopilot 00010-alpha.md"}]]);
  clean();
});

test("spec card starts specflow only where it is installed, and tells which agent lacks it", async () => {
  const spec = {spec: "00009-cross-host-validation", phase: "requirements", state: "valid",
    gates: {design: "closed", tasks: "closed", implementation: "closed"}, nextTask: null, hold: null};
  const calls = world({...LOCAL, checkouts: [{...LOCAL.checkouts[0], specflow: [spec]}], agents: AGENTS,
    specflowDirs: ["/home/u/.claude/plugins/cache/buvis-agent-plugins/specflow"]});
  const panel = await openPanel();
  const card = await pickAgent(panel, "cross host validation");
  const text = norm(card);
  assert.match(text, /Continue: design gate/);
  assert.ok(text.includes("Codex specflow specflow is not installed for Codex Codex direct"), `tip under its row: ${text}`);
  assert.ok(text.endsWith("Pi direct No sandbox"), "the switch stays last");
  assert.ok(!dimmed(buttonOf(card, "Claude")), "Claude has specflow");
  assert.ok(dimmed(buttonOf(card, "Codex")), "Codex lacks specflow");
  assert.equal(norm(buttonOf(card, "Claude")), "Claude specflow");
  assert.equal(norm(buttonOf(card, "Pi")), "Pi direct");
  await click(buttonOf(card, "Codex"), card);
  assert.deepEqual(calls.run, [], "a start without specflow runs nothing");
  await click(buttonOf(card, "Claude"), card);
  assert.deepEqual(calls.run, [
    ["space.select", {id: "s1"}],
    ["tab.new", {space: "s1", folder: "/work/app", name: "00009 Claude", argv: ["run-agent", "claude", "--model", "opus", "--effort", "medium"],
      task: "/specflow:spec-workflow Continue spec 00009-cross-host-validation"}],
  ]);
  clean();
});

test("PR chip publishes the jump before showing the panel and sends modified clicks to the browser", async (t) => {
  t.mock.timers.enable({apis: ["Date"], now: 10_000});
  world({...LOCAL, agents: () => []});
  const events = [];
  globalThis.__herdr.setShared = (...args) => events.push(["shared", ...args]);
  globalThis.__herdr.run = (...args) => events.push(["run", ...args]);
  const {default: Runway} = await import("./main.js");
  const view = new Runway({});
  view.scope = "this"; // The panel's This repo scope.
  view.openRef = (chip) => events.push(["browser", chip]);
  const chip = {type: "pr", value: "42", label: "PR #42"};
  const node = expand(view.renderChip(chip, {id: "test"}, {root: "/work/app"}, {}));

  node.on.on_click({}, makeCx());
  assert.deepEqual(events.splice(0), [
    ["shared", "runway.show", {kind: "pr", number: 42, at: 10_000}],
    ["run", "layout.select", {stack: "panel-body", child: "ship-it-prs"}],
    ["run", "layout.show", {id: "panel"}],
  ]);

  for (const modifiers of [{platform: true}, {control: true}]) {
    node.on.on_click({modifiers}, makeCx());
    assert.deepEqual(events.splice(0), [["browser", chip]]);
  }
});

test("a fresh PR jump switches from All spaces to This space and expands the PR", async (t) => {
  t.mock.timers.enable({apis: ["Date"], now: 10_000});
  world({...LOCAL, agents: () => []});
  globalThis.__herdr.checking = () => true;
  globalThis.__herdr.shared = (key) => key === "runway.show" ? {kind: "pr", number: 42, at: 10_000} : undefined;
  const {default: PullRequests} = await import("../ship-it-prs/main.js");
  const view = new PullRequests({});
  const cx = makeCx();
  view.init({}, cx);
  view.setScope("all", cx);
  view.queueRequest = {key: "previous queue", started: 10_000};
  view.context = view.key();
  view.stale = false;
  view.shown = () => true;
  const refreshScopes = [];
  view.refresh = () => refreshScopes.push(view.scope);

  const tree = walk(expand(view.render(cx)));
  const hasId = (id) => tree.some((n) => n.calls.some(([name, args]) => name === "id" && args[0] === id));
  assert.ok(hasId("prs-filter-all"), "This space controls are visible");
  assert.equal(hasId("prs-queue"), false);
  assert.equal(view.queueRequest, null);
  assert.equal(view.expanded, 42);
  assert.deepEqual(refreshScopes, ["space"], "reload the repo list even if its key is unchanged");
});

test("a fresh jump resets a narrowing filter so the item can be listed", async (t) => {
  t.mock.timers.enable({apis: ["Date"], now: 10_000});
  world({...LOCAL, agents: () => []});
  globalThis.__herdr.checking = () => true;
  let request;
  globalThis.__herdr.shared = (key) => key === "runway.show" ? request : undefined;
  const {default: PullRequests} = await import("../ship-it-prs/main.js");
  const {default: Issues} = await import("../ship-it-issues/main.js");
  const cx = makeCx();

  for (const [kind, Panel, narrow, at] of [["pr", PullRequests, "review", 10_000], ["issue", Issues, "mine", 10_001]]) {
    const view = new Panel({});
    view.init({}, cx);
    view.filter = narrow;
    view.limit = 99;
    view.shown = () => false;
    request = {kind, number: 42, at};
    view.render(cx);
    assert.equal(view.filter, "all", `${kind} panel lists every item`);
    assert.ok(view.limit < 99, `${kind} panel starts from the first page`);
    assert.equal(view.stale, true, `${kind} panel reloads when shown`);
    assert.equal(view.expanded, 42);
  }
});

test("both ship-it panels ignore expired, wrong-kind and already consumed requests", async (t) => {
  t.mock.timers.enable({apis: ["Date"], now: 10_000});
  world({...LOCAL, agents: () => []});
  globalThis.__herdr.checking = () => true;
  let request;
  globalThis.__herdr.shared = (key) => key === "runway.show" ? request : undefined;
  const {default: PullRequests} = await import("../ship-it-prs/main.js");
  const {default: Issues} = await import("../ship-it-issues/main.js");
  const cx = makeCx();

  for (const [kind, other, Panel] of [["pr", "issue", PullRequests], ["issue", "pr", Issues]]) {
    const view = new Panel({});
    view.init({}, cx);
    request = {kind: other, number: 42, at: 10_000};
    view.render(cx);
    assert.equal(view.expanded, null);
    request = {kind, number: 42, at: 5_000};
    view.render(cx);
    assert.equal(view.expanded, null);
    request = {kind, number: 42, at: 5_001};
    view.render(cx);
    assert.equal(view.expanded, 42);
    view.expanded = null;
    view.render(cx);
    assert.equal(view.expanded, null);
  }
});

test("the Issues panel's Solve opens the agent popup and starts the agent chosen there, once", async (t) => {
  t.mock.timers.enable({apis: ["Date"], now: 10_000});
  const agent = {key: "codex", name: "Codex", run: ["run-agent", "codex"], icon: "icons/codex.svg", tint: true, installed: true};
  const calls = world({...LOCAL, agents: () => Promise.resolve([agent])});
  const values = new Map();
  Object.assign(globalThis.__herdr, {shared: (key) => values.get(key), setShared: (key, value) => values.set(key, value)});
  const {default: Issues} = await import("../ship-it-issues/main.js");
  const issue = {number: 294, title: "Markup error", author: "bob", labels: [], assignees: []};
  const sent = [];
  // The panel starts with no agent list: each Solve asks which agents are installed now.
  const view = Object.assign(new Issues(), {
    agents: {}, issues: [issue], work: (i, a) => sent.push([i, a]),
  });
  const action = (id) => walk(expand(view.details(issue, null, null, {})))
    .find((node) => node.calls.some(([method, args]) => method === "id" && args[0] === `issue-${id}-294`));

  assert.equal(action("agent-codex"), undefined, "no agent list inside the panel");
  assert.equal(norm(action("send-to-agent")), "Solve");
  assert.equal(calls.knownAgents.length, 0, "no listing before Solve");
  action("send-to-agent").on.on_click(null, makeCx());
  assert.deepEqual([norm(action("send-to-agent")), hasSpinner(action("send-to-agent"))], ["Solve", true], "the ring shows the wait, the label stays");
  await settle();
  assert.equal(norm(action("send-to-agent")), "Solve");
  assert.equal(calls.knownAgents.length, 1);
  assert.deepEqual(sent, [], "opening the popup starts nothing");
  const spec = calls.overlay.at(-1);
  assert.equal(spec.mod, "roster");
  assert.equal(spec.kind, "popup");

  const popup = await popupOf(spec);
  assert.match(norm(popup), /^Solve #294 with Codex No sandbox$/, "title, agents and the sandbox switch");
  const row = buttonOf(popup, "Codex");
  assert.deepEqual(walk(row).filter((n) => n.path).map((n) => n.path), ["icons/codex.svg"]);
  await click(row);
  assert.deepEqual(calls.run, [], "the popup starts nothing itself: the Issues panel does");
  view.takePick(makeCx());
  await settle();
  assert.deepEqual(sent, [[issue, {...agent, run: ["run-agent", "codex", "--no-daemon", "-m", "gpt-6.2-sol", "-c", 'model_reasoning_effort="medium"']}]]);
  view.takePick(makeCx());
  await settle();
  assert.equal(sent.length, 1, "an answer is used once");

  // With the popup's No sandbox switch on, the panel starts the agent through run-agent --no-sandbox.
  t.mock.timers.setTime(10_001);
  action("send-to-agent").on.on_click(null, makeCx());
  await settle();
  assert.equal(calls.knownAgents.length, 2, "each Solve lists the agents again");
  const second = await popupViewOf(calls.overlay.at(-1));
  await click(walk(second.render()).find((n) => n.calls.some(([m, a]) => m === "id" && a[0] === "pick-unbound")));
  await click(buttonOf(second.render(), "Codex"));
  view.takePick(makeCx());
  await settle();
  assert.deepEqual(sent[1], [issue, {...agent, run: ["run-agent", "--no-sandbox", "codex", "--no-daemon", "-m", "gpt-6.2-sol", "-c", 'model_reasoning_effort="medium"']}]);
  assert.deepEqual(agent.run, ["run-agent", "codex"], "the listed agent is not changed");

  // One word per action button.
  assert.equal(norm(action("tree")), "Worktree");
  assert.equal(norm(action("copy")), "Copy");
});

test("strip counts use readable theme text and mark nonzero counts with an accent border", async () => {
  const {default: Strip} = await import("../ship-it/main.js");
  const strip = new Strip();
  const theme = {background: "background", foreground: "foreground", accent: "accent", border: "border", dim: "dim"};
  for (const [count, border] of [[89, theme.accent], [0, theme.border]]) {
    const badge = strip.badge(theme, count)[NODE];
    const styles = new Map(badge.calls.map(([method, [value]]) => [method, value]));
    assert.equal(styles.get("bg"), theme.background);
    assert.equal(styles.get("text_color"), theme.foreground);
    assert.equal(styles.get("border_color"), border);
  }
});

test("the strip counts active Runway items while the panel is closed and orders its actions", async () => {
  const calls = world({...LOCAL, agents: AGENTS});
  const {default: Runway} = await import("./main.js");
  const {default: Strip} = await import("../ship-it/main.js");
  const cx = makeCx();
  const layout = {id: "root", children: [{id: "panel", hidden: true, children: [{id: "panel-body",
    children: ["runway", "ship-it-issues", "ship-it-prs"].map((id) => ({id}))}]}]};
  const values = new Map();
  Object.assign(globalThis.__herdr, {
    layout: () => layout, props: () => ({countOnly: true}),
    shared: (key) => values.get(key), setShared: (key, value) => values.set(key, value),
  });
  const counter = new Runway();
  counter.init({}, cx);
  counter.render(cx);
  await settle();
  const key = JSON.stringify(["/work/app/src", null]);
  assert.deepEqual(values.get("runway.count"), {key, count: 5});
  assert.equal(calls.knownAgents.length, 0);

  const strip = Object.assign(new Strip(), {
    width: 1200,
    git: {root: "/work/app", on: null, repo: "app"}, loc: {cwd: "/work/app/src", on: null}, locKey: key,
    showPr: () => true, prSignals: () => null, checksButton: () => null, folder: () => null, countOf: () => 0,
    prButton: () => globalThis.__kit.div().child("Create PR"), shipButton: () => globalThis.__kit.div().child("Ship"),
  });
  const tree = expand(strip.render(cx));
  assert.match(norm(tree), /Runway 5 Issues 0 PRs 0 Create PR Ship$/);
  const runway = walk(tree).find((node) => node.calls.some(([method, args]) => method === "id" && args[0] === "runway"));
  await click(runway);
  assert.deepEqual(calls.run, [
    ["layout.select", {stack: "panel-body", child: "runway"}],
    ["layout.show", {id: "panel"}],
  ]);
  clean();
});

test("the lower strip toggles the active tab's notes outside a repo at narrow widths", async () => {
  const calls = world({...LOCAL, agents: AGENTS});
  const {default: Strip} = await import("../ship-it/main.js");
  const {default: Tabs} = await import("../my-tabs/main.js");
  const panel = {id: "panel", hidden: true, children: [{id: "panel-body", active: "tab-notes", children: [{id: "tab-notes"}]}]};
  globalThis.__herdr.layout = () => panel;
  const strip = Object.assign(new Strip(), {width: 620, locKey: JSON.stringify(["/work/app/src", null])});
  const notesIcon = tree => walk(tree).find(n => n.path === "mods/tab-notes/notes.svg");
  const tabs = new Tabs();
  tabs.init();
  Object.assign(tabs, {panels: {s1: null}, space: "s1"});
  assert.equal(notesIcon(expand(tabs.render())), undefined);
  const notes = () => walk(expand(strip.render(makeCx()))).find(n => n.on.on_click && notesIcon(n));
  assert.equal(norm(notes()), "");
  assert.ok(await click(notes()));
  panel.hidden = false;
  assert.ok(await click(notes()));
  assert.deepEqual(calls.run, [
    ["layout.select", {stack: "panel-body", child: "tab-notes"}],
    ["layout.show", {id: "panel"}],
    ["layout.hide", {id: "panel"}],
  ]);
});

test("each split pane shows its own full working directory on hover", async () => {
  world({...LOCAL, agents: AGENTS});
  const {default: Pane} = await import("../my-pane/main.js");
  const panes = [
    {pane: "left", tab: "t1", cwd: "/home/u/src", focused: true},
    {pane: "right", tab: "t1", cwd: "/work/docs", focused: false},
  ];
  globalThis.__herdr.panes = () => panes;
  for (const {pane, cwd} of panes) {
    globalThis.__herdr.props = () => ({pane});
    const header = expand(new Pane().render(makeCx()));
    assert.ok(walk(header).some(n => n.calls.some(([m, a]) => m === "tooltip" && a[0] === cwd)));
    assert.ok(norm(header).includes(cwd.replace("/home/u", "~")));
  }
});

// Every signal of a plan runner, in every place outside the sidebar that draws a state.
test("a_waiting_plan_runner_never_shows_the_busy_ring", async () => {
  world({...LOCAL, agents: AGENTS});
  const {default: Pane} = await import("../my-pane/main.js");
  const {default: Tabs} = await import("../my-tabs/main.js");
  const {default: Switch} = await import("../space-switch/main.js");
  globalThis.__herdr.props = () => ({pane: "r"});
  globalThis.__herdr.layout = () => ({});
  const space = {id: "s1", name: "s1", active: true, status: "working", tabs: [{id: "t1", name: "plan-runner", named: true, active: true, status: "working"}]};
  globalThis.__herdr.spaces = () => [space];
  const tabs = new Tabs();
  tabs.init();
  Object.assign(tabs, {panels: {s1: null}, space: "s1"});
  for (const [title, session, waits] of [
    ["Plan runner: Step 1: works", "working", false],
    ["Plan runner: Step 1: its check runs", "done", false],
    ["Plan runner: Step 1: Dredd looks at it", "idle", false],
    ["Plan runner waits: Each model is at a usage limit", null, true],
    ["Plan runner waits: Step 2: its wait is not over", null, true],
    ["Plan runner waits: Step 1: tests still run", "done", true],
    ["Plan runner waits: Trying again: hc failed", null, true],
    ["Plan runner waits: asks you for a permission", "blocked", true],
    // A runner that started before the title said so.
    ["Plan runner: asks you for a permission", "blocked", true],
  ]) {
    const runner = {pane: "r", terminal: "run", address: "run", tab: "t1", space: "s1", app: "plan-runner", status: "working", title};
    globalThis.__herdr.panes = () => [runner];
    globalThis.__herdr.agents = () => [runner];
    globalThis.__herdr.terminals = () => session ? [{address: "step", parent: "run", state: "live", status: session}] : [];
    const views = {header: () => new Pane().render(makeCx()), tab: () => tabs.render(), card: () => Object.assign(new Switch(), {text: {}}).card(globalThis.__herdr.theme(), space, 0)};
    for (const [name, render] of Object.entries(views)) {
      const nodes = walk(expand(render()));
      assert.equal(nodes.some(n => n.path === "mods/workspace-chrome/spinner.svg"), !waits, `${name}: ${title}`);
      if (name !== "card") assert.equal(nodes.some(n => n.path === "mods/my-space-folders/hourglass.svg"), waits, `${name}: ${title}`);
    }
  }
});

test("recall_shows_a_waiting_plan_runner_as_idle", async () => {
  world({...LOCAL, agents: AGENTS});
  const {default: Recall} = await import("../recall/main.js");
  const runner = {address: "run", pane: "r", tab: "t1", space: "s1", app: "plan-runner", status: "working", title: "Plan runner waits: Each model is at a usage limit"};
  globalThis.__herdr.agents = () => [runner];
  globalThis.__herdr.terminals = () => [];
  globalThis.__herdr.panes = () => [{pane: "r", terminal: "run", tab: "t1", status: "working"}];
  globalThis.__herdr.spaces = () => [{id: "s1", status: "working", tabs: [{id: "t1", status: "working"}]}];
  const snap = () => Recall.prototype.snapshot.call({worktrees: new Map()});
  const states = s => [s.spaces[0].status, s.spaces[0].tabs[0].status, s.panes[0].status, s.agents[0].status];
  assert.deepEqual(states(snap()), ["idle", "idle", "idle", "idle"]);
  runner.title = "Plan runner: Step 1: works";
  assert.deepEqual(states(snap()), ["working", "working", "working", "working"]);
});

test("a_session_tab_of_a_working_runner_has_no_done_dot", async () => {
  world({...LOCAL, agents: AGENTS});
  const {default: Tabs} = await import("../my-tabs/main.js");
  globalThis.__herdr.layout = () => ({});
  globalThis.__herdr.spaces = () => [{id: "s1", active: true, tabs: [{id: "t2", name: "step-7", named: true, active: false, status: "done"}]}];
  globalThis.__herdr.terminals = () => [{address: "step", parent: "run", state: "live"}];
  const tabs = new Tabs();
  tabs.init();
  Object.assign(tabs, {panels: {s1: null}, space: "s1"});
  for (const [status, dot] of [["working", false], ["blocked", true]]) {
    globalThis.__herdr.panes = () => [{terminal: "run", tab: "t1", app: "plan-runner", status}, {terminal: "step", tab: "t2", status: "done"}];
    const dots = walk(expand(tabs.render())).filter(n => n.calls.some(([m, a]) => m === "size" && a[0] === 6));
    assert.equal(dots.length > 0, dot, status);
  }
});

test("long worktree and PR names leave room for repository actions", async () => {
  world({...LOCAL, agents: AGENTS});
  const {default: Strip} = await import("../ship-it/main.js");
  const root = "/work/bugfix-329-config-loader-crashes-when-two-yaml-files-merge-a-mapping-with-numeric-keys";
  const title = "Preserve numeric keys when merging configurations";
  const strip = Object.assign(new Strip(), {
    loc: {cwd: root + "/src", on: null}, locKey: JSON.stringify(["/work/app/src", null]),
    git: {repo: "gems", root, sub: "/src", worktree: true},
    pr: {kind: "ok", pr: {number: 330, title, isDraft: true}},
    panel: () => ({has: () => true, open: () => false}), countOf: () => 4,
  });
  const control = (tree, id) => walk(tree).find(n => n.calls.some(([m, a]) => m === "id" && a[0] === id));
  const tooltip = n => n.calls.find(([m]) => m === "tooltip")?.[1][0];
  for (const width of [1450, 620]) {
    strip.width = width;
    const tree = expand(strip.render(makeCx()));
    assert.equal(norm(control(tree, "folder")), "gems");
    assert.equal(norm(control(tree, "pr")), "#330 Draft");
    assert.ok(tooltip(control(tree, "pr")).includes(title));
    assert.equal(norm(control(tree, "issues")), width === 620 ? "4" : "Issues 4");
    assert.equal(tooltip(control(tree, "issues")), "Open issues in gems");
    assert.ok(control(tree, "issues").on.on_click);
    assert.ok(control(tree, "ship"));
  }
});

test("a PR the forge will not merge turns Ship off and marks the PR button with the reason", async () => {
  world({...LOCAL, agents: AGENTS});
  const {default: Strip} = await import("../ship-it/main.js");
  const open = {number: 330, title: "Fix", state: "OPEN", isDraft: false, baseRefName: "master", mergeable: "MERGEABLE"};
  const strip = Object.assign(new Strip(), {
    width: 1450, loc: {cwd: "/work/app/src", on: null}, locKey: JSON.stringify(["/work/app/src", null]),
    git: {repo: "app", root: "/work/app", sub: "/src", worktree: true},
    checks: [{bucket: "pass"}, {bucket: "pending"}],
    panel: () => ({has: () => true, open: () => false}), countOf: () => 0,
  });
  const control = (tree, id) => walk(tree).find(n => n.calls.some(([m, a]) => m === "id" && a[0] === id));
  const tooltip = n => n.calls.find(([m]) => m === "tooltip")?.[1][0];
  const marked = n => walk(n).some(k => k.path === "mods/ship-it/icons/triangle-alert.svg");
  const render = (mergeStateStatus) => {
    strip.pr = {kind: "ok", pr: {...open, mergeStateStatus}};
    return expand(strip.render(makeCx()));
  };

  const blocked = render("BLOCKED"), why = "Merge blocked: 1 check still running";
  assert.equal(control(blocked, "ship").on.on_click, undefined, "a blocked Ship takes no click");
  assert.equal(tooltip(control(blocked, "ship")), why);
  assert.ok(marked(control(blocked, "pr")));
  assert.ok(tooltip(control(blocked, "pr")).endsWith(why));
  assert.equal(strip.waitsToMerge(), true, "polled at the fast rate, so Ship turns on by itself");

  const clean = render("CLEAN");
  assert.ok(control(clean, "ship").on.on_click);
  assert.equal(marked(control(clean, "pr")), false);
  assert.equal(strip.waitsToMerge(), false);
});
