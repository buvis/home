// Herdr Core 0.1.23 exposes the foreground via hc, but keeps OSC 7577 resume
// records in private state. Treat that format as optional, read-only evidence.
import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join } from "node:path";
import { agentKey, canonicalSession, isOneShot, PREFIX } from "./core.js";
import { defaultSocket } from "./extension.js";
import { codexConversation } from "./sessions.js";
import { snapshotId, terminalAddress } from "./snapshots.js";

// Core creates the directory with 0700 and writes the file with 0600.
// Reject any group or other permissions, even on a future Core version.
const privateToUser = stat => stat.uid === process.getuid() && !(stat.mode & 0o077);

function coreRecords() {
  const rows = new Map();
  const socket = defaultSocket();
  const { HC_TERMINAL_SOCKET, HC_SOCKET, HC_SESSION } = process.env;
  if (!isAbsolute(socket) || (HC_SESSION && HC_SESSION !== "default") ||
      [HC_TERMINAL_SOCKET, HC_SOCKET].some(s => s && s !== socket)) return { why: "socket or session mismatch" };
  try {
    const dir = dirname(socket);
    const parent = lstatSync(dir);
    if (!parent.isDirectory() || !privateToUser(parent)) return { why: "unsafe state directory" };
    const fd = openSync(join(dir, "terminals.json"), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const file = fstatSync(fd);
      if (!file.isFile() || !privateToUser(file) || file.size > 16 * 1024 * 1024) return { why: "unsafe state file" };
      const { terminals } = JSON.parse(readFileSync(fd, "utf8"));
      for (const row of Object.values(terminals)) {
        if (terminalAddress(row?.address)) rows.set(row.address, rows.has(row.address) ? null : row);
      }
    } finally { closeSync(fd); }
  } catch { return { why: "state unreadable" }; }
  return { rows };
}

// One read per inventory. Never return Core's token, command, flags or text.
export function nativeCodexLookup(vetFolder, debug = () => {}) {
  let state;
  // Only static reasons go to stderr. Core data and parse errors may contain secrets.
  const reject = why => { debug(`Core lookup: ${why}`); return null; };
  return (t, proc) => {
    if (!process.getuid) return reject("unsupported platform");
    const fg = t.foreground;
    const started = Date.parse(proc?.since);
    if (!terminalAddress(t.address) || t.state !== "live") return reject("no live local terminal");
    if (t.keep !== true) return reject("terminal not kept");
    if (!Number.isSafeInteger(t.created_ms) || !Number.isFinite(started) || started + 1000 < t.created_ms) return reject("invalid process time");
    if (agentKey(null, proc.argv) !== "codex" || isOneShot("codex", fg.argv)) return reject("unexpected foreground argv");
    state ??= coreRecords();
    if (state.why) return reject(state.why);
    const saved = state.rows.get(t.address);
    if (saved?.state !== "live" || saved.created_ms !== t.created_ms) return reject("missing or stale state");
    if (saved.keep !== true) return reject("saved terminal not kept");
    if (saved.pid !== t.pid || saved.foreground?.pid !== fg.pid) return reject("foreground pid mismatch");
    if (saved.foreground.cwd !== fg.cwd) return reject("foreground cwd mismatch");
    const { root, user, words } = saved.resume ?? {};
    const word = words?.[fg.pid];
    const record = word?.record;
    if (user !== String(process.getuid()) || root?.pid !== t.pid || !Number.isSafeInteger(root.start) ||
        record?.owner?.pid !== fg.pid || !Number.isSafeInteger(record.owner.start) || record.gone_since !== null ||
        !Number.isSafeInteger(word.time) || word.time < started / 1000 || word.time > Date.now() / 1000) return reject("invalid owner or resume time");
    if (fg.pid === t.pid ? record.owner.start !== root.start :
      proc.ppid !== t.pid || !Array.isArray(record.ancestors) ||
      !record.ancestors.some(a => a?.pid === root.pid && a.start === root.start)) return reject("pid ancestry mismatch");
    const argv = record.argv;
    if (!Array.isArray(argv) || argv.length !== 3 || typeof argv[0] !== "string" ||
        basename(argv[0]) !== "codex" || argv[1] !== "resume" || !snapshotId(argv[2], "codex")) return reject("invalid resume argv");
    const session = canonicalSession("codex", argv[2]);
    if (t.labels?.[PREFIX + "forgotten." + session] === "1") return reject("session forgotten");
    const cwd = vetFolder(fg.cwd);
    if (!cwd || vetFolder(record.owner_cwd) !== cwd || vetFolder(record.reported_cwd) !== cwd) return reject("unverified cwd");
    if (vetFolder(codexConversation(session)?.cwd) !== cwd) return reject("missing or mismatched rollout");
    return { session, cwd };
  };
}
