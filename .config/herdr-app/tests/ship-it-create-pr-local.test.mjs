import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { test } from "node:test";

const folder = "/work/backup", branch = "bugfix/327";
const strip = new URL("../mods/ship-it/data.js", import.meta.url);
const source = readFileSync(strip, "utf8");
const names = source.match(/import \{ ([^}]+) \} from "herdr"/)[1].split(", ");
const host = {};
const exports = names.map(name => `export const ${name} = (...args) => globalThis.prHost.${name}(...args);`).join("\n");
globalThis.prHost = host;
registerHooks({ resolve(name, ctx, next) {
  return name === "herdr" ? { url: "data:text/javascript," + encodeURIComponent(exports), shortCircuit: true } : next(name, ctx);
} });
const bar = await import(strip);
const panel = await import("../mods/ship-it-review/data.js");

function setup() {
  const values = new Map(), live = [], launches = [], notices = [];
  const space = { id: "s1", active: true, machine: null, folder };
  Object.assign(host, {
    shared: key => values.get(key), setShared: (key, value) => values.set(key, value),
    focused: () => ({ space: space.id }), spaces: () => [space], panes: () => live,
    appHome: () => "/herdr", agents: () => [], knownAgents: async () => [{ installed: true, run: ["agent"] }],
    notify: notice => notices.push(notice),
    run: (...args) => launches.push(args),
    exec: async (cmd, args) => {
      if (cmd === "git") return { code: 0, stdout: "git@github.com:buvis/gems.git" };
      if (args[0] === "pr") return { code: 1, stderr: "no pull requests found for branch" };
      assert.equal(cmd, "herdr-app");
      const terminal = "t" + (launches.length + 1);
      launches.push(JSON.parse(args[2]));
      live.push({ terminal, tab: "tab-" + terminal, cwd: folder });
      return { code: 0, stdout: JSON.stringify({ terminal }) };
    },
  });
  return { live, launches, notices };
}

test("closing the PR tab lets either button retry, even after reopening the same worktree", async () => {
  const { live, launches } = setup();
  await Promise.all([bar.createPr(folder, null, branch), panel.createPr(folder, null, branch)]);
  assert.equal(launches.length, 1, "one dispatch across the strip and review panel");
  assert.equal(panel.creatingPr(folder, null, branch), true);
  assert.equal(panel.creatingPr(folder, "other-machine", branch), false);
  assert.equal(panel.creatingPr(folder, null, "other-branch"), false);
  live.splice(0, 1, { terminal: "replacement-shell", cwd: folder });
  assert.equal(bar.creatingPr(folder, null, branch), false);
  await panel.createPr(folder, null, branch);
  assert.equal(launches.length, 2);
});

test("a reused agent owns the spinner until its terminal closes", async () => {
  const { live, launches } = setup();
  live.push({ pane: "p1", terminal: "existing", cwd: folder });
  host.agents = () => [{ status: "idle", pane: "p1", address: "existing" }];
  host.hc = async () => ({ code: 0 });
  await bar.createPr(folder, null, branch);
  assert.equal(launches.length, 0);
  assert.equal(panel.creatingPr(folder, null, branch), true);
  live.length = 0;
  assert.equal(panel.creatingPr(folder, null, branch), false);
});

test("a PR published before refresh prevents a second handoff", async () => {
  const { launches } = setup();
  const exec = host.exec;
  host.exec = (cmd, args) => args[0] === "pr"
    ? { code: 0, stdout: JSON.stringify({ state: "OPEN", number: 332 }) } : exec(cmd, args);
  await bar.createPr(folder, null, branch);
  assert.equal(launches.length, 0);
  assert.equal(panel.creatingPr(folder, null, branch), false);
});

test("failed launches release both buttons and report the error", async () => {
  const { notices } = setup();
  const exec = host.exec;
  host.exec = (cmd, args) => cmd === "herdr-app" ? { code: 1, stderr: "Space was closed" } : exec(cmd, args);
  await panel.createPr(folder, null, branch);
  assert.equal(bar.creatingPr(folder, null, branch), false);
  assert.match(notices.at(-1).body, /Space was closed/);
});

test("closing the source during lookup cancels its handoff and releases the replacement tab", async () => {
  const { launches } = setup();
  const space = host.spaces()[0];
  let tab = "original", finishLookup;
  host.spaces = () => [{ ...space, tabs: [{ id: tab }] }];
  host.focused = () => ({ space: space.id, tab });
  const exec = host.exec;
  host.exec = () => new Promise(resolve => { finishLookup = resolve; });
  const old = bar.createPr(folder, null, branch);
  assert.equal(panel.creatingPr(folder, null, branch), true);
  tab = "replacement";
  assert.equal(panel.creatingPr(folder, null, branch), false);
  host.exec = exec;
  await panel.createPr(folder, null, branch);
  finishLookup({ code: 0, stdout: "git@github.com:buvis/gems.git" });
  await old;
  assert.equal(launches.length, 1);
  assert.equal(bar.creatingPr(folder, null, branch), true);
});
