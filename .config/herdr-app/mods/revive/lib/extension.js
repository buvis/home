// What pi's and omp's extensions share: running the engine's hook, one at a
// time, and noticing a SIGTERM or SIGHUP before the session ends. Extensions
// only (Node's child_process). The engine also reads their durable exit records;
// the dialog never imports this file.
//
// Each extension imports this file by its real path, so it is found next to
// the engine however the extension was linked. What differs per agent (its
// events, what an end means) stays in the extension.

import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync, writeFileSync, renameSync, rmSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";

// The engine is in the mod folder above this file.
const ENGINE = join(dirname(fileURLToPath(import.meta.url)), "..", "revive.mjs");
const SIGNALS = ["SIGTERM", "SIGHUP"];

/** The core hc reaches without HC_TERMINAL_SOCKET; shared with the engine. */
export const defaultSocket = (env = process.env, home = homedir()) =>
  env.REVIVE_HC_SOCKET || join(env.XDG_STATE_HOME || join(home, ".local", "state"), "herdr-core", "default", "default.sock");

// Beside the transcript, so the extension and a restarted shell find the same
// record even with a custom session directory. Core sockets and terminals are
// independent: exiting one copy must not suppress another terminal's session.
function exitFile(rec, terminal, socket) {
  if (rec?.agent !== "omp" || !rec.session || !terminal || !rec.transcript || !isAbsolute(rec.transcript)) return null;
  // The dialog may not inherit HC_TERMINAL_SOCKET; an omitted socket and an
  // explicit default socket still name the same core.
  const key = createHash("sha256").update(JSON.stringify([socket || defaultSocket(), terminal])).digest("hex");
  return `${rec.transcript}.revive-exit-${key}`;
}

/** An intentional omp exit whose label cleanup may not have finished. */
export function exitRecorded(rec, terminal, socket = process.env.HC_TERMINAL_SOCKET || "") {
  const file = exitFile(rec, terminal, socket);
  try { return !!file && readFileSync(file, "utf8") === `${rec.session}\n`; }
  catch { return false; }
}

function recordExit(rec, terminal, socket) {
  const file = exitFile(rec, terminal, socket);
  if (!file) return false;
  const temp = `${file}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temp, `${rec.session}\n`, { mode: 0o600, flag: "wx", flush: true });
    renameSync(temp, file);
    return true;
  } catch {
    try { rmSync(temp, { force: true }); } catch { /* best effort */ }
    return false;
  }
}

/** Runs `revive.mjs hook` with the payload on stdin; never fails, gives up after 10 seconds. */
function hook(args, payload) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn("node", [ENGINE, "hook", ...args], { stdio: ["pipe", "ignore", "ignore"] });
    } catch { resolve(); return; }
    const timer = setTimeout(() => child.kill(), 10_000);
    const done = () => { clearTimeout(timer); resolve(); };
    child.on("error", done);
    child.on("close", done);
    child.stdin.on("error", () => {});
    child.stdin.end(JSON.stringify(payload));
  });
}

/**
 * One extension's link to the engine.
 * - `agent` the program name the agent gives its process, sent as `argv[0]`
 *   (pi and omp rename their process, so ps no longer shows their flags)
 * - `args`  extra arguments to `revive.mjs hook`
 */
export function revive({ agent, args = [] }) {
  let queue = Promise.resolve();
  let signalled = false;
  let listening = false;
  const onSignal = () => { signalled = true; };
  const terminal = process.env.HC_TERMINAL_ID;
  const socket = process.env.HC_TERMINAL_SOCKET || "";
  const payloadOf = (ctx, fields) => {
    const transcript_path = ctx.sessionManager.getSessionFile();
    return transcript_path ? {
      ...fields,
      session_id: ctx.sessionManager.getSessionId(),
      transcript_path,
      cwd: ctx.cwd,
      argv: [agent, ...process.argv.slice(2)],
    } : null;
  };
  const recordOf = (p) => ({ agent, session: p.session_id, transcript: p.transcript_path });
  const enqueue = (payload) => (queue = queue.then(() => hook(args, payload)));

  return {
    /** Queues a hook with the session's fields; nothing for a session without a file (--no-session). */
    send(ctx, fields) {
      // Snapshot now: a queued start may finish after /new or /exit.
      const payload = payloadOf(ctx, fields);
      if (!payload) return queue;
      if (fields.hook_event_name === "SessionStart") {
        const file = exitFile(recordOf(payload), terminal, socket);
        try { if (file) rmSync(file, { force: true }); } catch { /* label hook still runs */ }
      }
      return enqueue(payload);
    },

    /**
     * omp allows only two seconds for shutdown handlers. Save /exit before
     * waiting on the hook queue or hc; even if the process exits or core stops
     * during cleanup, the next shell won't revive this session. The local
     * record replaces label cleanup: a late clear could erase a new session
     * started in this terminal meanwhile. If saving fails, await the old hook.
     */
    forget(ctx) {
      const payload = payloadOf(ctx, { hook_event_name: "SessionEnd", reason: "prompt_input_exit" });
      if (!payload) return queue;
      if (recordExit(recordOf(payload), terminal, socket)) return Promise.resolve();
      return enqueue(payload);
    },

    /** Starts noticing SIGTERM and SIGHUP; once, however often a session starts. */
    listen() {
      if (listening) return;
      for (const s of SIGNALS) process.on(s, onSignal);
      listening = true;
    },

    /**
     * At the session's end: lets the agent's own signal handler, registered
     * before ours, run first, stops listening and tells whether a signal came.
     */
    async ended() {
      await new Promise((r) => setImmediate(r));
      if (listening) { for (const s of SIGNALS) process.off(s, onSignal); listening = false; }
      return signalled;
    },

    /** The hooks sent so far, done. */
    get queue() { return queue; },
  };
}
