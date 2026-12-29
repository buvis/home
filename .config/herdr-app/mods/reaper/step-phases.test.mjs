import assert from "node:assert/strict";
import test from "node:test";
import { finishedWork } from "../../lib/finished-sessions.mjs";
import { stepNames } from "./step-names.js";

test("Autopilot phases distinguish tabs that track the same plan step", () => {
  const phases = ["rescue", " review   4 ", "   ", undefined, "finalize"];
  const terminals = phases.map((phase, index) => ({
    address: `agent-${index}`,
    labels: { "buvis.step": "step-11", "buvis.phase": phase },
  }));
  const tabs = terminals.map((_, index) => ({ id: `tab-${index}`, named: index === 4 }));
  const panes = () => tabs.map((tab, index) => ({ tab: tab.id, terminal: terminals[index].address }));

  const names = stepNames(terminals, panes, () => [{ tabs }]);
  assert.deepEqual(names, [
    { id: "tab-0", name: "☰ step-11 · rescue" },
    { id: "tab-1", name: "☰ step-11 · review 4" },
    { id: "tab-2", name: "☰ step-11" },
    { id: "tab-3", name: "☰ step-11" },
  ]);
  assert.ok(terminals.every(({ labels }) => labels["buvis.step"] === "step-11"));
  const completed = { steps: [{ label: "11", done: true }], prds: {} };
  assert.equal(finishedWork(names[1].name, completed), "step 11");
});
