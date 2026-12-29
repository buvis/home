// The list skeleton of the PRs and the Issues panel (ListPanel of lib/buvis-lib.js), through both.
// Run: node --test tests/list-panel.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { installHost, expand, walk, makeCx, settle, TASK_ERRORS } from "./harness.mjs";

let host = {};
globalThis.__herdr = new Proxy({}, { get: (_t, name) => (...args) => host[name]?.(...args) });
installHost();

const PANELS = [
  { id: "ship-it-prs", prefix: "pr", more: "prs-more", filter: "prs-filter-mine", page: 10, rows: "prs",
    item: (n) => ({ number: n, title: `Change ${n}`, url: "u", headRefName: `f/${n}`, baseRefName: "master", labels: [], statusCheckRollup: [] }) },
  { id: "ship-it-issues", prefix: "issue", more: "issues-more", filter: "issues-filter-mine", page: 15, rows: "issues",
    item: (n) => ({ number: n, title: `Issue ${n}`, url: "u", labels: [], assignees: [], body: "" }) },
];
for (const panel of PANELS) panel.View = (await import(`../mods/${panel.id}/main.js`)).default;

// A panel on the folder `at.cwd`. `lists` holds each list the forge was asked for, still open.
function start(t, panel) {
  const lists = [], at = { cwd: "/repo", shown: true };
  host = {
    shared: () => undefined, setShared() {}, theme: () => ({}), window: () => null, machines: () => [], spaces: () => [], panes: () => [],
    checking: () => true, appHome: () => "/app", home: () => "/home/u",
    layout: () => ({ id: "root", children: [{ id: "panel", hidden: !at.shown, children: [{ id: "panel-body", active: panel.id }] }] }),
    focused: () => ({ terminal: "t1", cwd: at.cwd }),
    exec: async (command, args, { cwd } = {}) => {
      if (command.endsWith("/bin/ghx")) {
        if (args[0] !== "pr" && args[0] !== "issue") return { code: 0, stderr: "", stdout: "3" };
        return new Promise((done, fail) => lists.push({ cwd, limit: Number(args[args.indexOf("--limit") + 1]), fail,
          answer: (count) => done({ code: 0, stderr: "", stdout: JSON.stringify(Array.from({ length: count }, (_, i) => panel.item(i + 1))) }) }));
      }
      const stdout = args.includes("--show-toplevel") ? `${cwd}\n` : args.includes("get-url") ? "git@github.com:o/r.git\n" : "";
      return { code: 0, stderr: "", stdout };
    },
  };
  t.after(() => { host = {}; });
  TASK_ERRORS.length = 0;
  const view = new panel.View();
  view.init({}, makeCx());
  const find = (id) => walk(expand(view.render(makeCx()))).find((n) => n.calls.some(([m, a]) => m === "id" && a[0] === id));
  const click = async (id) => { find(id).on.on_click({}, makeCx()); await settle(); };
  // The first load, answered with `count` rows.
  const load = async (count) => {
    view.refresh(makeCx(), true);
    await settle();
    lists.at(-1).answer(count);
    await settle();
  };
  return { view, find, click, load, lists, at };
}

for (const panel of PANELS) {
  const rows = (view) => view[panel.rows].map((r) => r.number);

  test(`${panel.id}: refresh_loads_rows_and_ends_loading`, async (t) => {
    const { view, find, load, lists } = start(t, panel);
    view.refresh(makeCx(), true);
    await settle();
    assert.ok(view.loading, "while the forge has not answered");
    await load(2);
    assert.deepEqual([rows(view), view.loading, view.error, view.more], [[1, 2], 0, null, false]);
    assert.deepEqual([lists.at(-1).cwd, lists.at(-1).limit], ["/repo", panel.page]);
    assert.ok(find(`${panel.prefix}-1`) && find(`${panel.prefix}-2`), "a row each");
    assert.equal(find(panel.more), undefined, "all rows are here");
    assert.deepEqual(TASK_ERRORS, []);
  });

  test(`${panel.id}: filter_pick_resets_the_page_and_reloads`, async (t) => {
    const { view, click, load, lists } = start(t, panel);
    await load(panel.page);
    view.limit = panel.page * 2;
    await click(panel.filter);
    assert.deepEqual([view.filter, view.limit, rows(view)], ["mine", panel.page, []], "another list: the old rows go");
    lists.at(-1).answer(1);
    await settle();
    assert.deepEqual(rows(view), [1]);
    const before = lists.length;
    await click(panel.filter);
    assert.equal(lists.length, before, "the chosen filter asks nothing");
    assert.deepEqual(TASK_ERRORS, []);
  });

  test(`${panel.id}: load_more_raises_the_limit_by_one_page`, async (t) => {
    const { view, click, load, lists } = start(t, panel);
    await load(panel.page);
    assert.equal(view.more, true);
    await click(panel.more);
    assert.deepEqual([view.limit, lists.at(-1).limit], [panel.page * 2, panel.page * 2]);
    lists.at(-1).answer(panel.page + 1);
    await settle();
    assert.deepEqual([rows(view).length, view.more], [panel.page + 1, false]);
    assert.deepEqual(TASK_ERRORS, []);
  });

  test(`${panel.id}: row_click_opens_and_closes_the_details`, async (t) => {
    const { view, find, click, load } = start(t, panel);
    await load(2);
    const open = () => Boolean(find(`${panel.prefix}-copy-2`));
    await click(`${panel.prefix}-2`);
    assert.deepEqual([view.expanded, open()], [2, true]);
    await click(`${panel.prefix}-2`);
    assert.deepEqual([view.expanded, open()], [null, false]);
  });

  test(`${panel.id}: hidden_panel_only_marks_stale`, async (t) => {
    const { view, find, lists, at } = start(t, panel);
    at.shown = false;
    view.refresh(makeCx(), true);
    await settle();
    assert.deepEqual([view.stale, lists.length, Boolean(view.loading)], [true, 0, false]);
    at.shown = true;
    find("none"); // a render catches up
    await settle();
    assert.deepEqual([view.stale, lists.length], [false, 1]);
  });

  test(`${panel.id}: late_failure_of_the_old_filter_is_dropped`, async (t) => {
    const { view, click, load, lists } = start(t, panel);
    await load(1);
    view.refresh(makeCx(), true);
    await settle();
    const old = lists.at(-1);
    await click(panel.filter);
    old.fail(new Error("timed out"));
    await settle();
    assert.equal(view.error, null);
    assert.deepEqual(TASK_ERRORS, []);
  });

  test(`${panel.id}: old_answer_is_dropped`, async (t) => {
    const { view, load, lists, at } = start(t, panel);
    await load(1);
    view.refresh(makeCx(), true);
    await settle();
    const old = lists.at(-1);
    at.cwd = "/other";
    view.refresh(makeCx(), true);
    await settle();
    lists.at(-1).answer(2);
    await settle();
    old.answer(5);
    await settle();
    assert.deepEqual(rows(view), [1, 2], "the answer for the folder left behind changes nothing");

    at.cwd = "/third";
    view.refresh(makeCx(), true);
    await settle();
    const left = lists.at(-1);
    at.cwd = "/fourth";
    left.answer(4);
    await settle();
    assert.deepEqual([rows(view), view.stale], [[], true], "no other load ran: it asks again when it shows");
    assert.deepEqual(TASK_ERRORS, []);
  });
}

test("ship-it-prs: filter_pick_in_another_folder_drops_the_old_count", async (t) => {
  const { view, click, load, at } = start(t, PANELS[0]);
  await load(1);
  assert.equal(view.total, 3);
  at.cwd = "/other";
  view.pick("mine", makeCx()); // as a key does, before a render saw the other folder
  assert.equal(view.total, null);
});

test("ship-it-prs: filter_pick_keeps_the_count_of_the_same_folder", async (t) => {
  const { view, click, load } = start(t, PANELS[0]);
  await load(1);
  await click(PANELS[0].filter);
  assert.equal(view.total, 3);
});
