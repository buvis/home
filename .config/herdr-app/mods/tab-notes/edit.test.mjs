// Run: node --test mods/tab-notes/edit.test.mjs
// The edit of a step while agents write the same file, and what the person decided on 2026-12-13
// (docs/dev/project-management/reviews/worktree-plan-2026-12-11.md, round 4). Most tests come from
// a review by Codex: each one failed on the code before it. The harness is the one of
// save.test.mjs (a real git and real files in a scratch repo), with `stage` hooks that let an
// "agent" write between two steps of the panel, a fake second machine (`remote`), and stand-ins
// for the UI kit that record what the panel draws (click handlers by id, Markdown views).
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, test } from "node:test";
import { installHost } from "../../tests/harness.mjs";

// The scratch repo's own config only: no signing and no hooks of the person.
Object.assign(process.env, { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null",
  GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" });

const read = (path) => (existsSync(path) ? readFileSync(path, "utf8") : null);
let alerts, editors, stage, remote, drawn, world;

// An element of the UI kit: takes any builder, remembers its id and the handlers given to it.
const el = () => {
  let id = null;
  const proxy = new Proxy(() => {}, {
    get: (_target, name) => (typeof name === "symbol" || name === "then" ? undefined : (...args) => {
      if (name === "id") id = args[0];
      if (name === "on_click" && id !== null) drawn?.clicks.set(id, args[0]);
      if (name === "on_key_down") drawn?.keys.push(args[0]);
      if (name === "child" && typeof args[0] === "string") drawn?.words.push(args[0]);
      if (name === "when" && args[0]) args[1](proxy);
      if (name === "hover") args[0](el());
      return proxy;
    }),
  });
  return proxy;
};
// A text field of the UI kit (InputState, TextareaState). `type` is the person: the text changes and
// the kit sends "change". `dead`: the field was released ("throws") or reads empty ("empty").
const kitField = (options = {}) => {
  const heard = [];
  const f = { text: options.value ?? "", dead: null, focus() {}, set_auto_grow() {},
    on(event, handler) { if (event === "change") heard.push(handler); },
    type(text, cx) { f.text = text; for (const handler of heard) handler({}, cx); },
    release() { f.dead ??= "throws"; },
    value() { if (f.dead === "throws") throw new Error("released"); return f.dead === "empty" ? "" : f.text; },
    set_value(v) { f.text = v; } };
  return f;
};

const scrolled = [];
// `on` (another machine) is ignored: the fake machine has the same folders as this one. A command
// has no terminal, as in the app: a wait check refuses the terminal of a person who runs these tests.
const exec = async (cmd, args, { cwd } = {}) => {
  await stage.exec?.(cmd, args);
  const r = spawnSync(cmd, args, { cwd, encoding: "utf8", env: { ...process.env, ...stage.env }, detached: true });
  if (r.error) throw r.error;
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
};
const editor = (options) => { editors.push(options); return { value: () => options.value, release() {}, focus() {}, on() {} }; };
globalThis.__herdr = {
  exec,
  readTextFile: async (path, { on } = {}) => {
    if (on) return remote.get(`${on}:${path}`) ?? null;
    const text = read(path);
    await stage.afterRead?.(path, text);
    return text;
  },
  // herdr's rule: the write lands only over the text the caller read.
  writeTextFile: async (path, text, expected) => {
    if (read(path) !== expected) throw new Error("stale snapshot");
    writeFileSync(path, text);
  },
  notify: (alert) => { alerts.push(alert); },
  theme: () => new Proxy({}, { get: () => "#112233" }), settings: () => ({}), appHome: () => world.home, home: () => world.user, focused: () => null, window: () => null,
  spaces: () => world.spaces, machines: () => world.machines, panes: () => [], agents: () => [], knownAgents: async () => [], openOverlay: () => null,
};
const hooks = installHost({ kit: {
  div: el, svg: el, v_flex: el, h_flex: el, Editor: { new: el }, Input: { new: el }, Textarea: { new: el },
  TextView: { markdown: (id, text) => { drawn?.markdown.set(id, text); return el(); } },
  ScrollHandle: { new: () => ({ scroll_to_item: (i) => { scrolled.push(i); } }) },
  InputState: { new: (o) => kitField(o) }, TextareaState: { new: (o) => kitField(o) }, EditorState: { new: (o) => editor(o) },
} });
const { default: Notes } = await import("./main.js");
const { locate, remove } = await import("./plan.js");
hooks.deregister();

beforeEach(() => { alerts = []; editors = []; stage = {}; remote = new Map(); drawn = null; world = { home: "/nowhere", user: "/nowhere", spaces: [], machines: [] }; });

// A view on the plan of a scratch repo, with the person's text in the editor (save.test.mjs).
async function editing(typed, onDisk) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "notes-edit-")));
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
  const cx = { spawn: (task) => { jobs.push(task(cx)); }, notify() {}, timer: { after() {}, every() {} }, stop_propagation() {}, write_to_clipboard() {} };
  view.init();
  view.at = { file: plan.file, tab: "tab1", label: "repo", plan };
  view.text = onDisk;
  view.loaded = true;
  view.editor = { value: () => typed, release() {} };
  // render() finds nothing new to look up: no tab, no agent turn, no machine came or went.
  Object.assign(view, { key: null, turn: "", seen: "[[],[]]" });
  const settle = async () => { for (let i = 0; i < jobs.length; i++) await jobs[i]; await view.pending; };
  return { view, cx, settle, root, git, plan };
}
// A view that shows the plan as rows: no editor is open.
async function showing(onDisk) {
  const made = await editing("", onDisk);
  made.view.editor = null;
  return made;
}
// What the panel draws now: the click handlers by element id, the key handlers, the Markdown views, the plain words.
const draw = (view, cx) => { drawn = { clicks: new Map(), keys: [], markdown: new Map(), words: [] }; view.render(cx); return drawn; };
const click = (view, cx, id) => draw(view, cx).clicks.get(id)(null, cx);
const escape = (view, cx) => { for (const key of draw(view, cx).keys) key({ key: "escape" }, cx); };
const field = (value) => ({ value: () => value, release() {} });
// An open edit of a step as the panel keeps it: `title` and `more` are typed, `had` and `was` are the texts at its start.
const step = (line, title, more, had, was = title) => ({ line, input: field(title), body: field(more), had, title: was });
const reported = (words) => alerts.some((a) => String(a.body ?? "").includes(words));
const seen = (file) => `file: ${JSON.stringify(file)}; alerts: ${JSON.stringify(alerts.map((a) => [a.level, a.title, a.body]))}`;

test("a step edit never replaces details that an agent changed meanwhile: the newer details stay, and the typed details go to an alert", async () => {
  const newer = "1. Run\n   theirs\n", got = {};
  for (const path of ["afterRefusedWrite", "afterReload"]) {
    alerts = [];
    const { view, cx, settle, plan } = await showing("1. Run\n   old\n");
    view.draft = step(0, "Run", "mine", "old");
    writeFileSync(plan.file, newer); // the agent: new details, the line of the step as it was
    if (path === "afterReload") await view.load(cx); // the panel reads the newer file while the edit is open
    view.settle(cx);
    await settle();
    got[path] = { file: read(plan.file), mineReported: reported("mine") };
  }
  const kept = { file: newer, mineReported: true };
  assert.deepEqual(got, { afterRefusedWrite: kept, afterReload: kept });
});

test("Delete in a step edit never removes details that an agent added meanwhile", async () => {
  const { view, cx, settle, plan } = await showing("1. Run\n   old\n2. Next\n");
  view.draft = step(0, "Run", "old", "old");
  const newer = "1. Run\n   old\n   added by the agent\n2. Next\n";
  writeFileSync(plan.file, newer);
  view.settle(cx, "Deleting", (text, line) => remove(text, line));
  await settle();
  assert.equal(read(plan.file), newer, seen(read(plan.file)));
});

test("a step edit is never applied to another step that has the same line", async () => {
  const { view, cx, settle, plan } = await showing("- [ ] Run\n  staging\n- [ ] Run\n  production\n");
  view.draft = step(2, "Run", "production only", "production");
  const newer = "- [ ] Run\n  staging\n- [x] Run\n  production\n"; // the agent ticks the second step
  writeFileSync(plan.file, newer);
  view.settle(cx);
  await settle();
  assert.deepEqual([read(plan.file), reported("production only")], [newer, true], seen(read(plan.file)));
});

// ponytail in main.js (leave): the panel does not merge two texts. The words carry the decision.
test("a refused Save of the whole text says that a second Save replaces the newer file, and only that second Save does it", async () => {
  const { view, cx, settle, plan } = await editing("1. Mine\n", "1. A\n");
  const newer = "1. A\n2. Agent follow-up\n";
  writeFileSync(plan.file, newer);
  view.save(cx);
  await settle();
  assert.equal(read(plan.file), newer, "the first Save is refused");
  assert.equal(editors.at(-1)?.value, "1. Mine\n", "the refused text is back in the editor");
  assert.ok(reported("a second Save replaces that file"), seen(read(plan.file)));
});

// Staged race: the agent's write lands after the panel emptied the file and before it removes it.
test("the removal of the last step never deletes a file that an agent wrote in between", async () => {
  const { view, cx, settle, git, plan } = await showing("1. A\n");
  const newer = "2. Agent follow-up\n";
  let staged = 0;
  stage.exec = (cmd, args) => { if (cmd === "sh" && String(args[1]).includes("rm -f")) { staged++; writeFileSync(plan.file, newer); } };
  view.draft = step(0, "A", "", "");
  view.settle(cx, "Deleting", (text, line) => remove(text, line));
  await settle();
  assert.deepEqual([staged, read(plan.file)], [1, newer], `${seen(read(plan.file))}; last commit: ${git("log", "-1", "--format=%s", "--name-status").trim()}`);
});

test("the last step is removed with its file when no agent writes, and an agent's write before the removal keeps its follow-up", async () => {
  const { view, cx, settle, git, plan } = await showing("1. A\n");
  let removals = 0;
  stage.exec = (cmd, args) => { if (cmd === "sh" && String(args[1]).includes("rm -f")) removals++; };
  view.draft = step(0, "A", "", "");
  view.settle(cx, "Deleting", (text, line) => remove(text, line));
  await settle();
  assert.deepEqual([read(plan.file), removals, git("status", "--porcelain").trim(), alerts], [null, 1, "", []]);

  const other = await showing("1. A\n"), newer = "1. A\n2. Agent follow-up\n";
  writeFileSync(other.plan.file, newer);
  other.view.draft = step(0, "A", "", "");
  other.view.settle(other.cx, "Deleting", (text, line) => remove(text, line));
  await other.settle();
  // The write over the old text is refused, and the retry takes step A alone from the agent's text.
  assert.deepEqual([read(other.plan.file), removals, alerts], ["2. Agent follow-up\n", 1, []]);
});

// Staged race: the agent appends once before the first write, and once more after the retry read the file.
test("a step edit whose second write is refused too is not lost: the typed text goes to an alert", async () => {
  const { view, cx, settle, plan } = await showing("- [ ] a\n- [ ] b\n");
  view.draft = step(0, "a", "typed details", "");
  writeFileSync(plan.file, "- [ ] a\n- [ ] b\n- [ ] first by the agent\n");
  let reads = 0;
  stage.afterRead = (path, text) => { if (path === plan.file && !reads++) writeFileSync(plan.file, `${text}- [ ] second by the agent\n`); };
  view.settle(cx);
  await settle();
  assert.equal(reads > 0, true, "the retry read the file");
  assert.equal(read(plan.file), "- [ ] a\n- [ ] b\n- [ ] first by the agent\n- [ ] second by the agent\n");
  assert.ok(reported("typed details"), seen(read(plan.file)));
});

test("a step edit lands on the newer plan of an agent when its step is as it was there", async () => {
  const { view, cx, settle, plan } = await showing("- [ ] a\n- [ ] b\n");
  view.draft = step(0, "a", "typed details", "");
  writeFileSync(plan.file, "- [ ] a\n- [ ] b\n- [ ] first by the agent\n");
  view.settle(cx);
  await settle();
  assert.equal(read(plan.file), "- [ ] a\n  typed details\n- [ ] b\n- [ ] first by the agent\n");
  assert.deepEqual(alerts, []);
});

test("a new step also goes to the end of a plan that an agent wrote meanwhile, and a step that cannot be written returns to the Add field", async () => {
  const { view, cx, settle, plan } = await showing("- [ ] a\n");
  let typed = "my new step";
  view.adder = { value: () => typed, set_value: (v) => { typed = v; } };
  writeFileSync(plan.file, "- [ ] a\n- [ ] from the agent\n");
  view.append(cx);
  await settle();
  assert.deepEqual([read(plan.file), typed], ["- [ ] a\n- [ ] from the agent\n- [ ] my new step\n", ""]);

  // No folder for the plan can be made (a file stands where the folder goes): the reason names mkdir.
  const blocked = await showing(null);
  writeFileSync(join(blocked.root, "docs"), "not a folder\n");
  typed = "the first step";
  blocked.view.adder = view.adder;
  blocked.view.append(blocked.cx);
  await blocked.settle();
  assert.equal(typed, "the first step", "the text is back in the field");
  assert.ok(alerts.some((a) => a.title === "Adding the step: failed" && /mkdir/.test(a.body)), seen(read(blocked.plan.file)));
});

// The fields die as they do in a reload of the mod: value() throws, or reads empty.
test("a typed step edit whose fields died in a reload is written when the panel closes", async () => {
  const typed = "the prompt, with a long text that the person typed", got = {};
  for (const dead of ["throws", "empty"]) {
    for (const known of ["by a change event", "by a draw"]) {
      const { view, cx, plan } = await showing("- [ ] a\n  the prompt\n");
      click(view, cx, "notes-row-0-pen");
      if (known === "by a change event") view.draft.body.type(typed, cx); else { view.draft.body.text = typed; draw(view, cx); }
      view.draft.input.dead = view.draft.body.dead = dead;
      await view.close();
      got[`${dead}, ${known}`] = read(plan.file);
    }
  }
  const saved = `- [ ] a\n  ${typed}\n`;
  assert.deepEqual(got, { "throws, by a change event": saved, "throws, by a draw": saved, "empty, by a change event": saved, "empty, by a draw": saved });
  assert.deepEqual(alerts, []);
});

test("the panel closes with a step in its edit: typed text is written, emptied details are removed, and an edit that was not typed in writes nothing", async () => {
  const before = "1. Run `printf 'a  b'`\n   the prompt\n2. b\n";
  const { view, cx, git, plan } = await showing(before);
  const head = git("rev-parse", "HEAD");
  click(view, cx, "notes-row-0-pen");
  assert.deepEqual([view.draft.line, view.draft.input.text, view.draft.body.text], [0, "Run `printf 'a  b'`", "the prompt"]);
  await view.close();
  assert.deepEqual([read(plan.file), git("rev-parse", "HEAD")], [before, head], "not typed in: nothing is written");
  view.draft.body.type("the prompt, longer", cx);
  await view.close();
  assert.equal(read(plan.file), before.replace("the prompt", "the prompt, longer"));
  view.text = read(plan.file);
  view.draft.body.type("", cx);
  await view.close();
  assert.equal(read(plan.file), "1. Run `printf 'a  b'`\n2. b\n", "the person emptied the details");
  assert.deepEqual(alerts, []);
});

test("the pencil of another row never drops an open edit with changed text: it warns, and the edit stays", async () => {
  const { view, cx, settle, plan } = await showing("- [ ] A\n- [ ] B\n");
  click(view, cx, "notes-row-0-pen");
  click(view, cx, "notes-row-1-pen");
  assert.equal(view.draft.line, 1, "an edit that was not typed in gives way");
  view.draft.body.type("a long prompt for the session of B", cx);
  click(view, cx, "notes-row-0-pen");
  await settle();
  assert.deepEqual([view.draft.line, view.draft.body.text, read(plan.file)], [1, "a long prompt for the session of B", "- [ ] A\n- [ ] B\n"]);
  assert.ok(draw(view, cx).words.some((w) => w.includes("This edit has changes")), "the warning is drawn");
});

// The person, 2026-12-13: Escape dropped a long prompt with one key.
test("Escape closes an edit that was not typed in at once; on changed text the first Escape warns and the second one drops it", async () => {
  const { view, cx, plan } = await showing("- [ ] A\n  old\n");
  click(view, cx, "notes-row-0-pen");
  escape(view, cx);
  assert.equal(view.draft, null, "nothing was typed");

  click(view, cx, "notes-row-0-pen");
  view.draft.body.type("a long prompt", cx);
  escape(view, cx);
  assert.equal(view.draft?.body.text, "a long prompt", "the first Escape keeps the edit");
  assert.ok(draw(view, cx).words.some((w) => w.includes("Escape now drops them")), "the warning is drawn");
  view.draft.body.type("a long prompt, and more", cx);
  assert.equal(draw(view, cx).words.some((w) => w.includes("Escape now drops them")), false, "new text ends the warning");
  escape(view, cx);
  assert.notEqual(view.draft, null, "new text is warned about again");
  escape(view, cx);
  assert.deepEqual([view.draft, read(plan.file), alerts], [null, "- [ ] A\n  old\n", []]);

  // The cross of the edit does the same.
  click(view, cx, "notes-row-0-pen");
  view.draft.input.type("A, renamed", cx);
  click(view, cx, "notes-drop");
  assert.notEqual(view.draft, null);
  click(view, cx, "notes-drop");
  assert.equal(view.draft, null);
});

// The person, 2026-12-13: three places up took pencil, Up, pencil, Up, pencil, Up.
test("Up and Down save the edit and keep it open on the moved step, so the next click moves it again", async () => {
  const { view, cx, settle, plan } = await showing("1. a\n2. b\n3. c\n   old\n");
  click(view, cx, "notes-row-2-pen");
  view.draft.body.type("the prompt of c", cx);
  click(view, cx, "notes-up");
  await settle();
  assert.equal(read(plan.file), "1. a\n2. c\n   the prompt of c\n3. b\n");
  assert.deepEqual([view.draft?.line, view.draft?.input.text, view.draft?.body.text], [1, "c", "the prompt of c"]);
  click(view, cx, "notes-up");
  await settle();
  assert.equal(read(plan.file), "1. c\n   the prompt of c\n2. a\n3. b\n");
  assert.equal(view.draft?.line, 0);
  click(view, cx, "notes-up"); // the first step cannot go up: the edit stays where it is
  await settle();
  assert.equal(view.draft?.line, 0);
  click(view, cx, "notes-down");
  await settle();
  assert.equal(read(plan.file), "1. a\n2. c\n   the prompt of c\n3. b\n");
  assert.deepEqual([view.draft?.line, alerts], [1, []]);
});

// A new step goes after the last step, before the notes at the end: their line numbers move.
test("a step added while a line is in its edit saves that edit first, so the edit never lands on another line", async () => {
  const { view, cx, settle, plan } = await showing("1. a\n2. b\n\nA note.\n");
  click(view, cx, "notes-row-3-pen");
  view.draft.input.type("A note, changed.", cx);
  let typed = "c";
  view.adder = { value: () => typed, set_value: (v) => { typed = v; } };
  view.append(cx);
  await settle();
  assert.deepEqual([read(plan.file), view.draft, alerts], ["1. a\n2. b\n3. c\n\nA note, changed.\n", null, []]);
});

// Fields that died in a reload read as empty too. A change comes from live fields only.
test("details that the person emptied are removed, also while the title field is empty: an empty title changes nothing", async () => {
  const { view, cx, settle, plan } = await showing("1. a\n   the details\n2. b\n");
  click(view, cx, "notes-row-0-pen");
  view.draft.input.type("", cx);
  view.draft.body.type("", cx);
  click(view, cx, "notes-keep");
  await settle();
  assert.equal(read(plan.file), "1. a\n2. b\n");
});

// The second machine is a stand-in: readTextFile({ on: "vps" }) answers from `remote`, and the
// look for the plan runs in the same folders, so the plan there has the same absolute path.
test("a switch to a tab of another machine with the same plan path settles the open edit against the local file", async () => {
  const { view, cx, settle, root, plan } = await showing("- [ ] a\n");
  view.draft = step(0, "a", "typed so far", "");
  remote.set(`vps:${plan.file}`, "- [ ] renamed on the other machine\n");
  view.resolve({ tab: { id: "vps/tab9", name: "9" }, cwd: root, branch: "master", on: "vps" }, cx);
  await settle();
  assert.equal(view.at.plan.on, "vps", "the panel shows the plan of the other machine");
  assert.deepEqual({ local: read(plan.file), alerts: alerts.map((a) => [a.title, a.body]) }, { local: "- [ ] a\n  typed so far\n", alerts: [] });
});

test("the fold of the details belongs to one step: a step with the same text stays folded, and the fold follows a step that moves", async () => {
  const { view, cx, settle, plan } = await showing("- Review\n  staging\n- Review\n  production\n- Ship\n");
  const details = () => [...draw(view, cx).markdown].filter(([id]) => id.endsWith("-d"));
  assert.deepEqual(details(), [], "the steps start folded");
  click(view, cx, "notes-row-2-more");
  assert.deepEqual(details(), [["notes-row-2-d", "production"]]);
  click(view, cx, "notes-row-2-pen");
  view.draft.input.type("Review production", cx);
  click(view, cx, "notes-down");
  await settle();
  assert.equal(read(plan.file), "- Review\n  staging\n- Ship\n- Review production\n  production\n");
  click(view, cx, "notes-keep");
  await settle();
  assert.deepEqual(details(), [["notes-row-3-d", "production"]]);
});

// A guard for the rule in typed(): Save reads live fields, so it does not need a change event.
test("Save removes details that the person emptied, also when no change event came", async () => {
  const { view, cx, settle, plan } = await showing("1. a\n   the details\n2. b\n");
  click(view, cx, "notes-row-0-pen");
  view.draft.body.text = "";
  click(view, cx, "notes-keep");
  await settle();
  assert.equal(read(plan.file), "1. a\n2. b\n");
});

// The tests below come from the second review of 2026-12-13 (Codex, of the fixes above): each one
// failed on the code before it.

// The "agent" writes between the look at the file and its removal: a stand-in for `rm` writes the plan first.
test("the removal of the last step keeps a file that an agent writes between the check and the removal", async () => {
  const { view, cx, settle, root, plan } = await showing("1. A\n");
  const bin = join(root, ".bin"), newer = "2. Agent follow-up\n";
  mkdirSync(bin);
  writeFileSync(join(bin, "rm"), '#!/bin/sh\nprintf \'%s\' "$AGENT_TEXT" > "$PLAN_FILE"\nexec /bin/rm "$@"\n', { mode: 0o755 });
  stage.env = { PATH: `${bin}:${process.env.PATH}`, PLAN_FILE: plan.file, AGENT_TEXT: newer };
  view.draft = step(0, "A", "", "");
  view.settle(cx, "Deleting", (text, line) => remove(text, line));
  await settle();
  assert.equal(read(plan.file), newer, seen(read(plan.file)));
});

test("an edit of one of two equal steps is not applied to its twin when the agent removed one of them", async () => {
  const { view, cx, settle, plan } = await showing("- Run\n  old\n- Run\n  old\n");
  view.draft = step(2, "Run", "mine", "old");
  const newer = "- Run\n  old\n";
  writeFileSync(plan.file, newer);
  view.settle(cx);
  await settle();
  assert.deepEqual([read(plan.file), reported("mine")], [newer, true], seen(read(plan.file)));
});

test("Delete in an edit leaves a step whose lines the agent indented again, and a line that the agent put in a code fence", async () => {
  const got = {};
  for (const [name, before, newer] of [["indented", "- A\n  detail\n- B\n", "- A\n    detail\n- B\n"], ["fenced", "- A\n- B\n", "```\n- A\n```\n- B\n"]]) {
    const { view, cx, settle, plan } = await showing(before);
    click(view, cx, "notes-row-0-pen");
    writeFileSync(plan.file, newer);
    click(view, cx, "notes-remove");
    await settle();
    got[name] = read(plan.file) === newer;
  }
  assert.deepEqual(got, { indented: true, fenced: true });
});

test("one field that died alone does not erase its text when the panel closes", async () => {
  const { view, cx, plan } = await showing("1. A\n   old\n");
  click(view, cx, "notes-row-0-pen");
  view.draft.body.type("new prompt", cx);
  view.draft.body.dead = "empty";
  await view.close();
  assert.equal(read(plan.file), "1. A\n   new prompt\n");
});

test("a tick on the step in its edit saves the edit first, so the new text does not open the step again", async () => {
  const { view, cx, settle, plan } = await showing("1. A\n2. B\n");
  click(view, cx, "notes-row-0-pen");
  view.draft.input.type("Renamed", cx);
  click(view, cx, "notes-row-box-0");
  await settle();
  const d = new Date(), two = (n) => String(n).padStart(2, "0");
  assert.deepEqual([read(plan.file), view.draft], [`1. Renamed DONE ${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}.\n>>> 2. B\n`, null]);
});

test("a new step also starts a plan that an agent emptied or removed meanwhile, and a step that fails for another plan goes to an alert, not to the field", async () => {
  let typed;
  const adder = { value: () => typed, set_value: (v) => { typed = v; } };
  for (const emptied of [(file) => writeFileSync(file, ""), (file) => execFileSync("rm", [file])]) {
    const { view, cx, settle, plan } = await showing("1. A\n");
    typed = "B";
    view.adder = adder;
    emptied(plan.file);
    view.append(cx);
    await settle();
    assert.deepEqual([read(plan.file), typed, alerts], ["- [ ] B\n", "", []]);
  }
  // The person looks at another plan before the step fails (a file stands where the folder goes).
  const blocked = await showing(null);
  writeFileSync(join(blocked.root, "docs"), "not a folder\n");
  typed = "the first step";
  blocked.view.adder = adder;
  blocked.view.append(blocked.cx);
  blocked.view.at = { file: "/elsewhere/plan.md", tab: "tab2", label: "other", plan: { root: "/elsewhere", file: "/elsewhere/plan.md", on: null, git: false } };
  await blocked.settle();
  assert.equal(typed, "", "the field of the other plan stays empty");
  assert.ok(alerts.some((a) => a.title === "Step not added" && a.body === "the first step"), seen(null));
});

test("the list goes to the current step of a plan on another machine, also when its path is the path of the plan before it", async () => {
  const { view, cx, settle, root, plan } = await showing("1. a\n");
  await view.load(cx);
  remote.set(`vps:${plan.file}`, "1. a DONE 2026-12-13.\n>>> 2. b\n");
  scrolled.length = 0;
  view.resolve({ tab: { id: "vps/tab9", name: "9" }, cwd: root, branch: "master", on: "vps" }, cx);
  await settle();
  assert.deepEqual(scrolled, [1]);
});

// The person, 2026-12-25: a step that waits holds a command that tells if the wait still holds.
// An agent writes that command, and the app runs outside the sandbox of the agents.
test("Check runs the wait check through the sandbox launcher and shows what it says, and without the launcher the command does not run", async () => {
  const { view, cx, settle, root, plan } = await showing("1. Go (waiting for the build)\n   Wait check: `touch ran.txt && test -f built.txt`\n2. Next\n");
  const said = () => draw(view, cx).words.filter((w) => /Checked at \d\d:\d\d\.$/.test(w));
  assert.deepEqual([draw(view, cx).markdown.get("notes-row-0"), drawn.words.includes("Waiting for the build"), drawn.words.includes("touch ran.txt && test -f built.txt")], ["Go", true, true]);
  click(view, cx, "notes-row-0-check");
  await settle();
  assert.deepEqual([existsSync(join(root, "ran.txt")), said().length, /^Still waiting \(exit 127: /.test(said()[0])], [false, 1, true], `no launcher in this home: ${said()}`);

  // A stand-in for run-agent: it notes the folder it starts in and what git may read there.
  const user = realpathSync(mkdtempSync(join(tmpdir(), "notes-user-")));
  mkdirSync(join(user, "bin"));
  writeFileSync(join(user, "bin/run-agent"), `#!/bin/sh\nprintf '%s|%s' "$PWD" "$GIT_DIR" > '${join(user, "started")}'\nexec "$@"\n`, { mode: 0o755 });
  world.user = user;
  click(view, cx, "notes-row-0-check");
  await settle();
  assert.deepEqual([existsSync(join(root, "ran.txt")), said().length, /^Still waiting \(exit 1\)\. Checked at/.test(said()[0])], [true, 1, true], `the command ran in the checkout: ${said()}`);
  assert.match(read(join(user, "started")), /^(?:\/private)?\/var\/empty\|\/dev\/null$/, "the launcher starts where no repo is");
  assert.equal(read(plan.file), "1. Go (waiting for the build)\n   Wait check: `touch ran.txt && test -f built.txt`\n2. Next\n", "a check that fails changes nothing in the plan");
  writeFileSync(join(root, "built.txt"), "");
  click(view, cx, "notes-row-0-check");
  await settle();
  assert.deepEqual([read(plan.file), said()], ["1. Go\n2. Next\n", []], "a check that passes ends the wait");
  assert.deepEqual(alerts, []);
});

// The person, 2026-12-27: "This is a check and if it is manual, then so be it, instead of running a
// command, you will run instructions to human operator and they confirm whether succeeded or not."
const shownIds = (view, cx) => [...draw(view, cx).clicks.keys()].filter((id) => /^notes-row-0-(?:check|yes|no|end)$/.test(id));
// The person makes the check of a step: its icon, then the answer that it succeeded.
const pass = (view, cx, row) => { click(view, cx, `${row}-check`); click(view, cx, `${row}-yes`); };

test("a check that a person makes goes the way of a command: its icon starts it, the answer is its result, and a pass ends the wait", async () => {
  const before = "1. Go (waiting for the user)\n   Wait check: ask: Attach a file; the token must not show.\n   Why: a decision.\n2. Next\n";
  const { view, cx, settle, root, git, plan } = await showing(before);
  const runs = launcher(), said = () => draw(view, cx).words.filter((w) => /Checked at \d\d:\d\d\.$/.test(w));
  // Before the click the row is that of a command: who, what the check is, one icon.
  assert.deepEqual([shownIds(view, cx), drawn.words.includes("Waiting for the user"), drawn.words.includes("Attach a file; the token must not show.")], [["notes-row-0-check"], true, true]);
  click(view, cx, "notes-row-0-check");
  assert.deepEqual([shownIds(view, cx), drawn.words.includes("Attach a file; the token must not show.")], [["notes-row-0-yes", "notes-row-0-no"], true], "the instructions stay in sight of the two answers");
  // A check that did not succeed says so as a command does, changes nothing, and can be made again.
  click(view, cx, "notes-row-0-no");
  await settle();
  assert.deepEqual([read(plan.file), said().map((w) => w.replace(/ at .*$/, "")), shownIds(view, cx)], [before, ["Still waiting (you said: not yet). Checked"], ["notes-row-0-check"]]);
  click(view, cx, "notes-row-0-check");
  assert.deepEqual(said(), [], "the older result goes when the check starts again");
  const yes = draw(view, cx).clicks.get("notes-row-0-yes");
  yes(null, cx);
  yes(null, cx);
  await settle();
  assert.deepEqual([read(plan.file), git("status", "--porcelain").trim(), view.checked.size, alerts], ["1. Go\n   Why: a decision.\n2. Next\n", "", 0, []]);
  assert.equal(draw(view, cx).words.some((w) => w.startsWith("Waiting for")), false);
  assert.deepEqual([runs(), readdirSync(root).sort()], [0, [".git", "code.txt", "docs"]], "no shell reads the instructions");
});

test("the answer to a manual check that the plan runner asked for goes to the runner, and the panel leaves the plan to it", async () => {
  const before = "1. Go (waiting for the user)\n   Wait check: ask: Look\n2. Next\n", { view, cx, settle, plan } = await showing(before);
  const said = () => draw(view, cx).words.filter((w) => /Checked at \d\d:\d\d\.$/.test(w)).map((w) => w.replace(/ Checked at .*$/, "")), sent = [];
  let fault = null;
  view.runner.asked = (p, wait) => (p === plan && [wait.title, wait.who, wait.check].join("|") === "Go|the user|ask: Look" ? { id: "q1" } : null);
  view.runner.answer = async ({ id }, reply) => { sent.push([id, reply]); if (fault) throw fault; };
  pass(view, cx, "notes-row-0");
  await settle();
  assert.deepEqual([sent, read(plan.file), said(), alerts], [[["q1", "Succeeded"]], before, ["You said that it succeeded: the plan runner ends the wait."], []]);
  click(view, cx, "notes-row-0-check");
  click(view, cx, "notes-row-0-no");
  await settle();
  assert.deepEqual([sent[1], said()], [["q1", "Not yet"], ["Still waiting (you said: not yet)."]]);
  // An answer that did not reach the runner is no answer.
  fault = new Error("Request not found.");
  pass(view, cx, "notes-row-0");
  await settle();
  assert.deepEqual([said(), reported("Request not found."), read(plan.file)], [[], true, before]);
});

test("a manual check with no instructions has the same icon and answers, and says that the plan has none", async () => {
  const { view, cx, settle, plan } = await showing("1. Go (waiting for the user)\n   Wait check: false\n2. Next\n");
  assert.deepEqual([shownIds(view, cx), drawn.words.includes("No instructions in the plan. Look yourself: is the wait over?")], [["notes-row-0-check"], true]);
  pass(view, cx, "notes-row-0");
  await settle();
  assert.deepEqual([read(plan.file), alerts], ["1. Go\n2. Next\n", []]);
});

test("instructions show each hidden character as its code, and letters of each script as they are", async () => {
  const { view, cx } = await showing("1. Go (waiting for the user)\n   Wait check: ask: Zavolej Jiřímu\u200b.\n");
  assert.ok(draw(view, cx).words.includes("Zavolej Jiřímu<U+200B>."), drawn.words.join(" | "));
});

test("End wait stays where the plan has no check to make, and takes the wait off the step", async () => {
  const { view, cx, settle, plan } = await showing("1. Go (waiting for the user)\n2. Next\n");
  assert.deepEqual(shownIds(view, cx), ["notes-row-0-end"]);
  click(view, cx, "notes-row-0-end");
  await settle();
  assert.deepEqual([read(plan.file), alerts], ["1. Go\n2. Next\n", []]);
});

// A stand-in for run-agent in a home of its own: each start adds a line to `runs`.
function launcher() {
  const user = realpathSync(mkdtempSync(join(tmpdir(), "notes-user-"))), runs = join(user, "runs");
  mkdirSync(join(user, "bin"));
  writeFileSync(join(user, "bin/run-agent"), `#!/bin/sh\necho run >> '${runs}'\nexec "$@"\n`, { mode: 0o755 });
  world.user = user;
  return () => (read(runs) ?? "").split("\n").filter(Boolean).length;
}

// Review 2026-12-25: End wait takes the check line out of the plan, and the open edit of a step
// below kept its old line number. Its text went onto the line after it, over another step.
test("the end of a wait on one step keeps the open edit of another step on its step", async () => {
  const { view, cx, settle, plan } = await showing("1. Go (waiting for the user)\n   Wait check: false\n2. Sign\n3. Ship\n");
  click(view, cx, "notes-row-2-pen");
  view.draft.input.type("Sign the contract", cx);
  pass(view, cx, "notes-row-0");
  await settle();
  assert.equal(view.draft?.line, 1, "the edit follows its step");
  view.settle(cx);
  await settle();
  assert.deepEqual([read(plan.file), alerts], ["1. Go\n2. Sign the contract\n3. Ship\n", []]);
});

// Review 2026-12-25, second pass: the edit of another row was looked for by its text. A row with
// an equal row after the change, and a note with the step that waits below it, were not found:
// the edit closed. The lines that End wait takes away are known, so the edit moves up by them.
test("the end of a wait keeps the open edit of a row that gets a twin, and of a note above the step that waits", async () => {
  const twin = await showing("- [ ] Review (waiting for the user)\n  Wait check: false\n- [ ] Review\n- [ ] Ship\n");
  click(twin.view, twin.cx, "notes-row-2-pen");
  twin.view.draft.input.type("Review the contract", twin.cx);
  pass(twin.view, twin.cx, "notes-row-0");
  await twin.settle();
  assert.equal(twin.view.draft?.line, 1, "the edit follows its step, also when the step above reads the same now");
  twin.view.settle(twin.cx);
  await twin.settle();
  assert.deepEqual([read(twin.plan.file), alerts], ["- [ ] Review\n- [ ] Review the contract\n- [ ] Ship\n", []]);

  const note = await showing("Phase 2\n  1. Go (waiting for the user)\n     Wait check: false\n  2. Next\n");
  click(note.view, note.cx, "notes-row-0-pen");
  note.view.draft.input.type("Phase two", note.cx);
  pass(note.view, note.cx, "notes-row-1");
  await note.settle();
  assert.equal(note.view.draft?.line, 0, "the note is above the lines that went");
  note.view.settle(note.cx);
  await note.settle();
  assert.deepEqual([read(note.plan.file), alerts], ["Phase two\n  1. Go\n  2. Next\n", []]);
});

// The person, 2026-12-27: a check that passes ends the wait, with no second click.
test("a check that passes ends the wait and commits the plan, and leaves no result behind", async () => {
  const { view, cx, settle, git, plan } = await showing("1. Go (waiting for the build)\n   Wait check: `true`\n2. Next\n");
  const runs = launcher();
  click(view, cx, "notes-row-0-check");
  assert.deepEqual([...view.checked.values()], [{ busy: true }], "the check runs still");
  await settle();
  assert.deepEqual([runs(), read(plan.file), git("status", "--porcelain").trim(), view.checked.size, alerts], [1, "1. Go\n2. Next\n", "", 0, []]);
});

test("a check that passes while the person edits its step leaves the edit open and the wait in place", async () => {
  const before = "1. Go (waiting for the build)\n   Wait check: `true`\n2. Next\n";
  const { view, cx, settle, plan } = await showing(before);
  launcher();
  click(view, cx, "notes-row-0-check");
  click(view, cx, "notes-row-0-pen");
  await settle();
  assert.deepEqual([view.draft?.line, read(plan.file), alerts], [0, before, []]);
  view.quit(cx);
  assert.ok(draw(view, cx).words.some((w) => w.startsWith("The wait is over. Checked at")), "the result shows after the edit");
  click(view, cx, "notes-row-0-check");
  await settle();
  assert.equal(read(plan.file), "1. Go\n2. Next\n", "the next check ends the wait");
});

test("a check that passes keeps the details of its step open, and what the check said before is gone", async () => {
  const { view, cx, settle, root, plan } = await showing("1. Go (waiting for the build)\n   Wait check: `test -f built.txt`\n   Why: a decision.\n2. Next\n");
  const runs = launcher();
  click(view, cx, "notes-row-0-more");
  assert.ok(draw(view, cx).markdown.has("notes-row-0-d"));
  click(view, cx, "notes-row-0-check");
  await settle();
  assert.deepEqual([runs(), view.checked.size], [1, 1]);
  writeFileSync(join(root, "built.txt"), "");
  click(view, cx, "notes-row-0-check");
  await settle();
  assert.deepEqual([read(plan.file), view.checked.size, alerts], ["1. Go\n   Why: a decision.\n2. Next\n", 0, []]);
  assert.equal(draw(view, cx).markdown.get("notes-row-0-d"), "Why: a decision.", "the details stay open under the new text of the step");
});

test("a manual check that succeeds also ends the wait in a plan that an agent wrote meanwhile, and leaves a step that the agent changed", async () => {
  const before = "1. Go (waiting for the user)\n   Wait check: false\n2. Next\n";
  const { view, cx, settle, plan } = await showing(before);
  writeFileSync(plan.file, `0. First\n${before}`);
  pass(view, cx, "notes-row-0");
  await settle();
  assert.deepEqual([read(plan.file), alerts], ["0. First\n1. Go\n2. Next\n", []]);
  // The agent ended the wait itself and wrote another one: the click of the person changes nothing there.
  const other = await showing(before), newer = "1. Go (waiting for the build)\n   Wait check: `test -f b`\n2. Next\n";
  writeFileSync(other.plan.file, newer);
  pass(other.view, other.cx, "notes-row-0");
  await other.settle();
  assert.deepEqual([read(other.plan.file), other.view.text, alerts.map((a) => a.title)], [newer, newer, ["Ending the wait: failed"]]);
});

// Review 2026-12-25: a click on Check could land while the panel went to another project, and a
// second press came before the first one was drawn. A check runs once, for the plan it was drawn for.
test("a check runs once for each press of a drawn button, never for another plan, and never without a click", async () => {
  const { view, cx, settle, root, plan } = await showing("1. Go (waiting for the build)\n   Wait check: `touch ran.txt`\n2. Next\n");
  const runs = launcher();
  // Reading and drawing run nothing.
  await view.load(cx);
  draw(view, cx);
  draw(view, cx);
  await settle();
  assert.deepEqual([runs(), existsSync(join(root, "ran.txt")), view.checked.size], [0, false, 0]);
  // Two presses of the button of one draw: one run.
  const press = draw(view, cx).clicks.get("notes-row-0-check");
  press(null, cx);
  press(null, cx);
  await settle();
  assert.deepEqual([runs(), existsSync(join(root, "ran.txt"))], [1, true]);
  // The panel shows another plan by now, or reads it still: the button of the plan before runs nothing.
  const at = view.at;
  view.at = { ...at, file: `${plan.file}.other`, plan: { ...plan, file: `${plan.file}.other` } };
  press(null, cx);
  Object.assign(view, { at, loaded: false });
  press(null, cx);
  // A plan on another machine has no button, and its check never runs here.
  Object.assign(view, { at: { ...at, plan: { ...plan, on: "vps" } }, loaded: true });
  assert.equal(draw(view, cx).clicks.has("notes-row-0-check"), false);
  view.check(view.at, { line: 0, text: "Go" }, "id", "touch ran.txt", cx);
  await settle();
  assert.deepEqual([runs(), alerts], [1, []]);
});

test("a wait check that cannot be asked leaves the step waiting and says why", async () => {
  const { view, cx, settle } = await showing("1. Go (waiting for the build)\n   Wait check: `true`\n");
  const real = globalThis.__herdr.home;
  globalThis.__herdr.home = () => { throw new Error("no home folder"); };
  try {
    click(view, cx, "notes-row-0-check");
    await settle();
  } finally { globalThis.__herdr.home = real; }
  assert.deepEqual(draw(view, cx).words.filter((w) => w.includes("Checked at")).map((w) => w.replace(/ at .*$/, "")), ["Still waiting (no result: no home folder). Checked"]);
  // A result of another day shows its date.
  const [id] = view.checked.keys();
  view.checked.set(id, { over: false, text: "still waiting (exit 1)", at: new Date(2026, 0, 2, 3, 4).getTime() });
  assert.ok(draw(view, cx).words.includes("Still waiting (exit 1). Checked at 2026-01-02 03:04."), drawn.words.join(" | "));
});

test("a step in its edit shows its whole line in the field, and no wait line under it", async () => {
  const { view, cx } = await showing("1. Go (waiting for the build)\n   Wait check: `true`\n2. Next\n");
  click(view, cx, "notes-row-0-pen");
  const now = draw(view, cx);
  assert.deepEqual([view.draft.input.text, now.words.some((w) => w.startsWith("Waiting for")), now.clicks.has("notes-row-0-check"), now.clicks.has("notes-row-0-end")],
    ["Go (waiting for the build)", false, false, false]);
});

test("a check that a person cannot read has no Check button: the row says why, and shows the hidden character", async () => {
  const { view, cx } = await showing("1. Go (waiting for x)\n   Wait check: `test -f a\u200bb`\n2. Next (waiting for y)\n   Wait check: `" + "x".repeat(301) + "`\n");
  const now = draw(view, cx);
  assert.deepEqual(["notes-row-0-check", "notes-row-0-end", "notes-row-2-check", "notes-row-2-end"].filter((id) => now.clicks.has(id)), ["notes-row-0-end", "notes-row-2-end"]);
  for (const words of ["This check does not run: it holds a character that is not printable ASCII.", "test -f a<U+200B>b",
    "This check does not run: it is longer than 300 characters.", `${"x".repeat(300)} ...`]) assert.ok(now.words.includes(words), words);
});

// The person, 2026-12-13: a list of spaces that is empty for a moment must not delete each tab note.
test("the cleanup of tab notes does nothing while Herdr lists no space, and removes the note of a tab that is gone when it lists some", async () => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "notes-home-"))), note = join(home, "tab-notes", "tab1.md");
  mkdirSync(join(home, "tab-notes"));
  writeFileSync(note, "a note\n");
  const view = new Notes(), jobs = [], cx = { spawn: (task) => { jobs.push(task(cx)); }, notify() {} };
  view.init();
  view.known.add(null); // this machine listed its spaces before
  world = { home, spaces: [], machines: [{ name: null, layout: "ready" }] };
  view.collect(cx);
  await Promise.all(jobs);
  assert.equal(read(note), "a note\n", "no space is listed: nothing is deleted");
  world.spaces = [{ machine: null, tabs: [{ id: "tab2" }] }];
  view.collect(cx);
  world.spaces = []; // the list goes while the folder of the notes is read
  await Promise.all(jobs);
  assert.equal(read(note), "a note\n", "the list went during the read: nothing is deleted");
  world.spaces = [{ machine: null, tabs: [{ id: "tab2" }] }];
  view.collect(cx);
  await Promise.all(jobs);
  assert.equal(read(note), null, "tab1 is gone from a list that is there");
});
