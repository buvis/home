// Display hints only. The host broker reviews the actual operation before the PIN.
import { closeSync, constants, fstatSync, openSync, readSync, realpathSync } from "node:fs";
import { basename, resolve } from "node:path";
import { fileURLToPath } from "node:url";

function clean(value) {
  return value.replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim().slice(0, 512);
}

const checks = [
  [/\bpush\b[^\n;]*(?:--force|-f\b)|\breset\s+--hard\b/, "History may be overwritten. Stop and confirm the exact branch and recovery point."],
  [/\b(?:rm|unlink|rmdir)\s|\bdelete\b/, "Files or records may be deleted. Check the target paths and recovery copy."],
  [/\b(?:sudo|chmod|chown|security)\s/, "Privileges or access may change. Check the account and permissions."],
  [/\b(?:curl|wget|scp|ssh|rsync)\s/, "Data may cross machines. Check the destination and what leaves this computer."],
  [/\bpush\b/, "A push may publish commits. Check the remote, branch and exact changes."],
  [/\bcommit\b/, "A commit may include staged work. Check which files and lines it includes."],
  [/\b(?:install|cp|mv|ditto)\s/, "Files may be installed or replaced. Check the destination and previous version."],
];

function inspect(req, script, root) {
  const path = script ? resolve(req.cwd, req.argv[1]) : null;
  let content = null;
  if (path?.startsWith(root + "/") && /\.(sh|bash|mjs|js|py)$/.test(path)) {
    try {
      if (realpathSync(path) === path) content = readSmall(path);
    } catch (error) {
      if (!["ENOENT", "ELOOP", "EACCES", "EPERM", "ENOTDIR"].includes(error.code)) throw error;
    }
  }
  const scan = [req.argv.join(" "), content].join("\n");
  const effects = checks.filter(([pattern]) => pattern.test(scan)).map(([, message]) => message);
  const scope = content !== null ? "Command and script text" : script ? "Command only. Script unavailable" : "Command only";
  return { exe: clean(req.argv[0]), script: path && clean(path), unread: !!path && content === null, effects, scope };
}

export function load(id, directory) {
  if (!/^[a-f0-9]{32}$/.test(id ?? "")) return null;
  try {
    const req = JSON.parse(readSmall(`${directory}/${id}.json`));
    if (req?.id !== id || !Array.isArray(req.argv) || !req.argv.length ||
        !req.argv.every(arg => typeof arg === "string" && !arg.includes("\0")) || typeof req.reason !== "string" ||
        typeof req.cwd !== "string" || !req.cwd.startsWith("/") || req.cwd.includes("\0")) return null;
    return req;
  } catch (error) {
    if (error instanceof SyntaxError || ["ENOENT", "ELOOP", "EACCES", "EPERM"].includes(error.code)) return null;
    throw error;
  }
}

export function preview(id, directory, detail = false, root = fileURLToPath(new URL("../../docs/dev/tmp", import.meta.url))) {
  const req = load(id, directory);
  if (!req) return null;
  try {
    const [exe, arg] = req.argv;
    const name = basename(exe);
    // Never echo inline code, environment values or arbitrary command arguments.
    const script = /^(bash|sh|zsh|python[0-9.]*|node)$/.test(name) && arg && !arg.startsWith("-");
    const inline = ["-c", "-lc", "-e", "--eval"].includes(arg) && /^(bash|sh|zsh|python[0-9.]*|node)$/.test(name);
    const program = inline ? name + " · inline code" : script ? `${name} ${basename(arg)}` : name + (arg ? " …" : "");
    return { ...(detail ? inspect(req, script, root) : {}), program: clean(program), reason: clean(req.reason), cwd: clean(req.cwd) };
  } catch (error) {
    if (error instanceof SyntaxError || ["ENOENT", "ELOOP", "EACCES", "EPERM"].includes(error.code)) return null;
    throw error;
  }
}

export function readSmall(path) {
  let fd;
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.uid !== process.getuid() || stat.size > 65536) return null;
    const bytes = Buffer.alloc(stat.size);
    if (readSync(fd, bytes) !== stat.size) return null;
    return bytes.toString();
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

if (import.meta.main) {
  const dir = `/private/tmp/warrant-${process.getuid()}/requests`;
  const detail = process.argv[2] === "--review";
  const ids = process.argv.slice(detail ? 3 : 2);
  console.log(JSON.stringify(Object.fromEntries(ids.map(id => [id, preview(id, dir, detail)]))));
}
