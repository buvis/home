// node --test mods/reaper/step-names.test.mjs: a session that starts in the sandbox of the agents
// cannot name its tab. It brings the name in a label, and the reaper mod sets it when the tab shows.
import assert from "node:assert/strict";
import { test } from "node:test";
import { STEP, finishedWork } from "../../lib/finished-sessions.mjs";
import { installHost } from "../../tests/harness.mjs";

const NEW = { id: "tb1", name: "2", named: false }, OWN = { id: "tb2", name: "my-try", named: true }, PLAIN = { id: "tb3", name: "3", named: false };
let tabs, ran;
globalThis.__herdr = {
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
