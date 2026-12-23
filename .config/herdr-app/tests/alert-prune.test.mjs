import test from "node:test";
import assert from "node:assert/strict";
import { prune } from "../mods/my-status/prune.js";

const agent = (terminal) => ({ level: "error", action: { name: "agent.focus", args: { terminal } } });
const ready = new Set([null]);
const sweeps = (list, live, machines = ready) => {
  const first = prune(list, new Set(live), machines, new Set());
  assert.equal(first.kept.length, list.length, "one sweep removes nothing");
  return prune(first.kept, new Set(live), machines, first.gone).kept;
};

test("removes_agent_alerts_of_closed_sessions_only", () => {
  const list = [agent("t1"), agent("t2"), { level: "warning", action: null, target: { terminal: "t1" } }];
  assert.deepEqual(sweeps(list, ["t2"]), [list[1], list[2]]);
});

test("keeps_alerts_of_a_machine_that_is_not_ready", () => {
  const list = [agent("hall/t7")];
  assert.deepEqual(sweeps(list, []), list);
  assert.deepEqual(sweeps(list, [], new Set([null, "hall"])), []);
});

test("keeps_an_alert_when_the_session_shows_again_between_sweeps", () => {
  const list = [agent("t1")];
  const { gone } = prune(list, new Set(), ready, new Set());
  assert.deepEqual(prune(list, new Set(["t1"]), ready, gone).kept, list);
});
