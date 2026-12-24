// Run: node --test mods/tab-notes/save.test.mjs
// The panel's writes meet a real git and real files in a scratch repo.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, test } from "node:test";

// The scratch repo's own config only: no signing and no hooks of the person.
Object.assign(process.env, { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null",
  GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" });

const read = (path) => (existsSync(path) ? readFileSync(path, "utf8") : null);
let alerts, editors;
globalThis.saveTest = {
  exec: async (cmd, args, { cwd } = {}) => {
    const r = spawnSync(cmd, args, { cwd, encoding: "utf8" });
    if (r.error) throw r.error;
    return { code: r.status, stdout: r.stdout, stderr: r.stderr };
  },
  readTextFile: async (path) => read(path),
  // herdr's rule: the write lands only over the text the caller read.
  writeTextFile: async (path, text, expected) => {
    if (read(path) !== expected) throw new Error("stale snapshot");
    writeFileSync(path, text);
  },
  notify: (alert) => { alerts.push(alert); },
  editor: (options) => { editors.push(options); return { value: () => options.value, release() {}, focus() {}, on() {} }; },
};
const modules = {
  "gpui-kit": "export class View {} export const div = null, svg = null;",
  "gpui-base": "export const v_flex = null, h_flex = null, Editor = null, TextView = null, Input = null, InputState = { new: () => ({ on() {} }) }, Textarea = null, TextareaState = null, ScrollHandle = { new: () => ({ scroll_to_item() {} }) }; export const EditorState = { new: (o) => globalThis.saveTest.editor(o) };",
  herdr: `const t = globalThis.saveTest;
    export const exec = (...a) => t.exec(...a), readTextFile = (...a) => t.readTextFile(...a), writeTextFile = (...a) => t.writeTextFile(...a), notify = (...a) => t.notify(...a);
    export const theme = () => ({}), settings = () => ({}), appHome = () => "/nowhere", focused = () => null, window = () => null;
    export const spaces = () => [], machines = () => [], panes = () => [], agents = () => [], knownAgents = async () => [], openOverlay = () => null;`,
};
const hooks = registerHooks({
  resolve: (name, context, next) => (Object.hasOwn(modules, name)
    ? { url: `data:text/javascript,${encodeURIComponent(modules[name])}`, shortCircuit: true } : next(name, context)),
});
const { default: Notes } = await import("./main.js");
const { locate, toggle, remove } = await import("./plan.js");
hooks.deregister();

beforeEach(() => { alerts = []; editors = []; });

// A view on the plan of a scratch repo, with the person's text in the editor.
async function editing(typed, onDisk) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "notes-test-")));
  const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" });
  git("init", "-q", "-b", "master");
  writeFileSync(join(root, "code.txt"), "1\n");
  git("add", "code.txt");
  git("commit", "-q", "-m", "one");
  const plan = await locate(root);
  if (onDisk !== null) {
    execFileSync("mkdir", ["-p", join(root, "docs/dev/project-management/plans")]);
    writeFileSync(plan.file, onDisk);
    git("add", "-A");
    git("commit", "-q", "-m", "plan");
  }
  const view = new Notes(), jobs = [];
  const cx = { spawn: (task) => { jobs.push(task(cx)); }, notify() {} };
  view.init();
  view.at = { file: plan.file, tab: "tab1", label: "repo", plan };
  view.text = onDisk;
  view.loaded = true;
  view.editor = { value: () => typed, release() {} };
  const settle = async () => { for (let i = 0; i < jobs.length; i++) await jobs[i]; await view.pending; };
  return { view, cx, settle, root, git, plan };
}

test("Save commits the plan file alone: what an agent has staged stays staged", async () => {
  const { view, cx, settle, root, git, plan } = await editing(">>> 1. a", null);
  writeFileSync(join(root, "agent.txt"), "in progress\n");
  git("add", "agent.txt");
  view.save(cx);
  await settle();
  assert.equal(read(plan.file), ">>> 1. a\n");
  assert.equal(git("log", "-1", "--format=%s", "--name-only").trim(), "docs(plan): update worktree plan\n\ndocs/dev/project-management/plans/next-master.md");
  assert.equal(git("status", "--porcelain").trim(), "A  agent.txt");
  assert.deepEqual(alerts, []);
  assert.equal(view.text, ">>> 1. a\n", "the panel shows what was written");
});

test("Save never replaces a plan that changed on disk: the text returns in the editor, and only a second Save writes it", async () => {
  const { view, cx, settle, plan } = await editing("mine", "old\n");
  writeFileSync(plan.file, "newer, by an agent\n");
  view.save(cx);
  await settle();
  assert.equal(read(plan.file), "newer, by an agent\n");
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].level, "error");
  assert.equal(editors.at(-1).value, "mine\n", "the editor opens again with the text that was not written");

  // Review 2026-12-11: the returned edit counted as typed, so a tab switch wrote it over the agent's plan.
  view.leave();
  await settle();
  assert.equal(read(plan.file), "newer, by an agent\n", "leaving the returned edit writes nothing");
  await view.load(cx);
  assert.equal(editors.at(-1).value, "mine\n", "the text is back when the note shows again");
  view.save(cx);
  await settle();
  assert.equal(read(plan.file), "mine\n");
});

test("on a detached HEAD the plan is written and not committed: a file committed there leaves the tree at the next switch", async () => {
  const { view, cx, settle, root, git } = await showing("- [ ] a\n");
  git("checkout", "-q", "--detach");
  const head = git("rev-parse", "HEAD"), plan = await locate(root);
  Object.assign(view, { at: { file: plan.file, tab: "tab1", label: "repo", plan }, text: null, adder: { value: () => "first", set_value() {} } });
  view.append(cx);
  await settle();
  assert.equal(read(plan.file), "- [ ] first\n");
  assert.equal(git("rev-parse", "HEAD"), head);
  assert.deepEqual(alerts, []);
});

test("a plan is not committed to another branch: the write lands, and the missing commit is reported", async () => {
  const { view, cx, settle, git, plan } = await showing("- [ ] a\n");
  git("checkout", "-q", "-b", "other");
  const head = git("rev-parse", "HEAD");
  view.change("Marking the step", toggle(view.text, 0, "2026-12-12"), cx);
  await settle();
  assert.equal(read(plan.file), "- [x] a\n");
  assert.equal(git("rev-parse", "HEAD"), head);
  assert.deepEqual(alerts.map((a) => a.title), ["Plan saved, but not committed"]);
});

test("an emptied plan is removed, and the removal is committed", async () => {
  const { view, cx, settle, git, plan } = await editing("  \n", ">>> 1. a\n");
  view.save(cx);
  await settle();
  assert.equal(read(plan.file), null);
  assert.equal(git("status", "--porcelain").trim(), "");
  assert.equal(git("log", "-1", "--format=%s").trim(), "docs(plan): update worktree plan");
  assert.equal(view.text, null);
});

test("leaving an edit that changed nothing writes nothing and commits nothing", async () => {
  const { view, settle, git, plan } = await editing(">>> 1. a", ">>> 1. a\n");
  const head = git("rev-parse", "HEAD");
  view.leave();
  await settle();
  assert.equal(git("rev-parse", "HEAD"), head);
  assert.equal(read(plan.file), ">>> 1. a\n");
});

test("leaving a changed edit writes it and commits it", async () => {
  const { view, settle, git, plan } = await editing(">>> 1. a\n2. b", ">>> 1. a\n");
  view.dirty = true;
  view.leave();
  await settle();
  assert.equal(read(plan.file), ">>> 1. a\n2. b\n");
  assert.equal(git("status", "--porcelain").trim(), "");
});

// 2026-12-11: a plan was removed 38 seconds after it was made, at the moment the mod reloaded
// with its editor open. Only Save may remove a file.
test("leaving never removes a file: an editor that comes back empty changes nothing", async () => {
  for (const dirty of [false, true]) {
    const { view, settle, git, plan } = await editing("", ">>> 1. a\n");
    const head = git("rev-parse", "HEAD");
    view.dirty = dirty;
    view.leave();
    await settle();
    assert.equal(read(plan.file), ">>> 1. a\n", `dirty: ${dirty}`);
    assert.equal(git("rev-parse", "HEAD"), head);
  }
});

// A view that shows the plan as rows: no editor is open.
async function showing(onDisk) {
  const made = await editing("", onDisk);
  made.view.editor = null;
  return made;
}

test("ticks that follow each other at once all land, each on the text of the tick before, and each is committed", async () => {
  const { view, cx, settle, git, plan } = await showing("- [ ] a\n- [ ] b\n- [ ] c\n");
  view.change("Marking the step", toggle(view.text, 0, "2026-12-12"), cx);
  assert.equal(view.text, "- [x] a\n>>> - [ ] b\n- [ ] c\n", "the tick shows before the write ends");
  view.change("Marking the step", toggle(view.text, 1, "2026-12-12"), cx);
  await settle();
  assert.equal(read(plan.file), "- [x] a\n- [x] b\n>>> - [ ] c\n");
  assert.equal(view.text, read(plan.file));
  assert.equal(git("status", "--porcelain").trim(), "");
  assert.deepEqual([alerts, view.busy, view.jobs], [[], null, 0]);
});

test("a tick never replaces a plan that an agent changed: it is reported, and the panel shows the file", async () => {
  const { view, cx, settle, plan } = await showing("- [ ] a\n");
  writeFileSync(plan.file, "- [ ] a\n- [ ] from the agent\n");
  view.change("Marking the step", toggle(view.text, 0, "2026-12-12"), cx);
  await settle();
  assert.equal(read(plan.file), "- [ ] a\n- [ ] from the agent\n");
  assert.equal(view.text, read(plan.file));
  assert.equal(alerts.length, 1);
});

test("the edit of one line changes its text alone, and Delete in it takes the step", async () => {
  const { view, cx, settle, plan } = await showing(">>> - [ ] a\n- [ ] b\n");
  const typed = (value) => ({ value: () => value, release() {} });
  view.draft = { line: 0, input: typed("new text") };
  view.settle(cx);
  await settle();
  assert.equal(read(plan.file), ">>> - [ ] new text\n- [ ] b\n");
  assert.equal(view.draft, null);
  view.draft = { line: 0, input: typed("new text") };
  view.settle(cx, "Deleting", (text, line) => remove(text, line));
  await settle();
  assert.equal(read(plan.file), "- [ ] b\n");
});

test("the Add field starts a plan, and a new step is written like the steps before it", async () => {
  const { view, cx, settle, git, plan } = await showing(null);
  let typed = "first";
  view.adder = { value: () => typed, set_value: (v) => { typed = v; } };
  view.append(cx);
  assert.equal(typed, "", "the field is free for the next step");
  typed = "second";
  view.append(cx);
  await settle();
  assert.equal(read(plan.file), "- [ ] first\n- [ ] second\n");
  assert.equal(git("status", "--porcelain").trim(), "");
});

test("leaving survives an editor that died in a reload", async () => {
  const { view, settle, plan } = await editing("x", ">>> 1. a\n");
  view.dirty = true;
  view.editor = { value() { throw new Error("released"); }, release() { throw new Error("released"); } };
  view.leave();
  await settle();
  assert.equal(read(plan.file), ">>> 1. a\n");
  assert.equal(view.editor, null);
});

// The person, 2026-12-11: the lines below a step can be the prompt for its session, so the edit
// of a step holds long text. What follows keeps that text when something else happens meanwhile.
const field = (value) => ({ value: () => value, release() {} });
const step = (line, title, more, had) => ({ line, input: field(title), body: field(more), had });

test("the edit of a step writes its text and its details, and details that were not touched stay byte for byte", async () => {
  const { view, cx, settle, git, plan } = await showing("- [ ] a\n  old, with a hard break  \n- [ ] b\n");
  view.draft = step(0, "a2", "old, with a hard break  ", "old, with a hard break  ");
  view.settle(cx);
  await settle();
  assert.equal(read(plan.file), "- [ ] a2\n  old, with a hard break  \n- [ ] b\n");
  view.draft = step(0, "a2", "Run the review.\n\n- no loop\n", "old, with a hard break  ");
  view.settle(cx);
  await settle();
  assert.equal(read(plan.file), "- [ ] a2\n  Run the review.\n\n  - no loop\n- [ ] b\n");
  assert.equal(git("status", "--porcelain").trim(), "");
  assert.deepEqual(alerts, []);
});

test("an edit of a step lands on the newer plan of an agent, at the line of that step", async () => {
  const { view, cx, settle, plan } = await showing("- [ ] a\n- [ ] b\n");
  writeFileSync(plan.file, "- [x] done by the agent\n- [ ] a\n- [ ] b\n- [ ] follow-up\n");
  view.draft = step(0, "a", "the prompt", "");
  view.settle(cx);
  await settle();
  assert.equal(read(plan.file), "- [x] done by the agent\n- [ ] a\n  the prompt\n- [ ] b\n- [ ] follow-up\n");
  assert.equal(view.text, read(plan.file));
  assert.deepEqual(alerts, []);
});

test("an edit of a step that the agent changed too is not written, and the typed text goes to the alert log", async () => {
  const { view, cx, settle, plan } = await showing("- [ ] a\n");
  writeFileSync(plan.file, "- [x] a\n");
  view.draft = step(0, "a", "a long prompt", "");
  view.settle(cx);
  await settle();
  assert.equal(read(plan.file), "- [x] a\n");
  assert.deepEqual(alerts.map((a) => [a.level, a.body.includes("a long prompt")]), [["warning", true], ["error", false]]);
});

test("the person looks at another tab with a step in its edit: the typed text is written", async () => {
  const { view, cx, settle, plan } = await showing("- [ ] a\n");
  view.draft = step(0, "a", "typed so far", "");
  view.resolve({ tab: { id: "tab2", name: "2" }, cwd: realpathSync(tmpdir()), branch: null, on: null }, cx);
  await settle();
  assert.equal(read(plan.file), "- [ ] a\n  typed so far\n");
  assert.equal(view.draft, null);
  assert.equal(view.at.tab, "tab2");
});

test("the panel closes with a step in its edit: the typed text is written, and fields that read empty change nothing", async () => {
  const { view, plan } = await showing("- [ ] a\n  the prompt\n");
  view.draft = step(0, "a", "the prompt, longer", "the prompt");
  await view.close();
  assert.equal(read(plan.file), "- [ ] a\n  the prompt, longer\n");
  view.text = read(plan.file);
  view.draft = step(0, "", "", "the prompt, longer"); // fields that died in a reload of the mod
  await view.close();
  assert.equal(read(plan.file), "- [ ] a\n  the prompt, longer\n");
  view.draft = { line: 0, input: { value() { throw new Error("released"); } } };
  await view.close();
  assert.equal(read(plan.file), "- [ ] a\n  the prompt, longer\n");
});

test("the file changes under an open edit: the edit follows its line, or ends with the typed text in the alert log", async () => {
  const { view, cx, plan } = await showing("- [ ] a\n- [ ] b\n");
  view.draft = step(1, "b", "typed", "");
  writeFileSync(plan.file, "- [ ] new first\n- [ ] a\n- [ ] b\n");
  await view.load(cx);
  assert.equal(view.draft.line, 2);
  writeFileSync(plan.file, "- [ ] new first\n- [ ] a\n- [x] b\n");
  await view.load(cx);
  assert.equal(view.draft, null);
  assert.deepEqual(alerts.map((a) => [a.level, a.body]), [["warning", "b\n\ntyped"]]);
});
