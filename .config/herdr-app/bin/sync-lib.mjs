// Copies a shared source file into mod folders and keeps the copies current. A mod cannot
// import from outside its folder, so shared code (lib/buvis-lib.js, mods/ship-it/data.js) is
// copied. Line 1 of each copy is the header; the body after it is the source, byte for byte.
//
//   bin/sync-lib                      update every stale copy, one mod at a time
//   bin/sync-lib add <source> <mod>.. create the copy of a source in mods
//   bin/sync-lib status               one line per copy; exit 1 unless all are current
//
// Exit: 0 all current, 1 a copy was refused or is not current, 2 usage error.
import { createHash } from "node:crypto";
import * as nodeFs from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HEADER = /^\/\/ sync-lib: copy of (\S+) sha256:([0-9a-f]{64})\. Edit the source, then run bin\/sync-lib\.$/;
const header = (source, hash) => `// sync-lib: copy of ${source} sha256:${hash}. Edit the source, then run bin/sync-lib.\n`;
const sha = (buf) => createHash("sha256").update(buf).digest("hex");

// The home of the app: HERDR_APP_HOME, else the parent of bin/.
export const appRoot = () => process.env.HERDR_APP_HOME || dirname(dirname(fileURLToPath(import.meta.url)));

// A source is a path inside the app home: no absolute path, no `..`.
function checkSource(source) {
  if (!source || source.startsWith("/") || source.split("/").includes("..")) throw new Error(`Not a path inside the app home: ${source}`);
}
function checkMod(root, mod, fs) {
  if (!/^[A-Za-z0-9_.-]+$/.test(mod) || mod.startsWith(".") || !fs.existsSync(join(root, "mods", mod))) throw new Error(`No mod folder: mods/${mod}`);
}

// { header: {source, hash} | null, body: Buffer } of a file's bytes.
function split(buf) {
  const end = buf.indexOf(0x0a);
  const first = (end < 0 ? buf : buf.subarray(0, end)).toString("utf8");
  const match = HEADER.exec(first);
  // A first line that claims to be a header but does not parse (CRLF, reworded) is damaged, not unmanaged.
  return { header: match ? { source: match[1], hash: match[2] } : null, damaged: !match && first.startsWith("// sync-lib:"), body: end < 0 ? Buffer.alloc(0) : buf.subarray(end + 1) };
}

// The state of one copy against its source. A body that equals the source but has an older header
// hash is `stale`: a rewrite changes only the header.
function stateOf(root, { header: h, body }, fs) {
  let source;
  try { checkSource(h.source); source = fs.readFileSync(join(root, h.source)); } catch { return "orphan"; }
  if (sha(body) !== h.hash) return body.equals(source) ? "stale" : "edited";
  return body.equals(source) ? "current" : "stale";
}

// Every managed copy: [{ copy, source, state }], `copy` and `source` relative to the home.
export function scanCopies(root, fs = nodeFs) {
  const found = [];
  const mods = fs.readdirSync(join(root, "mods"), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
  for (const mod of mods) {
    const files = fs.readdirSync(join(root, "mods", mod), { withFileTypes: true }).filter((f) => f.isFile() && f.name.endsWith(".js")).map((f) => f.name).sort();
    for (const name of files) {
      const parts = split(fs.readFileSync(join(root, "mods", mod, name)));
      if (parts.damaged) found.push({ copy: `mods/${mod}/${name}`, source: "?", state: "edited" });
      else if (parts.header) found.push({ copy: `mods/${mod}/${name}`, source: parts.header.source, state: stateOf(root, parts, fs) });
    }
  }
  return found;
}

// Writes the new text of each copy of one mod to a hidden temp file (Herdr does not reload on it),
// reads each back, then renames each over its copy. Any failure before the renames removes the
// temp files and leaves the mod unchanged.
function replaceAll(root, jobs, fs) {
  const temps = [];
  try {
    for (const { copy, source } of jobs) {
      const text = fs.readFileSync(join(root, source));
      const out = Buffer.concat([Buffer.from(header(source, sha(text))), text]);
      const temp = join(root, dirname(copy), `.${basename(copy)}.sync-tmp`);
      temps.push({ temp, copy: join(root, copy) });
      fs.writeFileSync(temp, out);
      if (!fs.readFileSync(temp).equals(out)) throw new Error(`Read-back differs: ${copy}`);
    }
  } catch (e) {
    for (const { temp } of temps) fs.rmSync(temp, { force: true });
    throw e;
  }
  for (const { temp, copy } of temps) fs.renameSync(temp, copy);
}

// Updates every stale copy. A mod with an `edited` or `orphan` copy is left whole.
export function syncAll(root, fs = nodeFs) {
  const written = [], refused = [];
  const byMod = new Map();
  for (const c of scanCopies(root, fs)) {
    const mod = c.copy.split("/")[1];
    byMod.set(mod, [...(byMod.get(mod) ?? []), c]);
  }
  for (const copies of byMod.values()) {
    const bad = copies.filter((c) => c.state === "edited" || c.state === "orphan");
    if (bad.length) { refused.push(...bad.map(({ copy, state }) => ({ copy, state }))); continue; }
    const stale = copies.filter((c) => c.state === "stale");
    if (!stale.length) continue;
    try {
      replaceAll(root, stale, fs);
      written.push(...stale.map((c) => c.copy));
    } catch {
      refused.push(...stale.map(({ copy }) => ({ copy, state: "failed" })));
    }
  }
  return { written, refused };
}

// Creates (or adopts) the copy of `source` in mods/<mod>. An existing target is accepted only when
// its text equals the source, or it is a current or stale copy of the same source.
export function addCopy(root, source, mod, fs = nodeFs) {
  checkSource(source);
  checkMod(root, mod, fs);
  const text = fs.readFileSync(join(root, source));
  if (split(text).header || split(text).damaged) throw new Error(`Refused: ${source} is itself a copy`);
  const copy = `mods/${mod}/${basename(source)}`;
  const target = join(root, copy);
  if (copy === source) throw new Error(`Refused: ${source} is the source, not a copy`);
  if (fs.existsSync(target)) {
    const bytes = fs.readFileSync(target);
    const parts = split(bytes);
    const same = parts.header ? parts.header.source === source && stateOf(root, parts, fs) !== "edited" : bytes.equals(text);
    if (!same) throw new Error(`Refused: ${copy} is not a copy of ${source}`);
  }
  replaceAll(root, [{ copy, source }], fs);
  return copy;
}

function main(argv) {
  const root = appRoot();
  const [command, ...rest] = argv;
  if (command === "status" && !rest.length) {
    const copies = scanCopies(root);
    for (const c of copies) console.log(`${c.state} ${c.copy} <- ${c.source}`);
    return copies.every((c) => c.state === "current") ? 0 : 1;
  }
  if (command === "add" && rest.length >= 2) {
    const [source, ...mods] = rest;
    let code = 0;
    for (const mod of mods) {
      try { console.log(`added ${addCopy(root, source, mod)}`); } catch (e) { console.error(e.message); code = 1; }
    }
    return code;
  }
  if (command === undefined) {
    const { written, refused } = syncAll(root);
    for (const copy of written) console.log(`updated ${copy}`);
    for (const { copy, state } of refused) console.error(`refused (${state}): ${copy}`);
    const notCurrent = scanCopies(root).some((c) => c.state !== "current");
    return refused.length || notCurrent ? 1 : 0;
  }
  console.error("Usage: sync-lib [status | add <source> <mod>...]");
  return 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(nodeFs.realpathSync(process.argv[1])).href) process.exitCode = main(process.argv.slice(2));
