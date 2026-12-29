// The updater is copied outside the installed mod before it runs. Herdr may
// reload or close the view while the worker is replacing the directory.
import { createHash, randomUUID } from "node:crypto";
import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { execFile, spawn } from "node:child_process";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { homedir } from "node:os";

const REPO = "dmazlum/herdr-revive";
const API = `https://api.github.com/repos/${REPO}`;
const RAW = `https://raw.githubusercontent.com/${REPO}`;
const PREFIX = "mods/revive/";
const VERSION = /^(?:v)?(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/;
const ID = /^[a-f0-9]{40}$/;
const MAX_FILE = 4 * 1024 * 1024;
const MAX_TOTAL = 20 * 1024 * 1024;
const MAX_FILES = 256;
const run = promisify(execFile);
const self = fileURLToPath(import.meta.url);
const readJson = path => JSON.parse(readFileSync(path, "utf8"));
const noLinkDir = path => { const s = lstatSync(path); if (!s.isDirectory() || s.isSymbolicLink()) throw Error(`Not a regular directory: ${path}`); };
const ensureDir = path => { try { mkdirSync(path, { mode: 0o700 }); } catch (e) { if (e.code !== "EEXIST") throw e; } noLinkDir(path); };
const semver = tag => { if (!VERSION.test(tag)) throw Error("Invalid release version."); return tag.replace(/^v/, ""); };
const newer = (a, b) => { const x = semver(a).split(".").map(BigInt), y = semver(b).split(".").map(BigInt); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]; return false; };
function versionAt(path) { noLinkDir(path); const manifest = readJson(join(path, "mod.json")); if (manifest.title !== "Revive") throw Error("Not a Revive installation."); return semver(manifest.version); }

// Do not extract archives or execute downloaded scripts to fetch them. Only
// regular, bounded files in the release's exact Git tree are accepted. Git's
// blob hash detects corruption/wrong files; HTTPS trusts GitHub as publisher.
function safePath(path) {
  return path.split("/").every(p => p && p !== "." && p !== ".." && !/[^A-Za-z0-9._-]/.test(p) && !/[. ]$/.test(p) && !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(p));
}
export function blobHash(bytes) { return createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex"); }
export function releaseFiles(tree) {
  if (tree?.truncated || !Array.isArray(tree?.tree)) throw Error("Incomplete release tree.");
  const seen = new Set(), files = [];
  let size = 0;
  for (const entry of tree.tree) {
    if (typeof entry?.path !== "string" || !entry.path.startsWith(PREFIX)) continue;
    const name = entry.path.slice(PREFIX.length);
    if (!safePath(name) || seen.has(name.toLowerCase())) throw Error("Unsafe or duplicate release path.");
    seen.add(name.toLowerCase());
    if (entry.type === "tree" && entry.mode === "040000") continue;
    if (entry.type !== "blob" || !["100644", "100755"].includes(entry.mode) || !ID.test(entry.sha) || !Number.isSafeInteger(entry.size) || entry.size < 0 || entry.size > MAX_FILE) throw Error("Unsupported release file.");
    size += entry.size;
    if (size > MAX_TOTAL || files.length >= MAX_FILES) throw Error("Release is too large.");
    files.push({ name, sha: entry.sha, size: entry.size });
  }
  if (!["mod.json", "main.js", "revive.mjs", "package.json", "lib/update.js", "lib/install-update.js"].every(name => files.some(f => f.name === name))) throw Error("Release is missing required files.");
  return files;
}
async function get(url, fetcher, limit) {
  const r = await fetcher(url, { redirect: "error", signal: AbortSignal.timeout(20_000), headers: { "User-Agent": "herdr-revive", Accept: "application/vnd.github+json" } });
  if (!r.ok) throw Error(`GitHub download failed (${r.status}).`);
  const chunks = []; let size = 0;
  for await (const chunk of r.body) { size += chunk.length; if (size > limit) throw Error("Download exceeds size limit."); chunks.push(chunk); }
  return Buffer.concat(chunks);
}
export async function fetchRelease(tag, stage, fetcher = fetch) {
  semver(tag);
  const getJson = async url => JSON.parse((await get(url, fetcher, MAX_FILE)).toString("utf8"));
  const release = await getJson(`${API}/releases/tags/${encodeURIComponent(tag)}`);
  if (release.tag_name !== tag || release.draft || release.prerelease) throw Error("Not a published stable release.");
  const commit = await getJson(`${API}/commits/${encodeURIComponent(tag)}`);
  const treeId = commit?.commit?.tree?.sha;
  if (!ID.test(commit.sha) || !ID.test(treeId)) throw Error("Unable to pin the release commit.");
  const tree = await getJson(`${API}/git/trees/${treeId}?recursive=1`);
  if (tree.sha !== treeId) throw Error("Unexpected Git tree for the release.");
  const files = releaseFiles(tree);
  for (let i = 0; i < files.length; i += 6) await Promise.all(files.slice(i, i + 6).map(async file => {
    const bytes = await get(`${RAW}/${commit.sha}/${PREFIX}${file.name.split("/").map(encodeURIComponent).join("/")}`, fetcher, file.size);
    if (bytes.length !== file.size || blobHash(bytes) !== file.sha) throw Error(`Integrity check failed: ${file.name}`);
    const path = join(stage, ...file.name.split("/"));
    mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, bytes, { flag: "wx", mode: 0o644 });
  }));
  if (versionAt(stage) !== semver(tag)) throw Error("Release manifest version does not match the tag.");
  return commit.sha;
}

// All staged files, backups, and the worker live beside mods, on the same
// filesystem. Never replace a linked installation, repository checkout, or a
// folder outside the app home. The caller provides the actual app home.
function paths(target, appHome) {
  if (!isAbsolute(target) || !isAbsolute(appHome)) throw Error("Expected absolute installation paths.");
  target = resolve(target); appHome = resolve(appHome);
  const mods = join(appHome, "mods");
  if (dirname(target) !== mods || basename(target) === "." || existsSync(join(appHome, ".git"))) throw Error("Updates require an installed Revive mod, not a checkout.");
  noLinkDir(appHome); noLinkDir(mods);
  if (existsSync(target)) { noLinkDir(target); if (realpathSync(target) !== join(realpathSync(mods), basename(target))) throw Error("Linked mod installations must be updated manually."); }
  const parent = join(appHome, ".revive-updates"), root = join(parent, basename(target));
  return { target, parent, root, lock: join(root, "lock"), state: join(root, "status.json") };
}
function writeState(p, value) { const tmp = join(p.root, `status-${randomUUID()}.tmp`); writeFileSync(tmp, JSON.stringify(value), { flag: "wx", mode: 0o600 }); renameSync(tmp, p.state); }
function stateAt(p) { try { return readJson(p.state); } catch (e) { if (e.code === "ENOENT") return null; throw e; } }
function validRun(value) { return typeof value === "string" && /^[a-f0-9-]{36}$/.test(value); }
function backupFor(p, id) { if (!validRun(id)) throw Error("Invalid backup reference."); const dir = join(p.root, id); noLinkDir(dir); return join(dir, "previous"); }
function pidAlive(pid) { if (!Number.isSafeInteger(pid) || pid <= 0) return false; try { process.kill(pid, 0); return true; } catch (e) { return e.code !== "ESRCH"; } }
function lockOwner(p) {
  try { noLinkDir(p.lock); const owner = readJson(join(p.lock, "owner.json")); if (!validRun(owner.id) || !Number.isFinite(owner.started)) throw Error("Invalid update lock."); return owner; }
  catch (error) { if (error.code === "ENOENT" && !existsSync(p.lock)) return null; throw error; }
}
// Atomically publish a nonempty directory. A second rename cannot replace it.
// Retire into the same fixed, nonempty transaction directory so two recovery
// processes cannot accidentally remove the next operation's lock.
function releaseLock(p, id) {
  if (lockOwner(p)?.id !== id) throw Error("Update lock is no longer owned by this operation.");
  renameSync(p.lock, join(p.root, id, "released-lock"));
}
function abandoned(owner, s) {
  if (!owner) return false;
  const matching = s?.id === owner.id;
  const started = matching ? s.started : owner.started;
  const pid = matching ? (s.pid ?? owner.pid) : owner.pid;
  return Date.now() - started > 30_000 && !pidAlive(pid);
}
export function updateStatus(target, appHome) {
  const p = paths(target, appHome), s = stateAt(p), owner = lockOwner(p);
  if (abandoned(owner, s)) return { ...s, status: "interrupted", message: s?.id === owner.id && s.status !== "running" ? "The update finished but its lock remained. Recover to clear the lock without changing the installation." : "Update was interrupted. The backup is retained; see the manual recovery instructions." };
  return s;
}

// WSL may mount Windows volumes anywhere, not just /mnt. The translated drive
// path identifies a Windows installation; a native Linux install keeps its path.
export async function checkMod(path, { platform = process.platform, env = process.env, command = run } = {}) {
  let bin = platform === "win32" ? "herdr-app.exe" : "herdr-app";
  if (platform === "linux" && (env.WSL_DISTRO_NAME || env.WSL_INTEROP)) {
    const windows = (await command("wslpath", ["-w", path], { timeout: 5000 })).stdout.trim();
    if (/^[a-z]:[\\/]/i.test(windows)) { path = windows; bin = "herdr-app.exe"; }
  }
  await command(bin, ["check", path], { timeout: 60_000, windowsHide: true });
}
async function doctor(path) {
  const { stdout } = await run(process.execPath, [join(path, "revive.mjs"), "doctor"], { timeout: 60_000, windowsHide: true });
  const report = JSON.parse(stdout);
  if (!report || typeof report.engine !== "string" || !report.shell || typeof report.shell !== "object") throw Error("Invalid doctor report.");
  return Object.entries(report).filter(([k, value]) => k !== "shell" && value === false).map(([k]) => k);
}

// Apply and verify. Only the mod directory is renamed; no hooks, sessions,
// terminal processes, keyboard shortcuts, or other user settings are edited.
export async function replaceMod({ target, stage, backup, expected, desired, check = checkMod, health = doctor, rename = renameSync }) {
  if (versionAt(target) !== expected || versionAt(stage) !== desired) throw Error("Installation or staged version changed.");
  if (existsSync(backup)) throw Error("Backup already exists.");
  await check(stage);
  if (versionAt(target) !== expected) throw Error("Installation changed during validation.");
  rename(target, backup);
  let moved = false;
  try {
    rename(stage, target); moved = true;
    if (versionAt(target) !== desired) throw Error("Installed version is not the requested one.");
    await check(target);
    return await health(target);
  } catch (error) {
    try { if (moved) rename(target, stage); rename(backup, target); }
    catch (restore) { throw Error(`Update failed; automatic rollback also failed. Backup: ${backup}. ${restore.message}`); }
    throw Object.assign(Error(`Previous version restored: ${error.message}`), { rolledBack: true });
  }
}

export async function launchUpdate(target, appHome = join(homedir(), ".config", "herdr-app"), operation, tag) {
  const p = paths(target, appHome);
  versionAt(p.target); ensureDir(p.parent); ensureDir(p.root);
  const id = randomUUID(), dir = join(p.root, id), worker = join(dir, "worker.mjs"), pending = join(dir, "pending-lock");
  mkdirSync(dir, { mode: 0o700 }); mkdirSync(pending, { mode: 0o700 });
  const owner = { id, started: Date.now(), pid: process.pid };
  writeFileSync(join(pending, "owner.json"), JSON.stringify(owner), { flag: "wx", mode: 0o600 });
  try {
    if (existsSync(p.lock)) throw Error("An update is already running or was interrupted. Check its status before retrying.");
    renameSync(pending, p.lock);
  } catch (e) { rmSync(dir, { recursive: true, force: true }); if (["EEXIST", "ENOTEMPTY", "EPERM"].includes(e.code)) throw Error("An update is already running or was interrupted. Check its status before retrying."); throw e; }
  let s;
  try {
    const installed = versionAt(p.target), prev = stateAt(p);
    if (operation === "update" && !newer(tag, installed)) throw Error("The requested release is not newer.");
    if (operation !== "update" && operation !== "rollback") throw Error("Unknown update operation.");
    if (operation === "rollback" && (!prev?.backup || versionAt(backupFor(p, prev.backup)) === installed)) throw Error("No previous version is available.");
    copyFileSync(self, worker);
    s = { status: "running", ...owner, operation, installed, tag: operation === "update" ? tag : versionAt(backupFor(p, prev.backup)), backup: prev?.backup ?? null, rollbackVersion: prev?.rollbackVersion ?? null, message: "Preparing update…" };
    writeState(p, s);
    const child = spawn(process.execPath, [worker, "--worker", p.target, resolve(appHome), id], { detached: true, windowsHide: true, stdio: "ignore" });
    await new Promise((yes, no) => { child.once("spawn", yes); child.once("error", no); });
    child.unref();
    return s;
  } catch (e) { if (s) writeState(p, { ...s, status: "failed", message: e.message }); releaseLock(p, id); throw e; }
}

async function worker(target, appHome, id) {
  const p = paths(target, appHome), s = stateAt(p);
  if (s?.id !== id || s.status !== "running" || !validRun(id)) throw Error("Update request no longer current.");
  const dir = join(p.root, id); noLinkDir(dir); if (lockOwner(p)?.id !== id) throw Error("Update lock no longer belongs to this worker.");
  const backup = join(dir, "previous");
  try {
    const stage = s.operation === "rollback" ? backupFor(p, s.backup) : join(dir, "staged");
    writeState(p, { ...s, pid: process.pid, message: "Downloading and verifying release…" });
    if (s.operation === "update") { mkdirSync(stage, { mode: 0o700 }); await fetchRelease(s.tag, stage); }
    writeState(p, { ...s, pid: process.pid, message: "Validating and replacing Revive…" });
    const missing = await replaceMod({ target: p.target, stage, backup, expected: s.installed, desired: semver(s.tag) });
    writeState(p, { ...s, pid: process.pid, status: "complete", backup: id, rollbackVersion: s.installed, message: `Revive ${semver(s.tag)} is installed.${missing.length ? " Review Install for unconfigured agents." : ""}` });
  } catch (e) {
    writeState(p, { ...s, pid: process.pid, status: "failed", rolledBack: e.rolledBack === true, message: String(e.message ?? e) });
  } finally { releaseLock(p, id); }
}

/** Explicit crash recovery: never touch a live worker. The journal names the
 * original directory within the transaction. Preserve any partially installed
 * candidate rather than deleting it. Normal failures roll back automatically. */
export function recoverUpdate(target, appHome) {
  const p = paths(target, appHome), s = stateAt(p), owner = lockOwner(p);
  if (!abandoned(owner, s)) throw Error("No interrupted update can safely be recovered.");
  if (s?.id !== owner.id) {
    // The launcher stopped before publishing a new request, so nothing was moved.
    versionAt(p.target); releaseLock(p, owner.id); return s;
  }
  if (s.status === "complete" || s.status === "failed") {
    // A completed transaction must not be undone merely to clear its lock.
    const expected = s.status === "complete" ? semver(s.tag) : s.installed;
    if (versionAt(p.target) !== expected) throw Error("Installation does not match the finished update; use manual recovery.");
    releaseLock(p, s.id); return s;
  }
  if (s.status !== "running") throw Error("Unknown interrupted update state.");
  const backup = backupFor(p, s.id);
  if (existsSync(backup)) {
    if (versionAt(backup) !== s.installed) throw Error("Backup version does not match the journal.");
    // A rollback consumes the previous transaction's backup as its stage.
    // Return that candidate to its original location before restoring the
    // current installation, so the recorded Restore operation remains usable.
    const failed = s.operation === "rollback" ? backupFor(p, s.backup) : join(dirname(backup), "interrupted-candidate");
    if (existsSync(p.target)) {
      const candidateVersion = versionAt(p.target);
      if (s.operation === "rollback" && candidateVersion !== semver(s.tag)) throw Error("Rollback candidate version does not match the journal.");
      if (existsSync(failed)) throw Error("Recovery candidate already exists; use manual recovery.");
      renameSync(p.target, failed);
    }
    if (s.operation === "rollback" && versionAt(failed) !== semver(s.tag)) throw Error("Rollback candidate version does not match the journal.");
    renameSync(backup, p.target);
  } else if (versionAt(p.target) !== s.installed) throw Error("Original installation could not be located.");
  const result = { ...s, status: "failed", rolledBack: true, message: "Interrupted update recovered. Previous version restored." };
  writeState(p, result); releaseLock(p, s.id); return result;
}
if (process.argv[1] && resolve(process.argv[1]) === resolve(self)) {
  if (process.argv[2] === "--worker") await worker(...process.argv.slice(3)).catch(error => { process.stderr.write(String(error.message ?? error)); process.exitCode = 1; });
  else if (process.argv[2] === "--recover") {
    try { process.stdout.write(JSON.stringify(recoverUpdate(...process.argv.slice(3))) + "\n"); }
    catch (error) { process.stderr.write(String(error.message ?? error)); process.exitCode = 1; }
  }
}
