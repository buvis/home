// Says which lines of a mod are local edits (lines not in the mod's baseline), and proves later that only
// those lines changed.
//
//   bin/local-edits <mod>...              print the local lines of each mod, as JSON
//   bin/local-edits --save <path> <mod>.. write a snapshot of the baseline lines that each file holds
//   bin/local-edits --verify <path>       exit 1 and print each baseline line that is lost
//
// Baseline of a mod, first match: (1) `cloned_from.name` in its mod.json: mods/<that name>/;
// (2) forks.json: `git show <commit>:<path>/<file>` in ~/.cache/hmod-merge/<owner>__<repo>.git;
// (3) ~/.local/state/herdr-mod-updater/sources.json: the same. It never fetches.
// Lines are compared by exact text; a line of only whitespace is ignored.
// Exit: 0 ok, 1 a line is lost, 2 a mod has no baseline, a cache or commit is missing, or usage.
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const MANAGED = "// sync-lib: copy of ";

export class NoBaseline extends Error {}

export const appRoot = () => process.env.HERDR_APP_HOME || dirname(dirname(fileURLToPath(import.meta.url)));

const readJson = (path) => { try { return JSON.parse(fs.readFileSync(path, "utf8")); } catch { return null; } };

// Every .js file of a mod, relative to it. Skips hidden entries, node_modules, *.d.ts and managed copies.
function modFiles(dir, base = "") {
  const out = [];
  for (const e of fs.readdirSync(join(dir, base), { withFileTypes: true })) {
    if (e.name.startsWith(".") || e.name === "node_modules") continue;
    const rel = base ? `${base}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...modFiles(dir, rel));
    else if (e.name.endsWith(".js") && !e.name.endsWith(".d.ts") && !fs.readFileSync(join(dir, rel), "utf8").startsWith(MANAGED)) out.push(rel);
  }
  return out.sort();
}

function gitBaseline(home, entry, label) {
  const [owner, repo] = entry.repo.split("/");
  const gitDir = join(home, ".cache", "hmod-merge", `${owner}__${repo}.git`);
  if (!fs.existsSync(gitDir)) throw new NoBaseline(`${label}: no cache ${gitDir}`);
  const git = (...args) => execFileSync("git", ["--git-dir", gitDir, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  try { git("cat-file", "-e", `${entry.commit}^{commit}`); } catch { throw new NoBaseline(`${label}: commit ${entry.commit} is not in ${gitDir}`); }
  return (file) => { try { return git("show", `${entry.commit}:${entry.path}/${file}`); } catch { return null; } };
}

// { kind: "clone" | "fork" | "hmod", label, read(file) -> text | null }
export function baselineOf(root, mod, home = homedir()) {
  const modJson = readJson(join(root, "mods", mod, "mod.json"));
  const from = modJson?.cloned_from?.name;
  if (from) {
    const dir = join(root, "mods", from);
    if (!fs.existsSync(dir)) throw new NoBaseline(`${mod}: shipped mod ${from} is missing`);
    return { kind: "clone", label: `mods/${from}`, read: (file) => { try { return fs.readFileSync(join(dir, file), "utf8"); } catch { return null; } } };
  }
  const fork = readJson(join(root, "forks.json"))?.[mod];
  if (fork) return { kind: "fork", label: `${fork.repo}@${fork.commit}`, read: gitBaseline(home, fork, mod) };
  const hmod = readJson(join(home, ".local/state/herdr-mod-updater/sources.json"))?.[mod];
  if (hmod) return { kind: "hmod", label: `${hmod.repo}@${hmod.commit}`, read: gitBaseline(home, hmod, mod) };
  throw new NoBaseline(`${mod}: no baseline (no cloned_from, fork or hmod entry)`);
}

const linesOf = (text) => text.split("\n").filter((l) => l.trim());

// { baseline, files: { file: { local: [line], kept: n } | "local file" } }
export function localEdits(root, mod, home) {
  const base = baselineOf(root, mod, home);
  const files = {};
  for (const file of modFiles(join(root, "mods", mod))) {
    const shipped = base.read(file);
    if (shipped === null) { files[file] = "local file"; continue; }
    const known = new Set(linesOf(shipped));
    const lines = linesOf(fs.readFileSync(join(root, "mods", mod, file), "utf8"));
    files[file] = { local: lines.filter((l) => !known.has(l)), kept: lines.filter((l) => known.has(l)).length };
  }
  return { baseline: base.label, files };
}

// { mod: { file: { line: count } } }: the baseline lines that each file holds.
export function snapshot(root, mods, home) {
  const out = {};
  for (const mod of mods) {
    const base = baselineOf(root, mod, home);
    out[mod] = {};
    for (const file of modFiles(join(root, "mods", mod))) {
      const shipped = base.read(file);
      if (shipped === null) continue;
      const known = new Set(linesOf(shipped));
      const counts = {};
      for (const l of linesOf(fs.readFileSync(join(root, "mods", mod, file), "utf8"))) if (known.has(l)) counts[l] = (counts[l] ?? 0) + 1;
      out[mod][file] = counts;
    }
  }
  return out;
}

// The lost lines: [{ mod, file, line, want, have }].
export function verify(root, snap) {
  const lost = [];
  for (const [mod, files] of Object.entries(snap)) {
    for (const [file, counts] of Object.entries(files)) {
      const path = join(root, "mods", mod, file);
      const have = {};
      if (fs.existsSync(path)) for (const l of linesOf(fs.readFileSync(path, "utf8"))) have[l] = (have[l] ?? 0) + 1;
      for (const [line, want] of Object.entries(counts)) if ((have[line] ?? 0) < want) lost.push({ mod, file, line, want, have: have[line] ?? 0 });
    }
  }
  return lost;
}

function main(argv) {
  const root = appRoot();
  const args = [...argv];
  const take = (flag) => { const i = args.indexOf(flag); if (i < 0) return null; const [, value] = args.splice(i, 2); return value ?? ""; };
  try {
    const verifyPath = take("--verify");
    const savePath = take("--save");
    if (verifyPath !== null) {
      if (!verifyPath || args.length || savePath !== null) throw Object.assign(new Error("Usage: local-edits --verify <path>"), { usage: true });
      const lost = verify(root, JSON.parse(fs.readFileSync(verifyPath, "utf8")));
      for (const l of lost) console.log(`lost ${l.mod}/${l.file} (${l.have}/${l.want}): ${l.line}`);
      return lost.length ? 1 : 0;
    }
    if (!args.length || args.some((a) => a.startsWith("-"))) throw Object.assign(new Error("Usage: local-edits [--save <path>] <mod>... | --verify <path>"), { usage: true });
    if (savePath !== null) {
      if (!savePath) throw Object.assign(new Error("Usage: local-edits --save <path> <mod>..."), { usage: true });
      const snap = snapshot(root, args);
      fs.mkdirSync(dirname(savePath), { recursive: true });
      fs.writeFileSync(savePath, `${JSON.stringify(snap, null, 1)}\n`);
      return 0;
    }
    console.log(JSON.stringify(Object.fromEntries(args.map((m) => [m, localEdits(root, m)])), null, 1));
    return 0;
  } catch (e) {
    console.error(e.message);
    return 2;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) process.exitCode = main(process.argv.slice(2));
