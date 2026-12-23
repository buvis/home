import { test } from "node:test";
import assert from "node:assert/strict";
import { previous, recent, tailOf, visit } from "./mru.js";

test("a preview shows what an agent said, not its input box and footer", () => {
  const rule = "─".repeat(40);
  const screen = ["one", "two", "", "∷ hook failed", rule, "❯ typed", rule, "  auto mode on"].join("\n");
  assert.deepEqual(tailOf(screen, 5), ["one", "two"]);
  assert.deepEqual(tailOf("$ ls\na\nb\n", 2), ["a", "b"]);
});

test("a visited space moves to the front and closed spaces drop out", () => {
  assert.deepEqual(visit(["a", "b", "gone"], "b", ["a", "b"]), ["b", "a"]);
});

test("back goes to the space shown before, so twice returns here", () => {
  let mru = visit(visit([], "a", ["a", "b"]), "b", ["a", "b"]);
  const to = previous(mru, ["a", "b"], "b");
  assert.equal(to, "a");
  mru = visit(mru, to, ["a", "b"]);
  assert.equal(previous(mru, ["a", "b"], "a"), "b");
});

test("back skips a closed space and does nothing with no history", () => {
  assert.equal(previous(["c", "gone", "a"], ["a", "c"], "c"), "a");
  assert.equal(previous(["a"], ["a", "b"], "a"), null);
});

test("the cards list visited spaces first and stop at ten", () => {
  const live = Array.from({ length: 12 }, (_, i) => `s${i}`);
  const list = recent(["s11", "s3"], live);
  assert.deepEqual(list.slice(0, 3), ["s11", "s3", "s0"]);
  assert.equal(list.length, 10);
});
