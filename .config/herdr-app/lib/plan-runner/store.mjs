// The files of one run, in ~/.local/state/herdr-plan-runner/<checkout>/: state.json (what the panel
// shows, and what a new runner needs to go on), control.json (what the person clicked), log.jsonl.
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

// The panel builds the same name (mods/tab-notes/runner.js): bin/plan-run.test.mjs compares them.
export const slugOf = (root) => root.replace(/[^A-Za-z0-9]+/g, "-");
export const base = () => join(process.env.XDG_STATE_HOME || join(homedir(), ".local/state"), "herdr-plan-runner");
const STALE = 10 * 60000;

export function openStore(root, dir = join(base(), slugOf(root))) {
  const file = (name) => join(dir, name);
  const read = (name) => {
    try { return JSON.parse(readFileSync(file(name), "utf8")); }
    catch (e) { if (e.code === "ENOENT") return null; throw new Error(`${file(name)}: ${e.message}`); }
  };
  const write = (name, value) => {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const temp = file(`${name}.${process.pid}`);
    writeFileSync(temp, `${JSON.stringify(value, null, 1)}\n`, { mode: 0o600 });
    renameSync(temp, file(name));
  };
  return {
    dir,
    read: () => read("state.json"),
    save: (state) => write("state.json", state),
    order: (action) => write("control.json", { action, at: Date.now() }),
    ordered: () => existsSync(file("control.json")),
    // The order of the person, once.
    take() {
      if (!existsSync(file("control.json"))) return null;
      try { return read("control.json")?.action ?? null; } finally { rmSync(file("control.json"), { force: true }); }
    },
    log: (entry) => {
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      appendFileSync(file("log.jsonl"), `${JSON.stringify(entry)}\n`, { mode: 0o600 });
    },
  };
}

// A runner works for this state: its process is there, and it wrote lately (the number of a process
// can come back for another program).
export function live(state, now = Date.now(), kill = process.kill) {
  if (!state?.pid || !["running", "waiting", "person", "paused"].includes(state.status) || now - state.beat > STALE) return false;
  try { kill(state.pid, 0); return true; } catch (e) { return e.code === "EPERM"; }
}
