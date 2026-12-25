// Local edits to ship-it-prs (a gallery mod), kept through merges by sysup.
// Run: node --test tests/ship-it-prs-local.test.mjs
import assert from "node:assert/strict";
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
  const answer = async (key, unbound = false, { to = "roster.pick.prs", age = 0 } = {}) => {
    seen.values.set(to, { key, unbound, at: Date.now() - age });
    draw();
    await settle();
  };
  return { seen, view, draw, find, click, answer };
}
const started = (ran) => ran.filter(([name]) => name === "tab.new" || name === "space.new").map(([, args]) => args);

test("review_opens_roster_with_a_fresh_agent_list", async (t) => {
  const { seen, view, find, click } = panel(t);
  const buttons = () => walk(find("pr-7")).filter((n) => n.on.on_click && n.calls.some(([m, a]) => m === "h" && a[0] === 26)).map(norm);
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
  assert.deepEqual(seen.opened, [{ mod: "roster", kind: "popup", width: 280, height: 40 + 2 * 31 + 38, props: {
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
  await answer("codex", true);
  assert.deepEqual(started(seen.ran)[1].argv, ["run-agent", "--no-sandbox", "codex", "--no-daemon"], "the No sandbox switch");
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
  const fix = async (unbound, at) => {
    t.mock.timers.setTime(at);
    await click("pr-review-7");
    await answer("codex", unbound);
  };
  const SANDBOXED = ["run-agent", "codex", "--no-daemon"], UNBOUND = ["run-agent", "--no-sandbox", "codex", "--no-daemon"];
  await click("pr-action-checks-7");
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
  assert.deepEqual([seen.alerts, view.opening], [[], null]);
});

// The PR's chips choose the work; the popup and its answer are those of a review.
test("a fix chip turns Review into Fix, and the popup's answer starts that fix, not a review", async (t) => {
  const { seen, view, find, click, answer } = panel(t);
  const fixes = [];
  view.startFix = (pr, action, agent, _cx, unbound) => fixes.push([pr.number, action, agent.key, unbound]);
  await click("pr-action-checks-7");
  assert.equal(norm(find("pr-review-7")), "Fix");
  await click("pr-review-7");
  assert.equal(seen.opened[0].props.title, "Fix checks #7 with");
  await answer("codex", true);
  assert.deepEqual(fixes, [[7, "checks", "codex", true]]);
  assert.deepEqual(started(seen.ran), []);
});
