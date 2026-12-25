import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { expand, installHost } from "./harness.mjs";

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
