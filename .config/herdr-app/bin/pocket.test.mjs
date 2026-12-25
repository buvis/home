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
  return { dir, git, ask, log, read: (name, as = "utf8") => readFileSync(join(dir, name), as), write: (name, text) => writeFileSync(join(dir, name), text) };
}
const row = (screen, text) => screen.rows.find((r) => r.text.includes(text));

test("the plan starts at the current step and says how far it is", () => {
  const c = checkout({ [PLAN_FILE]: PLAN });
  const s = c.ask({ view: "plan" });
  assert.equal(s.title, "Plan · feature/x");
  assert.deepEqual(s.notes, ["1 of 3 done"]);
  assert.match(s.rows[s.at].text, /► 2\. Two …/);
});

// The screen that is shown after a change.
const shown = (answer) => { assert.equal(answer.error, undefined); return answer.way.at(-1).screen; };
const cursor = (screen) => screen.rows[screen.at]?.text;

test("a tick writes the plan, commits that file alone and goes on at the next step", () => {
  const c = checkout({ [PLAN_FILE]: PLAN });
  c.write("a.txt", "changed");
  c.git("add", "a.txt");
  const step = c.ask(row(c.ask({ view: "plan" }), "2. Two").go);
  assert.ok(step.rows.some((r) => r.text === "detail of two"));
  const done = c.ask(row(step, "Mark it done").act);
  assert.equal(done.said, "Marked");
  assert.deepEqual(done.way.map((w) => w.request), [{ view: "plan" }]);
  assert.match(cursor(shown(done)), /► 3\. Three/);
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
  assert.deepEqual(row(plan, "2. Two").right, start); // the same from the list, on one key
  assert.equal(row(plan, "1. One").right, undefined);
  assert.equal(start.folder, c.dir);
  assert.match(start.task, /^Work on step 2 of the worktree plan docs\/.*\n\n[^]*Two[^]*detail of two/);
  assert.equal(row(c.ask(row(plan, "1. One").go), "Run it"), undefined);
});

const DEEP = "# Plan\n\n>>> 1. [ ] One\n   - [ ] Sub a\n   - [ ] Sub b\n   Say `x`\n\n     deeper\n2. [ ] Two\n3. [ ] Three\n";

test("the tick key marks a step from the list and opens it again, and the cursor stays there", () => {
  const c = checkout({ [PLAN_FILE]: DEEP });
  const on = shown(c.ask(row(c.ask({ view: "plan" }), "3. Three").tab));
  assert.match(c.read(PLAN_FILE), /^3\. \[x\] Three/m);
  assert.match(cursor(on), /✓ 3\. Three/);
  shown(c.ask(on.rows[on.at].tab));
  assert.equal(c.read(PLAN_FILE), DEEP);
});

test("the tick key on a sub-step stays in the step, so the next one is a key away", () => {
  const c = checkout({ [PLAN_FILE]: DEEP });
  const first = c.ask(row(c.ask(row(c.ask({ view: "plan" }), "1. One").go), "Sub a").tab), one = shown(first);
  assert.match(row(one, "Sub b").right.task, /^Work on one sub-step of step 1 of .*\n\nSub b$/);
  assert.deepEqual(first.way.map((w) => [w.request.view, w.request.cursor]), [["plan", 2], ["step", 3]]);
  assert.match(cursor(one), /✓ 1\. Sub a/);
  shown(c.ask(row(one, "Sub b").tab)); // with the sum of the new text
  assert.match(c.read(PLAN_FILE), /\[x\] Sub a\n {3}- \[x\] Sub b/);
});

test("the text and each line of the details can be changed, removed and added, and nothing else moves", () => {
  const c = checkout({ [PLAN_FILE]: DEEP }), step = c.ask(row(c.ask({ view: "plan" }), "1. One").go);
  const edit = row(step, "Edit the text").ask;
  assert.equal(edit.given, "One");
  let now = shown(c.ask({ ...edit, text: "One, better" }));
  assert.equal(row(now, "Edit the text").ask.given, "One, better");
  assert.equal(row(now, "deeper").ask.given, "deeper");
  assert.equal(row(now, "deeper").ask.drop, true); // no text removes a line, but not a step
  assert.equal(row(now, "Edit the text").ask.drop, undefined);
  now = shown(c.ask({ ...row(now, "deeper").ask, text: "deep" }));
  now = shown(c.ask({ ...row(now, "Say `x`").ask, text: "" }));
  now = shown(c.ask({ ...row(now, "+ Add a line").ask, text: "last" }));
  assert.equal(c.read(PLAN_FILE), DEEP.replace("One", "One, better").replace("   Say `x`\n", "").replace("deeper\n", "deep\n   last\n"));
  assert.match(c.ask({ ...edit, text: "late" }).error, /changed meanwhile/);
});

// Tabs, a blank line below the step, the pointer in column 0, two blanks at an end, no box.
const RAW = "# Plan\n\n1. [ ] One\n\n   ```\n\t\tcc x.c\n   ```\n   break  \n>>>    - [ ] Sub\n      - [ ] Deep\n   end\n2. [x] Two\n   - [ ] left\n   - [x] ticked\n3. [ ] Three\n";

test("a change of one line of the details leaves each other line as it was written", () => {
  const c = checkout({ [PLAN_FILE]: RAW }), one = c.ask(row(c.ask({ view: "plan" }), "1. One").go);
  let now = shown(c.ask({ ...row(one, "break").ask, text: "broke" }));
  assert.match(cursor(now), /^ *broke {2}$/);
  now = shown(c.ask({ ...row(now, "+ Add a line").ask, text: "more" }));
  assert.equal(cursor(now), "+ Add a line of details");
  now = shown(c.ask({ ...row(now, "end").ask, text: "" }));
  assert.equal(cursor(now).trim(), "more"); // the line that took its place
  assert.equal(c.read(PLAN_FILE), RAW.replace("break", "broke").replace("   end\n", "   more\n"));
  assert.match(c.ask({ ...row(now, "more").ask, at: 99, text: "x" }).error, /line is gone/);
});

test("a line of details can be added below a pointer in column 0 alone, and to a step without details", () => {
  const c = checkout({ [PLAN_FILE]: "1. [ ] One\n>>>    - [ ] Sub\n2. [ ] Two\n" });
  shown(c.ask({ ...row(c.ask(row(c.ask({ view: "plan" }), "1. One").go), "+ Add a line").ask, text: "a" }));
  shown(c.ask({ ...row(c.ask(row(c.ask({ view: "plan" }), "2. Two").go), "+ Add a line").ask, text: "b" }));
  assert.equal(c.read(PLAN_FILE), "1. [ ] One\n>>>    - [ ] Sub\n   a\n2. [ ] Two\n   b\n");
});

test("a step three levels down names the outermost step, and Esc from it goes out level by level", () => {
  const c = checkout({ [PLAN_FILE]: `${RAW}   - [ ] Mid\n     - [ ] Low\n     - [ ] Last\n` });
  const three = c.ask(row(c.ask({ view: "plan" }), "3. Three").go), low = c.ask(row(three, "Low").go);
  assert.match(row(low, "Run it").start.task, /^Work on one sub-step of step 3 of /);
  assert.equal(row(low, "Run it").start.name, "Step 3");
  const { way } = c.ask({ ...row(low, "Edit the text").ask, text: "Lower" });
  assert.deepEqual(way.map((w) => [w.request.line, w.request.cursor]), [[undefined, 14], [14, 15], [15, 16], [16, undefined]]);
  assert.match(cursor(c.ask(way[0].request)), /3\. Three/);
  assert.match(cursor(c.ask(way[2].request)), /Lower/);
  // Its own buttons end in the step that holds it, at the place where the person was.
  const mid = shown(c.ask(row(c.ask(row(c.ask(way[2].request), "Lower").go), "Mark it done").act));
  assert.equal(mid.title, "Step 1");
  assert.match(cursor(mid), /✓ 1\. Lower/);
});

test("adding before and deleting a sub-step stay in the step that holds it", () => {
  const c = checkout({ [PLAN_FILE]: DEEP }), open = (screen, name) => c.ask(row(screen, name).go);
  const sub = open(open(c.ask({ view: "plan" }), "1. One"), "Sub b");
  const added = shown(c.ask({ ...row(sub, "Add a step before").ask, text: "New" }));
  assert.equal(added.title, "Step 1");
  assert.match(cursor(added), /New/);
  const left = shown(c.ask(row(open(open(added, "New"), "Delete it"), "Delete it").act));
  assert.equal(left.title, "Step 1");
  assert.match(cursor(left), /Sub b/);
  assert.equal(c.read(PLAN_FILE), DEEP);
});

test("a question before a loss starts on a row that does nothing", () => {
  const c = checkout({ [PLAN_FILE]: PLAN }), del = c.ask(row(c.ask(row(c.ask({ view: "plan" }), "3. Three").go), "Delete it").go);
  const ship = checkout({}, gh({})).ask({ view: "ship.ask" }), m = merged(), clean = m.ask({ view: "cleanup.ask" }, m.tree);
  for (const screen of [del, ship, clean]) {
    assert.deepEqual(Object.keys(screen.rows[screen.at]), ["text"], screen.title);
    assert.equal(screen.rows.filter((r) => r.act).length, 1);
  }
});

test("blanks at the end of a step do not stop an edit, and a file that is not UTF-8 is left alone", () => {
  const c = checkout({ [PLAN_FILE]: "1. [ ] One  \n2. [ ] Two\n" });
  assert.equal(row(c.ask(row(c.ask({ view: "plan" }), "1. One").go), "Edit the text").ask.given, "One");
  const odd = Buffer.from("1. [ ] One\n2. [ ] Caf\xe9\n", "latin1");
  c.write(PLAN_FILE, odd);
  assert.match(c.ask(row(c.ask({ view: "plan" }), "1. One").tab).error, /not UTF-8/);
  assert.deepEqual(Buffer.from(c.read(PLAN_FILE, "latin1"), "latin1"), odd);
});

test("a line of details stays in its step below a pointer with more blanks", () => {
  const c = checkout({ [PLAN_FILE]: "1. [ ] One\n   - [ ] Mid\n   >>>    - [ ] Sub\n2. [ ] Two\n" });
  const mid = c.ask(row(c.ask(row(c.ask({ view: "plan" }), "1. One").go), "Mid").go);
  if (row(mid, "Sub")) shown(c.ask({ ...row(mid, "+ Add a line").ask, text: "a" }));
  assert.match(c.read(PLAN_FILE), /- \[ \] Sub\n {4,}a\n2\./);
});

test("a sub-step of a finished step has no tick that nobody would see", () => {
  const c = checkout({ [PLAN_FILE]: RAW }), two = c.ask(row(c.ask({ view: "plan" }), "2. Two").go);
  assert.equal(row(two, "left").tab, undefined);
  assert.equal(row(two, "ticked").tab, undefined);
  assert.equal(row(c.ask(row(two, "ticked").go), "Open it again"), undefined);
  assert.equal(row(c.ask(row(two, "left").go), "Mark it done"), undefined);
});

test("deleting the only step of a plan without a title removes the file, as the panel does", () => {
  const c = checkout({ [PLAN_FILE]: "- [ ] One\n" }), ask = c.ask(row(c.ask(row(c.ask({ view: "plan" }), "One").go), "Delete it").go);
  assert.match(row(shown(c.ask(row(ask, "Delete it").act)), "No plan").text, /No plan/);
  assert.equal(c.git("ls-files", PLAN_FILE), "");
  assert.throws(() => c.read(PLAN_FILE), /ENOENT/);
});

test("a step moves up and down as often as you like, and its place is told", () => {
  const c = checkout({ [PLAN_FILE]: DEEP }), step = c.ask(row(c.ask({ view: "plan" }), "3. Three").go);
  assert.equal(row(step, "Move it down"), undefined);
  const once = shown(c.ask(row(step, "Move it up").act));
  assert.equal(cursor(once), "Move it up");
  assert.ok(once.notes.includes("now after: One"));
  const top = shown(c.ask(once.rows[once.at].act));
  assert.ok(top.notes.includes("now the first"));
  assert.equal(cursor(top), "Move it down"); // never on the row that starts an agent
  assert.match(c.read(PLAN_FILE), /^1\. \[ \] Three\n>>> 2\. \[ \] One\n[^]*^3\. \[ \] Two/m);
});

test("a step is deleted with its details only after a second screen", () => {
  const c = checkout({ [PLAN_FILE]: DEEP }), ask = c.ask(row(c.ask(row(c.ask({ view: "plan" }), "1. One").go), "Delete it").go);
  assert.equal(c.read(PLAN_FILE), DEEP);
  shown(c.ask(row(ask, "Delete it with 4 lines").act));
  assert.equal(c.read(PLAN_FILE), "# Plan\n\n2. [ ] Two\n3. [ ] Three\n");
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
  assert.equal(act.near, true); // wicket sends the terminals only for this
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
