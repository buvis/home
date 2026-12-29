// herdr-revive: OpenCode TUI plugin. OpenCode has no session hooks file, so
// this runs in the local TUI process and records the selected session with
// Revive's engine the way an agent's SessionStart and SessionEnd hooks do.
// `revive.mjs install` links it into ~/.config/opencode/revive-opencode/tui.js
// and adds that folder to `plugins` in ~/.config/opencode/cli.json.
//
// It differs from a server plugin: OpenCode's shared background service
// (`opencode serve --service`) is started from the first terminal and inherits
// that terminal's environment, so it can't tell which terminal owns a session.
// The TUI plugin runs in each terminal's own process, with its HC_TERMINAL_ID.
// Only the full TUI loads it (`opencode mini` and `opencode run` don't).
//
// A selected child session resolves to its root; Revive records the root, not
// a subagent. Leaving the session route (or a clean shutdown) sends SessionEnd
// with reason `prompt_input_exit`, which forgets the record. SIGTERM and SIGHUP
// (a reboot, a core restart or a kill) skip that end so the session stays.

import { spawn, spawnSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const AGENT = "opencode";
const SIGNALS = ["SIGTERM", "SIGHUP"];
const ROUTE_POLL_INTERVAL_MS = 100;
// The engine is in the mod folder above this file; OpenCode loads this file
// through a symlink (or, on Windows, a file that re-exports it).
const ENGINE = join(dirname(realpathSync(fileURLToPath(import.meta.url))), "..", "revive.mjs");

/** Runs `revive.mjs hook` with the payload on stdin; never fails, gives up after 10 seconds. */
function hook(payload) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn("node", [ENGINE, "hook", "--agent", AGENT], { stdio: ["pipe", "ignore", "ignore"] });
    } catch { resolve(); return; }
    const timer = setTimeout(() => child.kill(), 10_000);
    const done = () => { clearTimeout(timer); resolve(); };
    child.on("error", done);
    child.on("close", done);
    child.stdin.on("error", () => {});
    child.stdin.end(JSON.stringify(payload));
  });
}

/** The same hook, finished before a clean TUI shutdown can exit the parent process. */
function hookSync(payload) {
  try {
    spawnSync("node", [ENGINE, "hook", "--agent", AGENT], {
      input: JSON.stringify(payload),
      stdio: ["pipe", "ignore", "ignore"],
      timeout: 10_000,
      windowsHide: true,
    });
  } catch { /* hooks never fail an agent */ }
}

function commandLine() {
  // OpenCode's binary may put itself first, or run under an interpreter like
  // node or bun. Keep the user's arguments from the opencode word onward.
  const at = process.argv.findIndex((word) => /(^|[\\/])opencode(?:\.exe)?$/i.test(String(word)));
  return [AGENT, ...(at >= 0 ? process.argv.slice(at + 1) : process.argv.slice(2))];
}

function setup(api) {
  if (!process.env.HC_TERMINAL_ID) return;

  let disposed = false;
  let signalled = false;
  let listening = true;
  let active = null;
  let queue = Promise.resolve();
  let pending = 0;
  const sessions = new Map();
  const deleted = new Set();
  const onSignal = (signal) => {
    signalled = true;
    // Installing a listener suppresses default termination. Restore it when
    // OpenCode has no shutdown handler of its own.
    if (process.listenerCount(signal) === 1) {
      process.off(signal, onSignal);
      process.kill(process.pid, signal);
    }
  };
  // Before OpenCode's own handlers: if one of them disposes the plugin, the
  // signal is already noted and the session is kept.
  for (const signal of SIGNALS) process.prependListener(signal, onSignal);

  const enqueue = (payload) => {
    pending++;
    queue = queue.then(() => hook(payload)).finally(() => { pending--; });
    return queue;
  };

  function rootOf(id) {
    const seen = new Set();
    while (typeof id === "string" && !seen.has(id)) {
      if (deleted.has(id)) return null;
      seen.add(id);
      const session = api.data?.session?.get?.(id) ?? sessions.get(id);
      if (!session) return null;
      if (session.parentID) { id = session.parentID; continue; }
      return { id, session };
    }
    return null;
  }

  function startOrKeep(root, session) {
    const directory = typeof session?.directory === "string" && session.directory;
    if (active?.id === root && (!directory || active.cwd === directory)) return;
    const cwd = directory || process.cwd();
    active = { id: root, cwd };
    enqueue({
      hook_event_name: "SessionStart",
      source: "startup",
      session_id: root,
      cwd,
      argv: commandLine(),
    });
  }

  function leave() {
    if (!active) return;
    const ended = active;
    active = null;
    if (!signalled) {
      enqueue({
        hook_event_name: "SessionEnd",
        reason: "prompt_input_exit",
        session_id: ended.id,
        cwd: ended.cwd,
      });
    }
  }

  function sync() {
    if (disposed) return;
    const route = api.ui?.router?.current?.();
    if (!route || route.type !== "session" || typeof route.sessionID !== "string" || !route.sessionID) {
      leave();
      return;
    }
    const resolved = rootOf(route.sessionID);
    if (resolved) startOrKeep(resolved.id, resolved.session);
  }

  function receive(envelope) {
    if (disposed) return;
    const event = envelope?.details ?? envelope;
    const data = event?.data;
    if (!event || !data) return;
    const id = data.sessionID ?? data.info?.id;
    if (event.type === "session.created" && typeof data.sessionID === "string") {
      sessions.set(data.sessionID, { id: data.sessionID, parentID: data.parentID, directory: data.directory });
    } else if (event.type === "session.updated" && data.info && typeof data.info.id === "string") {
      sessions.set(data.info.id, data.info);
    } else if (event.type === "session.deleted" && typeof id === "string") {
      sessions.delete(id);
      deleted.add(id);
      if (active?.id === id) leave();
    }
    sync();
  }

  const unsubscribe = api.data?.listen?.(receive);
  sync();
  const poll = setInterval(sync, ROUTE_POLL_INTERVAL_MS);
  poll.unref?.();

  return () => {
    if (disposed) return queue;
    disposed = true;
    clearInterval(poll);
    try { unsubscribe?.(); } catch { /* already gone */ }
    if (listening) {
      for (const signal of SIGNALS) process.off(signal, onSignal);
      listening = false;
    }
    if (!signalled && active) {
      const ended = active;
      active = null;
      const payload = {
        hook_event_name: "SessionEnd",
        reason: "prompt_input_exit",
        session_id: ended.id,
        cwd: ended.cwd,
      };
      // A clean exit can be cut short right after cleanup returns. Finish the
      // hook while the TUI process is still the hook's parent, so the engine
      // recognizes its terminal. If a start hook is still pending, queue it
      // behind that one instead so a late start can't overwrite the clear.
      if (!pending) hookSync(payload);
      else return enqueue(payload);
    }
    return queue;
  };
}

export default {
  id: "herdr.opencode.revive",
  setup,
};
