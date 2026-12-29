// Local snapshot storage and the allowlist for snapshot launches.
import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { execFileSync } from "node:child_process";
import { linkSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { AGENTS, validId, sessionIdentity } from "./core.js";
import { powerShellEnv } from "./powershell.js";

const uuid = (s) => typeof s === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(s);
const clean = (value, limit) => typeof value === "string" && value.length > 0 && value.length <= limit
  && !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(value);
export const snapshotFolder = (cwd, win = process.platform === "win32") => clean(cwd, 4096)
  && (win ? /^[a-z]:[/\\]/i.test(cwd) && !/[:*?"<>|]/.test(cwd.slice(2)) : cwd.startsWith("/"));
export const snapshotAgent = (agent) => typeof agent === "string" && Object.hasOwn(AGENTS, agent);
// Snapshot restores only accept structured session identifiers. The general
// hook record can hold older opaque selectors that are unsuitable for export.
export const snapshotId = (id, agent) => validId(id) && (uuid(id.toLowerCase()) ||
  (agent === "omp" && /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/.test(id)));
export const terminalAddress = (s) => typeof s === "string" && /^t[0-9a-z]{1,32}$/.test(s) ? s : null;
export const workspaceLabel = (s) => clean(s, 100) && /^[\p{L}\p{N} _./-]+$/u.test(s) ? s : null;
// Exact CLI identifiers only. Custom and newly released models fall back to the agent's default.
const models = {
  claude: new Set(["opus", "sonnet", "haiku", "claude-opus-4-6", "claude-sonnet-4-6", "claude-haiku-4-5-20251001"]),
  codex: new Set(["gpt-5", "gpt-5-codex", "gpt-5.1-codex", "gpt-5.2", "gpt-5.2-codex", "gpt-5.3-codex", "gpt-5.4", "gpt-5.4-mini", "gpt-5.5"]),
  pi: new Set(["anthropic/claude-opus-4-6", "anthropic/claude-sonnet-4-6", "openai/gpt-5.4"]),
  omp: new Set(["anthropic/claude-opus-4-6", "anthropic/claude-sonnet-4-6", "openai/gpt-5.4"]),
  cursor: new Set(["auto", "gpt-5", "sonnet-4.6", "opus-4.6"]),
  copilot: new Set(["claude-opus-4.6", "claude-sonnet-4.6", "claude-haiku-4.5", "gpt-5.4", "gpt-5.3-codex", "gemini-3-pro-preview"]),
  grok: new Set(["grok-code-fast-1", "grok-4", "grok-4.1-fast"]),
};
const effort = /^(off|minimal|low|medium|high|xhigh|max)$/;
const thinking = /^(off|minimal|low|medium|high|xhigh)$/;
const switches = new Set(["--no-daemon", "--no-tools", "--no-extensions", "--no-skills"]);
const values = { "--reasoning-effort": effort, "--effort": effort, "--thinking": thinking };

export function snapshotFlags(agent, flags) {
  if (!snapshotAgent(agent)) return [];
  const allowed = AGENTS[agent].carry;
  const selected = new Map();
  for (let i = 0; i < flags.length; i++) {
    const word = flags[i];
    if (typeof word !== "string") continue;
    const equals = word.indexOf("=");
    const flag = equals < 0 ? word : word.slice(0, equals);
    if (!Object.hasOwn(allowed, flag)) continue;
    if (equals < 0 && switches.has(flag) && allowed[flag] === 0) selected.set(flag, [flag]);
    if (allowed[flag] !== 1) continue;
    const value = equals < 0 ? flags[++i] : word.slice(equals + 1);
    const option = flag === "-m" ? "--model" : flag;
    const supported = option === "--model" ? models[agent]?.has(value)
      : Object.hasOwn(values, option) && clean(value, 80) && values[option].test(value);
    if (Object.hasOwn(allowed, option) && supported) {
      selected.set(option, [option, value]);
    }
  }
  return [...selected.values()].flat();
}

const reasons = new Set([null, "invalid-session", "unsafe-folder", "extra-environment", "extension-disabled", "unverified-store", "missing-session"]);
function validEntry(entry) {
  if (!entry || typeof entry !== "object") return false;
  const { agent, session, cwd, flags, terminal, workspace, git, reason } = entry;
  return Object.keys(entry).length === 8
    && (agent === null || snapshotAgent(agent)) && (session === null || (agent !== null && snapshotId(session, agent)))
    && (cwd === null || snapshotFolder(cwd)) && (terminal === null || terminalAddress(terminal))
    && (workspace === null || workspaceLabel(workspace))
    && (git === null || (Object.keys(git).length === 2 && snapshotFolder(git.worktree) && clean(git.ref, 256)))
    && reasons.has(reason) && (reason !== null || (agent && session && cwd))
    && Array.isArray(flags) && JSON.stringify(flags) === JSON.stringify(agent ? snapshotFlags(agent, flags) : []);
}

const limit = 8 * 1024 * 1024;
const stateDir = (kind = "snapshots") => {
  const xdg = process.env.XDG_STATE_HOME;
  const base = snapshotFolder(xdg) ? xdg : join(homedir(), ".local", "state");
  return resolve(base, "herdr-revive", kind);
};
const win = process.platform === "win32";
const WIN_PRIVATE = `
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$p = $env:REVIVE_SNAPSHOT_PATH
$target = $env:REVIVE_SNAPSHOT_TARGET -eq '1'
$depth = 0
function Reject($reason) {
  [Console]::Error.WriteLine("Snapshot ACL check at depth $depth failed ($reason)")
  exit 1
}
$me = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
# Current user, SYSTEM, Administrators and the Windows servicing account.
$trusted = @($me, 'S-1-5-18', 'S-1-5-32-544', 'S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464')
if ([IO.DriveInfo]::new([IO.Path]::GetPathRoot($p)).DriveType -ne 'Fixed') { Reject 'drive' }
while ($p) {
  $item = Get-Item -LiteralPath $p -Force
  if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { Reject 'reparse point' }
  $acl = Get-Acl -LiteralPath $p
  $owner = $acl.GetOwner([Security.Principal.SecurityIdentifier]).Value
  if ($trusted -notcontains $owner) { Reject 'owner' }
  $descriptor = [Security.AccessControl.RawSecurityDescriptor]::new($acl.GetSecurityDescriptorBinaryForm(), 0)
  if ($null -eq $descriptor.DiscretionaryAcl) { Reject 'missing DACL' }
  foreach ($ace in $descriptor.DiscretionaryAcl) {
    if ($ace -isnot [Security.AccessControl.CommonAce] -or $ace.IsCallback) { Reject 'unsupported ACE' }
    if ($ace.AceQualifier -ne 'AccessAllowed' -or $trusted -contains $ace.SecurityIdentifier.Value) { continue }
    if ($target -and $ace.AccessMask) { Reject 'shared target' }
    # Ancestor rights that let another user replace a path or change its ACL.
    # Windows PowerShell 5.1 cannot apply -band directly to the byte-backed AceFlags enum.
    if (!([int]$ace.AceFlags -band [int][Security.AccessControl.AceFlags]::InheritOnly) -and
        ($ace.AccessMask -band 0x500D0040)) { Reject "ancestor rights $($ace.AccessMask)" }
  }
  $target = $false
  $depth++
  $p = [IO.Path]::GetDirectoryName($p)
}
`;

// Always Windows PowerShell 5.1, which every Windows has.
const windowsPowerShell = () => join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");

// `patient`: once more, with longer, when it times out: at boot every shell asks at once.
// Only up to 45 s in all: the post-reboot message is worth a short wait, never holding up a resume.
function privateWindowsPath(path, target = true, { patient = false } = {}) {
  if (!snapshotFolder(path, true)) return false;
  const exe = windowsPowerShell();
  for (const timeout of patient ? [15_000, 30_000] : [15_000]) {
    try {
      execFileSync(exe,
        ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(WIN_PRIVATE, "utf16le").toString("base64")], {
          env: powerShellEnv(exe, { REVIVE_SNAPSHOT_PATH: path, REVIVE_SNAPSHOT_TARGET: target ? "1" : "0" }),
          stdio: ["ignore", "ignore", process.env.REVIVE_DEBUG ? "inherit" : "ignore"], windowsHide: true, timeout,
        });
      return true;
    } catch (err) { if (err.code !== "ETIMEDOUT") return false; }
  }
  return false;
}

export const privateMode = (path, st, opts) => win ? privateWindowsPath(path, true, opts) : st.uid === process.getuid() && !(st.mode & 0o077);
function privateFile(path, max = limit) {
  const st = lstatSync(path);
  if (!st.isFile() || st.size > max || !privateMode(path, st)) throw new Error("Unsafe snapshot file.");
  return readFileSync(path);
}

// A private child can still be replaced from a writable parent. Sticky
// directories such as /tmp protect entries owned by us or root. The reboot
// messages file (lib/messages.js) is held to the same rules.
export function checkParents(dir) {
  const parents = [];
  for (let p = dirname(dir); ; p = dirname(p)) {
    parents.push(p);
    if (p === dirname(p)) break;
  }
  for (const p of parents.reverse()) {
    const st = lstatSync(p, { throwIfNoEntry: false });
    if (!st) break;
    if (!st.isDirectory() || (st.uid !== 0 && st.uid !== process.getuid()) ||
        ((st.mode & 0o022) && !(st.mode & 0o1000))) {
      throw new Error("The snapshot directory is not private.");
    }
  }
}

function directory(create = false, kind = "snapshots") {
  return privateDirectory(stateDir(kind), create);
}

export function privateDirectory(dir, create) {
  if (!win) checkParents(dir);
  if (create) {
    if (win) {
      let parent = dirname(dir);
      while (true) {
        try { lstatSync(parent); break; }
        catch (err) {
          if (err.code !== "ENOENT" || dirname(parent) === parent) throw err;
          parent = dirname(parent);
        }
      }
      if (!privateWindowsPath(parent, false)) throw new Error("The snapshot directory is not private.");
    }
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    if (!win) checkParents(dir);
  }
  const st = lstatSync(dir);
  if (!st.isDirectory() || !privateMode(dir, st)) throw new Error("The snapshot directory is not private.");
  return dir;
}

export function atomicWrite(dir, destination, contents, exclusive = false) {
  const temporary = join(dir, `.${randomUUID()}.tmp`);
  try {
    if (win) {
      writeFileSync(temporary, "", { flag: "wx" });
      if (!privateWindowsPath(temporary)) throw new Error("Unsafe snapshot file.");
      writeFileSync(temporary, contents);
    } else {
      writeFileSync(temporary, contents, { mode: 0o600, flag: "wx" });
    }
    if (exclusive) linkSync(temporary, destination);
    else renameSync(temporary, destination);
  } finally {
    rmSync(temporary, { force: true });
  }
}

function worktreeJournalName(socket, address, previous) {
  if (!terminalAddress(address)) throw new Error("Select a local source terminal.");
  const key = previous ? [socket, address, previous] : [socket, address];
  return createHash("sha256").update(JSON.stringify(key)).digest("hex") + ".json";
}

export function readWorktreeJournal(socket, address, id) {
  let dir;
  try {
    dir = directory(false, "worktree-forks");
  } catch (err) {
    if (err.code !== "ENOENT") throw err;
    return null;
  }
  // Each request has one exclusive successor slot. Older requests remain
  // readable for retries, and updating one cannot overwrite its successor.
  let latest = null;
  while (true) {
    const name = worktreeJournalName(socket, address, latest?.preview.id);
    let record;
    try {
      record = JSON.parse(privateFile(join(dir, name)).toString());
    } catch (err) {
      if (err.code !== "ENOENT") throw err;
      return id ? null : latest;
    }
    if (!uuid(record.preview?.id) || record.previous !== latest?.preview.id) {
      throw new Error("Invalid worktree journal.");
    }
    if (record.preview.id === id) return record;
    latest = record;
  }
}

export function writeWorktreeJournal(socket, address, record, exclusive) {
  const name = worktreeJournalName(socket, address, record.previous);
  const dir = directory(true, "worktree-forks");
  atomicWrite(dir, join(dir, name), JSON.stringify(record), exclusive);
}

function signingKey(dir, create = false) {
  const path = join(dir, ".key");
  if (create) {
    try { return signingKey(dir); }
    catch (err) { if (err.code !== "ENOENT") throw err; }
    try { atomicWrite(dir, path, randomBytes(32), true); }
    catch (err) { if (err.code !== "EEXIST") throw err; }
  }
  const key = privateFile(path, 32);
  if (key.length !== 32) throw new Error("Invalid snapshot key.");
  return key;
}

const sign = (key, snapshot) => createHmac("sha256", key).update(JSON.stringify(snapshot)).digest();
const file = (dir, id) => {
  if (!uuid(id)) throw new Error("Invalid snapshot ID.");
  return join(dir, `${id}.json`);
};

export function validateSnapshotName(name) {
  if (!clean(name, 80) || name !== name.trim()) throw new Error("Enter a snapshot name of 1–80 characters.");
}

export function saveSnapshot(name, entries) {
  validateSnapshotName(name);
  if (!entries.length) throw new Error("There are no eligible sessions to save.");
  const snapshot = { version: 1, id: randomUUID(), name, created: new Date().toISOString(), entries };
  if (!entries.every(validEntry)) throw new Error("The snapshot contains invalid session metadata.");
  const dir = directory(true);
  const data = JSON.stringify({ snapshot, signature: sign(signingKey(dir, true), snapshot).toString("hex") });
  if (Buffer.byteLength(data) > limit) throw new Error("The snapshot is too large.");
  atomicWrite(dir, file(dir, snapshot.id), data);
  return snapshot;
}

export function readSnapshot(id, dir = directory()) {
  const path = file(dir, id);
  try {
    const { snapshot, signature } = JSON.parse(privateFile(path));
    if (!snapshot || !/^[a-f0-9]{64}$/.test(signature) ||
        !timingSafeEqual(sign(signingKey(dir), snapshot), Buffer.from(signature, "hex")) ||
        snapshot.version !== 1 || snapshot.id !== id || !clean(snapshot.name, 80) ||
        !Number.isFinite(Date.parse(snapshot.created)) || !Array.isArray(snapshot.entries) ||
        !snapshot.entries.length || !snapshot.entries.every(validEntry)) throw new Error();
    return snapshot;
  } catch {
    throw new Error("This snapshot is missing, damaged, or has been edited.");
  }
}

export function listSnapshots() {
  let dir;
  try { dir = directory(); }
  catch (err) { if (err.code === "ENOENT") return []; throw err; }
  return readdirSync(dir).filter((name) => name.endsWith(".json") && uuid(name.slice(0, -5))).map((name) => {
    const id = name.slice(0, -5);
    try {
      const { name, created, entries } = readSnapshot(id, dir);
      return { id, name, created, count: entries.length };
    } catch {
      return { id, invalid: true };
    }
  }).sort((a, b) => (b.created ?? "").localeCompare(a.created ?? ""));
}

export function deleteSnapshot(id) {
  unlinkSync(file(directory(), id));
}

// One private, exclusive ticket per agent/session, across snapshots and app
// windows. The recording hook clears it even if the dialog has since closed.
const ticketName = (agent, session) => ".opening-" +
  createHash("sha256").update(sessionIdentity(agent, session)).digest("hex");

const lockWait = new Int32Array(new SharedArrayBuffer(4));
const ownerName = /^([1-9][0-9]*)\.(\d+)\.([a-f0-9-]{36})$/;
const started = Math.round(Date.now() - process.uptime() * 1000);
const ownerPrefix = `${process.pid}.${started}.`;

function sameOwner(match) {
  const pid = Number(match[1]);
  try { process.kill(pid, 0); }
  catch (err) { if (err.code === "ESRCH") return false; }
  try {
    const exe = win ? windowsPowerShell() : "/bin/ps";
    const options = { encoding: "utf8", timeout: 3000, windowsHide: true,
      env: powerShellEnv(exe, { LC_ALL: "C" }), stdio: ["ignore", "pipe", "ignore"] };
    const start = win
      ? Number(execFileSync(exe,
        ["-NoProfile", "-NonInteractive", "-Command", `([DateTimeOffset](Get-Process -Id ${pid}).StartTime).ToUnixTimeMilliseconds()`], options))
      : Date.parse(execFileSync(exe, ["-p", String(pid), "-o", "lstart="], options).trim());
    // A PID assigned after the original engine started belongs to a new owner.
    return !Number.isFinite(start) || start <= Number(match[2]) + 1000;
  } catch { return true; }
}

function removeIfPresent(remove, path, ignored = []) {
  try { remove(path); }
  catch (err) { if (err.code !== "ENOENT" && !ignored.includes(err.code)) throw err; }
}

function clearAbandonedLock(lock) {
  let owners;
  try { owners = readdirSync(lock); }
  catch (err) { if (err.code === "ENOENT") return; throw err; }
  if (owners.length === 1) {
    const owner = ownerName.exec(owners[0]);
    if (!owner) return;
    if (sameOwner(owner)) return;
    removeIfPresent(unlinkSync, join(lock, owner[0]));
  }
  // Only remove an empty directory. Another contender may already have
  // published its own lock, whose unique owner marker must stay in place.
  if (owners.length <= 1) removeIfPresent(rmdirSync, lock, ["ENOTEMPTY", "EEXIST"]);
}

function withTicketLock(path, action) {
  const lock = path + ".lock";
  const owner = ownerPrefix + randomUUID();
  const temporary = `${lock}-${owner}`;
  const deadline = performance.now() + 1_000;
  mkdirSync(temporary, { mode: 0o700 });
  try {
    writeFileSync(join(temporary, owner), "", { mode: 0o600, flag: "wx" });
    for (;;) {
      try {
        // Publish the owner and lock together. A non-empty lock directory
        // cannot be replaced by a competing rename.
        renameSync(temporary, lock);
        break;
      } catch (err) {
        const contention = ["EEXIST", "ENOTEMPTY"].includes(err.code)
          || (win && ["EPERM", "EACCES"].includes(err.code));
        if (!contention) throw err;
        clearAbandonedLock(lock);
        if (performance.now() >= deadline) throw new Error("The snapshot session is busy. Try again.");
        Atomics.wait(lockWait, 0, 0, 10);
      }
    }
    try { return action(); }
    finally {
      removeIfPresent(unlinkSync, join(lock, owner));
      removeIfPresent(rmdirSync, lock, ["ENOTEMPTY", "EEXIST"]);
    }
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
}

export function reserveOpen(agent, session) {
  const dir = directory();
  const path = join(dir, ticketName(agent, session));
  return withTicketLock(path, () => {
    if (lstatSync(path, { throwIfNoEntry: false })) {
      const pending = privateFile(path, 96).toString();
      const ready = /^ready:(\d+)\.([a-f0-9-]{36})$/.exec(pending);
      if (ready) return Date.now() <= Number(ready[1]) ? { preparing: true } : { pending: ready[2] };
      const owner = ownerName.exec(pending);
      if (owner) {
        return sameOwner(owner) ? { preparing: true } : { pending: owner[3] };
      }
      if (!uuid(pending)) throw new Error("Damaged pending request.");
      return { pending };
    }
    const token = randomUUID();
    atomicWrite(dir, path, ownerPrefix + token);
    return { token };
  });
}

// The preparing process owns the ticket until the inventory check returns.
// The dialog may submit synchronously only within this handoff window.
// A lost dialog leaves a clearable reservation, never an automatic retry.
export function readyOpen(agent, session, token) {
  const dir = directory();
  const path = join(dir, ticketName(agent, session));
  return withTicketLock(path, () => {
    if (privateFile(path, 96).toString() !== ownerPrefix + token) throw new Error("Reservation changed.");
    const launchBy = Date.now() + 30_000;
    atomicWrite(dir, path, `ready:${launchBy}.${token}`);
    return launchBy;
  });
}

// A hook may have retired the ticket while the dialog awaited preparation.
export function canSubmit(agent, session, token) {
  if (!snapshotAgent(agent) || !snapshotId(session, agent) || !uuid(token)) return false;
  const path = join(directory(), ticketName(agent, session));
  return withTicketLock(path, () => {
    if (!lstatSync(path, { throwIfNoEntry: false })) return false;
    const ready = /^ready:(\d+)\.([a-f0-9-]{36})$/.exec(privateFile(path, 96).toString());
    return Boolean(ready && ready[2] === token && Date.now() <= Number(ready[1]));
  });
}

export function releaseOpen(agent, session, token, { acknowledge = false } = {}) {
  const name = ticketName(agent, session);
  if (!lstatSync(join(stateDir(), name), { throwIfNoEntry: false })) return "absent";
  const path = join(directory(), name);
  return withTicketLock(path, () => {
    if (!lstatSync(path, { throwIfNoEntry: false })) return "absent";
    if (token !== undefined) {
      const current = privateFile(path, 96).toString();
      if (!uuid(token) || (current !== token && !current.endsWith("." + token))) return "replaced";
      if (acknowledge) {
        atomicWrite(dirname(path), path, token);
        return "acknowledged";
      }
    }
    unlinkSync(path);
    return "released";
  });
}
