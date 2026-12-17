import test from "node:test";
import assert from "node:assert/strict";
import { movePane } from "./move.js";

// In-memory world: space s1 has tabs A (2 terminals + a mod pane), B; s2 has tab C;
// s3 lives on another machine (tab R). Parked terminals are invisible until the core publishes new labels.
const SPACES = { s1: ["A", "B"], s2: ["C"], s3: ["R"] };
function world(opts = {}) {
  const w = {
    panes: [
      { pane: "p1", terminal: "t1", tab: "A" },
      { pane: "p2", terminal: "t2", tab: "A" },
      { pane: "pm", terminal: null, mod: "files", tab: "A" },
      { pane: "p3", terminal: "t3", tab: "B" },
    ],
    extra: {},
    calls: [],
    n: 10,
  };
  const spaceOf = (tab) => Object.keys(SPACES).find((s) => [...SPACES[s], ...(w.extra[s] ?? [])].includes(tab));
  w.io = {
    run(name, args) {
      w.calls.push([name, args]);
      if (name === "terminal.park" && !opts.parkStuck) w.panes = w.panes.filter((p) => p.terminal !== args.terminal);
      if (name === "terminal.keep") throw new Error("no running terminal");
      return opts.slowRun ? new Promise((r) => setTimeout(r, 5)) : undefined;
    },
    async hc(args) {
      w.calls.push(args);
      const [, terminal, spaceLabel, tabLabel] = args;
      const space = spaceLabel.slice("herdr.space=".length);
      const tab = tabLabel.slice("herdr.tab=".length);
      if (opts.labelFails && space === "s2") return { code: 1, stderr: "core refused label" };
      if (opts.recoverStuck || (opts.adoptionStuck && space === "s2")) return { code: 0 };
      if (!spaceOf(tab)) (w.extra[space] ??= []).push(tab);
      w.panes.push({ pane: `p${w.n++}`, terminal, tab });
      return { code: 0 };
    },
    panes: () => w.panes,
    spaces: () =>
      Object.entries(SPACES).map(([id, tabs]) => ({
        id,
        machine: id === "s3" ? "remote" : null,
        tabs: [...tabs, ...(w.extra[id] ?? [])].map((t) => ({ id: t, panes: w.panes.filter((p) => p.tab === t).length })),
      })),
    sleep: async () => {},
  };
  return w;
}

test("moves_terminal_to_destination_tab", async () => {
  const w = world();
  const r = await movePane({ terminal: "t1", tab: "B" }, w.io);
  assert.deepEqual(w.calls, [
    ["terminal.park", { terminal: "t1" }],
    ["label", "t1", "herdr.space=s1", "herdr.tab=B"],
    ["pane.focus", { terminal: "t1" }],
  ]);
  assert.equal(r.tab, "B");
  assert.equal(r.pane, w.panes.find((p) => p.terminal === "t1").pane);
});

test("rejects_mod_pane", async () => {
  const w = world();
  await assert.rejects(movePane({ terminal: null, tab: "B" }, w.io), /Not a terminal pane/);
  await assert.rejects(movePane({ terminal: "files", tab: "B" }, w.io), /Not a terminal pane/);
  assert.equal(w.calls.length, 0);
});

test("rejects_same_tab", async () => {
  const w = world();
  await assert.rejects(movePane({ terminal: "t1", tab: "A" }, w.io), /Pick another tab/);
  assert.equal(w.calls.length, 0);
});

test("moves_terminal_to_tab_in_other_space", async () => {
  const w = world();
  const r = await movePane({ terminal: "t1", tab: "C" }, w.io);
  assert.deepEqual(w.calls[1], ["label", "t1", "herdr.space=s2", "herdr.tab=C"]);
  assert.deepEqual([r.tab, r.space], ["C", "s2"]);
});

test("moves_terminal_to_new_tab_in_other_space", async () => {
  const w = world();
  const r = await movePane({ terminal: "t1", space: "s2" }, w.io);
  assert.deepEqual(w.calls[1], ["label", "t1", "herdr.space=s2", `herdr.tab=${r.tab}`]);
  assert.equal(r.space, "s2");
  assert.notEqual(r.tab, "C");
});

test("moves_terminal_to_new_tab_in_current_space", async () => {
  const w = world();
  const r = await movePane({ terminal: "t1", space: "s1" }, w.io);
  assert.deepEqual(w.calls[1], ["label", "t1", "herdr.space=s1", `herdr.tab=${r.tab}`]);
  assert.equal(r.space, "s1");
  assert.notEqual(r.tab, "A");
});

test("rejects_new_tab_for_lone_pane_in_its_own_space", async () => {
  const w = world();
  await assert.rejects(movePane({ terminal: "t3", space: "s1" }, w.io), /already alone in its tab/);
  assert.equal(w.calls.length, 0);
});

test("rejects_unknown_space_and_remote_machines", async () => {
  const w = world();
  await assert.rejects(movePane({ terminal: "t1", space: "nope" }, w.io), /Pick another space/);
  await assert.rejects(movePane({ terminal: "t1", space: "s3" }, w.io), /another machine/);
  await assert.rejects(movePane({ terminal: "t1", tab: "R" }, w.io), /another machine/);
  assert.equal(w.calls.length, 0);
});

test("rejects_second_move_while_one_runs", async () => {
  const w = world({ slowRun: true });
  const first = movePane({ terminal: "t1", tab: "B" }, w.io);
  await assert.rejects(movePane({ terminal: "t2", tab: "B" }, w.io), /A move is already running/);
  assert.equal((await first).tab, "B");
});

test("leaves_pane_when_park_times_out", async () => {
  const w = world({ parkStuck: true });
  await assert.rejects(movePane({ terminal: "t1", tab: "B" }, w.io), /Terminal did not leave its tab; nothing moved/);
  assert.deepEqual(w.calls.map((c) => c[0]), ["terminal.park"]);
});

test("restores_source_when_core_refuses_destination_labels", async () => {
  const w = world({ labelFails: true });
  await assert.rejects(movePane({ terminal: "t1", tab: "C" }, w.io), /core refused label.*restored/i);
  assert.deepEqual(w.calls.at(-1), ["label", "t1", "herdr.space=s1", "herdr.tab=A"]);
  assert.equal(w.panes.find((pane) => pane.terminal === "t1").tab, "A");
});

test("restores_source_when_destination_adoption_times_out", async () => {
  const w = world({ adoptionStuck: true });
  await assert.rejects(movePane({ terminal: "t1", tab: "C" }, w.io), /restored/i);
  assert.equal(w.panes.find((pane) => pane.terminal === "t1").tab, "A");
});

test("gives_a_recovery_command_when_both_adoptions_time_out", async () => {
  const w = world({ recoverStuck: true });
  await assert.rejects(movePane({ terminal: "t1", tab: "C" }, w.io), /hc label t1 herdr.space=s1 herdr.tab=A/);
});

test("clears_busy_flag_after_failure", async () => {
  const w = world({ parkStuck: true });
  await assert.rejects(movePane({ terminal: "t1", tab: "B" }, w.io), /nothing moved/);
  await assert.rejects(movePane({ terminal: "t1", tab: "B" }, w.io), /nothing moved/);
});
