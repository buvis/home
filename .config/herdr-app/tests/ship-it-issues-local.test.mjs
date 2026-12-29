import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { expand, hasSpinner, installHost, makeCx, norm, settle, TASK_ERRORS, walk } from "./harness.mjs";

const issue = { number: 294, title: "dot run crashes with MarkupError when command output contains [/path]", labels: [] };
let base;
let choice;
let dialogProps;
let listFromForge;
const overlays = [];
const launches = [];
const git = (cwd, ...args) => spawnSync("git", args, { cwd, encoding: "utf8" });
globalThis.__herdr = {
  async exec(command, args, { cwd } = {}) {
    if (command.endsWith("/bin/ghx")) return listFromForge(args);
    if (command === "sh") return { code: 0, stdout: base };
    assert.equal(command, "git");
    const { status, stdout, stderr } = git(cwd, ...args);
    return { code: status, stdout, stderr };
  },
  appHome: () => base,
  home: () => base,
  readTextFile: async () => JSON.stringify({ worktrees: { directory: "~/git/src/worktrees" } }),
  focused: () => null,
  spaces: () => dialogProps?.target ? [{ id: "mac/sp123", machine: "mac", folder: "/worktree", tabs: [] }] : [],
  panes: () => [],
  shared: (key) => key === "roster.pick.issues" ? choice : undefined,
  props: () => dialogProps,
  closeOverlay: () => {},
  openOverlay: (overlay) => overlays.push(overlay),
  run: (...args) => launches.push(args),
  notify: ({ level, body }) => { assert.notEqual(level, "error", body); },
};
const hooks = installHost();
const { branchFor, checkoutState, issueTree, issueStart, listIssues } = await import("../mods/ship-it-issues/issues.js");
const { default: Issues } = await import("../mods/ship-it-issues/main.js");
const { default: Worktree } = await import("../mods/my-worktree/main.js");
hooks.deregister();

test("Go to worktree delegates the existing checkout to the shared worktree mod", () => {
  const panel = Object.assign(new Issues(), { root: "/repo", on: "mac", trees: { "294-fix": "/worktree" }, links: {} });
  const card = expand(panel.details({ ...issue, assignees: [] }, "/worktree", { id: "mac/sp123" }, {}));
  const button = card.kids.at(-1).kids.find((item) => item.calls.some(([name, args]) => name === "id" && args[0] === `issue-tree-${issue.number}`));
  assert.ok(button.kids.includes("Go to worktree"));
  button.on.on_click(null, { stop_propagation() {} });
  const overlay = overlays.pop();
  assert.equal(overlay.mod, "my-worktree");
  dialogProps = overlay.props;
  assert.deepEqual(dialogProps, { target: "/worktree", paths: ["/worktree"], machine: "mac" });
  const dialog = new Worktree();
  const timers = [];
  dialog.init({}, { timer: { after(_ms, fn) { timers.push(fn); } } });
  assert.equal(launches.length, 0);
  timers[0]();
  assert.deepEqual(launches.pop(), ["space.select", { id: "mac/sp123" }]);
  dialogProps = null;
});

test("issue_details_show_the_title_once", () => {
  const full = { ...issue, author: "bob", assignees: ["ann"], labels: ["bug"], body: "It stops.", updatedAt: "2026-12-01T00:00:00Z" };
  const panel = Object.assign(new Issues(), { root: "/repo", on: null, trees: {}, links: {}, issues: [full], expanded: full.number });
  const title = (row) => walk(row).find((n) => n.kids.includes(full.title));
  const has = (node, call) => node.calls.some(([name]) => name === call);
  const open = expand(panel.row(full, {}, []));
  assert.equal(norm(open).split(full.title).length - 1, 1, "the open row does not repeat its title");
  assert.deepEqual([has(title(open), "whitespace_normal"), has(title(open), "truncate")], [true, false], "all of it can be read");

  const details = open.kids.at(-1), [facts, body, actions] = details.kids, gap = (n) => n.calls.findLast(([name]) => name === "gap")?.[1][0];
  assert.deepEqual(facts.kids.map(norm), ["bob · assigned: ann", "bug", "No worktree yet"], "the facts are one block");
  assert.equal(norm(body), "It stops.");
  assert.equal(norm(actions), "Solve Worktree Open Copy");
  assert.deepEqual([gap(details), gap(facts)], [8, 3]);

  panel.expanded = null;
  assert.ok(has(title(expand(panel.row(full, {}, []))), "truncate"), "a closed row keeps to one line");
});

// The panel on a host that asks no program: `asked` holds each question that is still open.
function drawn(t, state) {
  const before = globalThis.__herdr, asked = [];
  t.after(() => { globalThis.__herdr = before; });
  t.mock.timers.enable({ apis: ["Date"], now: 100_000 });
  TASK_ERRORS.length = 0;
  const later = (what) => new Promise((answer) => asked.push({ what, answer }));
  globalThis.__herdr = { ...before, theme: () => ({}), layout: () => null, window: () => null, machines: () => [], spaces: () => [], shared: () => undefined, setShared() {},
    focused: () => ({ terminal: "t1", cwd: "/repo" }), knownAgents: () => later("agents"),
    exec: async (command, args) => {
      if (command.endsWith("/bin/ghx")) return later(Number(args[args.indexOf("--limit") + 1]));
      if (args.includes("for-each-ref")) return later("branches");
      return { code: 0, stderr: "", stdout: args.includes("--show-toplevel") ? "/repo\n" : args.includes("get-url") ? "git@github.com:o/r.git\n" : "" };
    } };
  const view = Object.assign(new Issues(), { memo: new Map(), agents: {}, trees: {}, links: {}, filter: "all", shown: () => true, root: "/repo", on: null, limit: 15, ...state });
  view.context = view.key();
  const find = (id) => walk(expand(view.render(makeCx()))).find((n) => n.calls.some(([m, a]) => m === "id" && a[0] === id));
  const click = async (id) => { find(id).on.on_click({}, makeCx()); await settle(); };
  return { view, find, click, asked };
}
const page = (count) => Array.from({ length: count }, (_, i) => ({ ...issue, number: i + 1, assignees: [] }));

test("issue_load_more_shows_the_ring_for_its_own_load_only_and_works_during_a_refresh", async (t) => {
  const { view, find, click, asked } = drawn(t, { issues: page(15), more: true });
  const answer = (load, count) => load.answer({ code: 0, stderr: "", stdout: JSON.stringify(page(count)) });
  view.refresh(makeCx(), true);
  await settle();
  assert.ok(view.loading, "the refresh runs");
  assert.equal(hasSpinner(find("issues-more")), false, "a refresh of the rows shown has its ring in the header");
  t.mock.timers.tick(1000);
  await click("issues-more");
  assert.equal(hasSpinner(find("issues-more")), true);
  await click("issues-more");
  assert.deepEqual(asked.map((a) => a.what), [15, 30], "a second click asks for nothing more");

  answer(asked[1], 22);
  await settle();
  answer(asked[0], 15);
  await settle();
  assert.equal(view.issues.length, 22, "the refresh that ends late does not take the new rows away");
  assert.deepEqual(TASK_ERRORS, []);
});

// PRD 00011: the ring goes beside the label of the button that was clicked, and no label becomes a busy word.
test("issue_busy_ring_is_on_the_clicked_button_and_keeps_every_label", async (t) => {
  const { find, click, asked } = drawn(t, { issues: page(1), expanded: 1 });
  const look = () => ["send-to-agent", "tree"].map((id) => { const n = find(`issue-${id}-1`); return [norm(n), hasSpinner(n)]; });
  assert.deepEqual(look(), [["Solve", false], ["Worktree", false]]);
  await click("issue-tree-1");
  assert.deepEqual(asked.map((a) => a.what), ["branches"], "it looks for a branch of the issue");
  assert.deepEqual(look(), [["Solve", false], ["Worktree", true]]);
  asked[0].answer({ code: 0, stdout: "", stderr: "" });
  await settle();
  assert.deepEqual(look(), [["Solve", false], ["Worktree", false]]);
  await click("issue-send-to-agent-1");
  assert.deepEqual(look(), [["Solve", true], ["Worktree", false]]);
});

// The person, 2026-12-28: "green", asked about the white fill. The color says what the click does (docs/ui-design.md).
test("issue_main_action_has_the_color_of_its_click", (t) => {
  const { find } = drawn(t, { issues: page(1), expanded: 1 });
  globalThis.__herdr.theme = () => new Proxy({}, { get: (_t, name) => `<${String(name)}>` });
  const look = ["text_color", "bg"].map((call) => find("issue-send-to-agent-1").calls.find(([name]) => name === call)[1][0]);
  assert.deepEqual(look, ["<ansi2>", "<ansi2>"], "Solve starts an agent: green");
});

test("suggests a git-flow branch without cutting off the issue title", () => {
  assert.equal(branchFor(issue), "bugfix/294-dot-run-crashes-with-markuperror-when-command-output-contains-path");
  assert.equal(branchFor({ number: 12, title: "Add Café filters", labels: ["enhancement"] }), "feature/12-add-cafe-filters");
});

test("uses issue types and labels before guessing from the title", () => {
  const branch = (title, labels = [], type) => branchFor({ number: 42, title, labels, type });
  assert.match(branch("Console output", [], "Bug"), /^bugfix\//);
  assert.match(branch("Explain why the compiler crashes", ["bug"], "Feature"), /^feature\//);
  assert.match(branch("Show a hint when git fails", ["type: enhancement"]), /^feature\//);
  assert.match(branch("Console output", ["kind/defect"]), /^bugfix\//);
  assert.match(branch("sysup: step labels lose [bracketed] text in console output"), /^bugfix\//);
  assert.match(branch("Add support for crash reports"), /^feature\//);
});

test("reads GitHub issue types and falls back to labels on older GitHub clients", async () => {
  const row = { number: 42, title: "Console output", labels: [] };
  const response = (fields) => ({ code: 0, stdout: JSON.stringify([{ ...row, ...fields }]) });
  listFromForge = (args) => {
    assert.ok(args.at(-1).split(",").includes("issueType"));
    return response({ issueType: { name: "Bug" } });
  };
  const typed = await listIssues("github", "/repo", null, false, 15);
  assert.equal(branchFor(typed.issues[0]), "bugfix/42-console-output");

  listFromForge = (args) => args.at(-1).split(",").includes("issueType")
    ? { code: 1, stderr: 'Unknown JSON field: "issueType"' }
    : response({ labels: [{ name: "bug" }] });
  const labelled = await listIssues("github", "/repo", null, false, 15);
  assert.equal(branchFor(labelled.issues[0]), "bugfix/42-console-output");
});

function repo(t) {
  base = mkdtempSync(join(realpathSync(tmpdir()), "herdr-issue-"));
  const dir = base;
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const init = git(dir, "init", "-b", "master", "gems");
  assert.equal(init.status, 0, init.stderr);
  const root = join(dir, "gems");
  const commit = git(root, "-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", "commit", "--allow-empty", "-m", "Initial");
  assert.equal(commit.status, 0, commit.stderr);
  return root;
}

test("confirms the edited branch in the shared dialog before launching Solve, and remembers the issue link", async (t) => {
  const root = repo(t);
  const legacy = "294-dot-run-crashes-with-markuperror-when-co";
  assert.equal(git(root, "branch", legacy).status, 0);
  const agent = { key: "claude", name: "Claude", run: ["claude"] };
  const panel = Object.assign(new Issues(), { root, trees: {}, links: {}, expanded: issue.number });
  let pending;
  const cx = {
    notify() {}, timer: { after() {} }, focus_handle: () => ({ focus() {} }),
    spawn: (task) => { pending = task(cx); },
  };

  panel.work(issue, agent, cx);
  await pending;
  const overlay = overlays.pop();
  assert.equal(overlay.mod, "my-worktree");
  dialogProps = overlay.props;
  const dialog = new Worktree();
  dialog.init({}, cx);
  await pending;
  assert.equal(dialog.input.value(), legacy);
  assert.deepEqual(launches, []);
  assert.equal(git(root, "worktree", "list", "--porcelain").stdout.match(/^worktree /gm).length, 1);

  dialog.text = "bad branch";
  assert.match(await dialog.create(), /valid Git branch/);
  dialog.text = "master";
  assert.match(await dialog.create(), /already exists/);
  dialog.text = "bugfix/markup-output";
  dialog.input.handlers.submit(null, cx);
  await pending;
  const [action, args] = launches.pop();
  assert.equal(action, "space.new");
  assert.deepEqual(args.argv, ["run-agent", "claude"]);
  assert.match(args.task, /Work on issue #294/);
  assert.equal(args.folder, join(base, "git/src/worktrees/gems/bugfix-markup-output"));
  assert.equal(git(args.folder, "branch", "--show-current").stdout.trim(), "bugfix/markup-output");
  assert.equal(git(root, "show-ref", "--verify", `refs/heads/${legacy}`).status, 0);
  const state = await checkoutState(args.folder, null);
  assert.equal(issueTree(state.trees, issue, state.links), args.folder);
  dialog.input.handlers.submit(null, cx);
  await pending;
  assert.equal(launches.pop()[1].folder, args.folder);
  assert.equal(git(root, "worktree", "list", "--porcelain").stdout.match(/^worktree /gm).length, 2);
  dialogProps = null;
});

test("launches with one shim and preserves the configured agent arguments", () => {
  for (const [agent, argv] of [
    [{ key: "codex", name: "Codex", run: ["run-agent", "codex", "--model", "configured"] },
      ["run-agent", "codex", "--no-daemon", "--model", "configured"]],
    [{ key: "copilot", name: "Copilot", run: ["/bin/run-agent", "copilot", "-i"] },
      ["/bin/run-agent", "copilot", "-i"]],
    [{ key: "pi", name: "Pi", run: ["pi", "--model", "configured"] },
      ["run-agent", "pi", "--model", "configured"]],
  ]) {
    assert.deepEqual(issueStart(issue, agent).argv, argv);
  }
});

test("a picker reply starts the agent in the existing worktree after render", async (t) => {
  const root = repo(t);
  const path = join(base, "topic");
  const agent = { key: "pi", name: "Pi", run: ["pi"] };
  const panel = Object.assign(new Issues(), {
    root, on: null, trees: { "294-fix": path }, links: {}, issues: [issue], agents: { "": [agent] }, pickingAgent: issue.number,
  });
  const before = overlays.length;
  const timers = [];
  let pending;
  let rendering = true;
  const cx = {
    notify() { assert.equal(rendering, false, "Herdr rejects notify during render"); },
    timer: { after(_ms, fn) { timers.push(fn); } },
    spawn(fn) { pending = fn(cx); return pending; },
  };
  choice = { key: agent.key, at: Date.now() };
  panel.takePick(cx);
  await pending;
  assert.equal(panel.busy, undefined);
  assert.equal(overlays.length, before);

  rendering = false;
  assert.equal(timers.length, 1);
  timers[0](cx);
  await pending;
  assert.equal(overlays.length, before + 1);
  const overlay = overlays.pop();
  assert.equal(overlay.mod, "my-worktree");
  assert.equal(overlay.props.target, path);
  assert.deepEqual(overlay.props.argv, ["run-agent", "pi"]);
  panel.takePick(cx);
  assert.equal(timers.length, 1);
});

// ---- the status of a row (PRD 00012)

test("issue_row_shows_dot_and_hold_badge", (t) => {
  const base = { ...issue, author: "bob", body: "", updatedAt: "2026-12-01T00:00:00Z" };
  const rows = [{ ...base, number: 1, assignees: ["ann"], labels: [] }, { ...base, number: 2, assignees: [], labels: [] }, { ...base, number: 3, assignees: ["ann"], labels: ["On Hold"] }];
  const { find } = drawn(t, { issues: rows });
  globalThis.__herdr.theme = () => new Proxy({}, { get: (_t, name) => `<${String(name)}>` });
  const dot = (n, text) => walk(find(`issue-${n}`)).find((node) => node.kids.length === 2 && norm(node) === text)?.calls.find(([name]) => name === "text_color")?.[1][0];
  assert.deepEqual([dot(1, "Assigned"), dot(2, "Open"), dot(3, "On hold")], ["<accent>", "<muted>", "<blocked>"]);
  const badges = (n) => walk(find(`issue-${n}`)).filter((node) => node.kids.length === 1 && norm(node) === "On hold" && node.calls.some(([name]) => name === "font_semibold")).length;
  assert.deepEqual([badges(1), badges(3)], [0, 1]);
  for (const n of [1, 2, 3]) assert.equal(walk(find(`issue-${n}`)).some((node) => node.calls.some(([name, args]) => name === "h" && args[0] === 3)), false, "no bar on an issue");
});
