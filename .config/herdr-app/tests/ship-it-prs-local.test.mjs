// Local edits to ship-it-prs (a gallery mod), kept through merges by sysup.
// Run: node --test tests/ship-it-prs-local.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { installHost, expand, walk, norm, hasSpinner, makeCx, settle, TASK_ERRORS } from "./harness.mjs";

let settings, execs, host = {};
globalThis.__herdr = new Proxy({}, {
  get: (_t, name) => (...args) => {
    if (host[name]) return host[name](...args);
    if (name === "exec") {
      execs.push(args);
      const stdout = args[1].includes("--git-common-dir") ? "/code/repo/.git" : args[0] === "sh" ? "/home/u" : "";
      return Promise.resolve({ code: 0, stdout, stderr: "" });
    }
    if (name === "readTextFile") return Promise.resolve(settings);
    if (name === "appHome") return "/app";
    if (name === "home") return "/home/u";
  },
});
installHost();
const { addWorktree } = await import("../mods/ship-it-prs/prs.js");
const { default: PullRequests } = await import("../mods/ship-it-prs/main.js");
const { readQueue } = await import("../mods/ship-it-prs/pr-queue.js");
const worktreeAdd = () => execs.map(([, args]) => args).find((args) => args[0] === "worktree" && args[1] === "add");

test("pr_worktree_uses_configured_directory", async () => {
  execs = [];
  settings = JSON.stringify({ worktrees: { directory: "/wt" } });
  const path = await addWorktree("/code/repo", null, { number: 7, headRefName: "feature/x" });
  assert.equal(path, "/wt/repo/feature-x");
  assert.ok(worktreeAdd().includes("/wt/repo/feature-x"), `git worktree add got ${worktreeAdd()}`);
});

test("pr_worktree_falls_back_to_the_herdr_directory_and_expands_the_home", async () => {
  execs = [];
  settings = null;
  assert.equal(await addWorktree("/code/repo", null, { number: 7, headRefName: "feature/x" }), "/home/u/.herdr/worktrees/repo/feature-x");
  settings = JSON.stringify({ worktrees: { directory: "~/trees/" } });
  assert.equal(await addWorktree("/code/repo", null, { number: 7, headRefName: "fix" }), "/home/u/trees/repo/fix");
});

// ---- the Review action: the agent popup (mods/roster) and its answer

const agent = (key, name) => ({ key, name, run: ["run-agent", key], icon: `icons/${key}.svg`, installed: true });
const CODEX = agent("codex", "Codex"), CLAUDE = agent("claude", "Claude");
const pull = (number, headRefName, more = {}) => ({ number, title: `Change ${number}`, url: `https://github.com/buvis/repo/pull/${number}`,
  headRefName, baseRefName: "master", headRefOid: "ab".repeat(20), isCrossRepository: false, state: "OPEN", labels: [], statusCheckRollup: [], ...more });
const SEVEN = pull(7, "feature/x"), EIGHT = pull(8, "feature/y");

// The panel with PR 7 open, its branch checked out in /wt/x and a space there. `values` is the shared state.
function panel(t) {
  const seen = { opened: [], ran: [], alerts: [], asked: [], values: new Map(), known: async () => [CODEX, CLAUDE] };
  execs = [];
  host = {
    shared: (key) => seen.values.get(key), theme: () => ({}), layout: () => null, window: () => null, machines: () => [],
    spaces: () => [{ id: "s1", folder: "/code/repo", tabs: [] }, { id: "s7", folder: "/wt/x", tabs: [] }], panes: () => [],
    focused: () => ({ terminal: "t1" }), notify: (alert) => seen.alerts.push(alert), run: (name, args) => seen.ran.push([name, args]),
    knownAgents: (options) => { seen.asked.push(options); return seen.known(options); },
    openOverlay: (spec) => { seen.opened.push(spec); return "o1"; },
    exec: async (_command, args) => ({ code: 0, stderr: "", stdout: args.includes("list") ? "worktree /code/repo\nbranch refs/heads/master\n\nworktree /wt/x\nbranch refs/heads/feature/x\n" : "" }),
  };
  t.after(() => { host = {}; });
  t.mock.timers.enable({ apis: ["Date"], now: 100_000 });
  const view = new PullRequests();
  Object.assign(view, { prs: [SEVEN, EIGHT], filter: "all", scope: "space", root: "/code/repo", on: null, branch: "master", context: "c", expanded: 7,
    trees: { master: "/code/repo", "feature/x": "/wt/x" }, memo: new Map() });
  const draw = () => expand(view.render(makeCx()));
  const find = (id) => walk(draw()).find((n) => n.calls.some(([m, a]) => m === "id" && a[0] === id));
  const click = async (id) => { find(id).on.on_click({}, makeCx()); await settle(); };
  // The popup's answer, `age` ms old; the write redraws the panel, as Herdr does.
  const answer = async (key, unbound = false, { to = "roster.pick.prs", age = 0, model, effort } = {}) => {
    seen.values.set(to, { key, unbound, model, effort, at: Date.now() - age });
    draw();
    await settle();
  };
  return { seen, view, draw, find, click, answer };
}
const idOf = (node) => String(node.calls.find(([name]) => name === "id")?.[1][0] ?? "");
const has = (node, call) => node.calls.some(([name]) => name === call);
const started = (ran) => ran.filter(([name]) => name === "tab.new" || name === "space.new").map(([, args]) => args);

test("review_opens_roster_with_a_fresh_agent_list", async (t) => {
  const { seen, view, find, click } = panel(t);
  const buttons = () => walk(find("pr-7")).filter((n) => /^pr-(review|open-tree|github|copy)-7$|agent/.test(idOf(n))).map(norm);
  assert.deepEqual(buttons(), ["Review", "Space", "GitHub", "Copy"], "one word each, and no button per agent");

  let list;
  seen.known = () => new Promise((resolve) => { list = resolve; });
  await click("pr-review-7");
  assert.equal(norm(find("pr-review-7")), "Review", "the same word while it lists");
  assert.ok(hasSpinner(find("pr-review-7")), "with the ring beside it");
  await click("pr-review-7");
  assert.equal(seen.asked.length, 1, "a second click while it lists does nothing");
  list([CODEX, CLAUDE]);
  await settle();
  assert.ok(!hasSpinner(find("pr-review-7")));
  assert.deepEqual(seen.opened, [{ mod: "roster", kind: "popup", width: 470, height: 40 + 2 * 31 + 38, props: {
    title: "Review #7 with", tips: [], reply: "roster.pick.prs", folder: null, on: null, paths: [],
    choices: [{ key: "claude", name: "Claude", icon: "icons/claude.svg", tint: false, via: "" }, { key: "codex", name: "Codex", icon: "icons/codex.svg", tint: false, via: "" }] } }]);

  seen.known = async () => [CLAUDE];
  await click("pr-review-7");
  assert.deepEqual(seen.opened[1].props.choices.map((c) => c.key), ["claude"], "each click asks which agents are installed now");

  seen.known = async () => { throw new Error("no shell"); };
  await click("pr-review-7");
  assert.equal(seen.opened.length, 2);
  assert.deepEqual(seen.alerts.map((a) => [a.title, a.body, a.level, a.action?.args]), [["Couldn't list agents", "no shell", "error", { terminal: "t1" }]]);
  assert.equal(view.asking, null, "the next click works");

  // The worktree button says what a click does: the space there is, the checkout there is, or a new one.
  view.trees = { master: "/code/repo", "feature/x": "/wt/other" };
  assert.equal(norm(find("pr-open-tree-7")), "Open");
  view.trees = { master: "/code/repo" };
  assert.equal(norm(find("pr-open-tree-7")), "Worktree");
  view.branch = "feature/x";
  assert.equal(find("pr-open-tree-7"), undefined, "this branch's PR is checked out here");
});

test("the pull requests load without a check for agents", async (t) => {
  const { seen, view } = panel(t);
  host.layout = () => ({ id: "root", children: [{ id: "panel", hidden: false, children: [{ id: "panel-body", active: "ship-it-prs" }] }] });
  host.focused = () => ({ terminal: "t1", cwd: "/code/repo" });
  host.exec = async (_command, args) => ({ code: 0, stderr: "", stdout: args.includes("--show-toplevel") ? "/code/repo\n" : args[0] === "pr" ? JSON.stringify([EIGHT]) : "" });
  view.refresh(makeCx(), true);
  await settle();
  assert.deepEqual(view.prs, [EIGHT], "the list did load");
  assert.equal(seen.asked.length, 0, "the agents are listed at a click on Review only");
});

test("review_reply_starts_the_agent_in_the_pr_checkout", async (t) => {
  const { seen, click, answer } = panel(t);
  await click("pr-review-7");
  await answer("codex");
  assert.deepEqual(seen.ran[0], ["space.select", { id: "s7" }]);
  const [tab] = started(seen.ran);
  assert.deepEqual([tab.space, tab.folder, tab.name, tab.argv], ["s7", "/wt/x", "#7 Codex", ["run-agent", "codex", "--no-daemon"]]);
  assert.match(tab.task, /^Review pull request #7: Change 7\n/);

  t.mock.timers.setTime(200_000);
  await click("pr-review-7");
  await answer("codex", true, { model: "gpt-6.3-astra", effort: "high" });
  assert.deepEqual(started(seen.ran)[1].argv, ["run-agent", "--no-sandbox", "codex", "--no-daemon", "-m", "gpt-6.3-astra", "-c", 'model_reasoning_effort="high"'], "the No sandbox switch");
  assert.deepEqual(TASK_ERRORS, []);
});

test("review_reply_is_used_once_and_only_while_fresh", async (t) => {
  const { seen, view, draw, click, answer } = panel(t);
  await click("pr-review-7");
  await answer("codex");
  draw();
  await settle();
  assert.equal(started(seen.ran).length, 1, "a second render does not start it again");

  // Each case: click Review, do something, then an answer comes that must start nothing.
  let now = 200_000;
  const reset = () => Object.assign(view, { prs: [SEVEN, EIGHT], filter: "all", scope: "space", root: "/code/repo", expanded: 7 });
  const idle = async (what, before, key = "codex", options) => {
    t.mock.timers.setTime(now += 10_000);
    reset();
    await click("pr-review-7");
    assert.equal(view.pickingFor, 7);
    await before?.();
    // The list and the repo are back, so only the cleared `pickingFor` can stop the answer.
    if (before) Object.assign(view, { root: "/code/repo", prs: view.prs.length === 1 ? view.prs : [SEVEN, EIGHT] });
    await answer(key, false, options);
    assert.equal(started(seen.ran).length, 1, what);
  };
  await idle("an answer 5000 ms old", null, "codex", { age: 5000 });
  await idle("an agent that was not listed", null, "pi");
  await idle("a PR that left the list", () => { view.prs = [EIGHT]; });
  await idle("a click on another row", () => click("pr-8"));
  await idle("another filter", () => view.pick("mine", makeCx()));
  await idle("another scope", () => { view.setScope("all", makeCx()); view.setScope("space", makeCx()); });
  await idle("a jump from Runway", () => { seen.values.set("runway.show", { kind: "pr", number: 8, at: Date.now() }); draw(); });

  await idle("the worktree button", () => click("pr-open-tree-7"));
  await idle("the worktree icon of a row", () => click("pr-tree-7"));

  // Away from the PR while the agents are listed: no popup opens for it.
  const before = seen.opened.length;
  let list;
  seen.known = () => new Promise((resolve) => { list = resolve; });
  const away = async (what, step) => {
    reset();
    await click("pr-review-7");
    await step();
    list([CODEX]);
    await settle();
    assert.equal(seen.opened.length, before, what);
    assert.equal(view.asking, null);
  };
  await away("a click on another row", () => click("pr-8"));
  await away("the worktree button", () => click("pr-open-tree-7"));
  // A worktree still opens when the list comes: an answer could start nothing.
  await away("a worktree that opens", () => { view.opening = 8; });
});

test("issues_reply_does_not_start_a_review", async (t) => {
  const { seen, click, answer } = panel(t);
  await click("pr-review-7");
  await answer("codex", false, { to: "roster.pick.issues" });
  assert.deepEqual(started(seen.ran), []);
  await answer("codex");
  assert.equal(started(seen.ran).length, 1, "its own key still answers it");
});

// A repeat of a fix goes to the agent that already runs, but never across the No sandbox switch.
test("a fix without the sandbox starts its own agent, and neither kind takes the tab of the other", async (t) => {
  const { seen, view, click, answer } = panel(t);
  const tabs = [], fixes = () => tabs.map((tab) => tab.argv);
  host.spaces = () => [{ id: "s7", folder: "/wt/x", tabs: tabs.map((tab, i) => ({ id: `t${i}`, name: tab.name })) }];
  host.panes = () => tabs.map((_tab, i) => ({ pane: `p${i}`, terminal: `x${i}`, tab: `t${i}`, cwd: "/wt/x", program: { key: "codex" } }));
  host.exec = async (command, args) => {
    if (command === "herdr-app") { tabs.push(JSON.parse(args[2])); return { code: 0, stdout: "", stderr: "" }; }
    const stdout = args.includes("list") ? "worktree /wt/x\nbranch refs/heads/feature/x\n"
      : args.includes("rev-parse") ? `${SEVEN.headRefOid}\nrefs/heads/feature/x\n`
      : JSON.stringify({ data: { repository: { pullRequest: { state: "OPEN", isCrossRepository: false, headRefOid: SEVEN.headRefOid, headRef: { name: "feature/x" },
        statusCheckRollup: { contexts: { pageInfo: { hasNextPage: false }, nodes: [{ name: "test", status: "COMPLETED", conclusion: "FAILURE" }] } } } } } });
    return { code: 0, stdout, stderr: "" };
  };
  const fix = async (unbound, at, selection) => {
    t.mock.timers.setTime(at);
    await click("pr-fix-checks-7");
    await answer("codex", unbound, selection);
  };
  const SANDBOXED = ["run-agent", "codex", "--no-daemon"], UNBOUND = ["run-agent", "--no-sandbox", "codex", "--no-daemon"];
  await fix(false, 200_000);
  assert.deepEqual(fixes(), [SANDBOXED]);
  await fix(true, 210_000);
  assert.deepEqual(fixes(), [SANDBOXED, UNBOUND], "the running agent is in the sandbox: a new one starts");
  assert.deepEqual(seen.ran, []);
  await fix(false, 220_000);
  await fix(true, 225_000);
  assert.deepEqual(seen.ran, [["pane.focus", { pane: "p0" }], ["pane.focus", { pane: "p1" }]], "the same choice again goes to its own agent");
  tabs.shift();
  await fix(false, 230_000);
  assert.deepEqual(fixes(), [UNBOUND, SANDBOXED], "an agent without the sandbox does not take a sandboxed fix");
  await fix(false, 240_000, { model: "gpt-6.2-sol", effort: "medium" });
  await fix(false, 250_000, { model: "gpt-6.2-sol", effort: "high" });
  await fix(false, 260_000, { model: "gpt-6.2-sol", effort: "high" });
  assert.equal(tabs.length, 4, "only an identical model and effort can reuse the tab");
  assert.deepEqual(fixes()[3].slice(-4), ["-m", "gpt-6.2-sol", "-c", 'model_reasoning_effort="high"']);
  assert.deepEqual([seen.alerts, view.opening], [[], null]);
});

// Each fix has its own button; the popup and its answer are those of a review.
test("a fix button opens the popup with its name, and the answer starts that fix, not a review", async (t) => {
  const { seen, view, find, click, answer } = panel(t);
  const fixes = [];
  view.startFix = (pr, action, agent, _cx, unbound) => fixes.push([pr.number, action, agent.key, unbound]);
  let list;
  seen.known = () => new Promise((resolve) => { list = resolve; });
  await click("pr-fix-checks-7");
  const RINGS = ["review", "fix-comments", "fix-checks", "open-tree"].map((id) => `pr-${id}-7`);
  assert.deepEqual(RINGS.filter((id) => hasSpinner(find(id))), ["pr-fix-checks-7"], "the ring is on the clicked button only");
  list([CODEX, CLAUDE]);
  await settle();
  assert.equal(seen.opened[0].props.title, "Fix checks #7 with");
  await answer("codex", true);
  assert.deepEqual(fixes, [[7, "checks", "codex", true]]);
  assert.deepEqual(started(seen.ran), []);
});

// ---- the open row (PRD 00011)

const LONG = "Preserve numeric keys when two yaml files merge a mapping, and say which file won";
const FULL = pull(7, "feature/x", { title: LONG, labels: [{ name: "bug" }, { name: "yaml" }], reviewDecision: "CHANGES_REQUESTED", reviewRequests: [{ login: "ann" }],
  statusCheckRollup: [{ status: "COMPLETED", conclusion: "FAILURE" }, { status: "COMPLETED", conclusion: "SUCCESS" }, { status: "IN_PROGRESS" }] });
// The blocks of an open row, under its two lines: where the PR lives, what it waits on, then the controls.
const blocks = (row) => row.kids[2].kids;
const gap = (node) => node.calls.findLast(([name]) => name === "gap")?.[1][0];

test("pr_details_show_the_title_once", (t) => {
  const { view, find } = panel(t);
  view.prs = [FULL, { ...FULL, number: 8, headRefName: "feature/y" }];
  const title = (id) => walk(find(id)).find((n) => n.kids.includes(LONG));
  assert.equal(norm(find("pr-7")).split(LONG).length - 1, 1, "the open row does not repeat its title");
  assert.deepEqual([has(title("pr-7"), "whitespace_normal"), has(title("pr-7"), "truncate")], [true, false], "all of it can be read");
  assert.deepEqual([has(title("pr-8"), "whitespace_normal"), has(title("pr-8"), "truncate")], [false, true], "a closed row keeps to one line");
});

test("pr_details_group_checks_with_review", (t) => {
  const { view, find } = panel(t);
  view.prs = [FULL];
  const [branch, checks] = blocks(find("pr-7"));
  assert.deepEqual(branch.kids.map(norm), ["feature/x → master", "/wt/x"]);
  assert.deepEqual(checks.kids.map(norm), ["1 failed · 1 running · 1 passed", "Changes requested · asked: ann", "bug, yaml"]);
  assert.deepEqual([gap(find("pr-7").kids[2]), gap(branch), gap(checks)], [8, 3, 3], "the lines of a block stand closer than the blocks");

  view.prs = [pull(7, "feature/x")];
  assert.deepEqual(blocks(find("pr-7"))[1].kids.map(norm), ["No checks", "No review yet"], "no line for labels that are not there");
  view.trees = {};
  assert.equal(norm(blocks(find("pr-7"))[0].kids[1]), "No worktree yet");
  view.branch = "feature/x";
  assert.equal(norm(blocks(find("pr-7"))[0].kids[1]), "Checked out here");
});

test("pr_details_keep_worktree_forge_and_copy_actions", async (t) => {
  const { seen, view, find, click } = panel(t);
  view.prs = [FULL];
  assert.deepEqual(blocks(find("pr-7")).at(-1).kids.map(idOf), ["pr-review-7", "pr-fix-comments-7", "pr-fix-checks-7", "pr-open-tree-7", "pr-github-7", "pr-copy-7"], "one row, the main action first");
  const did = [];
  const cx = { ...makeCx(), stop_propagation: () => did.push("stop"), open_url: (url) => did.push(["open", url]), write_to_clipboard: (text) => did.push(["copy", text]) };
  find("pr-github-7").on.on_click({}, cx);
  find("pr-copy-7").on.on_click({}, cx);
  assert.deepEqual(did, ["stop", ["open", FULL.url], "stop", ["copy", FULL.url]], "a click in the row does not fold it");
  assert.deepEqual(seen.alerts.map((a) => a.title), ["#7 link copied"]);
  await click("pr-open-tree-7");
  assert.deepEqual(seen.ran, [["space.select", { id: "s7" }]], "the space of its worktree");
});

// The person, 2026-12-28: "green", asked about the white fill. The color says what the click does (docs/ui-design.md).
test("pr_main_action_has_the_color_of_its_click", (t) => {
  const { view, find } = panel(t);
  view.prs = [FULL];
  host.theme = () => new Proxy({}, { get: (_t, name) => `<${String(name)}>` });
  const look = (id) => [norm(find(id)), ...["text_color", "bg"].map((call) => find(id).calls.find(([name]) => name === call)[1][0])];
  assert.deepEqual(look("pr-review-7"), ["Review", "<ansi2>", "<ansi2>"], "a review starts an agent: green");
  assert.deepEqual(look("pr-fix-comments-7"), ["Address comments", "<ansi3>", "<ansi3>"], "a fix changes the PR: yellow");
  assert.deepEqual(look("pr-fix-checks-7"), ["Fix checks", "<ansi3>", "<ansi3>"]);
});

// The person, 2026-12-28: "there are two review buttons" (a mode chip, and the button that did the work).
test("pr_details_have_one_button_for_each_action", (t) => {
  const { view, find } = panel(t);
  const words = () => walk(find("pr-7").kids[2]).filter((n) => n.on?.on_click).map(norm);
  view.prs = [FULL];
  assert.deepEqual(words(), ["Review", "Address comments", "Fix checks", "Space", "GitHub", "Copy"]);
  view.prs = [{ ...FULL, isCrossRepository: true }];
  assert.deepEqual(words(), ["Review", "Worktree", "GitHub", "Copy"], "no fix for a branch of another repository");
});

test("pr_of_this_branch_is_marked", (t) => {
  const { view, find } = panel(t);
  Object.assign(view, { branch: "feature/y", expanded: null });
  host.theme = () => ({ selected: "selected", surface: "surface" });
  const ground = (id) => find(id).calls.find(([name]) => name === "bg")[1][0];
  assert.deepEqual([ground("pr-7"), ground("pr-8")], ["surface", "selected"]);
});

test("pr_scope_and_filters_still_switch", async (t) => {
  const { view, find, click } = panel(t);
  Object.assign(view, { queueRows: [], queueFilter: "open" });
  const chosen = (...ids) => ids.filter((id) => find(id)?.calls.some(([name, [color]]) => name === "bg" && color === "selected"));
  host.theme = () => ({ selected: "selected" });
  assert.deepEqual(chosen("prs-this-space", "prs-all-spaces"), ["prs-this-space"]);
  await click("prs-filter-mine");
  assert.equal(view.filter, "mine");
  assert.deepEqual(chosen("prs-filter-all", "prs-filter-mine", "prs-filter-review"), ["prs-filter-mine"], "the chosen filter is marked");
  await click("prs-all-spaces");
  assert.equal(view.scope, "all");
  assert.deepEqual(chosen("prs-this-space", "prs-all-spaces"), ["prs-all-spaces"]);
  await click("queue-review");
  assert.equal(view.queueFilter, "review");
  assert.deepEqual(chosen("queue-open", "queue-review", "queue-failed"), ["queue-review"]);
  await click("prs-this-space");
  assert.equal(view.scope, "space");
  assert.deepEqual(TASK_ERRORS, []);
});

test("pr_load_more_shows_the_ring_for_its_own_load_only_and_works_during_a_refresh", async (t) => {
  const { view, find, click } = panel(t);
  const page = (from, count) => Array.from({ length: count }, (_, i) => pull(from + i, `feature/${from + i}`));
  const lists = [];
  host.focused = () => ({ terminal: "t1", cwd: "/code/repo" });
  host.exec = async (_command, args) => {
    if (args[1] === "list" && args[0] === "pr") return new Promise((done) => lists.push({ limit: Number(args[args.indexOf("--limit") + 1]), answer: (prs) => done({ code: 0, stderr: "", stdout: JSON.stringify(prs) }) }));
    return { code: 0, stderr: "", stdout: args.includes("--show-toplevel") ? "/code/repo\n" : "" };
  };
  Object.assign(view, { shown: () => true, context: view.key(), prs: page(1, 10), limit: 10, more: true });

  view.refresh(makeCx(), true);
  await settle();
  assert.ok(view.loading, "the refresh runs");
  assert.equal(hasSpinner(find("prs-more")), false, "a refresh of the rows shown has its ring in the header");
  t.mock.timers.tick(1000);
  await click("prs-more");
  assert.equal(hasSpinner(find("prs-more")), true);
  await click("prs-more");
  assert.deepEqual(lists.map((l) => l.limit), [10, 20], "a second click asks for nothing more");

  lists[1].answer(page(1, 14));
  await settle();
  lists[0].answer(page(1, 10));
  await settle();
  assert.equal(view.prs.length, 14, "the refresh that ends late does not take the new rows away");
  assert.deepEqual(TASK_ERRORS, []);
});

// ---- the status of a row (PRD 00012)

const NAMED = () => new Proxy({}, { get: (_t, name) => `<${String(name)}>` });
const color = (row, text) => walk(row).find((n) => n.kids.length === 2 && norm(n) === text)?.calls.find(([name]) => name === "text_color")?.[1][0];

test("pr_row_shows_dot_badge_and_bar", (t) => {
  const { view, find } = panel(t);
  host.theme = NAMED;
  const running = [...Array(5).fill({ status: "COMPLETED", conclusion: "SUCCESS" }), ...Array(3).fill({ status: "IN_PROGRESS" })];
  Object.assign(view, { expanded: null, prs: [pull(7, "feature/x", { statusCheckRollup: running }), pull(8, "feature/y", { labels: [{ name: "on hold" }], reviewDecision: "APPROVED" })] });
  assert.equal(color(find("pr-7"), "Checks running"), "<ansi3>");
  assert.match(norm(find("pr-7")), /5 \/ 8 checks$/);
  assert.equal(walk(find("pr-7")).some((n) => idOf(n) === "pr-progress-7"), true);
  assert.equal(walk(find("pr-7")).some((n) => idOf(n) === "pr-check-7"), false, "the dot says it: no check icon");
  assert.equal(color(find("pr-8"), "On hold"), "<blocked>");
  assert.equal(norm(find("pr-8")).split("On hold").length - 1, 2, "the badge and the dot");
  assert.doesNotMatch(norm(find("pr-8")), /Approved|checks/);
  assert.equal(walk(find("pr-8")).some((n) => idOf(n) === "pr-progress-8"), false);
});

// The queue rows as the panel draws them, from what `readQueue` gives for `answers` (by ghx command).
async function queue({ view, find }, filter, rows, checks = []) {
  const result = await readQueue([{ cwd: "/w", on: null, space: "s1" }], filter, {
    ghx: "ghx", fields: "number", checkState: () => null, isCurrent: () => true,
    exec: async (command, args) => {
      const stdout = command === "git" ? "git@bitbucket.org:o/r.git" : args[1] === "checks" ? JSON.stringify(checks) : JSON.stringify(rows);
      return { code: 0, stdout, stderr: "" };
    },
  });
  Object.assign(view, { scope: "all", queueRows: result.rows, queueFilter: filter, queueErrors: [], shown: () => false });
  return { find, result };
}

test("queue_row_carries_the_bitbucket_failure_flag", async (t) => {
  const { find, result } = await queue(panel(t), "failed", [pull(7, "feature/x", { statusCheckRollup: undefined })], [{ bucket: "fail" }]);
  assert.equal(result.rows[0].checksFailed, true);
  const row = find(`queue-${result.rows[0].key}`);
  assert.match(norm(row), /Checks failing/);
  assert.doesNotMatch(norm(row), /\/ \d+ checks/, "no counts, no bar");
});

test("status_pr_same_facts_same_status_in_both_views", async (t) => {
  const source = readFileSync(new URL("../mods/ship-it-prs/main.js", import.meta.url), "utf8");
  const fields = (name) => new RegExp(`const ${name} = "([^"]+)"`).exec(source)[1].split(",");
  const shown = panel(t), { view, find } = shown;
  // One case for each field a status reads: a missing query field changes the word.
  for (const [facts, word] of [
    [{ reviewDecision: "CHANGES_REQUESTED", labels: [{ name: "bug" }], statusCheckRollup: [{ status: "IN_PROGRESS" }] }, /Changes requested/],
    [{ labels: [{ name: "on hold" }] }, /On hold/],
    [{ isDraft: true }, /Draft/],
  ]) {
    const given = { isDraft: false, reviewDecision: "", labels: [], statusCheckRollup: [], ...facts };
    const asked = (name) => pull(7, "feature/x", Object.fromEntries(Object.entries(given).filter(([key]) => fields(name).includes(key))));
    Object.assign(view, { scope: "space", prs: [asked("FIELDS")] });
    const here = norm(find("pr-7"));
    const other = await queue(shown, "open", [asked("QUEUE_FIELDS")]);
    const all = norm(other.find(`queue-${other.result.rows[0].key}`));
    for (const row of [here, all]) assert.match(row, word);
  }
});

test("queue_row_shows_hold_badge_and_bar", async (t) => {
  const rows = [pull(7, "feature/x", { labels: [{ name: "on hold" }], statusCheckRollup: [{ status: "COMPLETED", conclusion: "SUCCESS" }, { status: "IN_PROGRESS" }] })];
  const { find, result } = await queue(panel(t), "open", rows);
  const row = find(`queue-${result.rows[0].key}`);
  assert.equal(norm(row).split("On hold").length - 1, 2, "the badge and the dot");
  assert.match(norm(row), /1 \/ 2 checks/);
  assert.equal(walk(row).some((n) => idOf(n) === `queue-progress-${result.rows[0].key}`), true);
});
