// bin/local-edits.mjs against a temp folder used as the app home and the user home.
// Run: node --test tests/local-edits.test.mjs
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { localEdits, snapshot, verify } from "../bin/local-edits.mjs";

const CLI = fileURLToPath(new URL("../bin/local-edits.mjs", import.meta.url));

function put(root, path, text) {
  fs.mkdirSync(dirname(join(root, path)), { recursive: true });
  fs.writeFileSync(join(root, path), text);
}
function home(t) {
  const root = fs.mkdtempSync(join(tmpdir(), "local-edits-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}
const cli = (root, ...args) => spawnSync("node", [CLI, ...args], { encoding: "utf8", env: { ...process.env, HERDR_APP_HOME: root, HOME: root } });

// A bare repository at the cache path of owner/repo, with one commit holding `files`; returns the commit.
function bare(root, repo, files) {
  const [owner, name] = repo.split("/");
  const gitDir = join(root, ".cache/hmod-merge", `${owner}__${name}.git`);
  const work = join(root, "work");
  fs.mkdirSync(work, { recursive: true });
  const git = (...a) => execFileSync("git", ["-C", work, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { encoding: "utf8" });
  git("init", "-q");
  for (const [path, text] of Object.entries(files)) put(work, path, text);
  git("add", "-A");
  git("commit", "-q", "-m", "x");
  const commit = git("rev-parse", "HEAD").trim();
  fs.mkdirSync(dirname(gitDir), { recursive: true });
  execFileSync("git", ["clone", "-q", "--bare", work, gitDir]);
  return commit;
}

function clone(root) {
  put(root, "mods/shipped/main.js", "import a from 'a';\nconst x = 1;\nconst y = 2;\n");
  put(root, "mods/my-clone/mod.json", JSON.stringify({ cloned_from: { name: "shipped", version: "1" } }));
  put(root, "mods/my-clone/main.js", "import a from 'a';\nconst x = 1;\nconst y = ring();\n");
}

test("clone_baseline_is_the_shipped_mod", (t) => {
  const root = home(t);
  clone(root);
  put(root, "mods/my-clone/extra.js", "export const e = 1;\n");
  const { baseline, files } = localEdits(root, "my-clone", root);
  assert.equal(baseline, "mods/shipped");
  assert.deepEqual(files["main.js"], { local: ["const y = ring();"], kept: 2 });
  assert.equal(files["extra.js"], "local file");
});

test("fork_baseline_is_the_recorded_commit", (t) => {
  const root = home(t);
  const commit = bare(root, "own/repo", { "mods/m/main.js": "const a = 1;\nconst b = 2;\n" });
  put(root, "forks.json", JSON.stringify({ m: { repo: "own/repo", path: "mods/m", branch: null, commit } }));
  put(root, "mods/m/main.js", "const a = 1;\nconst b = 3;\n");
  // The cache is never fetched: a later commit upstream is not seen.
  assert.deepEqual(localEdits(root, "m", root).files["main.js"], { local: ["const b = 3;"], kept: 1 });
  put(root, "forks.json", JSON.stringify({ m: { repo: "own/repo", path: "mods/m", branch: null, commit: "0".repeat(40) } }));
  assert.throws(() => localEdits(root, "m", root), /commit/);
  const r = cli(root, "m");
  assert.equal(r.status, 2);
});

test("hmod_entry_is_a_baseline", (t) => {
  const root = home(t);
  const commit = bare(root, "o/r", { "p/main.js": "const a = 1;\n" });
  put(root, ".local/state/herdr-mod-updater/sources.json", JSON.stringify({ m: { repo: "o/r", path: "p", commit } }));
  put(root, "mods/m/main.js", "const a = 1;\nconst c = 1;\n");
  assert.deepEqual(localEdits(root, "m", root).files["main.js"], { local: ["const c = 1;"], kept: 1 });
});

test("added_import_line_passes_verify", (t) => {
  const root = home(t);
  clone(root);
  const snap = snapshot(root, ["my-clone"], root);
  put(root, "mods/my-clone/main.js", `import { ring } from "./buvis-lib.js";\n${fs.readFileSync(join(root, "mods/my-clone/main.js"), "utf8")}`);
  put(root, "mods/my-clone/new.js", "const n = 1;\n");
  assert.deepEqual(verify(root, snap), []);
});

test("changed_baseline_line_fails_verify", (t) => {
  const root = home(t);
  clone(root);
  const out = join(root, "snap.json");
  assert.equal(cli(root, "--save", out, "my-clone").status, 0);
  assert.equal(cli(root, "--verify", out).status, 0);
  put(root, "mods/my-clone/main.js", "import a from 'a';\nconst x = 9;\nconst y = ring();\n");
  assert.deepEqual(verify(root, JSON.parse(fs.readFileSync(out, "utf8"))).map((l) => l.line), ["const x = 1;"]);
  const r = cli(root, "--verify", out);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /const x = 1;/);
});

test("mod_without_baseline_exits_2", (t) => {
  const root = home(t);
  put(root, "mods/own/main.js", "const a = 1;\n");
  const r = cli(root, "own");
  assert.equal(r.status, 2);
  assert.match(r.stderr, /own/);
});

test("managed_copy_is_skipped", (t) => {
  const root = home(t);
  clone(root);
  put(root, "mods/my-clone/buvis-lib.js", `// sync-lib: copy of lib/buvis-lib.js sha256:${"a".repeat(64)}. Edit the source, then run bin/sync-lib.\nexport const z = 1;\n`);
  assert.deepEqual(Object.keys(localEdits(root, "my-clone", root).files), ["main.js"]);
});
