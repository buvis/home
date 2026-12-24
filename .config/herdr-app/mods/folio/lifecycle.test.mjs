import assert from "node:assert/strict";
import { test } from "node:test";
import { installHost } from "../../tests/harness.mjs";

test("apply only the latest read and discard diagrams and watches when their preview is gone", async t => {
  const reads = [], tasks = [], diagrams = [], jumps = [];
  let cancelled = 0, released = 0;
  const scroll = { release() { released++; }, scroll_to_item(index) { jumps.push(index); } };
  globalThis.__herdr = {
    props: () => ({ path: "/docs/notes.md" }), checking: () => false, appHome: () => "/unused", notify: () => {},
    // The real diagram cache reads its .svg first: that read stands for the pending diagram.
    readTextFile: path => new Promise(resolve => (path.endsWith(".svg") ? diagrams.push({ source: path, resolve }) : reads.push(resolve))),
    watchFolder: dir => {
      assert.equal(dir, "/docs");
      const result = Promise.withResolvers();
      return Object.assign(result.promise, { cancel() { cancelled++; result.resolve([]); } });
    },
  };
  const hooks = installHost({ kit: { EditorState: { new: () => ({ release() {} }) }, ScrollHandle: { new: () => scroll } } });
  t.after(() => { hooks.deregister(); delete globalThis.__herdr; });
  const { default: Folio } = await import("./main.js");
  const preview = new Folio();
  const cx = { spawn(fn) { tasks.push(fn(cx)); }, notify() {} };
  preview.init(undefined, cx);
  preview.load(cx);
  reads[1]("# New\n\n```mermaid\nflowchart LR\nA-->B\n```");
  await tasks[2];
  reads[0]("# Old");
  await tasks[0];
  assert.deepEqual([...preview.headings.keys()], ["new"]);
  assert.equal(diagrams.length, 1);

  preview.follow("#new", cx);
  assert.deepEqual(jumps, [0]);
  assert.deepEqual(preview.position, { line: 1, column: 1 });
  preview.load(cx);
  reads[2]("Moved heading.\n\n# New");
  await tasks[4];
  assert.deepEqual(preview.position, { line: 3, column: 1 });
  diagrams[0].resolve('<svg width="8" height="8"></svg>');
  await tasks[3];
  assert.equal(preview.diagramResults.size, 0);

  preview.load(cx);
  preview.close();
  reads[3]("# After close");
  await Promise.all(tasks);
  assert.deepEqual([...preview.headings.keys()], ["new"]);
  assert.equal(cancelled, 1);
  assert.equal(released, 1);
});
