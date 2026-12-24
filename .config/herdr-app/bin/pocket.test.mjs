// node --test bin/pocket.test.mjs: the phone's panels, run for real in throwaway checkouts.
// `gh` is a script here: no test reaches GitHub.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";

const POCKET = new URL("./pocket.mjs", import.meta.url).pathname;
const PLAN_FILE = "docs/dev/project-management/plans/next-feature-x.md";
const PRDS = "docs/dev/project-management/prds";
const PLAN = "# Plan\n\n1. [x] One\n>>> 2. [ ] Two\n   detail of two\n3. [ ] Three\n";

// A checkout on feature/x with `files` committed. `gh`: a shell script's body.
function checkout(files = {}, gh = "echo 'no pull requests found' >&2; exit 1") {
  const top = realpathSync(mkdtempSync(join(tmpdir(), "pocket-"))), dir = join(top, "repo"), bin = join(top, "bin");
  mkdirSync(dir);
  mkdirSync(bin);
  writeFileSync(join(bin, "gh"), `#!/bin/sh\necho "$*" >> ${top}/gh.log\n${gh}\n`);
  chmodSync(join(bin, "gh"), 0o755);
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
  for (const key of Object.keys(env)) if (/^GIT_CONFIG_(COUNT|KEY|VALUE)/.test(key)) delete env[key];
  const git = (...args) => spawnSync("git", args, { cwd: dir, env, encoding: "utf8" }).stdout.trim();
  git("init", "-q", "-b", "feature/x");
  git("remote", "add", "origin", "https://github.com/o/r.git");
  for (const [name, text] of Object.entries({ "a.txt": "a", ...files })) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  git("add", ".");
  git("commit", "-q", "-m", "first");
  const ask = (request, folder = dir, more = {}) => {
    // As wicket runs it: in an empty folder, with git switched off for run-agent.
    const r = spawnSync("node", [POCKET], { cwd: "/var/empty", env: { ...env, GIT_DIR: "/dev/null", ...more }, input: JSON.stringify({ ...request, folder }), encoding: "utf8" });
    return JSON.parse(r.stdout);
  };
  const log = () => (existsSync(`${top}/gh.log`) ? readFileSync(`${top}/gh.log`, "utf8") : "");
  return { dir, git, ask, log, read: (name) => readFileSync(join(dir, name), "utf8"), write: (name, text) => writeFileSync(join(dir, name), text) };
}
const row = (screen, text) => screen.rows.find((r) => r.text.includes(text));

test("the plan starts at the current step and says how far it is", () => {
  const c = checkout({ [PLAN_FILE]: PLAN });
  const s = c.ask({ view: "plan" });
  assert.equal(s.title, "Plan · feature/x");
  assert.deepEqual(s.notes, ["1 of 3 done"]);
  assert.match(s.rows[s.at].text, /► 2\. Two …/);
});

test("a tick writes the plan, commits that file alone and goes back to it", () => {
  const c = checkout({ [PLAN_FILE]: PLAN });
  c.write("a.txt", "changed");
  c.git("add", "a.txt");
  const step = c.ask(row(c.ask({ view: "plan" }), "2. Two").go);
  assert.ok(step.rows.some((r) => r.text === "detail of two"));
  assert.deepEqual(c.ask(row(step, "Mark it done").act), { said: "Marked", back: 99 });
  assert.match(c.read(PLAN_FILE), /2\. \[x\] Two\n {3}detail of two\n>>> 3\. \[ \] Three/);
  assert.equal(c.git("show", "--name-only", "--format=", "HEAD"), PLAN_FILE);
  assert.equal(c.git("diff", "--cached", "--name-only"), "a.txt");
});

test("no change goes over a plan that an agent changed meanwhile", () => {
  const c = checkout({ [PLAN_FILE]: PLAN });
  const { go } = row(c.ask({ view: "plan" }), "3. Three"), { act } = row(c.ask(go), "Make it the current");
  const newer = `1. [ ] New\n${PLAN}`;
  c.write(PLAN_FILE, newer);
  assert.match(c.ask(act).error, /changed meanwhile/);
  assert.match(c.ask(go).error, /changed meanwhile/);
  assert.equal(c.read(PLAN_FILE), newer);
});

test("a step can be added to a plan, before a step, and to no plan at all", () => {
  const c = checkout({ [PLAN_FILE]: PLAN }), before = row(c.ask({ view: "plan" }), "3. Three").go;
  assert.equal(c.ask({ ...row(c.ask(before), "Add a step before").ask, text: "Between" }).said, "Added");
  assert.match(c.read(PLAN_FILE), /3a\. \[ \] Between\n3\. \[ \] Three/); // as the panel numbers it
  assert.match(c.ask({ ...row(c.ask({ view: "plan" }), "+ Add").ask, text: " " }).error, /./);
  const none = checkout();
  assert.equal(none.ask({ ...row(none.ask({ view: "plan" }), "+ Add").ask, text: "First" }).said, "Added");
  assert.equal(none.read(PLAN_FILE), "- [ ] First\n");
  assert.doesNotMatch(row(none.ask({ view: "plan" }), "First").text, /undefined|null/);
});

test("a step runs in a new session with its text and details, a done one does not", () => {
  const c = checkout({ [PLAN_FILE]: PLAN }), plan = c.ask({ view: "plan" });
  const { start } = row(c.ask(row(plan, "2. Two").go), "Run it");
  assert.equal(start.folder, c.dir);
  assert.match(start.tasks.claude, /^Work on step 2 of the worktree plan docs\/.*\n\n[^]*Two[^]*detail of two/);
  assert.equal(row(c.ask(row(plan, "1. One").go), "Run it"), undefined);
});

test("runway holds a waiting PRD back and starts a ready one with autopilot for Claude alone", () => {
  const c = checkout({ [`${PRDS}/backlog/00001-one-v1.md`]: "# One\n\nBody of one\n",
    [`${PRDS}/backlog/00002-two-v1.md`]: "---\neligibility: test -f docs/dev/project-management/prds/done/00001-one-v1.md\n---\n# Two\n" });
  const list = c.ask({ view: "runway" });
  assert.deepEqual(list.rows.filter((r) => r.look === "head").map((r) => r.text), ["PRDs (1)", "Waiting (1)"]);
  const one = c.ask(row(list, "00001").go);
  assert.match(one.text, /Body of one/);
  assert.deepEqual(row(one, "with autopilot").start.tasks, { claude: "/autopilot:run-autopilot 00001-one-v1.md" });
  assert.deepEqual(Object.keys(row(one, "directly").start.tasks), ["claude", "codex", "copilot", "kiro", "pi"]);
  assert.ok(c.ask(row(list, "00002").go).rows.every((r) => !r.start));
});

test("runway runs no script of an agent while it can write the mods", () => {
  const c = checkout({ [`${PRDS}/backlog/00001-one-v1.md`]: "# One\n", ".agents/specflow.json": "{}" }), home = join(c.dir, "../home"), ran = join(home, "ran");
  const script = join(home, "git/src/github.com/buvis/agent-plugins/plugins/specflow/skills/spec-workflow/scripts/validate_spec.py");
  mkdirSync(dirname(script), { recursive: true });
  writeFileSync(script, `open(${JSON.stringify(ran)}, "w")\n`);
  assert.ok(row(c.ask({ view: "runway" }, c.dir, { HOME: home }), "00001"));
  assert.ok(!existsSync(ran));
});

test("un-park moves the PRD to the backlog and never over another file", () => {
  const name = "00003-three-v1.md", c = checkout({ [`${PRDS}/hold/${name}`]: "# Three\n" });
  const { act } = row(c.ask(row(c.ask({ view: "runway" }), "00003").go), "Un-park");
  assert.equal(c.ask(act).back, 1);
  assert.ok(existsSync(join(c.dir, PRDS, "backlog", name)) && !existsSync(join(c.dir, PRDS, "hold", name)));
  assert.match(c.ask(act).error, /moved/);
});

const PR = { number: 7, title: "Fix it", state: "OPEN", isDraft: false, url: "https://github.com/o/r/pull/7", baseRefName: "master", headRefName: "feature/x",
  headRefOid: "abc1234", reviewDecision: "APPROVED", mergeable: "MERGEABLE", mergeStateStatus: "CLEAN", additions: 1, deletions: 2, changedFiles: 3,
  body: "Why it changed", comments: [], reviews: [], author: { login: "me" }, labels: [], reviewRequests: [] };
const gh = (pr, checks = []) => `case "$*" in
  "pr view"*) cat <<'E'\n${JSON.stringify({ ...PR, ...pr })}\nE\n;;
  "pr checks"*) cat <<'E'\n${JSON.stringify(checks)}\nE\n;;
  "repo view"*) echo '{"squashMergeAllowed":false,"mergeCommitAllowed":true,"rebaseMergeAllowed":true}' ;;
  "pr merge"*) ;;
  *) exit 1 ;;
esac`;

test("ship merges the commit that was shown, the way the repo allows, after a second screen", () => {
  const c = checkout({}, gh({}, [{ name: "lint", bucket: "fail", workflow: "ci", link: "https://x", description: "bad" }]));
  const first = c.ask({ view: "ship" });
  assert.ok(row(first, "Checks: 1 failed"));
  const sure = c.ask(row(first, "Ship: merge into master").go);
  assert.ok(row(sure, "Note: 1 check failing"));
  assert.doesNotMatch(c.log(), /pr merge/);
  assert.equal(c.ask(row(sure, "Merge #7").act).said, "#7 is merged");
  assert.match(c.log(), /pr merge 7 --merge --match-head-commit abc1234/);
});

test("ship merges nothing when the pull request is not as it was shown", () => {
  const { act } = row(checkout({}, gh({})).ask({ view: "ship.ask" }), "Merge #7");
  for (const [pr, checks, why] of [[{ reviewDecision: "CHANGES_REQUESTED" }, [], /changed/], [{ headRefOid: "def5678" }, [], /changed/],
    [{ baseRefName: "release" }, [], /changed/], [{}, [{ name: "t", bucket: "fail" }], /changed/], [{ number: 8 }, [], /changed/], [{ isDraft: true }, [], /draft/]]) {
    const c = checkout({}, gh(pr, checks));
    assert.match(c.ask(act).error, why);
    assert.doesNotMatch(c.log(), /pr merge/);
  }
});

test("the question before a merge names running checks, a missing approval and files not committed", () => {
  const c = checkout({}, gh({ reviewDecision: "REVIEW_REQUIRED" }, [{ name: "t", bucket: "pending" }]));
  c.write("a.txt", "changed");
  const sure = c.ask({ view: "ship.ask" });
  for (const note of ["1 check still running", "not approved yet", "1 file not committed"]) assert.ok(row(sure, `Note: ${note}`), note);
});

test("a blocked, draft or closed pull request cannot ship", () => {
  for (const [pr, why] of [[{ mergeStateStatus: "DIRTY" }, /Conflicts/], [{ isDraft: true }, /draft/], [{ state: "CLOSED" }, /closed/], [{ state: "MERGED" }, /merged/]]) {
    const c = checkout({}, gh(pr));
    assert.match(row(c.ask({ view: "ship" }), "Cannot ship").text, why);
    assert.match(c.ask({ view: "ship.ask" }).error, why);
  }
});

test("a branch without a pull request offers to create one with an agent", () => {
  const c = checkout();
  const { start } = row(c.ask({ view: "ship" }), "Create a pull request");
  assert.match(start.tasks.codex, /draft pull request for branch feature\/x/);
});

// A merged worktree of feature/y, pushed to a bare repo beside it. Its PR has the tip of the branch.
function merged() {
  const pr = gh({ state: "MERGED", headRefName: "feature/y", headRefOid: "SHA" }).replace("cat <<'E'", "sed \"s/SHA/$(git rev-parse feature/y)/\" <<'E'");
  const c = checkout({ "kept.txt": "k" }, pr), tree = join(c.dir, "../tree"), bare = join(c.dir, "../bare.git");
  c.git("init", "-q", "--bare", bare);
  c.git("remote", "set-url", "origin", bare);
  c.git("worktree", "add", "-q", "-b", "feature/y", tree);
  c.git("push", "-q", "-u", "origin", "feature/y");
  return { ...c, tree, remote: () => c.git("ls-remote", "--heads", "origin") };
}

test("clean up removes a merged worktree and its branch, and never the main checkout", () => {
  const c = merged();
  assert.match(c.ask({ view: "cleanup.ask" }).error, /Only a merged worktree/);
  const { act } = row(c.ask({ view: "cleanup.ask" }, c.tree), "Remove the worktree");
  const done = c.ask({ ...act, terminals: [{ cwd: c.tree, own: true }, { cwd: c.dir, own: false }] }, c.tree);
  assert.equal(done.error, undefined);
  assert.equal(done.close, true);
  assert.match(done.said, /Recovery: refs\/archive/);
  assert.ok(!existsSync(c.tree));
  assert.equal(c.remote(), "");
});

test("clean up stops at terminals that it does not know, that are elsewhere, or that are of another space", () => {
  const c = merged(), { act } = row(c.ask({ view: "cleanup.ask" }, c.tree), "Remove the worktree");
  const own = { cwd: c.tree, own: true };
  for (const [terminals, why] of [[[], /not known/], [[own, { cwd: c.dir, own: true }], /outside the worktree/], [[own, { cwd: c.tree, own: false }], /Another space/]]) {
    assert.match(c.ask({ ...act, terminals }, c.tree).error, why);
    assert.ok(existsSync(join(c.tree, "a.txt")) && c.remote());
  }
});

test("clean up removes nothing when the checkout is not as it was shown", () => {
  const c = merged(), { act } = row(c.ask({ view: "cleanup.ask" }, c.tree), "Remove the worktree");
  for (const other of [{ sha: "def5678" }, { branch: "feature/z" }]) {
    assert.match(c.ask({ ...act, ...other, terminals: [{ cwd: c.tree, own: true }] }, c.tree).error, /changed/);
    assert.ok(existsSync(join(c.tree, "a.txt")) && c.remote());
  }
});

test("clean up sees what the sandbox keeps in a link, an empty folder and an ignored file", () => {
  const c = merged(), look = () => c.ask({ view: "cleanup.ask" }, c.tree).error;
  assert.equal(look(), undefined);
  symlinkSync(join(c.tree, "a.txt"), join(c.tree, ".mcp.json"));
  assert.match(look(), /may not remove \.mcp\.json/);
  rmSync(join(c.tree, ".mcp.json"));
  mkdirSync(join(c.tree, "sub/.claude/hooks"), { recursive: true });
  assert.match(look(), /may not remove sub\/\.claude\/hooks/);
  rmSync(join(c.tree, "sub"), { recursive: true });
  const ignored = join(c.tree, "x.log");
  writeFileSync(join(c.dir, ".git/info/exclude"), "*.log\n");
  writeFileSync(ignored, "x");
  spawnSync("/usr/bin/chflags", ["uchg", ignored]);
  try { assert.match(look(), /may not remove x\.log/); } finally { spawnSync("/usr/bin/chflags", ["nouchg", ignored]); }
});

test("clean up removes nothing when the sandbox keeps one of the files", () => {
  const c = merged(), { act } = row(c.ask({ view: "cleanup.ask" }, c.tree), "Remove the worktree"), kept = join(c.tree, "kept.txt");
  assert.equal(spawnSync("/usr/bin/chflags", ["uchg", kept]).status, 0); // gives the EPERM that the sandbox gives
  try {
    assert.match(c.ask({ view: "cleanup.ask" }, c.tree).error, /may not remove kept\.txt/);
    assert.match(c.ask({ ...act, terminals: [{ cwd: c.tree, own: true }] }, c.tree).error, /may not remove kept\.txt/);
    assert.ok(c.remote());
  } finally { spawnSync("/usr/bin/chflags", ["nouchg", kept]); }
});

test("a folder outside a project, a wrong request and an unknown view give words, not a crash", () => {
  const c = checkout(), bare = realpathSync(mkdtempSync(join(tmpdir(), "pocket-none-")));
  for (const view of ["plan", "runway", "ship"]) assert.match(c.ask({ view }, bare).rows[0].text, /not in a/);
  assert.match(c.ask({ view: "toString" }).error, /No panel/);
  assert.match(c.ask({ view: "step", line: 99, sum: "x" }).error, /./);
});
