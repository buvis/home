import test from "node:test";
import assert from "node:assert/strict";
import { prune } from "../mods/my-status/prune.js";

const alert = (level) => (terminal) => ({ level, action: { name: "agent.focus", args: { terminal } } });
const needs = alert("error");
const finished = alert("info");
const ready = new Set([null]);
const sweeps = (list, status, machines = ready) => {
  const live = new Map(Object.entries(status));
  const first = prune(list, live, machines, new Set());
  assert.equal(first.kept.length, list.length, "one sweep removes nothing");
  return prune(first.kept, live, machines, first.gone).kept;
};

test("removes_agent_alerts_of_closed_sessions_only", () => {
  const list = [needs("t1"), finished("t1"), needs("t2"), { level: "warning", action: null, target: { terminal: "t1" } }];
  assert.deepEqual(sweeps(list, { t2: "blocked" }), [list[2], list[3]]);
});

test("removes_needs_you_once_the_agent_is_no_longer_blocked", () => {
  const list = [needs("t1"), finished("t1"), needs("t2")];
  assert.deepEqual(sweeps(list, { t1: "working", t2: "blocked" }), [list[1], list[2]]);
});

test("keeps_only_the_newest_needs_you_of_a_blocked_agent", () => {
  const list = [needs("t1"), needs("t1"), finished("t1")];
  const { kept } = prune(list, new Map([["t1", "blocked"]]), ready, new Set());
  assert.deepEqual(kept, [list[0], list[2]]);
});

test("keeps_alerts_of_a_machine_that_is_not_ready", () => {
  const list = [needs("hall/t7")];
  assert.deepEqual(sweeps(list, {}), list);
  assert.deepEqual(sweeps(list, {}, new Set([null, "hall"])), []);
});

test("keeps_an_alert_when_the_agent_blocks_again_between_sweeps", () => {
  const list = [needs("t1")];
  const { gone } = prune(list, new Map([["t1", "working"]]), ready, new Set());
  assert.deepEqual(prune(list, new Map([["t1", "blocked"]]), ready, gone).kept, list);
});
