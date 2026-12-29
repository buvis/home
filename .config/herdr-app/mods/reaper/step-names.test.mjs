// node --test mods/reaper/step-names.test.mjs: a session that starts in the sandbox of the agents
// cannot name its tab. It brings the name in a label, and the reaper mod sets it when the tab shows.
import assert from "node:assert/strict";
import { test } from "node:test";
import { STEP, finishedWork } from "../../lib/finished-sessions.mjs";
import { installHost } from "../../tests/harness.mjs";

const NEW = { id: "tb1", name: "2", named: false }, OWN = { id: "tb2", name: "my-try", named: true }, PLAIN = { id: "tb3", name: "3", named: false };
let tabs, ran;
globalThis.__herdr = {
  checking: () => false,
  home: () => "/home/x",
  terminals: () => [{ address: "t1", labels: { [STEP]: "step-13" } }, { address: "t2", labels: { [STEP]: "step-7" } }, { address: "t3", labels: {} }, { address: "t4" }],
  panes: () => [{ tab: "tb1", terminal: "t1" }, { tab: "tb2", terminal: "t2" }, { tab: "tb3", terminal: "t3" }, { tab: "tb3", terminal: null }],
  spaces: () => [{ tabs }],
  run: (name, args) => ran.push([name, args]),
};
installHost();
const { default: Reaper } = await import("./main.js");
const cx = { timer: { every() {} }, spawn: (work) => work(cx) };
const open = () => { const view = new Reaper(); view.init({}, cx); return view; };

test("the tab of a plan step gets its name when it shows, and no other tab does", () => {
  tabs = [NEW, OWN, PLAIN]; ran = [];
  open().render(cx);
  assert.deepEqual(ran, [["tab.rename", { id: "tb1", name: "☰ step-13" }]], "a name of the person and a tab without a label stay");
  assert.equal(finishedWork(ran[0][1].name, { steps: [{ label: "13", done: true }], prds: {} }), "step 13", "Herdr knows the tab as a plan step");
});

test("a tab gets its name once, so a name that the person takes away does not come back", () => {
  tabs = [NEW]; ran = [];
  const view = open();
  view.render(cx);
  view.render(cx);
  assert.equal(ran.length, 1);
});

test("an independent plan handoff without a pane gets its own tab in its checkout only once", async () => {
  const calls = [], jobs = [];
  const labels = { [STEP]: "step-16", "revive.agent": "codex" };
  const handoff = { address: "t5", state: "live", labels, parent: "t1", cwd: "/work", die_with_parent: false, keep: false, created_ms: 123 };
  const all = [handoff,
    { ...handoff, address: "t6", die_with_parent: true },
    { ...handoff, address: "t7", labels: { "revive.agent": "codex" } },
    { ...handoff, address: "t8", labels: { ...labels, "herdr.tab": "owned" } },
    { ...handoff, address: "t9", labels: { ...labels, "buvis.handoff-tab": "1" } },
    { ...handoff, address: "remote/t5" },
    { ...handoff, address: "t10", cwd: "/ambiguous" },
    { ...handoff, address: "t11", parent: null },
    { ...handoff, address: "t12" },
    { ...handoff, address: "t13", labels: { ...labels, "buvis.loop": "autocodex" } },
    { ...handoff, address: "t14" }];
  const saved = globalThis.__herdr;
  globalThis.__herdr = { ...saved,
    terminals: () => all,
    panes: () => [{ tab: "parent", terminal: "t1", cwd: "/work" }, { tab: "existing", terminal: "t12", cwd: "/work" },
      { tab: "a", cwd: "/ambiguous" }, { tab: "b", cwd: "/ambiguous" }],
    spaces: () => [{ id: "local", tabs: [{ id: "parent" }, { id: "existing", named: true }] },
      { id: "other", tabs: [{ id: "a" }] }, { id: "third", tabs: [{ id: "b" }] }],
    hc: async (args) => {
      if (args[0] === "get") {
        const t = all.find(t => t.address === args[1]);
        // The launcher placed this one between render and the core's reply.
        const now = t.address === "t14" ? { ...t, labels: { ...labels, "herdr.space": "new" } } : t;
        return { code: 0, stdout: JSON.stringify(now) };
      }
      calls.push(args);
      return { code: 0 };
    },
  };
  try {
    const view = open(), frame = { spawn: work => jobs.push(work()) };
    view.render(frame);
    view.render(frame);
    await Promise.all(jobs);
    assert.deepEqual(calls, [["label", "t5", "herdr.space=local", "herdr.tab=tb-handoff-t5-123", "buvis.handoff-tab=1"]]);
  } finally { globalThis.__herdr = saved; }
});
