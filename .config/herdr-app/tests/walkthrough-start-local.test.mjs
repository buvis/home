// Rules for how the gallery mod `walkthrough` starts and reads (local edits, GALLERY.md).
// On 2026-12-27 the person looked at "Reading…" for five minutes. The start was one
// silent task: a command that did not answer, a throw, or Herdr stopping a long piece
// of work (it gives no error) left the first screen there for good.
// Run: node --test tests/walkthrough-start-local.test.mjs
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import test from "node:test";
import { expand, installHost, norm, walk } from "./harness.mjs";

const PATCH = (file, added = "new") => [
  `diff --git a/${file} b/${file}`, "index 1111111..2222222 100644", `--- a/${file}`, `+++ b/${file}`,
  "@@ -1,2 +1,2 @@", " keep", "-old", `+${added}`, "",
].join("\n");
const PRS = JSON.stringify([
  { number: 7, title: "Ship this one", body: "", headRefName: "other", baseRefName: "master", author: { login: "a" }, isDraft: false, updatedAt: "2026-12-27T10:00:00Z" },
  { number: 9, title: "The branch's own", body: "", headRefName: "feature", baseRefName: "master", author: { login: "a" }, isDraft: false, updatedAt: "2026-12-27T09:00:00Z" },
]);

// What the machine answers. A command whose line holds `hold` does not answer until `release()`;
// one whose line holds `fail` cannot run. `diff` replaces the patch of a pull request.
function machine({ hold = null, fail = null, diff = null } = {}) {
  const ran = [];
  const waiting = [];
  const m = {
    ran,
    hold,
    release: () => waiting.splice(0).forEach((go) => go()),
    exec(command, args = []) {
      const line = `${command} ${args.join(" ")}`;
      ran.push(line);
      const answer = () => {
        if (line.includes("rev-parse --show-toplevel")) return "/repo\n";
        if (line.includes("rev-parse --absolute-git-dir")) return "/repo/.git\n";
        if (line.includes("branch --show-current")) return "feature\n";
        if (line.includes("--version")) return "2.0\n";
        if (line.includes("pr list")) return PRS;
        if (line.includes("pr diff")) return diff ?? PATCH(`src/pr${args[2]}.js`);
        if (line.includes("hash-object")) return "abcdef0123456789abcdef\n";
        return "";
      };
      if (fail && line.includes(fail)) return Promise.reject(new Error(`cannot run ${command}`));
      // No branch to compare with: `^{commit}` finds none.
      const code = line.includes("^{commit}") ? 1 : 0;
      if (m.hold && line.includes(m.hold)) return new Promise((done) => waiting.push(() => done({ code, stdout: answer(), stderr: "" })));
      return Promise.resolve({ code, stdout: answer(), stderr: "" });
    },
  };
  return m;
}

// The mod keeps comments in Herdr's localStorage; node has none without a file.
Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: () => null, setItem() {}, removeItem() {} } });

const settle = async () => { for (let i = 0; i < 200; i++) await new Promise((r) => setImmediate(r)); };
const theme = new Proxy({}, { get: () => "#000000" });
let Walkthrough;

// Opens the walkthrough as a dialog. `frames` holds what each redraw showed: the screen changes on a redraw only.
async function open(m, props = {}) {
  const alerts = [];
  globalThis.__herdr = {
    spaces: () => [{ id: "s1", active: true, machine: null, folder: "/repo" }],
    panes: () => [], focused: () => ({ terminal: "t1", tab: "tb1", cwd: "/repo" }), agents: () => [],
    theme: () => theme, props: () => ({ folder: "/repo", scope: "pr", overlay: "o1", ...props }),
    closeOverlay() {}, hc: async () => "", exec: (...a) => m.exec(...a), nextCommand: () => new Promise(() => {}),
    settings: () => ({ zoom: 1 }), shared: () => undefined, setShared() {},
    watchFolder: () => new Promise(() => {}), notify: (n) => alerts.push(n),
    home: () => "/home/me", appHome: () => "/app-home", checking: () => false,
    readTextFile: path => path === "/app-home/plan-runner.json" ? Promise.resolve(readFileSync(new URL("../plan-runner.json", import.meta.url), "utf8")) : Promise.reject(new Error("no such file")), writeTextFile: async () => {},
  };
  if (!Walkthrough) {
    const host = installHost();
    ({ Walkthrough } = await import("../mods/walkthrough/view.js"));
    host.deregister();
  }
  const panel = new Walkthrough();
  const frames = [];
  const tree = () => expand(panel.body(theme));
  const cx = () => ({
    notify: () => frames.push(norm(tree())),
    spawn: (body) => { Promise.resolve().then(() => body(cx())).catch(() => {}); },
    timer: { every() {}, after() {} },
    focus_handle: () => ({ focus() {} }),
    stop_propagation() {},
  });
  panel.init(cx());
  await settle();
  const click = (id) => {
    const node = walk(tree()).find((n) => n.calls.some(([name, args]) => name === "id" && args[0] === id));
    assert.ok(node, `no "${id}" on screen: ${norm(tree())}`);
    node.on.on_click({}, cx());
  };
  return { panel, frames, alerts, cx, click, screen: () => norm(tree()) };
}

const INTRO = /Read this change in the order it makes sense/;

test("each stage of the start is drawn by name while it runs", async () => {
  const m = machine({ hold: "pr list" });
  const w = await open(m);
  assert.ok(w.frames.some((f) => f.includes("Finding the repository…")), `redraws: ${w.frames.join(" | ")}`);
  assert.match(w.frames.at(-1), /Listing the pull requests…/, "the last redraw names the stage that still runs");
  m.release();
  await settle();
  assert.match(w.frames.at(-1), INTRO, "then the read is on screen");
  assert.equal(w.alerts.length, 0);
});

test("a stage that does not end becomes an error with Try again, not an endless ring", async (t) => {
  const m = machine({ hold: "pr list" });
  const w = await open(m);
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  t.mock.timers.tick(39_000);
  await w.panel.tick(w.cx());
  assert.match(w.frames.at(-1), /Listing the pull requests… 39 s/, "inside the limit it waits, and says for how long");
  assert.equal(w.alerts.length, 0);
  t.mock.timers.tick(2_000);
  await w.panel.tick(w.cx());
  assert.match(w.frames.at(-1), /Listing the pull requests got stuck/);
  const errors = w.alerts.filter((a) => a.level === "error");
  assert.equal(errors.length, 1, "the alert log gets it once");
  assert.deepEqual(errors[0].action, { name: "pane.focus", args: { terminal: "t1" } }, "the alert leads back to where the walkthrough was opened");
  await w.panel.tick(w.cx());
  assert.equal(w.alerts.length, 1, "a later tick does not report it again");
  // The second try gets its answer; the first command never does.
  m.hold = null;
  const before = m.ran.length;
  w.click("start-again");
  await settle();
  assert.match(w.screen(), INTRO);
  const reads = m.ran.filter((l) => l.includes("pr diff")).length;
  // The first command answers after all: the run that was given up changes nothing.
  m.release();
  await settle();
  assert.match(w.screen(), INTRO);
  assert.equal(m.ran.filter((l) => l.includes("pr diff")).length, reads, "the old run read the diff again");
  assert.ok(m.ran.length > before);
});

// The person's second report (2026-12-27): "Finding the repository got stuck". The stage is a few
// short commands that answered in 0.2 s in every other run, so it runs once more by itself.
test("a first stage with no answer runs once more by itself, with no click, and names the silent command once", async (t) => {
  const m = machine({ hold: "rev-parse --show-toplevel" });
  const w = await open(m);
  assert.match(w.frames.at(-1), /Finding the repository…/);
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  t.mock.timers.tick(3_500);
  await w.panel.tick(w.cx());
  await settle();
  assert.equal(m.ran.filter((l) => l.includes("rev-parse --show-toplevel")).length, 1, "inside 4 s it waits");
  m.hold = null; // the second try gets its answers; the first command never does
  t.mock.timers.tick(1_000);
  await w.panel.tick(w.cx());
  await settle();
  assert.equal(m.ran.filter((l) => l.includes("rev-parse --show-toplevel")).length, 2, "the stage ran again");
  assert.match(w.screen(), INTRO);
  // Not an error: one warning, with the command that was silent (the cause is still looked for).
  assert.deepEqual(w.alerts.map((a) => a.level), ["warning"]);
  assert.equal(w.alerts[0].body, "No answer from: git rev-parse. A second try runs now.");
  // The first try's command answers after all: nothing is read twice.
  const reads = m.ran.filter((l) => l.includes("pr diff")).length;
  m.release();
  await settle();
  assert.equal(m.ran.filter((l) => l.includes("pr diff")).length, reads);
  assert.match(w.screen(), INTRO);
});

test("a first stage stuck on both tries says so, and whether Herdr runs any command", async (t) => {
  const m = machine({ hold: "rev-parse --show-toplevel" });
  const w = await open(m);
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  t.mock.timers.tick(4_500);
  await w.panel.tick(w.cx());
  await settle();
  assert.match(w.screen(), /Second try: the first got no answer\./);
  t.mock.timers.tick(5_000);
  await w.panel.tick(w.cx()); // slow again: a plain command is asked, and no third try starts
  await settle();
  assert.equal(m.ran.filter((l) => l.includes("rev-parse --show-toplevel")).length, 2, "one second try only");
  t.mock.timers.tick(36_000);
  await w.panel.tick(w.cx());
  assert.match(w.screen(), /Finding the repository got stuck/);
  assert.match(w.screen(), /also on a second try/);
  assert.match(w.screen(), /No answer from: git rev-parse\./, "the silent command is named, the ones that answered are not");
  assert.match(w.screen(), /A plain command, asked meanwhile, answered in \d+ ms: Herdr runs commands/);
  const errors = w.alerts.filter((a) => a.level === "error");
  assert.equal(errors.length, 1);
  assert.match(errors[0].body, /No answer from: git rev-parse\. A plain command/, "the alert log has the same facts");
});

test("a first stage whose task never ran says so", async (t) => {
  const w = await open(machine({ hold: "rev-parse --show-toplevel" }));
  w.panel.secondTry = true; // the second try is not what this test is about
  w.panel.firstAsked = {}; // as when Herdr stops the task before its first command
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  t.mock.timers.tick(41_000);
  await w.panel.tick(w.cx());
  assert.match(w.screen(), /The stage did not ask its commands: its task did not run\./);
});

test("a stuck stage says so when Herdr answers no command at all", async (t) => {
  const m = machine({ hold: "pr list" });
  const w = await open(m);
  m.hold = "true"; // from now on a plain command gets no answer either
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  t.mock.timers.tick(5_000);
  await w.panel.tick(w.cx());
  await settle();
  t.mock.timers.tick(36_000);
  await w.panel.tick(w.cx());
  assert.match(w.screen(), /Listing the pull requests got stuck/);
  assert.match(w.screen(), /got no answer either: Herdr runs no commands for this view/);
});

test("a start that fails says why and can be tried again", async () => {
  const m = machine({ fail: "mkdir" });
  const w = await open(m);
  assert.match(w.frames.at(-1), /Couldn't open the walkthrough/);
  assert.match(w.frames.at(-1), /cannot run mkdir/);
  assert.equal(w.alerts.at(-1)?.level, "error");
  m.fail = null;
  const fixed = machine();
  m.exec = fixed.exec; // the machine works again
  w.click("start-again");
  await settle();
  assert.match(w.screen(), INTRO);
});

test("a later read of the diff that does not end is reported too, with Try again", async (t) => {
  const m = machine();
  const w = await open(m);
  assert.match(w.screen(), INTRO);
  m.hold = "pr diff";
  w.panel.dirty = true;
  w.panel.tick(w.cx()); // this tick's read never ends: it is not awaited
  await settle();
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  await w.panel.tick(w.cx());
  t.mock.timers.tick(41_000);
  await w.panel.tick(w.cx());
  assert.match(w.screen(), /Reading the diff got stuck/);
  assert.equal(w.alerts.filter((a) => a.level === "error").length, 1);
  m.hold = null;
  w.click("start-again");
  await settle();
  assert.match(w.screen(), INTRO);
  assert.equal(w.panel.loading, false);
});

test("Ship's pull request is the one read, not the one of the branch", async () => {
  const branch = machine();
  await open(branch);
  assert.ok(branch.ran.some((l) => l.includes("pr diff 9")), "control: with no number, the branch's own pull request is read");
  const ship = machine();
  await open(ship, { pr: 7 });
  assert.ok(ship.ran.some((l) => l.includes("pr diff 7")), `read: ${ship.ran.filter((l) => l.includes("pr diff"))}`);
  assert.ok(!ship.ran.some((l) => l.includes("pr diff 9")));
});

test("opened by Ship's Read walkthrough, the writing starts with no second click", async () => {
  const started = (m) => m.ran.some((l) => l.includes("nohup sh"));
  const plain = machine();
  const waits = await open(plain, { pr: 7 });
  assert.ok(!started(plain), "control: opened another way, it waits for Generate");
  // The mod's own `start` method writes the walkthrough: the local start must not hide it.
  waits.click("start");
  await settle();
  assert.ok(started(plain), `Generate starts no model run: error ${waits.panel.genError}`);
  const ship = machine();
  const w = await open(ship, { pr: 7, generate: true });
  assert.ok(started(ship), `no model run: error ${w.panel.genError}, screen: ${w.screen()}`);
  assert.match(w.screen(), /Asking/, "the progress is on screen");
});

test("a large patch is parsed in pieces, to the same files as in one piece", async () => {
  const { patchPieces, parsedInPieces } = await import("../mods/walkthrough/lib/local-pieces.js");
  const { parseDiff } = await import("../mods/walkthrough/lib/hunks.js");
  const { buildDigest } = await import("../mods/walkthrough/lib/digest.js");
  const twice = [
    "diff --git a/twice.js b/twice.js", "index 1111111..2222222 100644", "--- a/twice.js", "+++ b/twice.js",
    "@@ -1,1 +1,1 @@", "-a", "+b", "@@ -9,1 +9,1 @@", "-a", "+b", "\\ No newline at end of file", "",
  ].join("\n");
  const renamed = ["diff --git a/old name.js b/new name.js", "similarity index 100%", "rename from old name.js", "rename to new name.js", ""].join("\n");
  // A changed line that reads like a file's first line is content: it has its `+` before it.
  const patch = [PATCH("a.js"), twice, PATCH("b.js", "diff --git a/x b/x"), renamed, ...Array.from({ length: 6 }, (_, i) => PATCH(`dir/f${i}.js`, "x".repeat(40 * i)))].join("");
  const whole = parseDiff(patch, "pr");
  assert.equal(whole.length, 10, "control: the patch holds ten files");
  for (const size of [1, 150, 400, 1000, patch.length + 1]) {
    const pieces = patchPieces(patch, size);
    assert.equal(pieces.join("\n"), patch, `size ${size}: the pieces are the patch`);
    for (const piece of pieces.slice(1)) assert.ok(piece.startsWith("diff --git "), `size ${size}: a piece begins inside a file`);
    for (const piece of pieces) assert.ok(piece.length <= size || piece.indexOf("\ndiff --git ") === -1, `size ${size}: a piece of ${piece.length} holds more than one file`);
    let pauses = 0;
    const sections = await parsedInPieces([{ scope: "pr", patch }], async () => { pauses++; }, size);
    assert.deepEqual(sections, [{ scope: "pr", files: whole }], `size ${size}: the same files, ids and all`);
    assert.equal(pauses > 0, pieces.length > 1, `size ${size}: ${pauses} pauses for ${pieces.length} pieces`);
    assert.deepEqual(buildDigest(sections), buildDigest([{ scope: "pr", patch }]), `size ${size}: the same digest`);
  }
});

test("the read of a large pull request stops between pieces, a small one does not", async () => {
  const pauses = (m) => m.ran.filter((l) => l === "true ").length;
  const small = machine();
  await open(small);
  assert.equal(pauses(small), 0, "control: a small patch is parsed at once");
  const large = machine({ diff: Array.from({ length: 4 }, (_, i) => PATCH(`src/big${i}.js`, "x".repeat(300_000))).join("") });
  const w = await open(large);
  assert.ok(pauses(large) >= 2, `${pauses(large)} pauses`);
  assert.match(w.screen(), INTRO);
  assert.match(w.screen(), /4 files/);
});

test("autopilot's run records are not sent to the model, the change itself is", async () => {
  const { isGenerated } = await import("../mods/walkthrough/lib/generated.js");
  for (const path of [
    "docs/dev/project-management/autopilot/autocodex-sessions/6141.prompt.md",
    "docs/dev/project-management/autopilot/reports/00146-design-review-2-kiro.jsonl",
    "docs/dev/project-management/autopilot/dispatch-metrics.jsonl",
    "sub/repo/docs/dev/project-management/autopilot/ledger/a.json",
  ]) assert.ok(isGenerated(path), `${path} is sent`);
  for (const path of [
    "plugins/autopilot/skills/review-work-completion/SKILL.md",
    "tests/autopilot/test_procedures_review.py",
    "docs/dev/project-management/prds/done/00146-x.md",
    "docs/dev/project-management/designs/00146-x-design.md",
    "docs/dev/project-management/reviews/00146-x-review-1.md",
    "docs/autopilot/guide.md",
  ]) assert.ok(!isGenerated(path), `${path} is left out`);
  // On screen: the record is counted as generated and kept out of the size.
  const m = machine({ diff: PATCH("src/real.js") + PATCH("docs/dev/project-management/autopilot/reports/run.jsonl", "x".repeat(700_000)) });
  const w = await open(m);
  assert.match(w.screen(), /1 generated, not sent/);
  assert.doesNotMatch(w.screen(), /too large/);
});

test("a very long line is cut for drawing", async () => {
  const w = await open(machine());
  const file = { scope: "pr", path: "run.jsonl" };
  // Each coloured piece of a line is an element of its own: read them without the blanks between.
  const drawn = (text) => norm(expand(w.panel.line(theme, file, { kind: "+", number: 1, text }, "mono"))).replace(/\s/g, "");
  assert.ok(drawn("const a = 1;").endsWith("consta=1;"), "control: a normal line is drawn whole");
  const long = drawn(`"${"x".repeat(1_000_000)}"`);
  assert.ok(long.length < 700, `${long.length} characters drawn`);
  assert.ok(long.endsWith("…"), "the cut is marked");
});
