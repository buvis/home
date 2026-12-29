#!/usr/bin/env node
// Revive's engine. The mod can't run for a terminal while the app is closed or
// the machine is rebooting, so the work happens where the session lives:
//
//   revive.mjs hook [--agent K] [--report MS]
//                                 an agent's SessionStart and SessionEnd (Claude Code, Codex,
//                                 Droid, Cursor, Copilot CLI, Antigravity CLI, Muse's through
//                                 its plugin, pi's through pi/revive.ts, omp's through
//                                 omp/revive.ts and OpenCode's through opencode/tui.js):
//                                 remember the session on its terminal, or forget it;
//                                 --report: be done with hc by MS (epoch), and exit
//                                 with 1 when it couldn't
//   revive.mjs check --shell PID  from the shell's rc file: print the commands that
//                                 resume a session lost to a restart, or nothing
//   revive.mjs failed             the resume printed by `check` gave up at once
//   revive.mjs list [--focus T] [--include-live]   remembered sessions and optionally untracked agents
//   revive.mjs recovery [resume|forget T KEY]  inspect or act on a dashboard row
//   revive.mjs snapshot-{save,list,show,delete,prepare}
//                                 save or reopen a named set of local sessions
//   revive.mjs resume T           resume T's session in T's shell
//   revive.mjs forget [T] --session S
//                                 S, on record in T (this terminal by default),
//                                 was ended on purpose by a signal: forget it
//   revive.mjs auto T on|off      allow or stop automatic resume for T
//   revive.mjs restore T on|off   omp only: resume T's session with --restore, which goes
//                                 on with its unfinished turn, or with --resume (the default)
//   revive.mjs adopt [T] [--dry-run]
//                                 remember the running Claude Code and Codex
//                                 sessions nobody recorded (started before Revive
//                                 was installed, or with hooks off), or only T's; --dry-run says what
//                                 it would write
//   revive.mjs install [--zsh] [--bash] [--no-shell] [--no-codex] [--no-pi] [--no-omp] [--no-droid] [--no-cursor] [--no-copilot] [--no-agy] [--no-muse] [--no-opencode]
//   revive.mjs uninstall
//   revive.mjs doctor             what is installed, as JSON
//   revive.mjs messages [set [--pre TEXT] [--post TEXT] [--post-on on|off] [--reset pre|post]]
//                                 the reboot messages, as JSON; set changes them
//   revive.mjs broadcast [--text TEXT]
//                                 type the pre-reboot message (or TEXT) into every running agent
//
// Hooks never fail an agent: every error is swallowed and the exit code is 0,
// except for pi's and omp's extension, which asks (--report) and tells the person.

import { execFile, execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, writeFileSync, copyFileSync, mkdirSync, renameSync, realpathSync, readlinkSync, rmSync, rmdirSync, statSync, lstatSync, symlinkSync, chmodSync } from "node:fs";
import { createConnection } from "node:net";
import { homedir } from "node:os";
import { setTimeout as pause } from "node:timers/promises";
import { delimiter, dirname, isAbsolute, join, win32 } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import {
  AGENTS, agentKey, carriedFlags, safeFlags, attendedFlags, restores, hookOwner, hookPayload, endAction, isOneShot, readRecord, labelArgs, clearArgs, resumedArgs, forgetArgs, recordArgs,
  stateOf, shouldResume, ownShell, promptShell, coreResumeShell, idleWrappedShell, resumeScript, resumeLine, shQuote, shJoin, validId, needsOf, shortId, needsHint, unresumable,
  canonicalSession, sessionIdentity, isPowerShell, resumeScriptPwsh, notResumingLine, unansweredLine, parseWinProcesses, psQuote, canRestore, codexResumeSession, command, greetsInline, typingAgentKey, canFork,
} from "./lib/core.js";
import { agentDirs, claudeProject, claudeStartFolder, codexConversation, codexSessionFiles, findSession, savedCodexFork, sessionDir, snapshotSessionOnDisk, stoppedCodexAvailable } from "./lib/sessions.js";
import { canStartWorktree, inspectWorktree, reconcileWorktree, submitWorktreeOperation } from "./lib/worktree.js";
import { defaultSocket, exitRecorded } from "./lib/extension.js";
import { nativeCodexLookup } from "./lib/native.js";
import { powerShellEnv } from "./lib/powershell.js";
import { VERSION } from "./lib/update.js";
import { launchUpdate, updateStatus, recoverUpdate } from "./lib/install-update.js";
import {
  deleteSnapshot, listSnapshots, readSnapshot, saveSnapshot, snapshotAgent, snapshotFlags,
  snapshotFolder, snapshotId, terminalAddress, validateSnapshotName, workspaceLabel, reserveOpen, releaseOpen, readyOpen, canSubmit,
  readWorktreeJournal, writeWorktreeJournal,
} from "./lib/snapshots.js";
import { DEFAULTS, bootTime, greeting, messagesFile, readMessages, rebooted, writeMessages } from "./lib/messages.js";

const run = promisify(execFile);
const debug = (why) => { if (process.env.REVIVE_DEBUG) process.stderr.write(`revive: ${why}\n`); };

/**
 * Windows: herdr-core starts PowerShell there, there is no `ps`, and folders
 * have owners and ACLs rather than mode bits. Each place that differs checks
 * this; the decisions themselves stay in lib/core.js.
 */
export const IS_WIN = process.platform === "win32";

/**
 * Runs a PowerShell script and returns what it printed (UTF-8). Windows has no
 * `ps` and Node can't read another process's parent or command line, so the
 * process table and folder owners come from PowerShell, which every Windows has
 * (Windows PowerShell 5.1; pwsh 7 when installed). The script goes in encoded,
 * so nothing in it is read by a shell; values go in through the environment.
 * REVIVE_PS: another PowerShell, for tests.
 */
let psExe;
function powershell() {
  psExe ??= process.env.REVIVE_PS || (hasCli("pwsh") ? "pwsh" : "powershell");
  return psExe;
}
const psArgs = (script) => ["-NoProfile", "-NonInteractive", "-NoLogo", "-ExecutionPolicy", "Bypass", "-EncodedCommand",
  Buffer.from(`[Console]::OutputEncoding = [Text.Encoding]::UTF8\n${script}`, "utf16le").toString("base64")];
const runPs = async (script, env = {}) => (await run(powershell(), psArgs(script), { env: powerShellEnv(powershell(), env), maxBuffer: 16 * 1024 * 1024, windowsHide: true, timeout: 15_000 })).stdout;
const runPsSync = (script, env = {}, { timeout = 15_000 } = {}) => execFileSync(powershell(), psArgs(script), { env: powerShellEnv(powershell(), env), encoding: "utf8", maxBuffer: 16 * 1024 * 1024, windowsHide: true, timeout, stdio: ["ignore", "pipe", "ignore"] });
export const ENGINE = fileURLToPath(import.meta.url);
/**
 * `hc` by its full path when it can be found (PATH, then ~/.local/bin, where
 * its installer puts it): Muse runs hooks with a reduced PATH.
 */
let hcExe;
const hcBin = () => (hcExe ??= process.env.REVIVE_HC || whichCli("hc") || "hc");

// ── herdr-core ──────────────────────────────────────────────────────────────

/**
 * Strip Claude session variables for compatibility with cores older than
 * 0.1.23. They could inherit the environment that started them and pass it to
 * every terminal; newer cores start from the login environment instead.
 */
export const hcEnv = (env) => Object.fromEntries(Object.entries(env).filter(([k]) => !k.startsWith("CLAUDE_CODE_") && k !== "CLAUDECODE"));

/** When this process has to be done with `hc`, in ms since it started (see `hook`). */
let hcUntil = Infinity;

async function hc(args, env = process.env, { timeout = 10_000, signal } = {}) {
  const left = Math.min(timeout, Math.ceil(hcUntil - performance.now()));
  if (left <= 0) throw new Error(`no time left for hc ${args[0]}`);
  signal?.throwIfAborted();
  // SIGKILL: an `hc` that doesn't end at SIGTERM would go on after it was given
  // up, and its label could still land on the next session's. The same for a call
  // that is left over, where execFile's own `signal` would send SIGTERM.
  const call = run(hcBin(), args, { env: hcEnv(env), maxBuffer: 8 * 1024 * 1024, timeout: left, killSignal: "SIGKILL" });
  signal?.addEventListener("abort", () => {
    call.child?.kill("SIGKILL");
    // A child of its own may hold these open, and node would wait for them.
    call.child?.stdout?.destroy();
    call.child?.stderr?.destroy();
  }, { once: true });
  return (await call).stdout;
}

/**
 * `hc` for a question (`get`, `ls`). An `hc` that answers in 0.1 s most of the
 * time can hang (#134), so a call without an answer is asked again after 3 and
 * 6 seconds, and given up after 9. The first answer counts and the other calls
 * are killed. An error is an answer too, unless another call may still have a
 * better one. With the terminal's socket gone nothing is asked again: `hc` would
 * start a new core.
 *
 * For `check`, `list` and the hooks of pi's and omp's extension, which run one
 * after another. Not where an answer that came late could end up as a write over
 * a newer session's record, and never for `label`: herdr-core still applies one
 * whose `hc` was killed.
 */
async function ask(args) {
  const rest = new AbortController();
  const { signal } = rest;
  let alone = true;
  const calls = [0, 3_000, 6_000].map(async (wait) => {
    if (wait) {
      await pause(wait, null, { signal });
      if (!(await coreUp())) throw new Error("herdr-core is not up");
      alone = false;
    }
    try { return await hc(args, process.env, { timeout: 9_000 - wait, signal }); }
    catch (err) { if (alone || noTerminal(err)) rest.abort(); throw err; }
  });
  try { return await Promise.any(calls); }
  catch (err) { throw err.errors.find(noTerminal) ?? err.errors[0]; }
  finally { rest.abort(); }
}

/** Whether `hc` said there is no such terminal (exit code 3), or there is no `hc`: an answer, not a failure to report. */
const noTerminal = (err) => err.code === 3 || err.code === "ENOENT";

/**
 * The socket an `hc` with no HC_TERMINAL_SOCKET talks to: the default core's,
 * under XDG_STATE_HOME (or ~/.local/state). REVIVE_HC_SOCKET: another, for tests.
 */
export { defaultSocket };

/**
 * herdr-core on the terminal's socket: "up", "gone" once it stopped and took the
 * socket with it, or "silent" when it refuses or needs more than a second. An
 * `hc` older than HC_TERMINAL_SOCKET says nothing: it is taken as up, as before.
 */
function coreState(socket = process.env.HC_TERMINAL_SOCKET) {
  if (!socket) return Promise.resolve("up");
  return new Promise((resolve) => {
    const c = createConnection(socket);
    const done = (state) => { c.destroy(); resolve(state); };
    c.setTimeout(1000, () => done("silent"));
    c.once("connect", () => done("up"));
    c.once("error", (err) => done(err.code === "ENOENT" ? "gone" : "silent"));
  });
}

/** Whether herdr-core answers on that socket. */
const coreUp = async (socket) => (await coreState(socket)) === "up";

const getTerminal = async (t, call = hc) => JSON.parse(await call(["get", t, "--json"]));
const label = (t, args) => (args.length ? hc(["label", t, ...args]) : null);

async function listTerminals({ localOnly = false, call = hc } = {}) {
  const inventory = JSON.parse(await call(["ls", "--json"]));
  if (localOnly && !Array.isArray(inventory.terminals)) throw new Error("Couldn't verify the local terminal inventory. Try again.");
  const { terminals = [] } = inventory;
  const all = await Promise.all(terminals.filter((t) => !localOnly || terminalAddress(t.address)).map(async (x) => {
    try { return await getTerminal(x.address, call); }
    catch {
      if (localOnly) throw new Error("Couldn't verify the local terminal inventory. Try again.");
      return null;
    }
  }));
  return all.filter((t) => t && t.state === "live");
}

/**
 * The agent in the terminal's foreground, or null. By its command line, or,
 * for an agent behind a wrapper with another name (`node …/cli.mjs`), by its
 * own report, which only counts while something other than a shell at its
 * prompt is in the foreground: a report outlives the agent that sent it. A
 * shell running a script or a command keeps it, the terminal's own program
 * too (`fish -ic 'claude --resume …'` runs the agent as its child).
 */
const childAgentProcess = (procs, fgPid) => {
  for (const [pid, p] of procs ?? []) {
    if (p.ppid !== fgPid) continue;
    const agent = agentKey(null, p.argv);
    if (agent) return { pid, ppid: p.ppid, since: p.since ?? null, argv: p.argv ?? [], agent };
  }
  return null;
};
const wrappedAgent = (procs, fgPid) => childAgentProcess(procs, fgPid)?.agent ?? null;

/**
 * The agent process in the terminal, or null: its pid, command line and
 * start time. On Windows, herdr-core may keep reporting the terminal's own
 * shell as foreground under a Microsoft Store pwsh (herdr-core#340); a
 * direct child agent is still running, so look among its children.
 */
function liveProcess(t, procs = null) {
  const fg = t.foreground;
  if (!fg?.argv) return null;
  const direct = agentKey(null, fg.argv);
  if (direct) return { agent: direct, pid: fg.pid ?? null, argv: fg.argv, since: fg.pid ? procs?.get(fg.pid)?.since ?? null : null };
  if (!fg.pid) return null;
  const child = IS_WIN && promptShell(fg.argv) ? childAgentProcess(procs, fg.pid) : null;
  if (child) return child;
  if (promptShell(fg.argv)) return null;
  const agent = agentKey(t.status?.app) ?? wrappedAgent(procs, fg.pid);
  return agent ? { agent, pid: fg.pid, argv: fg.argv, since: procs?.get(fg.pid)?.since ?? null } : null;
}

const liveAgent = (t, procs = null) => liveProcess(t, procs)?.agent ?? null;

// ── hooks ───────────────────────────────────────────────────────────────────

/**
 * Codex starts internal threads (memory consolidation, and the like) in the
 * same terminal with no rollout of their own. Their SessionStart must not
 * replace the interactive session on record; wait a moment for the rollout to
 * appear, in case the hook runs before the file is created.
 */
export async function rolloutWritten(path, waitMs = Number(process.env.REVIVE_ROLLOUT_MS ?? 3000)) {
  if (!path || typeof path !== "string" || !isAbsolute(path)) return false;
  const until = Date.now() + Math.max(0, Number(waitMs) || 0);
  for (; !existsSync(path);) {
    if (Date.now() >= until) return false;
    await new Promise((resolve) => setTimeout(resolve, Math.min(100, Math.max(1, until - Date.now()))));
  }
  return true;
}

async function readStdin() {
  if (process.stdin.isTTY) return {};
  let text = "";
  for await (const chunk of process.stdin) text += chunk;
  try { return JSON.parse(text || "{}"); } catch { return {}; }
}

/**
 * Every process: pid → { ppid, since, argv }. `since` is its start time as ps
 * prints it (`lstart`, always five words), which tells a new process from an
 * old one that had the same pid before a reboot. argv is split on spaces,
 * which is enough to recognize an agent by its first two words.
 */
export function parseProcesses(text) {
  const table = new Map();
  for (const line of text.split("\n")) {
    const words = line.trim().split(/\s+/);
    if (words.length < 7) continue;
    const pid = Number(words[0]);
    if (!pid) continue;
    table.set(pid, { ppid: Number(words[1]), since: words.slice(2, 7).join(" "), argv: words.slice(7) });
  }
  return table;
}

// One -o per column: procps-ng 3.3 (Amazon Linux 2) reads "pid=,ppid=,..." as a
// single pid column titled ",ppid=,...", which leaves ppid and argv empty.
async function processes(pids = null) {
  if (IS_WIN) return winProcesses(pids);
  const args = pids ? ["-o", "pid=", "-o", "ppid=", "-o", "lstart=", "-o", "args=", "-p", pids.join(",")] : ["-A", "-o", "pid=", "-o", "ppid=", "-o", "lstart=", "-o", "args="];
  try {
    const { stdout } = await run("ps", args, { maxBuffer: 16 * 1024 * 1024, env: { ...process.env, LC_ALL: "C" } });
    return parseProcesses(stdout);
  } catch (err) {
    // Local edit: ps did not start (a sandbox refuses the setuid /bin/ps).
    if (typeof err?.code === "string" && process.platform === "darwin") {
      const script = fileURLToPath(new URL("./lib/ps-mac.py", import.meta.url));
      return parseProcesses((await run("python3", [script, ...(pids ?? []).map(String)], { maxBuffer: 16 * 1024 * 1024, timeout: 5_000 })).stdout);
    }
    // ps exits 1 when none of the asked pids exist.
    return parseProcesses(err?.stdout ?? "");
  }
}

/**
 * Windows' process table from Win32_Process: pid, parent, creation time (ISO,
 * UTC) and command line, read by parseWinProcesses. Only `pids` when given.
 */
const WIN_PROCESSES = `
$f = if ($env:REVIVE_PIDS) { (($env:REVIVE_PIDS -split ',') | ForEach-Object { "ProcessId=$([int]$_)" }) -join ' OR ' } else { $null }
$q = @{ ClassName = 'Win32_Process'; Property = 'ProcessId','ParentProcessId','CreationDate','CommandLine' }
if ($f) { $q.Filter = $f }
$rows = @(Get-CimInstance @q -ErrorAction SilentlyContinue | ForEach-Object {
  [pscustomobject]@{ p = $_.ProcessId; pp = $_.ParentProcessId; s = $(if ($_.CreationDate) { $_.CreationDate.ToUniversalTime().ToString('o') } else { $null }); c = $_.CommandLine }
})
ConvertTo-Json -InputObject $rows -Compress -Depth 2`;
export async function winProcesses(pids) {
  const list = pids ? pids.map(Number).filter((p) => Number.isInteger(p) && p > 0) : null;
  if (list && !list.length) return new Map();
  try { return parseWinProcesses(await runPs(WIN_PROCESSES, { REVIVE_PIDS: list ? list.join(",") : "" })); }
  catch { return new Map(); }
}

/** When a terminal's program started, or null. */
async function startOf(pid) {
  if (!pid) return null;
  return (await processes([pid])).get(pid)?.since ?? null;
}

/**
 * `--agent K`: the agent the hook was installed for (Droid's and Cursor's
 * hooks say so; Claude Code's and Codex's, from earlier versions, don't).
 */
const hintOf = (args) => {
  const i = args.indexOf("--agent");
  return i >= 0 && Object.prototype.hasOwnProperty.call(AGENTS, args[i + 1]) ? args[i + 1] : null;
};

// The shell may outlive several agents and a PID can be reused after a restart.
const foregroundStamp = (pid, since) => pid && since ? `${pid}:${since}` : null;

async function hook(args = []) {
  // REVIVE_DEBUG=1 in the agent's environment: why a hook recorded nothing, on stderr.
  const skip = (why) => { if (process.env.REVIVE_DEBUG) process.stderr.write(`revive hook: ${why}\n`); };
  // --report is pi's and omp's extension. After the time it names, it gives this
  // hook up and starts the next session's, and an `hc label` still running could
  // write over that session's record.
  const report = args.indexOf("--report");
  if (report >= 0) hcUntil = Number(args[report + 1]) - performance.timeOrigin;
  const payload = hookPayload(await readStdin());
  let t = process.env.HC_TERMINAL_ID;
  const { event, session } = payload;
  // Muse's hooks don't get HC_TERMINAL_ID (see terminalOfHook).
  const lookup = !t && hintOf(args) === "muse";
  if ((!t && !lookup) || !validId(session)) return skip(!t && !lookup ? "not in a herdr terminal" : "no valid session id");
  // Muse's hooks don't get HC_TERMINAL_SOCKET either: without it coreUp would
  // take the core as up, and the `hc` below would start one if it isn't. That
  // `hc` talks to the default core, so its socket is the one to check; the
  // settle process spawned below inherits it.
  if (lookup && !process.env.HC_TERMINAL_SOCKET) process.env.HC_TERMINAL_SOCKET = defaultSocket();
  // The agent ends when the core stops, and its SessionEnd comes after: with
  // no core, there is no label to change, and `hc` would start a new core.
  if (!(await coreUp())) return skip("herdr-core is not up");
  let table = null;
  let terminal;
  // Other agents' hooks ask once: they can overlap, so an answer that came late
  // could end up over a newer session's record.
  if (t) terminal = await getTerminal(t, report >= 0 ? ask : hc);
  else {
    table = await processes();
    terminal = await terminalOfHook(table);
    if (!terminal) return skip("no herdr terminal runs this hook's agent in its foreground");
    t = terminal.address;
  }
  const rec = readRecord(terminal.labels);
  // agy has no SessionEnd; Stop records a session that has no record yet (started before install or whose SessionStart timed out), and exits early once recorded before scanning processes().
  const agyStop = event === "Stop" && hintOf(args) === "agy";
  if (agyStop && rec?.session === session) return;

  // The hook must belong to the agent in the terminal's foreground, not to a
  // `claude -p` that agent ran as a tool (it inherits HC_TERMINAL_ID too).
  const target = terminal.foreground?.pid ?? terminal.pid;
  if (!target) return skip("no foreground process");
  table ??= await processes();
  const owner = hookOwner(table, process.ppid, target);
  if (!owner.owned) return skip(`not the foreground agent's hook (from ${process.ppid} to ${target}, ${table.size} processes)`);

  // The command line: the foreground's (exact words), else the agent
  // process the hook came from, when a wrapper with another name runs it.
  const fgArgv = terminal.foreground?.argv ?? terminal.argv ?? [];
  // pi and omp rename their process, which hides their flags: their extension sends the command line.
  const sent = payload.argv;
  const argv = sent && agentKey(null, sent) ? sent : agentKey(null, fgArgv) ? fgArgv : table.get(owner.agent)?.argv ?? fgArgv;
  // The command line first: the terminal's last OSC report may still be a
  // previous agent's, sent before this one reported anything.
  const key = agentKey(null, argv) ?? hintOf(args) ?? payload.agent ?? agentKey(terminal.status?.app);
  const recordsSession = event === "SessionStart" || agyStop;
  // A headless Grok resume can report the same id at both ends. Keep the
  // interactive record when that batch process starts or exits.
  if ((recordsSession || (event === "SessionEnd" && key === "grok")) && isOneShot(key, argv, process.env)) return skip("a one-shot run");
  if (recordsSession && AGENTS[key]?.rollout && !(await rolloutWritten(payload.transcript))) return skip("a thread with no rollout");

  if (recordsSession) {
    if (!key) return skip(`no known agent in ${JSON.stringify(argv.slice(0, 2))}`);
    const same = rec && sessionIdentity(rec.agent, rec.session) === sessionIdentity(key, session);
    let flags = carriedFlags(key, argv);
    try {
      const resumed = JSON.parse(process.env.REVIVE_RESUME ?? "null");
      if (resumed?.agent === key && resumed.session === session && Array.isArray(resumed.flags)) flags = safeFlags(key, resumed.flags);
    } catch { /* not an automatic resume, or malformed context: use argv */ }
    // The hook runs in the agent's environment: whether it keeps its sessions
    // somewhere else. Only the names are recorded (see `needs` in core.js).
    const needs = needsOf(key, argv, process.env);
    // Claude Code's payload cwd is the session's current folder, which follows
    // a `cd` into one of its additional directories; `--resume` only finds the
    // session from the folder it started in, which its transcript keeps. A new
    // session has no transcript yet, and there the payload's folder is its start;
    // a known one whose transcript can't be read keeps the folder on record.
    const startFolder = key !== "claude" ? null
      : claudeStartFolder({ dirs: agentDirs(process.env), session, cwd: payload.cwd || null }).cwd || (same ? rec.cwd : null);
    const now = Date.now();
    await label(t, recordArgs({
      agent: key,
      session,
      cwd: startFolder || payload.cwd || terminal.foreground?.cwd || terminal.cwd || "",
      flags: JSON.stringify(flags),
      env: null,
      needs: needs.length ? JSON.stringify(needs) : null,
      // pi and omp keep sessions where their flags, environment or settings say: the file named is the one to check.
      transcript: EXTENSION_AGENTS.includes(key) && payload.transcript && isAbsolute(String(payload.transcript)) ? payload.transcript : null,
      shell: terminal.pid ?? "",
      since: table.get(terminal.pid)?.since ?? null,
      at: same ? rec.at ?? now : now,
      // A manual restart outside Revive may keep both at and resumed unchanged.
      // Remember this start even when uptime is unavailable.
      started: now,
      boot: bootTime(),
      foreground: foregroundStamp(terminal.foreground?.pid, table.get(target)?.since),
      ended: null,
      failed: null,
      // A dashboard resume can land between this hook's read and write.
      // Leave its timestamp untouched unless a new session takes over.
      ...(same ? {} : { resumed: null }),
    }, terminal.labels));
    try { releaseOpen(key, session); } catch { /* A failed cleanup must not fail a recording hook. */ }
    // agy has no SessionEnd: a detached waiter settles the record when agy exits.
    if (key === "agy") watchLater(t, terminal.pid, session, owner.agent ?? target);
    return;
  }

  if (event === "SessionEnd") {
    if (!rec || rec.session !== session) return;
    // Claude Code's reasons (Droid and pi's extension share them):
    // `/clear` (and `/resume` from inside) ends one session to start another in
    // the same process; that one's SessionStart records it, and clearing here
    // could race it and erase the new record. A signal (a crash, a kill, a
    // shutdown) reports "other": the record stays, worth bringing back. `/exit`,
    // Ctrl+C, `/logout`: the person ended it. Other agents' reasons are in
    // their AGENTS entries.
    const action = endAction(rec.agent, payload.reason);
    if (action === "forget") await label(t, clearArgs());
    else if (action === "settle") {
      // Match the process identity outlived() sees: the launcher for a wrapped
      // foreground, the child agent for a Store pwsh prompt shell.
      const settledPid = liveProcess(terminal, table)?.pid ?? owner.agent ?? target;
      await settleLater(t, terminal.pid, session, settledPid);
    }
  }
}

/**
 * The terminal a hook's agent runs in, for an agent whose hooks don't get
 * HC_TERMINAL_ID: Muse runs them with a reduced environment. Its plugin loads
 * only inside an hc terminal (the bundle's `when`), so a core is there to ask.
 * The terminal is the live one whose foreground process is the hook's nearest
 * ancestor among all terminals', checked by the same walk the check after it
 * makes (hookOwner): a tool call's agent below the foreground one still counts
 * as not owned. Only the hook installed for Muse (`--agent muse`) looks; every
 * other hook still needs HC_TERMINAL_ID.
 */
async function terminalOfHook(table) {
  const byTarget = new Map();
  for (const t of await listTerminals()) {
    const target = t.foreground?.pid ?? t.pid;
    if (target && !byTarget.has(target)) byTarget.set(target, t);
  }
  // The nearest terminal above the hook, not the first one listed: a terminal
  // whose shell is an ancestor of herdr-core (a core started by hand from
  // inside another terminal) is above every hook.
  for (let pid = process.ppid, hops = 0; pid > 1 && hops < 64; hops++) {
    if (byTarget.has(pid)) return hookOwner(table, process.ppid, pid).owned ? byTarget.get(pid) : null;
    pid = table.get(pid)?.ppid;
  }
  return null;
}

const settleMs = () => {
  const ms = Number(process.env.REVIVE_SETTLE_MS ?? 1500);
  return Number.isFinite(ms) && ms > 0 ? ms : 0;
};

/**
 * The agent exits right after its SessionEnd and takes its hooks with it, so
 * the wait runs in a process of its own, in a new session with no terminal:
 * `revive.mjs settle <terminal> <session> <shell pid> <agent pid>`. With no
 * wait (tests), it runs here.
 */
async function settleLater(t, pid, session, agentPid) {
  const args = [t, session, String(pid), String(agentPid)];
  if (!settleMs()) return settle(args);
  // windowsHide: on Windows a detached process gets a console window of its own otherwise.
  spawn(process.execPath, [ENGINE, "settle", ...args], { detached: true, stdio: "ignore", windowsHide: true }).unref();
}

const isPid = (s) => /^[1-9][0-9]*$/.test(s ?? "");

/**
 * For an agent with no SessionEnd event (Antigravity CLI), a detached waiter
 * that polls `agentPid` every REVIVE_WATCH_MS and settles the record via
 * `outlived` once it exits: a living terminal with the same shell means the
 * person exited, while a reboot or core stop takes the waiter or shell down
 * and keeps the record.
 */
const watchMs = () => {
  const ms = Number(process.env.REVIVE_WATCH_MS ?? 5000);
  return Number.isFinite(ms) && ms > 0 ? ms : 5000;
};
const watchStamp = (agentPid) => join(process.env.XDG_STATE_HOME || join(homedir(), ".local", "state"), "herdr-revive", "watch", String(agentPid));
function activeWatch(stamp) {
  const [pid, session] = readText(stamp).trim().split("\n");
  return isPid(pid) && validId(session) && alive(Number(pid)) ? { pid: Number(pid), session } : null;
}
function watchLater(t, pid, session, agentPid) {
  if (!pid || !agentPid) return;
  if (activeWatch(watchStamp(agentPid))?.session === session) return;
  spawn(process.execPath, [ENGINE, "watch", t, session, String(pid), String(agentPid)], { detached: true, stdio: "ignore", windowsHide: true }).unref();
}
async function watch([t, session, pid, agentPid] = []) {
  if (!t || !validId(session) || !isPid(pid) || !isPid(agentPid)) return;
  const stamp = watchStamp(agentPid);
  const mine = `${process.pid}\n${session}\n`;
  mkdirSync(dirname(stamp), { recursive: true });
  writeFileSync(stamp, mine);
  let superseded = false;
  try {
    while (alive(Number(agentPid))) {
      await new Promise((resolve) => setTimeout(resolve, watchMs()));
      if (readText(stamp) !== mine) { superseded = true; return; }
    }
    if (readText(stamp) !== mine) { superseded = true; return; }
  } finally {
    if (readText(stamp) === mine) rmSync(stamp, { force: true });
  }
  if (!superseded) await settle([t, session, pid, agentPid]);
}

async function settle([t, session, pid, agentPid] = []) {
  if (!t || !validId(session) || !isPid(pid) || !isPid(agentPid)) return;
  if (await outlived(t, Number(pid), session, Number(agentPid))) await label(t, clearArgs());
}

const alive = (pid) => {
  try { process.kill(pid, 0); return true; } catch (err) { return err?.code === "EPERM"; }
};

/**
 * For a SessionEnd whose reason can't tell the person's exit from a signal
 * (Copilot CLI's `user_exit`, Codex and Muse's `other`): whether the terminal outlived
 * the agent, so the person ended it. A core restart or a reboot closes the
 * terminal, which hangs up its shell, or stops the core; `/exit` leaves the
 * shell at its prompt. After REVIVE_SETTLE_MS, the core must still be up, the
 * terminal live with the same shell, and the same session on record. The same
 * agent still in the foreground as the same process (`agentPid`) means
 * `/clear`: the person ended this session for a new one. Another process of
 * that agent there may be resuming it, so it stays. Any doubt keeps it.
 */
async function outlived(t, pid, session, agentPid) {
  await new Promise((resolve) => setTimeout(resolve, settleMs()));
  if (!(await coreUp())) return false;
  const now = await getTerminal(t).catch(() => null);
  if (!now || now.state !== "live" || !pid || now.pid !== pid || !alive(now.pid)) return false;
  const rec = readRecord(now.labels);
  if (rec?.session !== session) return false;
  const procs = await processes();
  const proc = liveProcess(now, procs);
  // Codex can tear down a thread while its CLI remains open.
  if (rec.agent === "codex") return promptShell(now.foreground?.argv);
  return proc?.agent !== rec.agent || proc?.pid === agentPid;
}

// ── records read back ───────────────────────────────────────────────────────

/**
 * A record read from labels, with its folder checked on disk: `cd` goes to
 * the folder's real path, and only to an existing folder that belongs to this
 * user and that nobody else can write to: not anyone, and not its group,
 * unless that group is the user's own private one (a Linux umask of 002 makes
 * folders group-writable, with a group named after the user and no one else
 * in it). Otherwise `cwdRefused` names the recorded folder, and neither an
 * automatic resume nor one by hand runs.
 */
export function vetRecord(rec, { uid = process.getuid?.(), gid = process.getgid?.(), win = IS_WIN, owners = winOwners } = {}) {
  if (!rec?.cwd) return rec;
  try {
    const real = realpathSync(rec.cwd);
    const st = statSync(real);
    // Windows has no mode bits to read (every folder says 0o666) and no uid:
    // the folder's ACL says who owns it and who may write to it (winOwners).
    if (win) {
      const owned = st.isDirectory() ? owners([real]).get(real) : false;
      if (owned === true) return { ...rec, cwd: real };
      // PowerShell didn't answer in time: refused, but only for now (see shouldResume).
      return { ...rec, cwd: null, cwdRefused: rec.cwd, ...(owned === null ? { cwdUnknown: true } : {}) };
    }
    const groupOk = (st.mode & 0o020) === 0 || (uid !== undefined && st.gid === gid && gid === uid);
    if (st.isDirectory() && (uid === undefined || st.uid === uid) && (st.mode & 0o002) === 0 && groupOk) return { ...rec, cwd: real };
  } catch { /* gone */ }
  return { ...rec, cwd: null, cwdRefused: rec.cwd };
}

/**
 * Windows' half of vetRecord: for each folder, whether it is owned by this
 * user, the Administrators group or SYSTEM, and nobody anonymous or everyone
 * (Everyone, Anonymous Logon) may write to it. Other users' write access is not
 * refused: Windows gives Authenticated Users Modify on every folder made
 * outside the user profile (C:\\code, D:\\work), the place most code lives, so
 * refusing it would refuse nearly every project. Answers are kept for the
 * process: the dialog asks for many folders at once (see `list`).
 *
 * The paths are assigned before the loop: Windows PowerShell 5.1's
 * ConvertFrom-Json writes a JSON array as one object, which `@()` would
 * wrap into a one-element list, and every folder would be refused.
 * A folder PowerShell didn't answer for (a timeout while a rebooted machine
 * starts many shells at once) is null, "don't know", and isn't kept.
 */
const WIN_OWNERS = `
$me = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$owners = @($me, 'S-1-5-32-544', 'S-1-5-18')
$open = @('S-1-1-0', 'S-1-5-7')
$res = @{}
$paths = ConvertFrom-Json $env:REVIVE_PATHS
foreach ($p in $paths) {
  try {
    $acl = Get-Acl -LiteralPath $p
    $ok = $owners -contains $acl.GetOwner([Security.Principal.SecurityIdentifier]).Value
    foreach ($r in $acl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier])) {
      if ($r.AccessControlType -eq 'Allow' -and $open -contains $r.IdentityReference.Value -and ([int64]$r.FileSystemRights -band 0x500C0006)) { $ok = $false }
    }
    $res[[string]$p] = $ok
  } catch { $res[[string]$p] = $false }
}
ConvertTo-Json -InputObject $res -Compress`;
const ownerCache = new Map();
export function winOwners(paths) {
  const ask = [...new Set(paths)].filter((p) => !ownerCache.has(p));
  if (ask.length) {
    let got = null;
    // Once more, with longer, when it times out: at boot every shell asks at once.
    for (const timeout of [15_000, 90_000]) {
      try { got = JSON.parse(runPsSync(WIN_OWNERS, { REVIVE_PATHS: JSON.stringify(ask) }, { timeout }) || "{}"); break; } catch { /* again */ }
    }
    if (got) for (const p of ask) ownerCache.set(p, got[p] === true);
  }
  return new Map(paths.map((p) => [p, ownerCache.has(p) ? ownerCache.get(p) : null]));
}

/** Asks for every recorded folder at once (Windows), so the dialog makes one PowerShell call, not one per terminal. */
function primeOwners(terminals) {
  if (!IS_WIN) return;
  const real = (p) => { try { return realpathSync(p); } catch { return null; } };
  winOwners(terminals.map((t) => readRecord(t.labels)?.cwd).filter(Boolean).map(real).filter(Boolean));
}

const loadRecord = (labels, terminal) => {
  const rec = readRecord(labels);
  return exitRecorded(rec, terminal) ? null : vetRecord(rec);
};

// ── the shell ───────────────────────────────────────────────────────────────

const claudeDir = (env = process.env) => env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude");
const copilotDir = () => agentDirs({ ...process.env, HOME: homedir(), USERPROFILE: homedir() }).copilot;

/**
 * Claude Code writes a session's transcript only once it has a message, so a
 * session opened and left empty can't be resumed: `--resume` says "No
 * conversation found". Its folder is named after the cwd (`claudeProject`);
 * other folders are searched when the agent moved. Codex is not checked. Only this process's
 * `CLAUDE_CONFIG_DIR` is searched: a record with needs is never checked here
 * (see `resume`). pi and omp do the same; their record names the file, which
 * is all there is to check.
 */
export function hasTranscript(rec) {
  try { return transcriptExists(rec, existsSync); }
  catch { return false; }
}

function transcriptExists(rec, exists) {
  if (EXTENSION_AGENTS.includes(rec.agent)) return !rec.transcript || exists(rec.transcript);
  if (rec.agent === "copilot") return exists(join(copilotDir(), "session-state", rec.session));
  if (rec.agent !== "claude") return true;
  const projects = join(claudeDir(), "projects");
  const file = `${rec.session}.jsonl`;
  if (rec.cwd && exists(join(projects, claudeProject(rec.cwd), file))) return true;
  return exists(projects) && readdirSync(projects).some((dir) => exists(join(projects, dir, file)));
}

async function check(args) {
  const t = process.env.HC_TERMINAL_ID;
  if (!t) return;
  const shellPid = Number(args[args.indexOf("--shell") + 1]);
  // Which shell reads what this prints: POSIX sh (zsh, bash) or PowerShell's block.
  const dialect = args.includes("--dialect") && args[args.indexOf("--dialect") + 1] === "pwsh" ? "pwsh" : "posix";
  // The shell block's own `hc get` may have failed because the core stopped, and
  // one more `hc` would start a new one. A core that is only busy is asked: right
  // after a reboot it may well be.
  if (await coreState() === "gone") { debug("herdr-core is not up"); return; }
  // Something is remembered here, or the shell block couldn't tell: a failure is
  // said, not silent. Not to a shell that never resumes by itself, nor when the
  // core is gone, and its terminals with it.
  const unanswered = (line) => async (err) => {
    if (!noTerminal(err) && process.env.REVIVE_AUTO !== "0" && await coreState() !== "gone") process.stdout.write(`${line}\n`);
    throw err;
  };
  const terminal = await getTerminal(t, ask).catch(unanswered(unansweredLine({ dialect })));
  const rec = loadRecord(terminal.labels, terminal.address || t);
  // The terminal's own shell is the common case and needs no ps. A shell a
  // wrapper runs as its child is the terminal's too (ownShell).
  const pid = terminal.pid ?? null;
  let own = pid !== null && shellPid === pid, since = null;
  if (own) {
    const proc = (await processes([pid])).get(pid);
    if (coreResumeShell(proc?.argv)) { debug("herdr-core is resuming this terminal"); return; }
    since = proc?.since ?? null;
  }
  else if (rec && pid !== null) {
    const table = await processes();
    if (coreResumeShell(table.get(shellPid)?.argv)) { debug("herdr-core is resuming this terminal"); return; }
    const verdict = ownShell(table, shellPid, pid, process.env.REVIVE_SHELL);
    if (!verdict.own) { debug(verdict.why); return; }
    own = true;
    since = table.get(pid)?.since ?? null;
  }
  // shouldResume asks whether the shell is the terminal's: it is, when `own`.
  const verdict = shouldResume(rec, { pid, since, shellPid: own ? pid : shellPid, env: process.env });
  debug(verdict.why);
  if (!verdict.go && verdict.hint) {
    // Said once: marked failed, the next shell stays quiet; the dialog offers it by hand.
    // Not when it is only unknown for now: the next start asks again.
    process.stdout.write(`${notResumingLine(rec, verdict.why, { dialect })}\n`);
    if (!verdict.retry) await label(t, labelArgs({ failed: Date.now() }));
    return;
  }
  if (!verdict.go) return;
  if (!hasTranscript(rec)) { debug("the session has no transcript; forgot it"); await label(t, clearArgs()); return; }
  // After a reboot, and only when turned on: the post-reboot message. Decided
  // before the resume is marked, which moves the record's time past the boot.
  // Only where it can go on the resume's command line as the first prompt, and
  // after a real reboot: reading the messages file checks its ACL, which can
  // take seconds at boot and is never worth it on a core-only restart.
  const boot = bootTime();
  let greet = null;
  if (rebooted(rec, boot)) {
    try {
      const chosen = greeting(readMessages(messagesFile(), { patient: true }), rec, boot);
      if (chosen && greetsInline(rec, chosen)) greet = chosen;
      else if (chosen) debug("this resume can't carry the post-reboot message");
    } catch (e) { debug(`no greeting: ${e?.message ?? e}`); }
  }
  // Mark it first: a second shell started from this one must not resume it again.
  await label(t, resumedArgs({ pid, since, boot })).catch(unanswered(notResumingLine(rec, "herdr-core didn't confirm the resume", { dialect })));
  const opts = { greeting: greet };
  process.stdout.write((dialect === "pwsh" ? resumeScriptPwsh(rec, ENGINE, opts) : resumeScript(rec, ENGINE, opts)) + "\n");
}

// ── reboot messages ─────────────────────────────────────────────────────────

/**
 * `hc send` from inside a herdr terminal (the dialog's) delivers the text as
 * a note from that terminal (`<hc from="t3">…</hc>`): without HC_TERMINAL_ID
 * it is typed as the person would. Never `--force`: an agent Herdr sees
 * waiting on a dialog is refused, so Enter doesn't answer its question. `--`:
 * a message may start with "-", which hc would otherwise read as an option.
 * 20 s each, all at once: the dialog's engine call has 30 s in all.
 */
function sendTyped(t, text) {
  const { HC_TERMINAL_ID: _, ...env } = process.env;
  return hc(["send", t, "--", text], env, { timeout: 20_000 });
}
const firstLine = (e) => String(e?.stderr || e?.message || e).trim().split("\n")[0];

async function messages(args) {
  const file = messagesFile();
  let out = readMessages(file);
  if (args[0] === "set") {
    // Flag and value in pairs, in order: a message may itself start with `--`.
    const usage = "usage: revive.mjs messages set [--pre TEXT] [--post TEXT] [--post-on on|off] [--reset pre|post]";
    const change = {};
    for (let i = 1; i < args.length; i += 2) {
      const [flag, v] = [args[i], args[i + 1]];
      if (v === undefined) throw new Error(usage);
      if (flag === "--pre" || flag === "--post") change[flag.slice(2)] = v;
      else if (flag === "--post-on" && ["on", "off"].includes(v)) change.postOn = v === "on";
      else if (flag === "--reset" && ["pre", "post"].includes(v)) change[v] = DEFAULTS[v];
      else throw new Error(usage);
    }
    out = writeMessages(file, change);
  }
  process.stdout.write(JSON.stringify({ ...out, defaults: DEFAULTS }) + "\n");
}

/** The agent a live terminal has in front to type into, or null: the agent's own process (lib/core.js typingAgentKey). */
const typingAgent = (t) => (t.state === "live" && t.foreground?.pid ? typingAgentKey(t.foreground.argv) : null);

/**
 * The pre-reboot message, typed into every terminal on this computer with an
 * agent in front, all at once. Another machine's agents aren't rebooting.
 * `--text`: the message the dialog's person confirmed, rather than the file's
 * now. Each terminal is looked at again just before typing: the same agent
 * process must still be in front, or it is skipped. hc reads the foreground
 * again when it types, so a narrow race remains, as it does for a person.
 */
async function broadcast(args = []) {
  let text = readMessages(messagesFile()).pre;
  if (args[0] === "--text") {
    if (typeof args[1] !== "string") throw new Error("usage: revive.mjs broadcast [--text TEXT]");
    text = args[1];
  }
  if (!text.trim()) throw new Error("The pre-reboot message is empty.");
  const targets = (await listTerminals({ localOnly: true }))
    .map((t) => ({ terminal: t.address, agent: typingAgent(t), pid: t.foreground?.pid }))
    .filter((x) => x.agent);
  const results = await Promise.all(targets.map(async ({ pid, ...x }) => {
    try {
      const now = await getTerminal(x.terminal);
      if (typingAgent(now) !== x.agent || now.foreground?.pid !== pid) return { ...x, error: "no longer in front" };
      await sendTyped(x.terminal, text);
      return x;
    } catch (e) { return { ...x, error: firstLine(e) }; }
  }));
  process.stdout.write(JSON.stringify({ sent: results.filter((r) => !r.error), failed: results.filter((r) => r.error) }) + "\n");
}

async function failed() {
  const t = process.env.HC_TERMINAL_ID;
  if (t) await label(t, labelArgs({ failed: Date.now() }));
}

// ── the dialog ──────────────────────────────────────────────────────────────

/** Claude Code keeps `sessions/<pid>.json` for each interactive process. */
function claudeSessionFor(pid) {
  const dir = join(claudeDir(), "sessions");
  try {
    const id = JSON.parse(readFileSync(join(dir, `${pid}.json`), "utf8")).sessionId;
    return validId(id) ? id : null;
  } catch { return null; }
}

/**
 * Whether a running session can be forked: a fork resumes it, so it needs a
 * transcript. Only a sure "no" says false. A record without the agent's
 * config folder (one from before Revive kept it) is checked against this
 * process's folder only when the agent's own `sessions/<pid>.json` is there,
 * which proves it is the same folder; otherwise the answer is unknown (null)
 * and the fork is let through.
 */
function forkable(rec, fgPid) {
  if (EXTENSION_AGENTS.includes(rec.agent)) return hasTranscript(rec);
  if (rec.agent !== "claude") return true;
  const known = fgPid && claudeSessionFor(fgPid) !== null;
  if (!known) return null;
  return hasTranscript(rec);
}

// Keep live-only evidence scoped to the current hc/ps inventory. A Symbol
// prevents a JSON field from supplying a record or leaking it into labels.
const NATIVE = Symbol("nativeCodex");
async function inventoryProcesses(terminals, full = false) {
  const pids = terminals.flatMap(t => [t.pid, t.foreground?.pid]).filter(Boolean);
  const procs = full ? await processes() : pids.length ? await processes([...new Set(pids)]) : new Map();
  const lookup = nativeCodexLookup(vetSnapshotFolder, debug);
  for (const t of terminals) {
    const proc = liveProcess(t, procs);
    if (proc?.agent !== "codex" || !proc.pid) continue;
    const found = lookup(t, procs.get(proc.pid));
    if (found) t[NATIVE] = {
      ...found, agent: "codex", shell: t.pid, flags: [], needs: needsOf("codex", proc.argv, process.env),
    };
  }
  return procs;
}

/** A `ps` start time (`Sat Oct 31 18:49:55 2026`, in LC_ALL=C) in ms, or null. */
const startMs = (since) => { const ms = Date.parse(since ?? ""); return Number.isFinite(ms) ? ms : null; };

/**
 * The session a live agent nobody recorded holds, from the files it writes
 * (lib/sessions.js), and the folder to resume or fork it in: `{ session, cwd }`,
 * with `why` when Claude Code's start folder can't be told (`cwd` is then the
 * one it runs in now), or null.
 */
function runningSession(t, agent, procs = null, fgSince = null) {
  const proc = liveProcess(t, procs);
  if (!proc?.pid) return null;
  if (t[NATIVE]) return t[NATIVE];
  const dirs = agentDirs();
  const now = t.foreground?.cwd ?? t.cwd ?? null;
  const session = findSession(agent, { dirs, pid: proc.pid, cwd: now, startedMs: startMs(proc.since ?? fgSince), argv: proc.argv });
  if (!session) return null;
  // Claude Code files a conversation under the folder it started in, and
  // finds it only from there; the agent may have moved since.
  if (agent !== "claude") return { session, cwd: now };
  const start = claudeStartFolder({ dirs, session, cwd: now });
  return start.why ? { session, cwd: now, why: start.why } : { session, cwd: start.cwd };
}

/**
 * Windows: herdr-core updates a terminal's foreground a moment after it changes,
 * so an agent that just died can still be named there. A foreground program
 * the process table no longer has is not running.
 */
const foregroundGone = (t, procs) => IS_WIN && Boolean(t.foreground?.pid) && t.foreground.pid !== t.pid && !procs.has(t.foreground.pid);

// Shared by list, capture and restore. PID evidence and hooks recorded during
// the current process take precedence over a selector passed at startup.
export function currentIdentity(t, agent, rec, since, procs = null) {
  const proc = liveProcess(t, procs);
  const pid = proc?.pid ?? t.foreground?.pid;
  if (pid && (agent === "claude" || agent === "copilot" || agent === "grok")) {
    const found = findSession(agent, { pid });
    if (found) return found;
  }
  const remembered = rec?.agent === agent ? rec.session : null;
  const shellSince = procs?.get(t.foreground?.pid)?.since ?? since;
  const effectiveSince = proc?.since ?? shellSince;
  if (remembered) {
    // SessionStart refreshes the foreground on resume. Older records only
    // have the time the session was first recorded. Under Store pwsh a hook
    // stamps the shell while adoption stamps the child agent, so accept both.
    // `at` stays on the first record when a manual restart resumes the same
    // session; `started` is refreshed by its SessionStart hook. Older records
    // have no `started`, so leave `at` in its place.
    const hookAt = rec.started ?? rec.at;
    if (rec.foreground) {
      // A child agent's own stamp identifies that generation. The shell's
      // stamp survives every child: it belongs to this child only if the record
      // was made after that child started.
      const child = Boolean(proc?.pid && t.foreground?.pid && proc.pid !== t.foreground.pid);
      const childStart = startMs(proc?.since);
      if (rec.foreground === foregroundStamp(proc?.pid, effectiveSince)
        || rec.foreground === foregroundStamp(pid, since)) return remembered;
      if (rec.foreground === foregroundStamp(t.foreground?.pid, shellSince)
        && (!child || (childStart !== null && hookAt !== null && hookAt >= childStart))) return remembered;
    } else {
      const started = startMs(effectiveSince);
      if (started !== null && hookAt !== null && hookAt >= started) return remembered;
    }
  }
  if (t[NATIVE]) return t[NATIVE].session;
  const argv = proc?.argv ?? t.foreground?.argv ?? [];
  const selector = AGENTS[agent]?.resume?.("id", [])?.at(-2);
  const index = argv.lastIndexOf(selector);
  const explicit = agent === "codex" ? codexResumeSession(argv)
    : index >= 0 ? argv[index + 1] : argv.find(arg => arg.startsWith(selector + "="))?.slice(selector.length + 1);
  const fork = (agent === "claude" || agent === "grok") && argv.includes("--fork-session");
  const explicitId = agent === "codex" || agent === "claude"
    ? /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(explicit ?? "")
    : snapshotId(explicit, agent);
  if (explicitId && !fork) return explicit;
  if (fork && sessionIdentity(agent, explicit) === sessionIdentity(agent, remembered)) return null;
  if (agent === "codex") return runningSession(t, agent, procs, since)?.session ?? null;
  return null;
}

function describe(t, since, focus, fgSince = null, procs = null, { forSnapshot = false } = {}) {
  let rec = loadRecord(t.labels, t.address);
  const live = procs && foregroundGone(t, procs) ? null : liveAgent(t, procs);
  const proc = live ? liveProcess(t, procs) : null;
  // Never attribute the previous occupant's labels to a fresh discovery.
  if (rec && live) {
    const active = currentIdentity(t, live, rec, fgSince, procs);
    // The ordinary list can still offer Fork with an unknown config store.
    // Export requires positive evidence that the record belongs to this process.
    if (active ? sessionIdentity(live, active) !== sessionIdentity(rec.agent, rec.session)
      : forSnapshot || live !== rec.agent) rec = null;
  }
  const entry = {
    address: t.address,
    where: t.labels?.where ?? null,
    title: t.title ?? "",
    pid: t.pid ?? null,
    live,
    rec,
    state: rec ? stateOf(rec, { live: live === rec.agent, pid: t.pid ?? null, since }) : null,
  };
  // A live agent nobody recorded yet (started before Revive was installed, or
  // with its hooks off), found from the files it writes (lib/sessions.js).
  if (!rec && live) {
    const found = runningSession(t, live, procs, fgSince);
    if (found) {
      if (t[NATIVE]) entry.native = true;
      entry.rec = t[NATIVE] ?? { agent: live, session: found.session, cwd: found.cwd, flags: carriedFlags(live, proc?.argv ?? t.foreground?.argv ?? []), shell: t.pid, auto: true };
      entry.state = "running";
      entry.unrecorded = true;
      // Only a session found for sure can be remembered (`adopt`): false, with
      // why, while Claude Code's start folder can't be told; absent for the others.
      if (REMEMBERABLE.includes(live)) {
        // hc label has no compare-and-set. As in adoption(), preserve even
        // an older record instead of risking a concurrent SessionStart.
        const why = readRecord(t.labels) ? "this terminal already remembers another session" : found.why;
        entry.rememberable = !why;
        if (why) entry.rememberWhy = why;
      }
    }
  }
  // An agent running with nothing on record: the dialog still names it, and its folder.
  if (!entry.rec && live) entry.folder = t.foreground?.cwd ?? t.cwd ?? null;
  // Only the focused terminal's card offers Fork, so only it is checked for a running session.
  if (entry.rec && entry.state === "running" && t.address === focus) entry.forkable = forkable(entry.rec, proc?.pid ?? t.foreground?.pid);
  return entry;
}

async function list(args) {
  const focus = args.includes("--focus") ? args[args.indexOf("--focus") + 1] : null;
  const terminals = await listTerminals({ call: ask });
  const procs = await inventoryProcesses(terminals, true);
  primeOwners(terminals);
  const since = (pid) => (pid ? procs.get(pid)?.since ?? null : null);
  const includeLive = args.includes("--include-live");
  const entries = terminals.map((t) => describe(t, since(t.pid), focus, since(t.foreground?.pid), procs))
    .filter((e) => e.rec || e.address === focus || (includeLive && e.live));
  const focused = focus && entries.find(e => e.address === focus);
  if (focused?.rec && !focused.unrecorded && !focused.native &&
      ["lost", "interrupted", "failed"].includes(focused.state) && canFork(focused.rec.agent)) {
    focused.forkable = stoppedForkable(focused.rec);
  }
  // As adopt decides: a session found in two terminals, or already on record
  // in another, can't be remembered from either.
  const taken = new Set(terminals.map(t => readRecord(t.labels)?.session).filter(Boolean));
  const seen = new Map();
  for (const e of entries) if (e.rememberable) seen.set(e.rec.session, (seen.get(e.rec.session) ?? 0) + 1);
  for (const e of entries) {
    if (!e.unrecorded || !e.rememberable) continue;
    const why = taken.has(e.rec.session) ? "its session is already remembered in another terminal"
      : seen.get(e.rec.session) > 1 ? "another terminal holds the same session" : null;
    if (why) { e.rememberable = false; e.rememberWhy = why; }
  }
  // The setup only changes on install; the dialog asks for it when it opens and after.
  const out = { entries };
  if (args.includes("--worktree") && terminalAddress(focus)) {
    const terminal = terminals.find((t) => t.address === focus);
    const entry = entries.find((e) => e.address === focus);
    try {
      const journal = worktreeJournal(focus);
      const record = journal.read();
      const source = entry?.state === "running" && worktreeSource(terminal, entry.rec, procs);
      const review = record && record.stage !== "dismissed" && (!source || record.preview.source === source)
        ? await worktreeOutcome(record, journal) : null;
      if (entry) {
        entry.worktree = review ? { review } : {};
        if (terminal && entry.state === "running" && canStartWorktree(review)) {
          try {
            Object.assign(entry.worktree, (await worktreePreview(terminal, procs)).preview);
          } catch (err) {
            entry.worktree.reason = err.message;
          }
        }
      } else if (review) {
        entries.push({ address: focus, worktree: { review } });
      }
    } catch (err) {
      if (entry) entry.worktree = { reason: err.message };
    }
  }
  if (args.includes("--setup")) out.setup = doctorReport();
  process.stdout.write(JSON.stringify(out) + "\n");
}

// Git commands here only inspect references and the worktree root. The
// caller's Git environment may name a different repository or worktree.
export function snapshotGitExecutable(win = IS_WIN, env = process.env) {
  if (!win) return ["/usr/bin/git", "/opt/homebrew/bin/git", "/usr/local/bin/git", "/bin/git"].find(existsSync);
  const root = env.ProgramW6432 || env.ProgramFiles;
  return root && /^[a-z]:[\\/]/i.test(root) ? win32.join(root, "Git", "cmd", "git.exe") : null;
}

async function snapshotGit(cwd) {
  const executable = snapshotGitExecutable();
  if (!executable) return null;
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)));
  const git = async (...args) => (await run(executable, ["-C", cwd, ...args], {
    cwd: dirname(executable), env: { ...env, GIT_OPTIONAL_LOCKS: "0" }, timeout: 2000, windowsHide: true,
  })).stdout.replace(/\r?\n$/, "");
  try {
    const worktree = await git("rev-parse", "--show-toplevel");
    const branch = await git("symbolic-ref", "--quiet", "--short", "HEAD").catch(() => null);
    const ref = branch ?? `Detached HEAD (${await git("rev-parse", "--short", "HEAD")})`;
    if (snapshotFolder(worktree) && /^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]{1,256}$/u.test(ref)) return { worktree, ref };
  } catch { /* Git is optional. */ }
  return null;
}

const snapshotStore = (entry) => snapshotSessionOnDisk(entry, agentDirs(), homedir());

function stoppedForkable(rec) {
  if (unresumable(rec) || !snapshotFolder(rec.cwd)) return false;
  if (!snapshotId(rec.session, rec.agent)) return null;
  try {
    return rec.agent === "codex" ? stoppedCodexAvailable(rec) : snapshotStore(rec);
  } catch {
    return null;
  }
}

export function vetSnapshotFolder(cwd, { canonical = false, ...platform } = {}) {
  if (!snapshotFolder(cwd, platform.win ?? IS_WIN)) return null;
  try {
    const real = realpathSync(cwd);
    if (!snapshotFolder(real, platform.win ?? IS_WIN) || (canonical && cwd !== real)) return null;
    const vetted = vetRecord({ cwd: real }, platform).cwd;
    return vetted === real ? vetted : null;
  } catch {
    return null;
  }
}

async function captureSnapshot(name) {
  validateSnapshotName(name);
  const terminals = await listTerminals({ localOnly: true });
  const entries = [];
  const gitByFolder = new Map();
  const procs = await inventoryProcesses(terminals, true);
  if (IS_WIN) {
    const folders = terminals.map((t) => readRecord(t.labels)?.cwd).filter((cwd) => snapshotFolder(cwd));
    winOwners([...new Set(folders.map(real).filter((cwd) => snapshotFolder(cwd)))]);
  }
  for (const t of terminals) {
    const terminal = terminalAddress(t.address);
    if (!terminal) continue;
    const { rec, unrecorded, native } = describe(t, procs.get(t.pid)?.since, null, procs.get(t.foreground?.pid)?.since, procs, { forSnapshot: true });
    if (!rec || (unrecorded && !native)) continue;
    const agent = snapshotAgent(rec.agent) ? rec.agent : null;
    const session = agent && snapshotId(rec.session, agent) ? canonicalSession(agent, rec.session) : null;
    const cwd = vetSnapshotFolder(rec.cwd);
    const entry = {
      agent, session, cwd, flags: agent ? snapshotFlags(agent, rec.flags) : [],
      terminal, workspace: workspaceLabel(t.labels?.where), git: null, reason: null,
    };
    if (!agent || !session) entry.reason = "invalid-session";
    else if (!cwd) entry.reason = "unsafe-folder";
    else if (rec.needs.length) entry.reason = "extra-environment";
    else if (EXTENSION_AGENTS.includes(agent) && rec.flags.some(f => f === "-ne" || f === "--no-extensions")) {
      entry.reason = "extension-disabled";
    }
    else {
      const present = snapshotStore(entry);
      if (present === null) entry.reason = "unverified-store";
      else if (!present) entry.reason = "missing-session";
    }
    if (cwd) {
      if (!gitByFolder.has(cwd)) gitByFolder.set(cwd, await snapshotGit(cwd));
      entry.git = gitByFolder.get(cwd);
    }
    entries.push(entry);
  }
  return saveSnapshot(name, entries);
}

function snapshotEntry(id, index) {
  const { entries } = readSnapshot(id);
  if (!/^(0|[1-9]\d*)$/.test(index) || !entries[Number(index)]) throw new Error("Invalid snapshot session.");
  return entries[Number(index)];
}

async function prepareSnapshotEntry(id, index, mode) {
  const entry = snapshotEntry(id, index);
  entry.session = canonicalSession(entry.agent, entry.session);
  if (entry.reason && entry.reason !== "missing-session") return { reason: entry.reason };
  if (EXTENSION_AGENTS.includes(entry.agent) && entry.flags.includes("--no-extensions")) return { reason: "extension-disabled" };
  const { agent, session } = entry;
  const { token, pending, preparing } = mode === "--reserve" ? reserveOpen(agent, session) : {};
  if (preparing) return { reason: "pending" };
  if (pending) return { reason: "pending", pending };
  try {
    const request = await checkSnapshotEntry(entry);
    if (request.reason && token) releaseOpen(agent, session, token);
    if (request.reason || !token) return request;
    const launchBy = readyOpen(agent, session, token);
    return { ...request, token, agent, session, launchBy };
  } catch (err) {
    if (token) releaseOpen(agent, session, token);
    throw err;
  }
}

async function submissionRequest(id, index, token) {
  const entry = snapshotEntry(id, index);
  const { agent, session } = entry;
  if (!canSubmit(agent, session, token)) return { reason: "superseded" };
  const request = await prepareSnapshotEntry(id, index);
  if (request.reason) return request;
  // Hooks, deletion and cancellation can race the inventory query.
  snapshotEntry(id, index);
  return canSubmit(agent, session, token) ? request : { reason: "superseded" };
}

async function checkSnapshotEntry(entry) {
  const { agent, session, cwd, flags } = entry;
  const terminals = await listTerminals({ localOnly: true });
  const table = await inventoryProcesses(terminals, true);
  let uncertain = false;
  for (const t of terminals) {
    if (!terminalAddress(t.address) || foregroundGone(t, table) || liveAgent(t, table) !== agent) continue;
    const since = liveProcess(t, table)?.since ?? table.get(t.foreground?.pid)?.since;
    const rec = readRecord(t.labels);
    const active = currentIdentity(t, agent, rec, since, table);
    // Agent stores can span folders. A newest-file guess is insufficient to
    // rule out a duplicate, even when the other terminal is elsewhere.
    if (!active) uncertain = true;
    if (sessionIdentity(agent, active) === sessionIdentity(agent, session)) return { reason: "already-running" };
  }
  if (uncertain) return { reason: "unknown-live" };
  if (!vetSnapshotFolder(cwd, { canonical: true })) return { reason: "unsafe-folder" };
  if (!snapshotStore(entry)) return { reason: "missing-session" };
  if (!hasCli(AGENTS[agent].bin)) return { reason: "missing-agent" };
  return { argv: AGENTS[agent].resume(session, flags), folder: cwd, place: "tab" };
}

const json = (value) => process.stdout.write(JSON.stringify(value) + "\n");

function worktreeSource(t, rec, procs) {
  const since = procs.get(t.foreground?.pid)?.since;
  if (!rec || !since) return null;
  return createHash("sha256").update(JSON.stringify([t.address, t.pid, t.foreground.pid, since, rec.session])).digest("hex");
}

// A standalone update can move the PATH symlink while the terminal still runs
// another release. Only use that sibling if the OS confirms it is live.
// Never use a binary path supplied by a terminal's OSC resume command.
async function runningStandalone(bin, pid) {
  try {
    const releases = join(agentDirs().codex, "packages", "standalone", "releases");
    const targetOf = path => {
      const dir = dirname(dirname(path));
      if (dirname(dir) !== releases || path !== join(dir, "bin", "codex")) return null;
      return dir.slice(releases.length + 1).match(/^\d+\.\d+\.\d+(-[a-z0-9_-]+)$/)?.[1];
    };
    const current = realpathSync(bin);
    const target = targetOf(current);
    if (!target) return null;
    let paths;
    if (process.platform === "linux") paths = [readlinkSync(`/proc/${pid}/exe`)];
    else if (process.platform === "darwin") {
      const { stdout } = await run("/usr/sbin/lsof", ["-a", "-p", String(pid), "-d", "txt", "-Fn"], { timeout: 1500 });
      paths = stdout.split("\n").filter(line => line.startsWith("n")).map(line => line.slice(1));
    } else return null;
    const candidate = paths.find(path => targetOf(path) === target);
    if (!candidate || candidate === current || realpathSync(candidate) !== candidate) return null;
    for (let path = candidate; path !== dirname(path) && path !== homedir(); path = dirname(path)) {
      const st = lstatSync(path);
      if (st.uid !== process.getuid() || st.mode & 0o022 || st.isSymbolicLink()) return null;
    }
    return candidate;
  } catch { /* No verifiable standalone installation. */ }
  return null;
}

// Probe the selected CLI without opening a session. Only accept options declared
// by the fork subcommand, never examples or mentions in the help text.
async function checkCodexFork(bin) {
  const help = await run(bin, ["fork", "--help"], { timeout: 4000, windowsHide: true })
    .then(({ stdout }) => stdout).catch(() => null);
  if (!help) throw new Error("Revive couldn't read codex fork --help. Check the Codex CLI on the app's PATH.");
  if (!/^Usage:\s+codex(?:\.exe)? fork\b[^\r\n]*(?:\[SESSION_ID\]|<SESSION_ID>)/mi.test(help)) {
    throw new Error("Worktree fork needs a Codex CLI that accepts a session ID. Check codex fork --help.");
  }
  const options = new Set([...help.matchAll(/^[ \t]*(?:-\w,[ \t]+)?(--[\w-]+)(?=[ \t=]|$)/gm)].map(match => match[1]));
  const missing = ["--cd", "--no-daemon"].filter(flag => !options.has(flag));
  if (missing.length) throw new Error(`Worktree fork needs ${missing.join(" and ")} in codex fork --help.`);
  return options.has("--worktree");
}

async function worktreePreview(t, procs, id) {
  if (!terminalAddress(t.address) || t.state !== "live") throw new Error("The source terminal is no longer active.");
  procs ??= await inventoryProcesses([t], true);
  const since = procs.get(t.foreground?.pid)?.since;
  const { rec, state } = describe(t, procs.get(t.pid)?.since, t.address, since, procs, { forSnapshot: true });
  if (!rec || state !== "running" || !since) throw new Error("Revive couldn't verify the active source session.");
  const capability = AGENTS[rec.agent]?.worktreeFork;
  if (!capability?.verifiedInHerdr) {
    throw new Error(`Worktree fork is disabled for ${AGENTS[rec.agent].name} until conversation history, session isolation and the destination are verified in Herdr.`);
  }
  const fork = !unresumable(rec) && command(rec, "fork");
  if (!fork) throw new Error("This session's launch requirements prevent a worktree fork.");
  if (!snapshotId(rec.session, rec.agent) || !codexConversation(rec.session)) {
    throw new Error("No recorded Codex conversation with a message is available in this session store.");
  }
  const cwd = vetSnapshotFolder(t.foreground?.cwd ?? t.cwd);
  if (!cwd) throw new Error("The active folder is missing, inaccessible or writable by others.");
  let bin = whichCli(fork[0]);
  if (!bin || !isAbsolute(bin)) throw new Error("Codex isn't available on the app's PATH.");
  if (t[NATIVE]?.session === rec.session) {
    bin = await runningStandalone(bin, t.foreground.pid) ?? bin;
  }
  const managed = await checkCodexFork(bin);
  const git = await inspectWorktree(cwd, id, managed);
  if (!managed && !vetSnapshotFolder(dirname(git.reservation))) throw new Error("The worktree's parent directory failed the ownership check.");
  fork[0] = bin;
  const source = worktreeSource(t, rec, procs);
  return {
    preview: { ...git, source, key: recoveryKey(t, rec), bin },
    session: rec.session,
    argv: capability.argv(fork, git.folder, managed),
  };
}

function worktreeJournal(address) {
  const socket = process.env.HC_TERMINAL_SOCKET || defaultSocket();
  return {
    read: (id) => readWorktreeJournal(socket, address, id),
    write: (record, exclusive) => writeWorktreeJournal(socket, address, record, exclusive),
  };
}

async function worktreeOutcome(record, journal) {
  return reconcileWorktree(record, {
    findChild: async ({ session, preview, launchedAt }, folder = preview.folder) =>
      preview.managed ? savedCodexFork(session, folder, launchedAt)
        : findWorktreeChild(session, folder, launchedAt).catch(() => null),
    save: journal.write,
  });
}

async function submitWorktree([address, raw, branch]) {
  if (!terminalAddress(address)) throw new Error("Select a local source terminal.");
  const approved = JSON.parse(raw);
  if (!approved?.id || !approved.source) throw new Error("Open a new worktree preview.");
  const journal = worktreeJournal(address);
  return submitWorktreeOperation(approved, branch, {
    ...journal,
    readSource: () => getTerminal(address).then(t => worktreePreview(t, null, approved.id)),
    reconcile: record => worktreeOutcome(record, journal),
  });
}

async function worktreeStatus([address, id]) {
  if (!terminalAddress(address) || !id) throw new Error("Select a worktree request.");
  const journal = worktreeJournal(address);
  const record = journal.read(id);
  if (!record) throw new Error("The worktree request was not found.");
  const outcome = await worktreeOutcome(record, journal);
  return { session: outcome.child, target: outcome.target, checkoutMatches: outcome.checkoutMatches, text: outcome.text };
}

// Stop tracking an unconfirmed launch. Never close a terminal or remove files here.
async function dismissWorktree([address, id]) {
  if (!terminalAddress(address) || !id) throw new Error("Select a worktree request.");
  const journal = worktreeJournal(address);
  const record = journal.read();
  if (record?.preview.id !== id || record.stage !== "launch-attempted") throw new Error("Review the latest worktree request.");
  const result = await worktreeOutcome(record, journal);
  if (result.child) throw new Error("A fork was found. Go back and refresh.");
  const latest = journal.read();
  if (latest?.preview.id !== id || latest.stage !== record.stage) throw new Error("The worktree request changed.");
  journal.write({ ...record, stage: "dismissed" });
  return { dismissed: true };
}

async function findWorktreeChild(source, folder, launchedAt) {
  if (!snapshotId(source, "codex") || !vetSnapshotFolder(folder)) throw new Error("The destination folder could not be verified.");
  const live = await liveWorktreeChild(source, folder).catch(() => null);
  return live ?? savedCodexFork(source, folder, launchedAt);
}

async function liveWorktreeChild(source, folder) {
  const terminals = await listTerminals({ localOnly: true });
  const procs = await inventoryProcesses(terminals, true);
  for (const t of terminals) {
    if (liveAgent(t, procs) !== "codex" || !t.foreground?.pid || vetSnapshotFolder(t.foreground.cwd ?? t.cwd) !== folder) continue;
    const since = procs.get(t.foreground.pid)?.since;
    if (!since) continue;
    const { rec, state } = describe(t, procs.get(t.pid)?.since, null, since, procs, { forSnapshot: true });
    if (!rec || state !== "running" || sessionIdentity("codex", rec.session) === sessionIdentity("codex", source)) continue;
    const conversation = codexConversation(rec.session, { requireMessage: false });
    if (canonicalSession("codex", conversation?.forkedFrom) === canonicalSession("codex", source) &&
        vetSnapshotFolder(conversation.cwd) === folder) return rec.session;
  }
  return null;
}

// A dashboard action must still refer to the same record and foreground
// program the user saw, including its flags, folder, and Continue setting.
function recoveryKey(t, rec) {
  return createHash("sha256").update(JSON.stringify([
    t.address, t.pid, t.foreground?.pid, t.foreground?.argv, rec,
  ])).digest("hex");
}

// A permissions error is not proof that the user has lost a file. Only
// offer Forget for an absent path, never for an unreadable session store.
function present(path) {
  try { return Boolean(statSync(path)); }
  catch (err) {
    if (err.code === "ENOENT" || err.code === "ENOTDIR") return false;
    throw err;
  }
}

// Read directory entries once per inventory, without opening conversations.
function recoveryFiles() {
  const dirs = agentDirs();
  let rollouts;
  return (rec) => {
    const { agent, session, cwd } = rec;
    if (agent === "cursor") return present(join(sessionDir(agent, dirs, cwd), session, "store.db"));
    if (agent === "droid") return present(join(sessionDir(agent, dirs, cwd), `${session}.jsonl`));
    if (agent === "codex" && snapshotId(session, agent)) {
      if (!rollouts) {
        const root = join(dirs.codex, "sessions");
        const ids = new Set();
        if (present(root)) for (const { name } of codexSessionFiles(root, readdirSync)) {
          const id = /-([a-f0-9-]{36})\.jsonl$/i.exec(name)?.[1];
          if (id) ids.add(id.toLowerCase());
        }
        rollouts = ids;
      }
      return rollouts.has(session.toLowerCase());
    }
    return transcriptExists(rec, present);
  };
}

function recoveryInfo(t, entry, procs, files, running) {
  const { rec, state } = entry;
  const blocked = (reason) => ({ group: "failed", reason });
  const missing = (reason) => ({ group: "missing", reason, action: "forget" });
  if (state === "running") return { group: "running", reason: entry.native ? "Active in this terminal · Herdr Core" : "Active in this terminal" };
  if (entry.nativeSession) {
    return { group: "saved", reason: `Remembered here. Codex ${entry.nativeSession} is active and takes this terminal's place in new snapshots.` };
  }
  if (entry.live) return blocked(`Terminal busy with another ${AGENTS[entry.live].name} session.`);
  if (!snapshotAgent(rec.agent) || !validId(rec.session)) return blocked("Unknown agent or invalid session ID.");
  if (running.has(sessionIdentity(rec.agent, rec.session))) return blocked("Already running in another terminal.");
  const elapsed = Date.now() - rec.resumed;
  if (!rec.failed && elapsed >= 0 && elapsed < 15_000) {
    return { group: "recoverable", reason: "Resume sent. Waiting for the agent to start." };
  }
  const fg = t.foreground;
  if (!fg?.pid || !t.pid || !promptShell(fg.argv ?? []) ||
      (fg.pid !== t.pid && !idleWrappedShell(procs, fg, t.pid))) return blocked("No idle shell. Check the terminal first.");
  if (rec.needs.length) return blocked(`Requires ${rec.needs.join(", ")}. Resume from its own shell.`);
  try {
    if (rec.cwdRefused && !present(rec.cwdRefused)) return missing("Working folder is missing.");
    if (!rec.cwd || !snapshotFolder(rec.cwd)) return blocked("Working folder could not be verified.");
    if (!files(rec)) return missing("Local session data is missing.");
  } catch { return blocked("Could not check the folder or session data. Check access and refresh."); }
  const warning = [
    restores(rec) && "Continue may run unfinished tools again.",
    attendedFlags(rec.agent, rec.flags).dropped.length && "Resume keeps the original permission flags.",
  ].filter(Boolean).join(" ");
  return {
    group: state === "failed" ? "failed" : "recoverable", action: "resume", warning,
    reason: state === "failed" ? "The last resume failed. Check the terminal for details."
      : state === "lost" ? "Terminal restarted" : "Agent interrupted",
  };
}

async function recovery([action, address, key]) {
  if (action !== undefined && (!["resume", "forget"].includes(action) || !terminalAddress(address) || !key)) {
    throw new Error("Invalid recovery action.");
  }
  const terminals = await listTerminals({ localOnly: true });
  const procs = await inventoryProcesses(terminals, true);
  primeOwners(terminals);
  // Recovery lists the saved record even when another conversation occupies
  // its terminal. Track the actual foreground separately for duplicate checks.
  const running = new Set();
  const records = [];
  for (const t of terminals) {
    const rec = loadRecord(t.labels, t.address);
    const live = foregroundGone(t, procs) ? null : liveAgent(t, procs);
    const fgSince = procs.get(t.foreground?.pid)?.since;
    let active = live && currentIdentity(t, live, rec, fgSince, procs);
    if (live && !active) active = live === rec?.agent ? rec.session : runningSession(t, live, procs, fgSince)?.session;
    const identity = active && sessionIdentity(live, active);
    if (identity) running.add(identity);
    if (!terminalAddress(t.address) || (action && t.address !== address)) continue;
    const terminal = { address: t.address, where: t.labels?.where ?? null, title: t.title ?? "", pid: t.pid ?? null, live };
    const current = rec && identity === sessionIdentity(rec.agent, rec.session);
    const nativeSession = !current && t[NATIVE] && active === t[NATIVE].session ? active : null;
    if (nativeSession) {
      records.push({ t, entry: { ...terminal, rec: t[NATIVE], native: true, state: "running" } });
    }
    if (!rec) continue;
    const state = stateOf(rec, {
      live: current,
      pid: t.pid ?? null, since: procs.get(t.pid)?.since,
    });
    records.push({ t, entry: { ...terminal, rec, state, ...(nativeSession && { nativeSession }) } });
  }
  const files = recoveryFiles();
  const rows = [];
  for (const { t, entry } of records) {
    const info = recoveryInfo(t, entry, procs, files, running);
    rows.push({ ...entry, ...info, key: recoveryKey(t, entry.rec) });
  }
  if (!action) return json({ entries: rows });
  const row = rows.find(r => r.key === key && r.action === action);
  if (!row) throw new Error("Session or recovery status changed. Refresh and try again.");
  if (action === "resume") return resume([address], key);
  // Forget only this session. Preserve the terminal, choices, and any new occupant.
  await label(address, forgetArgs(row.rec.session));
}

async function resume(args, expected = null) {
  const t = args[0];
  const terminal = await getTerminal(t);
  const rec = loadRecord(terminal.labels, terminal.address || t);
  if (!rec) throw new Error(`${t} has no remembered session.`);
  if (expected && (terminal.state !== "live" || terminal.address !== t || recoveryKey(terminal, rec) !== expected)) {
    throw new Error("The terminal changed. Refresh and try again.");
  }
  // Herdr can show a killed agent as the foreground for a moment on Windows.
  const table = await processes();
  const fgGone = IS_WIN && terminal.foreground?.pid ? foregroundGone(terminal, table) : false;
  const live = fgGone ? null : liveAgent(terminal, table);
  if (live === rec.agent) throw new Error(`${AGENTS[rec.agent].name} is already running in ${t}.`);
  // Another agent, even one the terminal's own program runs: the line would be its next message.
  if (live) throw new Error(`${t} is busy with ${AGENTS[live].name}. Quit it first.`);
  const fg = terminal.foreground;
  if (!fgGone && fg?.pid && terminal.pid && fg.pid !== terminal.pid) {
    // A wrapper's child shell is the terminal's shell too, just as in check.
    // An unrelated shell or any other foreground program is still busy.
    if (!idleWrappedShell(table, fg, terminal.pid)) throw new Error(`${t} is busy with ${fg.argv?.[0] ?? "another program"}. Quit it first.`);
  }
  // Typed into the shell in front: PowerShell's own syntax there (Windows), else POSIX sh.
  const dialect = isPowerShell(fg?.argv ?? terminal.argv ?? []) ? "pwsh" : "posix";
  const line = resumeLine(rec, { dialect });
  if (!line) throw new Error(`Can't build a resume command for ${t}.`);
  // Not sent without its folder (the agent would start elsewhere, with its
  // flags), nor without what it needs, and not forgotten: its sessions are
  // somewhere this shell may not look. The dialog says the same before a click.
  const why = unresumable(rec);
  if (why?.folder) throw new Error(`Won't resume: its folder ${tilde(why.folder)} is missing, not yours, or writable by others.`);
  if (why?.needs) throw new Error(`Won't resume here: it ran with ${why.needs.join(", ")}, which Revive doesn't carry. ${needsHint(rec, { dialect })}`);
  if (!hasTranscript(rec)) {
    if (expected) throw new Error("Session data is unavailable. Refresh to check the record.");
    await label(t, clearArgs());
    throw new Error("That session never got a message, so there is nothing to resume. Forgot it.");
  }
  const mark = resumedArgs({ pid: terminal.pid, since: await startOf(terminal.pid), boot: bootTime() });
  if (!expected) await label(t, mark);
  // Run from inside a herdr terminal, `hc send` delivers the text as a note from
  // that terminal (`<hc from="t3">…</hc>`), which the shell can't run.
  const { HC_TERMINAL_ID: _, ...env } = process.env;
  if (dialect === "posix") await hc(["keys", t, "ctrl+e", "ctrl+u"]).catch(() => null);
  // Mouse tracking and color-scheme reports survive an agent killed by a signal;
  // reset them before typing, or the shell prompt swallows or mis-splits the line.
  const reset = dialect === "posix" ? `printf '\\033[?1000l\\033[?1002l\\033[?1003l\\033[?1006l\\033[?2031l'; ` : "";
  // `hc send` waits for a half-typed draft in the terminal (up to 60 s), and a
  // loaded machine is slow to start it: 10 s reports a send that still arrives.
  try { await hc(["send", t, reset + line], env, { timeout: 90_000 }); }
  catch (err) {
    if (expected) throw new Error("Could not confirm delivery. Check the terminal before retrying.");
    throw err;
  }
  if (expected) {
    // A rejected send must leave a failed session retryable. A hook may have
    // recorded another session while Core was waiting for a draft to clear.
    try {
      const current = await getTerminal(t);
      const latest = loadRecord(current.labels, t);
      // SessionStart refreshes foreground, shell and flags and clears failed.
      // Only identity must survive delivery; never mark a replacement or
      // overwrite a newer resume or failure.
      if (current.address === t && current.state === "live" && current.pid === terminal.pid && latest &&
          sessionIdentity(latest.agent, latest.session) === sessionIdentity(rec.agent, rec.session) &&
          latest.resumed === rec.resumed && (!latest.failed || latest.failed === rec.failed)) {
        await label(t, mark);
      }
    } catch { throw new Error("Resume sent, but recording it failed. Check the terminal."); }
  }
}

/**
 * Claude Code reports a SIGTERM as SessionEnd "other", which the hook keeps as
 * a crash worth bringing back. A tool that ends its agent that way on purpose
 * (an "eject" that kills the session and leaves its shell) says so here, or
 * the next restart resumes a session the person was done with. Only S goes: a
 * session started in T since then keeps its record.
 */
async function forget(args) {
  const t = args[0] && !args[0].startsWith("--") ? args[0] : process.env.HC_TERMINAL_ID;
  const i = args.indexOf("--session");
  const session = i >= 0 ? args[i + 1] : null;
  if (!t || !validId(session)) throw new Error("usage: revive.mjs forget [T] --session S");
  // With no core, there is no label to clear, and `hc` would start a new core:
  // without HC_TERMINAL_SOCKET, the default one it talks to.
  if (!(await coreUp(process.env.HC_TERMINAL_SOCKET || defaultSocket()))) return;
  const terminal = await getTerminal(t);
  // Skip a still-running agent. The terminal's last report can outlive that agent,
  // so use the foreground process's own command line.
  const fg = terminal.foreground;
  if (fg?.pid && agentKey(null, fg.argv ?? []) && alive(fg.pid)) return;
  // A new session can be recorded after this read. Mark only the matching id,
  // so this write cannot erase the new record.
  if (readRecord(terminal.labels)?.session === session) await label(t, forgetArgs(session));
}

async function auto(args) {
  const [t, value] = args;
  await label(t, labelArgs({ auto: value === "off" ? "off" : null }));
}

/**
 * Whether T's resume goes on with the interrupted turn (omp's --restore). Off
 * unless asked for: the turn may run its tools again. Like `auto`, the choice
 * stays with the terminal for its next sessions.
 */
async function restore(args) {
  const [t, value] = args;
  if (!t || !["on", "off"].includes(value)) throw new Error("usage: revive.mjs restore T on|off");
  if (value === "on") {
    const terminal = await getTerminal(t);
    const rec = loadRecord(terminal.labels, terminal.address || t);
    if (rec && !canRestore(rec.agent)) throw new Error(`${AGENTS[rec.agent]?.name ?? rec.agent} can't go on with an interrupted turn; only omp can.`);
  }
  await label(t, labelArgs({ restore: value === "on" ? "on" : null }));
}

// ── adopt ───────────────────────────────────────────────────────────────────

/** The agents whose running session Revive can find for sure, and so remember (`adopt`). */
const REMEMBERABLE = ["claude", "codex", "grok"];
const CODEX_UNFOUND = "Revive couldn't verify this Codex session through Herdr Core or match its first message or explicit resume id on the command line";

/**
 * What adopting a terminal would record: `{ agent, session, fields }`, the
 * labels its SessionStart hook would have written; `{ agent, why }` for an
 * agent Revive won't record; or null (no agent, or one already on record).
 * Session data comes from the agent's files and live command line. Labels
 * indicate whether a record exists, and the same filters validate the new
 * record as for a hook (readRecord, vetRecord).
 */
function adoption(t, procs) {
  if (readRecord(t.labels)) return null;
  const proc = liveProcess(t, procs);
  if (!proc) return null;
  const { agent } = proc;
  const argv = proc.argv ?? [];
  // `claude -p` typed in the terminal: it answers and quits, as for the hook.
  if (isOneShot(agent, argv)) return { agent, why: "a one-shot run, with no session to bring back" };
  if (!REMEMBERABLE.includes(agent)) return { agent, why: "only a running Claude Code, Codex or Grok session can be remembered; start it again to record it" };
  const found = runningSession(t, agent, procs, procs.get(t.foreground?.pid)?.since);
  if (!found || !validId(found.session)) return { agent, why: agent === "codex" ? CODEX_UNFOUND : "Revive can't find its session from its files" };
  const { session, cwd } = found;
  if (found.why) return { agent, session, why: found.why };
  // The folder a resume would `cd` to, checked now as it will be then.
  if (vetRecord({ cwd }).cwdRefused) return { agent, session, why: `its folder ${tilde(cwd)} is missing, not yours, or writable by others` };
  // The session was found in the folder this process's variables name, so the
  // agent ran with the same ones: names only, as the hook records them.
  const needs = needsOf(agent, argv, process.env);
  return {
    agent,
    session,
    fields: {
      agent,
      session,
      cwd,
      flags: JSON.stringify(t[NATIVE] ? [] : carriedFlags(agent, argv)),
      env: null,
      needs: needs.length ? JSON.stringify(needs) : null,
      // Only pi and omp name a session file.
      transcript: null,
      shell: t.pid ?? "",
      since: procs.get(t.pid)?.since ?? null,
      at: Date.now(),
      started: null,
      foreground: foregroundStamp(proc.pid, proc.since ?? procs.get(t.foreground?.pid)?.since),
      ended: null,
      failed: null,
      resumed: null,
    },
  };
}

/**
 * Adopts every local live terminal (or only `only`) running an agent nobody
 * recorded. One session, one terminal: an id already on record elsewhere, or
 * found in two terminals, would come back in two panes, so it is skipped.
 * Returns one result per agent, written unless `dry`.
 */
async function adoptRunning({ only = null, dry = false } = {}) {
  const all = await listTerminals();
  const local = all.filter((t) => !t.address.includes("/"));
  if (only && !local.some((t) => t.address === only)) throw new Error(`${only} is not a live terminal on this computer.`);
  const procs = await inventoryProcesses(local, true);
  primeOwners(local);
  // Every local terminal is planned, even for `adopt T`: another one finding
  // the same session means neither can be told for sure.
  const plans = [];
  for (const t of local) {
    const plan = adoption(t, procs);
    if (t.address === only && !plan) throw new Error(readRecord(t.labels) ? `${only} already has a remembered session.` : `No agent session in ${only}.`);
    if (plan) plans.push({
      address: t.address,
      where: t.labels?.where ?? null,
      ...plan,
      args: plan.fields ? recordArgs({ ...plan.fields, boot: bootTime() }, t.labels) : [],
    });
  }
  const taken = new Set(all.map((t) => readRecord(t.labels)?.session).filter(Boolean));
  const seen = new Map();
  for (const r of plans) if (r.fields) seen.set(r.session, (seen.get(r.session) ?? 0) + 1);
  const results = only ? plans.filter((r) => r.address === only) : plans;
  for (const r of results) {
    if (!r.fields) continue;
    r.why = taken.has(r.session) ? "its session is already remembered in another terminal"
      : seen.get(r.session) > 1 ? "another terminal holds the same session" : undefined;
    if (r.why) { delete r.fields; continue; }
    if (dry) continue;
    try { await label(r.address, r.args); }
    catch (err) { r.why = `hc label failed: ${String(err?.stderr || err?.message || err).trim()}`; r.failed = true; delete r.fields; }
  }
  if (only && results[0]?.why) throw new Error(`Won't remember ${AGENTS[results[0].agent].name} in ${only}: ${results[0].why}.`);
  return results;
}

/** What adopt did, or would do, as text: the sessions, and each agent left out with why. */
function adoptReport(results, { dry = false } = {}) {
  const at = (r) => (r.where ? `${r.address} (${r.where})` : r.address);
  const done = results.filter((r) => r.fields);
  const left = results.filter((r) => r.why);
  const lines = [];
  if (!done.length) lines.push("No running session to remember.");
  else {
    lines.push(`${dry ? "Would remember" : "Remembered"} ${done.length} running session${done.length === 1 ? "" : "s"}:`);
    for (const r of done) {
      lines.push(`  ${at(r)}  ${AGENTS[r.agent].name} ${shortId(r.session)}  ${tilde(r.fields.cwd)}`);
      if (dry) lines.push(`    ${shJoin([hcBin(), "label", r.address, ...r.args])}`);
    }
  }
  if (left.length) lines.push("Not remembered:", ...left.map((r) => `  ${at(r)}  ${AGENTS[r.agent].name}: ${r.why}`));
  return `${lines.join("\n")}\n`;
}

async function adopt(args) {
  const dry = args.includes("--dry-run");
  const only = args.find((a) => !a.startsWith("-")) ?? null;
  const results = await adoptRunning({ only, dry });
  process.stdout.write(adoptReport(results, { dry }));
  if (results.some((r) => r.failed)) throw new Error("Some sessions weren't remembered: see above.");
}

/**
 * `doctor`: what is installed, and how many running sessions `adopt` could
 * remember (null when hc wasn't asked or failed). The dialog's setup is
 * doctorReport() alone: it lists the sessions itself.
 */
async function doctor() {
  let count = null;
  try { count = await unremembered(); } catch { /* no hc, or no core: unknown, said as null */ }
  process.stdout.write(JSON.stringify({ ...doctorReport(), unremembered: count }, null, 2) + "\n");
}

// ── install ─────────────────────────────────────────────────────────────────

/**
 * The engine as a hook runs it. Under the home folder it is written as
 * `"$HOME/…"` (Claude Code runs hooks through a shell): a settings file kept in
 * a dotfiles repository and copied to another machine, where home is another
 * folder, still finds the engine there. Elsewhere it is the quoted path.
 */
export function engineWord(engine = ENGINE, home = homedir(), win = IS_WIN) {
  // Windows: a hook may run through Git Bash (Claude Code does), cmd or
  // PowerShell; a double-quoted path reads the same in all three.
  if (win) return `"${engine}"`;
  const rest = home && engine.startsWith(`${home}/`) ? engine.slice(home.length) : null;
  return rest !== null && /^[A-Za-z0-9_@%+=:,./ -]+$/.test(rest) ? `"$HOME${rest}"` : shQuote(engine);
}
const HOOK_COMMAND = `node ${IS_WIN ? engineWord() : shQuote(ENGINE)} hook`;
const PORTABLE_HOOK_COMMAND = `node ${engineWord()} hook`;
const hookCommand = (agent = null, portable = false) => {
  const base = portable ? PORTABLE_HOOK_COMMAND : HOOK_COMMAND;
  return agent ? `${base} --agent ${agent}` : base;
};
const grokHookDir = () => join(homedir(), ".claude");
const claudeHookTarget = (dir, present) => ({
  dir, present, files: () => [join(dir(), "settings.json")],
  edit: (doc, options) => withHooks(doc, { ...options, portable: true }),
  has: hasHooks,
});
const codexDir = () => process.env.CODEX_HOME || join(homedir(), ".codex");
const codexHooks = () => join(codexDir(), "hooks.json");
const piDir = () => process.env.PI_CODING_AGENT_DIR || join(homedir(), ".pi", "agent");
// omp reads PI_CODING_AGENT_DIR too, but a pi setup sets it for pi: omp's own folder is assumed.
const ompDir = () => join(homedir(), ".omp", "agent");
/**
 * pi and omp have no hooks file: their hooks come from an extension, kept in
 * the mod and linked where each loads extensions. It finds the engine from its
 * own place. `marker` is its first line; a copy placed by something else (a
 * Nix store path) counts too.
 */
const EXTENSIONS = {
  pi: { dir: piDir, flag: "--no-pi", source: join(dirname(ENGINE), "pi", "revive.ts"), marker: "herdr-revive: pi extension" },
  omp: { dir: ompDir, flag: "--no-omp", source: join(dirname(ENGINE), "omp", "revive.ts"), marker: "herdr-revive: omp extension" },
};
const EXTENSION_AGENTS = Object.keys(EXTENSIONS);
const extensionPath = (key) => join(EXTENSIONS[key].dir(), "extensions", "herdr-revive.ts");
const isExtension = (key, path) => readText(path).includes(EXTENSIONS[key].marker);
// OpenCode keeps TUI-only plugins in cli.json (`plugins`, not opencode.json's
// server `plugin` key). Its local TUI process loads this link, with Herdr's
// terminal environment; the shared background service can't attribute panes.
const opencodeDir = () => join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "opencode");
const opencodePluginDir = () => join(opencodeDir(), "revive-opencode");
const opencodePlugin = () => join(opencodePluginDir(), "tui.js");
const opencodeCli = () => join(opencodeDir(), "cli.json");
const OPENCODE_SOURCE = join(dirname(ENGINE), "opencode", "tui.js");
const OPENCODE_MARKER = "herdr-revive: OpenCode TUI plugin";
const OPENCODE_ENTRY = "./revive-opencode";
const opencodeStub = () => `// ${OPENCODE_MARKER} (Windows: a file that loads it, since making a link needs administrator rights)\nexport { default } from ${JSON.stringify(pathToFileURL(OPENCODE_SOURCE).href)};\n`;
const isOpencodePlugin = (path) => readText(path).includes(OPENCODE_MARKER);
const factoryDir = () => agentDirs({ ...process.env, HOME: homedir(), USERPROFILE: homedir() }).factory;
const cursorDir = () => agentDirs({ ...process.env, HOME: homedir(), USERPROFILE: homedir() }).cursor;
const copilotHooks = () => join(copilotDir(), "hooks", "herdr-revive.json");

/**
 * Muse has no hooks file either: its hooks come from a plugin bundle, which
 * `muse plugins install` copies into Muse's own cache, so the bundle can't find
 * the engine from its place. Install writes the bundle into the mod, naming
 * the engine by its full path, then installs and trusts it (`muse plugins
 * install`, `approve`). Each hook has a script of its own: Muse refuses a
 * bundle whose two hooks share one source. The plugin loads only inside an hc
 * terminal (`when`), like Muse's own Herdr plugin. REVIVE_MUSE: another `muse`,
 * for tests. Not on Windows: unchecked there.
 */
const MUSE_PLUGIN = "herdr-revive";
// By the path hasCli found: in ~/.local/bin (where Muse installs) and not on
// the app's PATH, a bare `muse` would fail.
const museCli = () => process.env.REVIVE_MUSE || whichCli("muse") || "muse";
// REVIVE_MUSE set but empty: no Muse (tests on a machine that has one).
const musePresent = () => !IS_WIN && (process.env.REVIVE_MUSE !== undefined ? process.env.REVIVE_MUSE !== "" : hasCli("muse"));
// REVIVE_MUSE_BUNDLE: another folder, for tests, so they never touch the mod's own.
const museBundle = () => process.env.REVIVE_MUSE_BUNDLE || join(dirname(ENGINE), "muse-plugin");
/**
 * Which bundle the installed plugin came from, written by install: another
 * checkout may have installed it since, and Muse runs that one's engine.
 */
const museStamp = () => join(process.env.XDG_STATE_HOME || join(homedir(), ".local", "state"), "herdr-revive", "muse-plugin");
const MUSE_HOOKS = { SessionStart: "session_start.sh", SessionEnd: "session_end.sh" };

/**
 * The bundle's files, by path inside it. Muse runs the hooks with a reduced
 * environment, PATH too: the script names node and hc by the paths install
 * found, and falls back to PATH when they have moved since (a node upgrade).
 */
export function museBundleFiles(engine = ENGINE, version = VERSION, { node = process.execPath, hc = process.env.REVIVE_HC ? null : whichCli("hc") } = {}) {
  const script = [
    "#!/bin/sh",
    "# herdr-revive: Muse hook, written by revive.mjs install. Muse runs it from its plugin cache.",
    `node=${shQuote(node)}`,
    `[ -x "$node" ] || node=node`,
    ...(hc ? [`if [ -z "$REVIVE_HC" ] && [ -x ${shQuote(hc)} ]; then REVIVE_HC=${shQuote(hc)}; export REVIVE_HC; fi`] : []),
    `exec "$node" ${shQuote(engine)} hook --agent muse`,
    "",
  ].join("\n");
  const manifest = {
    schemaVersion: 1,
    name: MUSE_PLUGIN,
    displayName: "Herdr Revive",
    version,
    description: "Remembers this Muse session on its herdr-core terminal, so Revive can bring it back after a restart or reboot.",
    compat: { source: "native", manifestDir: ".muse-plugin" },
    when: { anyOf: [{ envPresent: "HC_TERMINAL_ID" }] },
    capabilities: {
      hooks: Object.entries(MUSE_HOOKS).map(([event, file]) => ({
        id: `revive-${event === "SessionStart" ? "start" : "end"}`, event, command: ["sh", `hooks/${file}`], timeoutMs: 10000,
      })),
    },
  };
  return {
    ".muse-plugin/plugin.json": JSON.stringify(manifest, null, 2) + "\n",
    ...Object.fromEntries(Object.values(MUSE_HOOKS).map((file) => [`hooks/${file}`, script])),
  };
}

const museRun = (args, timeout = 30_000) => execFileSync(museCli(), args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout });
const muse = (...args) => museRun(args);

/**
 * Revive's Muse plugin: null when Muse says it isn't installed, else whether
 * both hooks are trusted and enabled. Any other failure (a timeout, a crash,
 * no muse to run) is thrown: it says nothing about the plugin.
 */
function museState(timeout) {
  let out;
  try { out = museRun(["plugins", "inspect", MUSE_PLUGIN], timeout); } catch (err) {
    if (/is not installed/.test(String(err?.stderr ?? ""))) return null;
    throw err;
  }
  return { trusted: (out.match(/status=trusted_enabled/g) ?? []).length >= Object.keys(MUSE_HOOKS).length };
}

/**
 * Installs Revive's Muse plugin, or with remove takes it out. Returns whether
 * anything changed. A plugin already installed from the same bundle (this
 * folder, per the stamp, with the same files), trusted, is left as it is; a
 * changed bundle (another engine path, a new version, another checkout's)
 * replaces it. Muse has no upgrade in place: the old plugin is removed first,
 * and if the new one then fails to install, the old files go back in.
 */
function installMuse(remove) {
  const dir = museBundle();
  const stamp = museStamp();
  const state = museState();
  if (remove) {
    if (state) muse("plugins", "remove", MUSE_PLUGIN, "--delete-data");
    const had = existsSync(dir);
    rmSync(dir, { recursive: true, force: true });
    rmSync(stamp, { force: true });
    return Boolean(state) || had;
  }
  const files = Object.entries(museBundleFiles());
  const old = files.map(([name]) => [name, readText(join(dir, name))]);
  const write = (entries) => {
    let wrote = false;
    for (const [name, text] of entries) {
      const path = join(dir, name);
      if (readText(path) === text) continue;
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, text);
      wrote = true;
    }
    return wrote;
  };
  const wrote = write(files);
  const ours = readText(stamp).trim() === dir;
  if (state?.trusted && !wrote && ours) return false;
  const add = () => {
    muse("plugins", "install", dir, "--scope", "user");
    muse("plugins", "approve", MUSE_PLUGIN);
  };
  if (state) muse("plugins", "remove", MUSE_PLUGIN);
  try { add(); } catch (err) {
    // The old plugin is gone: put the old bundle back, when there was a whole one, and install it again.
    if (state && wrote && old.every(([, text]) => text)) {
      try { write(old); add(); } catch { /* the error that matters is the first one */ }
    }
    throw err;
  }
  mkdirSync(dirname(stamp), { recursive: true });
  writeFileSync(stamp, `${dir}\n`);
  return true;
}

/**
 * Where a CLI is installed, or null: on PATH, or in ~/.local/bin, where the
 * Droid, cursor-agent, Muse and hc installers put it, or in `extra` folders.
 * The Herdr app may run Revive with a shorter PATH than the person's shell
 * has, hence the fallback; hasCli says only whether.
 */
function whichCli(bin, extra = []) {
  const present = (path) => {
    if (existsSync(path)) return true;
    // Microsoft Store aliases under WindowsApps are reparse points: stat and
    // existsSync see EACCES, but lstat still finds them.
    if (!IS_WIN) return false;
    try {
      const stat = lstatSync(path, { throwIfNoEntry: false });
      return Boolean(stat && !stat.isDirectory());
    } catch { return false; }
  };
  // Windows: PATH is split by `;`, and a program is `bin.exe`, `bin.cmd`, … (PATHEXT).
  const exts = IS_WIN ? ["", ...(process.env.PATHEXT || ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean)] : [""];
  for (const dir of [...(process.env.PATH ?? "").split(delimiter).filter(Boolean), join(homedir(), ".local", "bin"), ...extra]) {
    for (const ext of exts) {
      const path = join(dir, bin + ext);
      if (present(path)) return path;
    }
  }
  return null;
}
const hasCli = (bin, extra = []) => whichCli(bin, extra) !== null;

/**
 * On macOS herdr-core starts terminals as login shells (`zsh -l`, `bash -l`).
 * zsh reads .zshrc either way; a login bash reads the first of .bash_profile,
 * .bash_login and .profile, and not .bashrc. Creating .bash_profile where
 * only .profile exists would stop bash from reading .profile, so the block
 * goes into whichever bash reads.
 * On Linux herdr-core starts bash without `-l` (herdrdev/herdr-core#99): an
 * interactive bash that is no login shell reads only .bashrc, so the block
 * goes there. A login bash on Linux usually reaches it too: Debian's and
 * Ubuntu's .profile source .bashrc.
 */
const BASH_LOGIN = [".bash_profile", ".bash_login", ".profile"];
const bashLogin = () => {
  const found = BASH_LOGIN.map((f) => join(homedir(), f)).find((p) => existsSync(p));
  return found ?? join(homedir(), ".bash_profile");
};
const bashRc = (platform = process.env.REVIVE_PLATFORM || process.platform) => (platform === "darwin" ? bashLogin() : join(homedir(), ".bashrc"));
/**
 * zsh reads .zshrc from $ZDOTDIR, which people often set in ~/.zshenv. The
 * dialog's Install runs from the app, whose environment never read that
 * file, so zsh itself is asked: `zsh -c` reads .zshenv and nothing else.
 */
let zdotdir;
function zshDir() {
  if (zdotdir !== undefined) return zdotdir;
  zdotdir = process.env.ZDOTDIR || null;
  if (!zdotdir) {
    try {
      const out = execFileSync("zsh", ["-c", 'print -r -- "${ZDOTDIR:-$HOME}"'], { encoding: "utf8", timeout: 5000, stdio: ["ignore", "pipe", "ignore"] }).trim();
      if (out.startsWith("/")) zdotdir = out;
    } catch { /* no zsh: its rc file is moot */ }
  }
  zdotdir ||= homedir();
  return zdotdir;
}
/**
 * PowerShell's profile, which herdr-core's PowerShell (pwsh 7 when installed,
 * else Windows PowerShell 5.1) runs as it starts. Each one is asked where it
 * keeps it, as zsh is: Documents may be redirected (OneDrive), and the two
 * keep separate files. REVIVE_PWSH_PROFILE and REVIVE_POWERSHELL_PROFILE name
 * another file, for tests: a PowerShell finds Documents from Windows itself,
 * not from USERPROFILE, so a test home can't move it.
 */
const psProfiles = {};
export function psProfile(kind) {
  const override = process.env[kind === "pwsh" ? "REVIVE_PWSH_PROFILE" : "REVIVE_POWERSHELL_PROFILE"];
  if (override) return override;
  if (psProfiles[kind] !== undefined) return psProfiles[kind];
  try {
    // Windows PowerShell 5.1 otherwise prints localized paths in its OEM code page.
    const exe = kind === "pwsh" ? "pwsh" : "powershell";
    const out = execFileSync(exe, psArgs("$PROFILE.CurrentUserCurrentHost"),
      { encoding: "utf8", timeout: 15_000, windowsHide: true, stdio: ["ignore", "pipe", "ignore"], env: powerShellEnv(exe) }).trim();
    psProfiles[kind] = isAbsolute(out) ? out : null;
  } catch { psProfiles[kind] = null; /* that PowerShell isn't installed */ }
  return psProfiles[kind];
}
/** zsh and bash, or on Windows the two PowerShells. A shell whose file can't be found has none. */
const RC = IS_WIN
  ? { pwsh: () => psProfile("pwsh"), powershell: () => psProfile("powershell") }
  : { zsh: () => join(zshDir(), ".zshrc"), bash: () => bashRc() };
const PS_KINDS = ["pwsh", "powershell"];
// Every file a block may be in, for uninstall.
const ALL_RC = () => (IS_WIN ? PS_KINDS.map((k) => RC[k]()).filter(Boolean) : [RC.zsh(), ...BASH_LOGIN.map((f) => join(homedir(), f)), join(homedir(), ".bashrc")]);
const BEGIN = "# >>> herdr-revive >>>";
const END = "# <<< herdr-revive <<<";
const EVENTS = ["SessionStart", "SessionEnd"];

const isOurs = (h) => typeof h?.command === "string" && h.command.includes("revive.mjs") && /\bhook\b/.test(h.command);

export function shellBlock(engine = ENGINE) {
  const q = shQuote(engine);
  return [
    BEGIN,
    "# Resume the coding agent a herdr terminal lost to a restart or reboot.",
    "# REVIVE_DEBUG=1 says why it did or didn't.",
    `if [ -n "\${HC_TERMINAL_ID-}" ] && [ -f ${q} ] && command -v node >/dev/null 2>&1; then`,
    // `||` after what can fail, `${…-}` for what may be unset: with `set -e` or
    // `set -u` in the profile, the block or the shell would stop there.
    `  __revive_status=0`,
    `  __revive_j="$("\${REVIVE_HC:-hc}" get "$HC_TERMINAL_ID" --json 2>/dev/null)" || __revive_status=$?`,
    // Two cheap tests before starting node: a session is remembered here, and
    // this shell wasn't started by hand from one that ran this block (its
    // REVIVE_SHELL). Whether it is the terminal's own (its program, or the
    // shell a wrapper runs as its child), `check` decides from the processes.
    // An hc that failed hasn't said that nothing is remembered: `check` asks
    // again. 3 is hc's "no such terminal", 126 and 127 the shell's "can't run hc".
    `  case "$__revive_status:$__revive_j" in *'"revive.session"'*) __revive_has=1 ;; 0:*|3:*|12[67]:*) __revive_has= ;; *) __revive_has=1 ;; esac`,
    `  if [ -z "$__revive_has" ]; then`,
    `    if [ -n "\${REVIVE_DEBUG-}" ]; then echo "revive: nothing remembered on $HC_TERMINAL_ID" >&2; fi`,
    `  elif [ "\${REVIVE_SHELL-}" = "$PPID" ]; then`,
    `    if [ -n "\${REVIVE_DEBUG-}" ]; then echo "revive: a shell started inside the terminal's own shell" >&2; fi`,
    `  else`,
    `    if [ -n "\${REVIVE_DEBUG-}" ]; then __revive="$(node ${q} check --shell $$)" || :`,
    `    else __revive="$(node ${q} check --shell $$ 2>/dev/null)" || :; fi`,
    // The agent is interactive: start it at the first prompt, once the rc
    // files are done and the terminal is the shell's again (an instant
    // prompt, for one, holds on to it while they run).
    `    if [ -z "$__revive" ]; then unset __revive`,
    `    elif [ -n "\${ZSH_VERSION-}" ]; then`,
    `      __revive_run() { add-zsh-hook -d precmd __revive_run; eval "$__revive"; unset __revive; unfunction __revive_run; }`,
    `      autoload -Uz add-zsh-hook && add-zsh-hook precmd __revive_run`,
    `    elif [ -n "\${BASH_VERSION-}" ]; then`,
    `      __revive_run() { PROMPT_COMMAND="\${PROMPT_COMMAND#__revive_run;}"; eval "$__revive"; unset __revive; unset -f __revive_run; }`,
    `      PROMPT_COMMAND="__revive_run;\${PROMPT_COMMAND-}"`,
    `    else eval "$__revive"; unset __revive; fi`,
    `  fi`,
    `  unset __revive_j __revive_status __revive_has`,
    // Shells started from this one know it ran here (see ownShell).
    `  REVIVE_SHELL=$$; export REVIVE_SHELL`,
    `fi`,
    END,
  ].join("\n");
}

/**
 * shellBlock for PowerShell's profile, pwsh 7 and Windows PowerShell 5.1 alike
 * (so: no `??`, no `&&`, and ASCII only, since 5.1 reads a profile without a
 * byte-order mark as the ANSI code page). The same steps: two cheap tests
 * before starting node (a session is remembered here, or hc failed and didn't
 * say, and this isn't a shell started by hand from one that ran this block),
 * then `check`, whose output is PowerShell (resumeScriptPwsh). It runs while the
 * profile loads rather than at the first prompt: PowerShell has no prompt hook
 * to run an interactive program from, and nothing holds the console while a
 * profile runs. Nothing in it may break the shell starting up, so it all sits
 * in a try.
 */
export function pwshBlock(engine = ENGINE) {
  const q = psQuote(engine);
  return [
    BEGIN,
    "# Resume the coding agent a herdr terminal lost to a restart or reboot.",
    "# $env:REVIVE_DEBUG = 1 says why it did or didn't.",
    `if ($env:HC_TERMINAL_ID -and (Test-Path -LiteralPath ${q}) -and (Get-Command node -CommandType Application -ErrorAction Ignore)) {`,
    "  try {",
    "    $__revive_hc = if ($env:REVIVE_HC) { $env:REVIVE_HC } else { 'hc' }",
    // In a scope of its own: with the person's $ErrorActionPreference = 'Stop', an hc that fails would throw.
    '    $__revive_j = (& { $ErrorActionPreference = "Continue"; $PSNativeCommandUseErrorActionPreference = $false; & $__revive_hc get $env:HC_TERMINAL_ID --json 2>$null }) -join "`n"',
    "    if ($__revive_j -notlike '*\"revive.session\"*' -and (-not $LASTEXITCODE -or $LASTEXITCODE -eq 3)) {",
    '      if ($env:REVIVE_DEBUG) { [Console]::Error.WriteLine("revive: nothing remembered on $env:HC_TERMINAL_ID") }',
    "    } elseif ($env:REVIVE_SHELL -and $env:REVIVE_SHELL -eq [string](Get-CimInstance Win32_Process -Filter \"ProcessId=$PID\" -Property ParentProcessId -ErrorAction Ignore).ParentProcessId) {",
    "      if ($env:REVIVE_DEBUG) { [Console]::Error.WriteLine(\"revive: a shell started inside the terminal's own shell\") }",
    "    } else {",
    "      $__revive_enc = [Console]::OutputEncoding",
    "      try {",
    "        [Console]::OutputEncoding = [Text.Encoding]::UTF8",
    `        if ($env:REVIVE_DEBUG) { $__revive = (& node ${q} check --shell $PID --dialect pwsh) -join "\`n" }`,
    `        else { $__revive = (& node ${q} check --shell $PID --dialect pwsh 2>$null) -join "\`n" }`,
    "      } finally { [Console]::OutputEncoding = $__revive_enc }",
    "      if ($__revive) { Invoke-Expression $__revive }",
    "    }",
    "  } catch {",
    '    if ($env:REVIVE_DEBUG) { [Console]::Error.WriteLine("revive: $_") }',
    "  }",
    "  Remove-Variable -Name __revive, __revive_j, __revive_hc, __revive_enc -ErrorAction Ignore",
    "  # Shells started from this one know it ran here.",
    "  $env:REVIVE_SHELL = [string]$PID",
    "}",
    END,
  ].join("\n");
}

/**
 * Adds (or, with remove, takes out) Revive's SessionStart/SessionEnd hooks, in
 * Claude Code's format, which Codex and Factory Droid share. An event that already has exactly Revive's hook is left as it is, wherever
 * it sits: other tools write this file too, and moving Revive's group back to
 * the end each time would rewrite it for nothing. `timeouts` sets an event's
 * timeout (Codex clamps SessionEnd to 3 seconds and warns about more).
 */
export function withHooks(settings, { remove = false, matcher = false, timeouts = {}, agent = null, portable = false } = {}) {
  const out = structuredClone(settings ?? {});
  out.hooks ??= {};
  const command = hookCommand(agent, portable);
  for (const event of EVENTS) {
    const timeout = timeouts[event] ?? 10;
    const ours = (out.hooks[event] ?? []).flatMap((g) => (g.hooks ?? []).filter(isOurs));
    if (!remove && ours.length === 1 && ours[0].command === command && ours[0].timeout === timeout) continue;
    const groups = (out.hooks[event] ?? [])
      .map((g) => ({ ...g, hooks: (g.hooks ?? []).filter((h) => !isOurs(h)) }))
      .filter((g) => g.hooks.length);
    if (!remove) groups.push({ ...(matcher ? { matcher: "" } : {}), hooks: [{ type: "command", command, timeout }] });
    if (groups.length) out.hooks[event] = groups;
    else delete out.hooks[event];
  }
  if (!Object.keys(out.hooks).length) delete out.hooks;
  return out;
}

export const hasHooks = (settings) => EVENTS.every((e) => (settings?.hooks?.[e] ?? []).some((g) => (g.hooks ?? []).some(isOurs)));

/**
 * Droid's standalone `~/.factory/hooks.json` holds the same event map with no
 * `hooks` wrapper around it.
 */
const unwrapped = (fn) => (doc, opts) => fn({ hooks: doc ?? {} }, opts).hooks ?? {};
const withBareHooks = unwrapped(withHooks);
const hasBareHooks = (doc) => hasHooks({ hooks: doc ?? {} });

/**
 * Cursor's `~/.cursor/hooks.json`: `{ version: 1, hooks: { sessionStart:
 * [{ command }], … } }`, camelCase events and no groups. No timeout is
 * written: the docs don't give its unit. Revive's entry, already right, is
 * left where it is.
 */
const CURSOR_EVENTS = ["sessionStart", "sessionEnd"];
export function withCursorHooks(doc, { remove = false } = {}) {
  const out = structuredClone(doc ?? {});
  if (!remove) out.version ??= 1;
  out.hooks ??= {};
  const command = hookCommand("cursor");
  for (const event of CURSOR_EVENTS) {
    const ours = (out.hooks[event] ?? []).filter(isOurs);
    if (!remove && ours.length === 1 && ours[0].command === command) continue;
    const list = (out.hooks[event] ?? []).filter((h) => !isOurs(h));
    if (!remove) list.push({ command });
    if (list.length) out.hooks[event] = list;
    else delete out.hooks[event];
  }
  if (!Object.keys(out.hooks).length) delete out.hooks;
  return out;
}
export const hasCursorHooks = (doc) => CURSOR_EVENTS.every((e) => (doc?.hooks?.[e] ?? []).some(isOurs));

/**
 * Copilot CLI's hooks file, `~/.copilot/hooks/herdr-revive.json`, Revive's
 * own (Copilot reads every `*.json` in that folder): `{ version: 1, hooks:
 * { SessionStart: [{ type: "command", bash, timeoutSec }], … } }`, flat
 * entries with no groups. Entries of anyone else's in it are kept.
 *
 * On Windows Copilot runs an entry's `powershell` command and ignores its
 * `bash` one (checked with copilot 1.0.112), so there the entry has both. The
 * engine is a single-quoted PowerShell word (`psQuote`), so a `$` or a
 * backtick in its path is never expanded.
 */
const isOursCopilot = (h) => [h?.bash, h?.powershell, h?.command].some((command) => isOurs({ command }));
const copilotPowershell = () => `node ${psQuote(ENGINE)} hook --agent copilot`;
export function withCopilotHooks(doc, { remove = false, win = IS_WIN } = {}) {
  const out = structuredClone(doc ?? {});
  if (!remove) out.version ??= 1;
  out.hooks ??= {};
  const bash = hookCommand("copilot");
  const powershell = win ? copilotPowershell() : undefined;
  for (const event of EVENTS) {
    const ours = (out.hooks[event] ?? []).filter(isOursCopilot);
    if (!remove && ours.length === 1 && ours[0].bash === bash && ours[0].powershell === powershell && ours[0].timeoutSec === 10) continue;
    const list = (out.hooks[event] ?? []).filter((h) => !isOursCopilot(h));
    if (!remove) list.push({ type: "command", bash, ...(powershell ? { powershell } : {}), timeoutSec: 10 });
    if (list.length) out.hooks[event] = list;
    else delete out.hooks[event];
  }
  if (!Object.keys(out.hooks).length) delete out.hooks;
  return out;
}
export const hasCopilotHooks = (doc) => EVENTS.every((e) => (doc?.hooks?.[e] ?? []).some(isOursCopilot));

/**
 * Antigravity CLI's `~/.gemini/config/hooks.json` maps group names directly to
 * events, with no `hooks` wrapper (a top-level `hooks` key would load as a
 * group named "hooks"). Revive owns the `revive` group, running at SessionStart
 * and Stop (Stop records sessions that started before install or whose
 * SessionStart timed out, and exits early once recorded).
 */
const AGY_GROUP = "revive";
const AGY_TIMEOUT = 30;
const AGY_EVENTS = ["SessionStart", "Stop"];
export function withAgyHooks(doc, { remove = false } = {}) {
  const out = structuredClone(doc ?? {});
  const command = hookCommand("agy");
  const right = AGY_EVENTS.every((e) => {
    const ours = out[AGY_GROUP]?.[e] ?? [];
    return ours.length === 1 && ours[0].command === command && ours[0].timeout === AGY_TIMEOUT;
  });
  if (!remove && right && Object.keys(out[AGY_GROUP] ?? {}).length === AGY_EVENTS.length) return out;
  delete out[AGY_GROUP];
  if (!remove) out[AGY_GROUP] = Object.fromEntries(AGY_EVENTS.map((e) => [e, [{ type: "command", command, timeout: AGY_TIMEOUT }]]));
  return out;
}
export const hasAgyHooks = (doc) => AGY_EVENTS.every((e) => (doc?.[AGY_GROUP]?.[e] ?? []).some(isOurs));

/** `kind`: the shell whose file it is; PowerShell's get pwshBlock, zsh's and bash's shellBlock. */
export function withShellBlock(text, { remove = false, kind = null } = {}) {
  if (remove && !text.includes(BEGIN)) return text;
  const pattern = new RegExp(`\\r?\\n?${BEGIN}[\\s\\S]*?${END}\\r?\\n?`, "g");
  const stripped = text.replace(pattern, "\n").replace(/\n{3,}$/, "\n\n");
  if (remove) return stripped;
  if (!PS_KINDS.includes(kind)) return `${stripped.replace(/\n*$/, "")}\n\n${shellBlock()}\n`;
  const body = stripped.replace(/[\r\n]*$/, "");
  return `${body}${body ? "\n\n" : ""}${pwshBlock()}\n`;
}

function readJson(path) {
  if (!existsSync(path)) return {};
  const text = readFileSync(path, "utf8");
  if (!text.trim()) return {};
  try { return JSON.parse(text); }
  catch { throw new InvalidJson(path); }
}

class InvalidJson extends Error {
  constructor(path) {
    super(`${path} is not valid JSON; fix it first, Revive won't overwrite it.`);
    this.path = path;
  }
}

const tilde = (path) => (path.startsWith(`${homedir()}/`) || (IS_WIN && path.toLowerCase().startsWith(`${homedir().toLowerCase()}\\`)) ? `~${path.slice(homedir().length)}` : path);

/**
 * Writes a file atomically. The first time Revive changes it, the person's
 * original is copied to `<file>.revive-backup`; later changes keep that copy.
 * A symlinked file (a dotfiles repository) is written where the link points,
 * so the link stays; the file keeps its permissions.
 */
function save(path, text) {
  let target = path;
  try { target = realpathSync(path); } catch { /* not there yet */ }
  mkdirSync(dirname(target), { recursive: true });
  let mode = null;
  if (existsSync(target)) {
    if (readFileSync(target, "utf8") === text) return false;
    mode = statSync(target).mode & 0o7777;
    const backup = `${path}.revive-backup`;
    if (!existsSync(backup)) copyFileSync(target, backup);
  }
  const tmp = `${target}.revive-${process.pid}.tmp`;
  // Created with the file's own permissions, not the umask's: a 0600 settings
  // file (API keys under `env`) must not sit world-readable until the chmod.
  // The chmod stays for bits the umask takes away (0664 under umask 077).
  rmSync(tmp, { force: true });
  writeFileSync(tmp, text, mode !== null ? { mode } : undefined);
  if (mode !== null) chmodSync(tmp, mode);
  renameSync(tmp, target);
  return true;
}

const readText = (path) => (existsSync(path) ? readFileSync(path, "utf8") : "");

function shells(args) {
  const picked = Object.keys(RC).filter((s) => args.includes(`--${s}`));
  if (picked.length) return picked;
  // Windows: the PowerShell herdr-core starts, pwsh 7 when it is installed.
  if (IS_WIN) return [psProfile("pwsh") ? "pwsh" : "powershell"];
  const login = (process.env.SHELL ?? "").split("/").pop();
  return [RC[login] ? login : "zsh"];
}

/**
 * A file's byte-order mark stays as it was. Windows PowerShell 5.1 reads a
 * profile without one as the ANSI code page, so a new 5.1 profile whose block
 * names a non-ASCII path (a user folder like C:\\Users\\joão) gets one. pwsh 7
 * reads UTF-8 either way.
 */
const withBom = (kind, text, { existed, had }) => (had || (kind === "powershell" && !existed && /[^\x00-\x7f]/.test(text)) ? `\ufeff${text}` : text);

/**
 * Whether PowerShell will run a profile at all: with the Restricted or AllSigned
 * execution policy it won't, and Revive's block never runs. Said, not changed:
 * the policy is the person's (or their administrator's) choice.
 */
function executionPolicy() {
  if (!IS_WIN) return null;
  try { return runPsSync("Get-ExecutionPolicy").trim() || null; } catch { return null; }
}
const policyBlocks = (policy) => policy === "Restricted" || policy === "AllSigned";
const policyNote = (policy) => `PowerShell's execution policy is ${policy}, so it won't run your profile and Revive can't resume anything. To allow it: Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`;

/** Codex clamps a SessionEnd hook's timeout to 3 seconds and warns at every start about more. */
const CODEX_HOOKS = { matcher: true, timeouts: { SessionEnd: 3 } };

/**
 * Where each agent's hooks are installed. `files` lists every file they may
 * be in; `target` is the one the agent reads now (Droid reads settings.json's
 * `hooks` only while there is no hooks.json). An agent is installed only when
 * `present`: Claude Code's and Codex's folder is there, Droid's, Cursor's and
 * Copilot's CLI is (not just their folder: Cursor's IDE makes ~/.cursor and
 * reads its hooks.json too). `flag` (`--no-…`) skips it. `own`: the file is
 * Revive's alone, removed whole on uninstall.
 */
const HOOK_TARGETS = {
  // Like Codex: only when Claude Code is there, so a Codex-only setup gets no ~/.claude.
  claude: claudeHookTarget(claudeDir, () => existsSync(claudeDir())),
  // Grok reads the home-level compatibility file even when Claude uses an override.
  grok: claudeHookTarget(grokHookDir, () => hasCli("grok", IS_WIN ? [] : [join(homedir(), ".local", "bin")])),
  codex: {
    dir: codexDir,
    present: () => existsSync(codexDir()),
    flag: "--no-codex",
    trust: "Codex asks to trust new hooks the next time it starts.",
    files: () => [codexHooks()],
    edit: (d, o) => withHooks(d, { ...o, ...CODEX_HOOKS }),
    has: hasHooks,
  },
  droid: {
    dir: factoryDir,
    present: () => existsSync(factoryDir()) && hasCli("droid"),
    flag: "--no-droid",
    files: () => [join(factoryDir(), "hooks.json"), join(factoryDir(), "settings.json")],
    target: (files) => (existsSync(files[0]) ? files[0] : files[1]),
    edit: (d, o, file) => (file.endsWith("hooks.json") ? withBareHooks(d, { ...o, agent: "droid" }) : withHooks(d, { ...o, agent: "droid" })),
    has: (d, file) => (file.endsWith("hooks.json") ? hasBareHooks(d) : hasHooks(d)),
  },
  cursor: {
    dir: cursorDir,
    present: () => hasCli("cursor-agent") || existsSync(join(homedir(), ".local", "share", "cursor-agent")),
    flag: "--no-cursor",
    files: () => [join(cursorDir(), "hooks.json")],
    edit: (d, o) => withCursorHooks(d, o),
    has: hasCursorHooks,
  },
  // The Copilot app and VS Code make ~/.copilot too: the CLI must be there.
  // Homebrew's and npm's folders count, for an app with a short PATH.
  copilot: {
    dir: copilotDir,
    present: () => existsSync(copilotDir()) && hasCli("copilot", ["/opt/homebrew/bin", "/usr/local/bin"]),
    flag: "--no-copilot",
    own: true,
    files: () => [copilotHooks()],
    edit: (d, o) => withCopilotHooks(d, o),
    has: hasCopilotHooks,
  },
  // Antigravity IDE also writes ~/.gemini: require the `agy` CLI.
  agy: {
    dir: () => join(homedir(), ".gemini", "config"),
    present: () => hasCli("agy", IS_WIN ? [join(homedir(), "AppData", "Local", "agy", "bin")] : []),
    flag: "--no-agy",
    files: () => [join(homedir(), ".gemini", "config", "hooks.json")],
    edit: (d, o) => withAgyHooks(d, o),
    has: hasAgyHooks,
  },
};
const targetOf = (h) => (h.target ?? ((files) => files[0]))(h.files());

/**
 * Writes Revive's hooks into one JSON file. A file whose hooks are already
 * right is not written, even when another tool formatted it differently
 * (sorted its keys, say): only a real change rewrites it.
 */
function saveHooks(path, edit) {
  const before = readJson(path);
  const after = edit(before);
  if (existsSync(path) && JSON.stringify(after) === JSON.stringify(before)) return false;
  return save(path, JSON.stringify(after, null, 2) + "\n");
}

async function install(args, remove = false) {
  const changed = [];
  const notes = [];
  for (const [key, h] of Object.entries(HOOK_TARGETS)) {
    // Uninstall still cleans an agent whose CLI is gone, as long as its folder is there.
    if ((h.flag && args.includes(h.flag)) || !(remove ? existsSync(h.dir()) : h.present())) continue;
    const target = targetOf(h);
    try {
      for (const file of h.files()) {
        // Install into the file the agent reads; take Revive out of every other.
        // A file without Revive in it is left as it is, formatting and all.
        const off = remove || file !== target;
        if (off && !readText(file).includes("revive.mjs")) continue;
        // A file of Revive's own goes once nothing is left in it.
        if (off && h.own && !h.edit(readJson(file), { remove: true }, file).hooks) {
          rmSync(file);
          rmSync(`${file}.revive-backup`, { force: true });
          changed.push(file);
          continue;
        }
        if (saveHooks(file, (doc) => h.edit(doc, { remove: off }, file))) {
          changed.push(file);
          if (!off && h.trust) notes.push(h.trust);
        }
      }
    } catch (err) {
      // One unreadable file skips that agent only; the others and the shell go on.
      if (!(err instanceof InvalidJson)) throw err;
      notes.push(`Skipped ${AGENTS[key].name}: ${tilde(err.path)} is not valid JSON; fix it and run ${remove ? "uninstall" : "install"} again.`);
    }
  }
  // A file of someone else's at pi's or omp's path: say so, and still install the rest.
  const warnings = [];
  for (const key of EXTENSION_AGENTS) {
    if (args.includes(EXTENSIONS[key].flag) || !existsSync(EXTENSIONS[key].dir())) continue;
    try {
      if (linkExtension(key, remove)) {
        changed.push(extensionPath(key));
        // omp loads extensions only at start (its docs: modules are never re-evaluated).
        if (!remove) notes.push(`${AGENTS[key].name} loads the extension the next time it starts${key === "pi" ? " (or at /reload)" : ""}.`);
      }
    } catch (err) { warnings.push(err.message); }
  }
  // Muse: a plugin of Revive's own, through Muse's CLI.
  if (!args.includes("--no-muse") && musePresent()) {
    try {
      if (installMuse(remove)) {
        changed.push(museBundle());
        if (!remove) notes.push("Muse loads the plugin the next time a session starts.");
      }
    } catch (err) { warnings.push(`Couldn't ${remove ? "remove" : "install"} the Muse plugin: ${String(err?.stderr || err?.message || err).trim().split("\n")[0]}`); }
  }
  // OpenCode: its TUI loads global plugins listed in cli.json. The folder
  // itself is the "installed" signal, as with Claude Code and Codex; an
  // invalid cli.json is skipped like any other agent's JSON file.
  if (!args.includes("--no-opencode") && existsSync(opencodeDir())) {
    try {
      const result = syncOpencode(remove);
      changed.push(...result.changed);
      if (result.note) notes.push(result.note);
      if (result.warning) warnings.push(result.warning);
    } catch (err) {
      if (err instanceof InvalidJson) {
        notes.push(`Skipped OpenCode: ${tilde(err.path)} is not valid JSON; fix it and run ${remove ? "uninstall" : "install"} again.`);
      } else {
        warnings.push(err.message);
      }
    }
  }
  if (!args.includes("--no-shell")) {
    const kindOf = (rc) => Object.keys(RC).find((k) => RC[k]() === rc) ?? null;
    for (const rc of remove ? ALL_RC() : shells(args).map((s) => RC[s]()).filter(Boolean)) {
      if (remove && !existsSync(rc)) continue;
      const kind = kindOf(rc);
      const before = readText(rc);
      const next = withShellBlock(before.replace(/^﻿/, ""), { remove, kind });
      if (save(rc, withBom(kind, next, { existed: existsSync(rc), had: before.startsWith("﻿") }))) changed.push(rc);
    }
    if (IS_WIN && !remove) {
      const policy = executionPolicy();
      if (policyBlocks(policy)) warnings.push(policyNote(policy));
    }
    // An earlier version put bash's block into another file (a login file,
    // on Linux): only one bash file keeps it.
    if (!remove && !IS_WIN && shells(args).includes("bash")) {
      const keep = RC.bash();
      for (const rc of [...BASH_LOGIN.map((f) => join(homedir(), f)), join(homedir(), ".bashrc")]) {
        if (rc === keep || !existsSync(rc) || !readText(rc).includes(BEGIN)) continue;
        if (save(rc, withShellBlock(readText(rc), { remove: true }))) changed.push(rc);
      }
    }
  }
  // Last, the sessions already running that `adopt` could remember: said,
  // never done. Install also runs on every update and from the dialog, and
  // writes nothing but its own files.
  if (!remove) {
    try {
      const n = await unremembered();
      if (n) notes.push(unrememberedNote(n));
    } catch (err) {
      warnings.push(`Couldn't count the running sessions Revive doesn't remember: ${hcFailure(err)}. revive.mjs adopt --dry-run lists them.`);
    }
  }
  process.stdout.write(changed.length ? `${remove ? "Removed from" : "Updated"}:\n${changed.map((p) => `  ${p}`).join("\n")}\n` : "Nothing to change.\n");
  // On stdout, beside what did change: the dialog shows that output as its note.
  for (const line of notes) process.stdout.write(`${line}\n`);
  for (const line of warnings) process.stderr.write(`${line}\n`);
}

/**
 * How many running sessions `adopt` would remember, or null when hc isn't
 * asked: only while the terminal's herdr-core answers, since an `hc` that
 * finds no core starts one.
 */
async function unremembered() {
  if (!(await coreUp())) return null;
  return (await adoptRunning({ dry: true })).filter((r) => r.fields).length;
}

const unrememberedNote = (n) => `${n} running session${n === 1 ? " isn't" : "s aren't"} remembered yet: revive.mjs adopt --dry-run lists ${n === 1 ? "it" : "them"}, and revive.mjs adopt remembers ${n === 1 ? "it" : "them"}.`;

/** Why an `hc` call failed, in one line. */
const hcFailure = (err) => (err?.code === "ENOENT" ? `${hcBin()} isn't on PATH` : String(err?.stderr || err?.message || err).trim().split("\n")[0]);

/**
 * Links pi's or omp's extension to the mod's, or, with remove, takes out that
 * link. An extension already there (this link, or a copy something else
 * manages) is left alone, and so is anything else by that name: it isn't
 * Revive's to replace.
 */
function linkExtension(key, remove, win = IS_WIN) {
  const target = extensionPath(key);
  const source = EXTENSIONS[key].source;
  const real = (p) => { try { return realpathSync(p); } catch { return null; } };
  if (remove) {
    if (win && readText(target) === extensionStub(key)) { rmSync(target); return true; }
    if (!lstatSync(target, { throwIfNoEntry: false })?.isSymbolicLink() || real(target) !== real(source)) return false;
    rmSync(target);
    return true;
  }
  if (isExtension(key, target)) return false;
  const existing = lstatSync(target, { throwIfNoEntry: false });
  // A missing destination has no marker to establish ownership. Even a path
  // that looks like Revive's may belong to another tool: leave the link intact.
  if (existing?.isSymbolicLink() && !existsSync(target)) {
    throw new Error(`${target} is a dangling symlink to ${JSON.stringify(readlinkSync(target))}; Revive can't verify that it owns this ${AGENTS[key].name} extension link and won't replace it. Check its destination; if it is a stale Revive link, remove only this symlink and run revive.mjs install again.`);
  }
  if (existing) throw new Error(`${target} is not Revive's ${AGENTS[key].name} extension; Revive won't replace it.`);
  mkdirSync(dirname(target), { recursive: true });
  // Windows makes links only for administrators (or in Developer Mode): there,
  // a one-line file that loads the mod's extension stands in for the link.
  if (win) writeFileSync(target, extensionStub(key));
  else symlinkSync(source, target);
  return true;
}

/**
 * The stand-in for the link on Windows: its first line holds the marker, so it
 * counts as Revive's extension, and it loads the mod's own file, whose
 * `import.meta.url` still finds the engine next to it.
 */
const extensionStub = (key) => `// ${EXTENSIONS[key].marker} (Windows: a file that loads it, since making a link needs administrator rights)\nexport { default } from ${JSON.stringify(pathToFileURL(EXTENSIONS[key].source).href)};\n`;

/** Links OpenCode's TUI plugin, or takes out the link Revive made. */
function linkOpencodePlugin(remove, win = IS_WIN) {
  const target = opencodePlugin();
  const real = (p) => { try { return realpathSync(p); } catch { return null; } };
  if (remove) {
    if (win && readText(target) === opencodeStub()) { rmSync(target); return true; }
    if (!lstatSync(target, { throwIfNoEntry: false })?.isSymbolicLink() || real(target) !== real(OPENCODE_SOURCE)) return false;
    rmSync(target);
    return true;
  }
  if (isOpencodePlugin(target)) return false;
  const existing = lstatSync(target, { throwIfNoEntry: false });
  if (existing?.isSymbolicLink() && !existsSync(target)) {
    throw new Error(`${target} is a dangling symlink to ${JSON.stringify(readlinkSync(target))}; Revive can't verify that it owns this OpenCode plugin and won't replace it. Check its destination; if it is a stale Revive link, remove only this symlink and run revive.mjs install again.`);
  }
  if (existing) throw new Error(`${target} is not Revive's OpenCode plugin; Revive won't replace it.`);
  mkdirSync(dirname(target), { recursive: true });
  if (win) writeFileSync(target, opencodeStub());
  else symlinkSync(OPENCODE_SOURCE, target);
  return true;
}

/** Installs or removes OpenCode's plugin link and its entry in cli.json. */
function syncOpencode(remove) {
  const file = opencodeCli();
  const doc = readJson(file);
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) throw new Error(`${tilde(file)} isn't a JSON object; fix it and run ${remove ? "uninstall" : "install"} again.`);
  if (doc.plugins !== undefined && !Array.isArray(doc.plugins)) throw new Error(`${tilde(file)}: plugins is not an array; fix it and run ${remove ? "uninstall" : "install"} again.`);
  const before = Array.isArray(doc.plugins) ? doc.plugins : [];
  const after = remove
    ? before.filter((entry) => entry !== OPENCODE_ENTRY)
    : before.includes(OPENCODE_ENTRY) ? before : [...before, OPENCODE_ENTRY];
  let linked = false;
  if (remove) {
    linked = linkOpencodePlugin(true);
    // A different plugin can occupy the same configured path.
    if (!linked && lstatSync(opencodePlugin(), { throwIfNoEntry: false })) return { changed: [] };
    if (linked) { try { rmdirSync(opencodePluginDir()); } catch { /* not empty or gone */ } }
  } else {
    // Refuse to add the entry while another tool's file sits at our path.
    try { linked = linkOpencodePlugin(false); }
    catch (err) { return { changed: [], warning: err.message }; }
  }
  const changed = [];
  if (linked) changed.push(opencodePlugin());
  if (JSON.stringify(before) !== JSON.stringify(after) || (doc.plugins === undefined && !remove)) {
    if (save(file, JSON.stringify({ ...doc, plugins: after }, null, 2) + "\n")) changed.push(file);
  }
  return { changed, note: !remove && changed.length ? "OpenCode loads the plugin the next time it starts." : null };
}

export function doctorReport() {
  const safe = (fn) => { try { return fn(); } catch { return false; } };
  // Per agent: true or false, or null for an agent that isn't installed.
  const hooks = Object.fromEntries(Object.entries(HOOK_TARGETS).map(([key, h]) => {
    if (!h.present()) return [key, null];
    const file = targetOf(h);
    return [key, safe(() => h.has(readJson(file), file))];
  }));
  const report = {
    engine: ENGINE,
    ...hooks,
    ...Object.fromEntries(EXTENSION_AGENTS.map((key) => [key, existsSync(EXTENSIONS[key].dir()) ? safe(() => isExtension(key, extensionPath(key))) : null])),
    // A short wait: the panel asks for this on every refresh.
    muse: musePresent() ? safe(() => Boolean(museState(5_000)?.trusted)) : null,
    opencode: existsSync(opencodeDir()) ? safe(() => {
      const plugins = readJson(opencodeCli()).plugins;
      return isOpencodePlugin(opencodePlugin()) && Array.isArray(plugins) && plugins.includes(OPENCODE_ENTRY);
    }) : null,
    shell: Object.fromEntries(Object.entries(RC).map(([s, rc]) => [s, safe(() => { const f = rc(); return Boolean(f) && readText(f).includes(BEGIN); })])),
  };
  // Windows: whether PowerShell runs a profile at all (see executionPolicy).
  if (IS_WIN) report.executionPolicy = executionPolicy();
  return report;
}

// ── main ────────────────────────────────────────────────────────────────────

const COMMANDS = {
  // agy expects a JSON object on a hook's stdout regardless of outcome.
  hook: { run: async (a) => { try { await hook(a); } finally { if (hintOf(a) === "agy") process.stdout.write("{}\n"); } }, quiet: true },
  settle: { run: (a) => settle(a), quiet: true },
  watch: { run: (a) => watch(a), quiet: true },
  check: { run: check, quiet: true },
  failed: { run: failed, quiet: true },
  list: { run: list },
  recovery: { run: recovery },
  "worktree-create": { run: async (args) => json(await submitWorktree(args)) },
  "worktree-dismiss": { run: async args => json(await dismissWorktree(args)) },
  "worktree-status": { run: async (args) => json(await worktreeStatus(args)) },
  resume: { run: resume },
  "snapshot-save": { run: async ([name]) => json(await captureSnapshot(name)) },
  "snapshot-list": { run: () => json(listSnapshots()) },
  "snapshot-show": { run: ([id]) => json(readSnapshot(id)) },
  "snapshot-delete": { run: ([id]) => deleteSnapshot(id) },
  "snapshot-prepare": { run: async (args) => json(await prepareSnapshotEntry(...args)) },
  "snapshot-can-submit": { run: async ([id, index, token]) => json(await submissionRequest(id, index, token)) },
  "snapshot-ack": { run: ([agent, session, token]) => {
    if (!snapshotAgent(agent) || !snapshotId(session, agent) || !token) throw new Error("Invalid pending request.");
    json({ status: releaseOpen(agent, session, token, { acknowledge: true }) });
  } },
  "snapshot-release": { run: ([agent, session, token]) => {
    if (!snapshotAgent(agent) || !snapshotId(session, agent) || !token) throw new Error("Invalid pending request.");
    json({ status: releaseOpen(agent, session, token) });
  } },
  forget: { run: forget },
  auto: { run: auto },
  restore: { run: restore },
  adopt: { run: adopt },
  "update-install": { run: async ([tag]) => json(await launchUpdate(dirname(ENGINE), dirname(dirname(dirname(ENGINE))), "update", tag)) },
  "update-rollback": { run: async () => json(await launchUpdate(dirname(ENGINE), dirname(dirname(dirname(ENGINE))), "rollback")) },
  "update-status": { run: () => json(updateStatus(dirname(ENGINE), dirname(dirname(dirname(ENGINE))))) },
  "update-recover": { run: () => json(recoverUpdate(dirname(ENGINE), dirname(dirname(dirname(ENGINE))))) },
  install: { run: (a) => install(a) },
  uninstall: { run: (a) => install(a, true) },
  doctor: { run: doctor },
  messages: { run: messages },
  broadcast: { run: broadcast },
};

async function main() {
  const [name, ...args] = process.argv.slice(2);
  const cmd = COMMANDS[name];
  if (!Object.hasOwn(COMMANDS, name)) {
    process.stderr.write(`usage: revive.mjs ${Object.keys(COMMANDS).join("|")}\n`);
    process.exit(2);
  }
  try {
    await cmd.run(args);
  } catch (err) {
    if (cmd.quiet) {
      // Quiet commands never fail an agent or a shell; REVIVE_DEBUG=1 still says why they stopped.
      if (process.env.REVIVE_DEBUG) process.stderr.write(`revive ${name}: ${err?.stack ?? err}\n`);
      // No such terminal is nothing to report: a program started from one, such as an editor, keeps its HC_TERMINAL_ID.
      if (name === "hook" && args.includes("--report") && !noTerminal(err)) process.exitCode = 1;
      return;
    }
    process.stderr.write(`${err?.message ?? err}\n`);
    process.exit(1);
  }
}

// Run as a program, not when the tests import it (a linked mod folder resolves through the link).
const real = (p) => { try { return realpathSync(p); } catch { return p; } };
if (process.argv[1] && real(ENGINE) === real(process.argv[1])) await main();
