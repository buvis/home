import assert from "node:assert/strict";
import test from "node:test";
import { STALE, stale, middle, lastMessage, topHead, byState, fade, isOld, outByAge, OLD } from "../mods/my-space-folders/comfort.js";

test("old means over four hours in any state, and the clock filter hides or keeps them", () => {
  const now = OLD + 1000, old = { status: "blocked", at: 999 }, young = { status: "idle", at: 1000 };
  assert.equal(isOld(old, now), true);
  assert.equal(isOld(young, now), false);
  assert.equal(isOld({ status: "working", since: now, at: 1 }, now), false);
  assert.equal(isOld({ status: "done", at: 0 }, now), false);
  assert.deepEqual(["", "hide", "only"].map((m) => [outByAge(old, m, now), outByAge(young, m, now)]), [[false, false], [true, false], [false, true]]);
});

test("a finished agent's mark fades in steps as it stays unread", () => {
  const now = 100 * 60 * 60 * 1000, ago = (minutes) => ({ status: "done", at: now - minutes * 60 * 1000 });
  assert.deepEqual([5, 30, 120, 300, 900].map((m) => fade(ago(m), now)), [1, 0.8, 0.6, 0.45, 0.3]);
  assert.equal(fade({ status: "idle", at: now }, now), 0.4);
  assert.equal(fade({ status: "blocked", at: 1 }, now), 1);
});

test("the agent list groups by state, youngest first, unknown age last", () => {
  const list = [
    { address: "unknown", status: "idle", at: 0 },
    { address: "quiet", status: "idle", at: 900 },
    { address: "old", status: "done", at: 100 },
    { address: "new", status: "done", at: 800 },
    { address: "asks", status: "blocked", at: 50 },
  ];
  assert.deepEqual(byState(list).map((g) => [g.state, g.agents.map((a) => a.address)]),
    [["blocked", ["asks"]], ["done", ["new", "old"]], ["idle", ["quiet", "unknown"]]]);
});

test("a finished agent goes quiet only after two hours", () => {
  assert.equal(stale({ status: "done", at: 1000 }, 1000 + STALE), false);
  assert.equal(stale({ status: "done", at: 1000 }, 1001 + STALE), true);
  assert.equal(stale({ status: "blocked", at: 1000 }, 1001 + STALE), false);
});

test("a long name keeps its start and its end", () => {
  assert.equal(middle("short", 10), "short");
  assert.equal(middle("move-automations-out-of-agents-list", 15), "move-aut…s-list");
});

test("the last message is what the agent said, not a tool call", () => {
  const screen = "⏺ Done. Two files\n  changed.\n\n⏺ Bash(ls -la)\n  ⎿ out\n\n❯ ";
  assert.equal(lastMessage(screen), "Done. Two files changed.");
});

test("the sticky header is the folder whose rows are at the top", () => {
  const items = [{ h: 31, head: "A" }, { h: 26 }, { h: 31, head: "B" }, { h: 26 }];
  assert.equal(topHead(items, 0), null);
  assert.equal(topHead(items, 40), "A");
  assert.equal(topHead(items, 70), "B");
  // Rows in no folder end the folder above them.
  assert.equal(topHead([...items, { h: 26, head: null }, { h: 26 }], 130), null);
});
