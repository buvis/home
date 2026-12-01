import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { loadFixTask, fixCheckoutMatches, findFixAgent } from "../mods/ship-it-prs/pr-actions.js";

const head = "ab".repeat(20);
const pr = { number: 42, url: "https://github.com/buvis/example/pull/42", headRefOid: head, headRefName: "feature/example", isCrossRepository: false };
const connection = (nodes, hasNextPage = false) => ({ nodes, pageInfo: { hasNextPage } });
const pull = (fields) => ({
  state: "OPEN", headRefOid: head, isCrossRepository: false, headRef: { name: pr.headRefName }, ...fields,
});
const load = (action, data, result = {}) => loadFixTask(pr, action, async () => ({
  code: 0, stdout: JSON.stringify({ data: { repository: { pullRequest: data } } }), ...result,
}));

test("the comments task includes unresolved threads and their replies", async () => {
  const task = await load("comments", pull({ reviewThreads: connection([
    { isResolved: true },
    { isResolved: false, isOutdated: false, path: "src/queue.js", line: 42, comments: connection([
      { bodyText: "Handle an empty queue.", url: "https://github.com/buvis/example/pull/42#discussion_r1" },
      { bodyText: "The test should cover it." },
    ]) },
  ]) }));
  assert.match(task, /Address comments/);
  assert.match(task, /src\/queue\.js/);
  assert.match(task, /Handle an empty queue/);
  assert.match(task, /The test should cover it/);
  assert.match(task, /Do not push, post comments, resolve threads, or rerun checks/);
});

test("the checks task includes failed runs and statuses only", async () => {
  const task = await load("checks", pull({ statusCheckRollup: { contexts: connection([
    { name: "test-linux", status: "COMPLETED", conclusion: "FAILURE" },
    { context: "build", state: "ERROR" },
    { name: "still-running", status: "IN_PROGRESS", conclusion: null },
    { name: "passed", status: "COMPLETED", conclusion: "SUCCESS" },
  ]) } }));
  assert.match(task, /Fix checks/);
  assert.match(task, /test-linux/);
  assert.match(task, /build/);
  assert.doesNotMatch(task, /still-running|passed/);
});

test("changed heads, forks, partial data and empty work stop a fix", async () => {
  await assert.rejects(load("comments", pull({ headRefOid: "cd".repeat(20) })), /changed/);
  await assert.rejects(load("checks", pull({ isCrossRepository: true })), /fork/);
  await assert.rejects(load("comments", pull({ reviewThreads: connection([], true) })), /incomplete/);
  await assert.rejects(load("comments", pull({ reviewThreads: connection([]) })), /No unresolved/);
  await assert.rejects(load("checks", pull({ statusCheckRollup: null })), /No failed/);
  await assert.rejects(load("checks", pull({}), { code: 1 }), /GitHub/);
});

test("a fix checkout must be on the exact PR branch and commit", () => {
  assert.equal(fixCheckoutMatches(pr, `${head}\nrefs/heads/feature/example\n`), true);
  assert.equal(fixCheckoutMatches(pr, `${head}\nrefs/heads/other\n`), false);
  assert.equal(fixCheckoutMatches(pr, `${"cd".repeat(20)}\nrefs/heads/feature/example\n`), false);
});

test("repeat clicks reuse a live agent for this checkout, task and commit", () => {
  const tab = { id: "tab", name: `#42 Fix checks · Codex · ${head.slice(0, 12)}` };
  const spaces = [{ machine: "remote", tabs: [tab] }, { tabs: [tab] }];
  const pane = { pane: "pane", terminal: "term", tab: "tab", cwd: "/work/pr", program: { key: "codex" } };
  assert.equal(findFixAgent(spaces, [pane], null, "/work/pr", tab.name, "codex"), "pane");
  assert.equal(findFixAgent(spaces, [pane], null, "/work/other", tab.name, "codex"), undefined);
  assert.equal(findFixAgent(spaces, [{ ...pane, terminal: null }], null, "/work/pr", tab.name, "codex"), undefined);
});

test("the PR panel launches only after checking HEAD, then focuses the same agent on repeat", async () => {
  const mod = new URL("../mods/ship-it-prs/", import.meta.url);
  const hosts = new Map([["herdr", new Set()], ["gpui-kit", new Set()], ["gpui-base", new Set()]]);
  for (const file of ["main.js", "data.js", "prs.js"]) {
    const source = readFileSync(new URL(file, mod), "utf8");
    for (const [, imports, host] of source.matchAll(/import\s*\{([^}]+)\}\s*from "(herdr|gpui-kit|gpui-base)"/g)) {
      for (const name of imports.split(",")) hosts.get(host).add(name.trim());
    }
  }
  const hooks = registerHooks({
    resolve(name, context, next) {
      if (!hosts.has(name)) return next(name, context);
      const code = [...hosts.get(name)].map((key) => key === "View" ? "export class View {}"
        : `export const ${key} = (...args) => globalThis.shipItFixTest.${key}(...args);`).join("\n");
      return { url: `data:text/javascript,${encodeURIComponent(code)}`, shortCircuit: true };
    },
  });
  let Panel;
  try { Panel = (await import(new URL("main.js", mod))).default; }
  finally { hooks.deregister(); }
  const panel = new Panel();
  panel.root = "/work/example";
  const folder = "/work/example-pr";
  const tab = `#42 Fix checks · Codex · ${head.slice(0, 12)}`;
  const calls = [], notices = [];
  let checkout = "cd".repeat(20), live = false, finishes;
  globalThis.shipItFixTest = {
    appHome: () => "/config", focused: () => ({ terminal: "source" }),
    spaces: () => [{ id: "space", folder, tabs: live ? [{ id: "tab", name: tab }] : [] }],
    panes: () => live ? [{ pane: "agent-pane", terminal: "agent-terminal", tab: "tab", cwd: folder, program: { key: "codex" } }] : [],
    notify: (notice) => notices.push(notice),
    run: (...args) => calls.push(args),
    exec: async (command, args, options) => {
      if (args.includes("worktree")) return { code: 0, stdout: `worktree ${folder}\nbranch refs/heads/${pr.headRefName}\n` };
      if (args.includes("graphql")) return {
        code: 0,
        stdout: JSON.stringify({ data: { repository: { pullRequest: pull({
          statusCheckRollup: { contexts: connection([{ name: "test-linux", status: "COMPLETED", conclusion: "FAILURE" }]) },
        }) } } }),
      };
      if (args.includes("rev-parse")) {
        assert.equal(options.cwd, folder);
        return { code: 0, stdout: `${checkout}\nrefs/heads/${pr.headRefName}\n` };
      }
      assert.equal(command, "herdr-app");
      assert.equal(args[0], "do");
      calls.push([args[1], JSON.parse(args[2])]);
      live = true;
      return { code: 0 };
    },
  };
  const cx = { notify() {}, spawn(fn) { finishes = fn(cx); } };
  const agent = { key: "codex", name: "Codex", run: ["run-agent", "codex"] };
  try {
    panel.startFix(pr, "checks", agent, cx);
    await finishes;
    assert.deepEqual(calls, []);
    assert.match(notices[0].body, /different branch or commit/);
    assert.deepEqual(notices[0].action.args, { terminal: "source" });
    checkout = head;
    panel.startFix(pr, "checks", agent, cx);
    await finishes;
    assert.equal(calls[0][0], "tab.new");
    assert.deepEqual(calls[0][1].argv, ["run-agent", "codex", "--no-daemon"]);
    assert.match(calls[0][1].task, /test-linux/);
    panel.startFix(pr, "checks", agent, cx);
    await finishes;
    assert.deepEqual(calls.slice(1), [["pane.focus", { pane: "agent-pane" }]]);
  } finally { delete globalThis.shipItFixTest; }
});
