// Run: node --test mods/tab-notes/render.test.mjs
// `herdr-app check` draws the panel without a tab, so it never reaches the rows of a plan. This
// draws every state against stand-ins that take any builder, then looks each builder up in the
// type file: a misspelled one would blank the panel in the app.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { installHost } from "../../tests/harness.mjs";

const used = new Set(), ids = new Set(), ran = [], drawn = [], scrolled = [], files = {}, said = [], tips = [], colors = [], grounds = [];
const el = () => new Proxy(() => {}, {
  get: (_target, name) => (typeof name === "symbol" || name === "then" ? undefined : (...args) => {
    used.add(name);
    if (name === "id") ids.add(args[0]);
    if (name === "child" && typeof args[0] === "string") said.push(args[0]);
    if (name === "tooltip") tips.push(args[0]);
    if (name === "text_color") colors.push([[...ids].at(-1), args[0]]);
    if (name === "bg") grounds.push([[...ids].at(-1), args[0]]);
    if (name === "when" && args[0]) args[1](el());
    if (name === "hover") args[0](el());
    return el();
  }),
});
const kit = {
  div: el, svg: el, v_flex: el, h_flex: el, Editor: { new: el }, Input: { new: el }, Textarea: { new: el },
  TextView: { markdown: (_key, text) => { drawn.push(text); return el(); } },
  ScrollHandle: { new: () => ({ scroll_to_item: (i) => { scrolled.push(i); } }) },
  InputState: { new: () => ({ on() {} }) }, EditorState: { new: () => ({ on() {} }) },
};
globalThis.__herdr = {
  theme: () => new Proxy({}, { get: () => "#112233" }), settings: () => ({}), appHome: () => "/home",
  spaces: () => [{ active: true, machine: null, tabs: [{ id: "tab1", name: "1", active: true }] }], machines: () => [],
  panes: () => [{ pane: "p1", tab: "tab1", terminal: "t1", cwd: "/repo", branch: "master", status: "idle" }],
  agents: () => [], focused: () => ({ pane: "p1", terminal: "t1" }), window: () => ({ visible: true }),
  exec: async (...a) => { ran.push(a); return { code: 0, stdout: "", stderr: "" }; },
  notify: () => {}, readTextFile: async (path) => files[path] ?? null, writeTextFile: async () => null,
  knownAgents: async () => [], openOverlay: () => null,
};
const hooks = installHost({ kit });
const { default: Notes } = await import("./main.js");
hooks.deregister();

const TEXT = "## Phase\n- [x] done step\n>>> - [ ] current step\n  - [ ] sub-step\n1. numbered DONE 2026-12-11.\n\nA note.\n";

test("the panel draws every state of a plan, and every builder it calls is in the type file", () => {
  const view = new Notes(), cx = { spawn() {}, notify() {} };
  view.init();
  view.render(cx); // no file found yet
  Object.assign(view, { at: { file: "/repo/plan.md", tab: "tab1", label: "master", plan: { root: "/repo", file: "/repo/plan.md", on: null, git: true } }, loaded: true });
  view.render(cx); // no plan yet: the hint and the Add field
  Object.assign(view, { text: TEXT, old: "- old note", info: { behind: 2, stale: true, dirty: true } });
  view.render(cx); // rows, chips and their buttons
  view.open.add("notes-row 0 current step");
  view.copied = "notes-row-2";
  view.render(cx); // a step shows its details, and its text was copied a moment ago
  view.draft = { line: 2, input: {}, body: {} };
  view.render(cx); // a step in its edit, with its details
  view.draft = { line: 6, input: {} };
  view.render(cx); // a note line in its edit
  Object.assign(view, { draft: null, busy: "Saving", jobs: 1 });
  view.render(cx); // a write runs
  Object.assign(view, { busy: null, jobs: 0, editor: {} });
  view.render(cx); // the whole text in the editor

  const types = readFileSync(new URL("../../gpui-kit.d.ts", import.meta.url), "utf8");
  const missing = [...used].filter((name) => !new RegExp(`\\b${name}[<(]`).test(types));
  assert.deepEqual(missing, []);
  for (const name of ["on_click", "tooltip", "on_key_down", "raw_html", "border_l", "ml"]) assert.ok(used.has(name), `${name} was drawn`);
});

// The person, 2026-12-13: agents must write `>>> 2. text`. Two plans of that week had `2. >>> text`
// and looked fine in the panel, so nobody saw it.
test("a plan that breaks the format says so, and Ask agent sends the line to fix, with no commit after the plan", async () => {
  const view = new Notes(), quiet = { spawn() {}, notify() {} };
  view.init();
  view.render(quiet);
  Object.assign(view, { at: { file: "/repo/plan.md", tab: "tab1", label: "master", plan: { root: "/repo", file: "/repo/plan.md", on: null, git: true } },
    loaded: true, text: ">>> 1. a\n2. b\n", info: { prds: {}, behind: 0, stale: false, dirty: false } });
  ids.clear();
  view.render(quiet);
  assert.deepEqual(["notes-format", "notes-ask"].filter((id) => ids.has(id)), [], "a sound and current plan shows neither");

  view.text = "1. a\n2. >>> b\n";
  view.render(quiet);
  assert.deepEqual(["notes-format", "notes-ask"].filter((id) => ids.has(id)), ["notes-format", "notes-ask"]);

  const jobs = [], cx = { spawn: (task) => { jobs.push(task(cx)); }, notify() {} };
  view.ask({ terminal: "t1" }, cx);
  await Promise.all(jobs);
  const [, sent] = ran.find(([cmd]) => cmd === "hc");
  assert.deepEqual(sent.slice(0, 2), ["send", "t1"]);
  assert.ok(sent[2].includes('line 2: write ">>> 2. text", not "2. >>> text"'), sent[2]);
  assert.ok(!sent[2].includes("older than HEAD"), "the plan is not old");
});

// The person, 2026-12-13, about the plan of agent-skills (`3. >>> Verify the server ...`): "I saw
// verticals". Markdown drew the `>>>` in the title of the step as three quotes, one inside the other.
test("a >>> behind a marker is drawn as written, and Fix puts it before the marker", () => {
  const quiet = { spawn() {}, notify() {} };
  // A view with no action in work, so the buttons show: what it offers for a plan.
  const show = (text) => {
    const view = new Notes();
    view.init();
    view.render(quiet);
    Object.assign(view, { at: { file: "/repo/plan.md", tab: "tab1", label: "master", plan: { root: "/repo", file: "/repo/plan.md", on: null, git: true } },
      loaded: true, text, info: { prds: {}, behind: 0, stale: false, dirty: false } });
    ids.clear();
    drawn.length = 0;
    view.render(quiet);
    return { view, offers: ["notes-format", "notes-fix"].filter((id) => ids.has(id)) };
  };
  const { view, offers } = show("1. [x] a\n2. >>> b\n3. c\n");
  assert.deepEqual(drawn, ["a", "\\>\\>\\> b", "c"], "no title starts with the quote mark of Markdown");
  assert.deepEqual(offers, ["notes-format", "notes-fix"]);
  view.fix(quiet);
  assert.equal(view.text, "1. [x] a\n>>> 2. b\n3. c\n");

  assert.deepEqual(show("1. [x] a\n>>> 2. b\n3. c\n").offers, [], "a sound plan offers no repair");
  assert.deepEqual(show("- [-] a\n- [ ] b\n").offers, ["notes-format"], "Fix is not offered for a fault that it cannot repair");
  show("Notes:\n   >>> import this\n");
  assert.deepEqual(drawn, ["Notes:", "\\>\\>\\> import this"], "a line that is no step is drawn as written too");
});

// The person, 2026-12-25: a step that waits must show what it waits for and the command that checks it.
test("a step that waits has a line with its wait, one button to check it or to end it, and its text is drawn without the wait", () => {
  const quiet = { spawn() {}, notify() {} };
  const text = "1. Go (waiting for the user)\n   Wait check: `test -f x`\n2. Sign (waiting for a decision)\n   Wait check: false\n3. Stuck (waiting for nobody)\n4. Plain\n";
  const show = (on, checked = []) => {
    const view = new Notes();
    view.init();
    view.render(quiet);
    Object.assign(view, { at: { file: "/repo/plan.md", tab: "tab1", label: "master", plan: { root: "/repo", file: "/repo/plan.md", on, git: true } },
      loaded: true, text, info: { prds: {}, behind: 0, stale: false, dirty: false } });
    for (const [key, seen] of checked) view.checked.set(key, seen);
    ids.clear();
    drawn.length = 0;
    view.render(quiet);
    return ["notes-waits", "notes-row-0-wait", "notes-row-0-cmd", "notes-row-0-check", "notes-row-0-end", "notes-row-2-wait", "notes-row-2-cmd", "notes-row-2-ask", "notes-row-2-check", "notes-row-2-yes", "notes-row-2-no", "notes-row-2-end",
      "notes-row-4-wait", "notes-row-4-check", "notes-row-4-end", "notes-row-5-wait"].filter((id) => ids.has(id));
  };
  assert.deepEqual(show(null), ["notes-waits", "notes-row-0-wait", "notes-row-0-cmd", "notes-row-0-check", "notes-row-2-wait", "notes-row-2-ask", "notes-row-2-check", "notes-row-4-wait", "notes-row-4-end"],
    "a wait has one button: its check, made by a command or by the person, or End wait when the plan has no check");
  assert.deepEqual(drawn, ["Go", "Sign", "Stuck", "Plain"], "the words of the wait are in its own line");
  // A plan on another machine: the wait is shown, and nothing can be run or changed from here.
  assert.deepEqual(show("vps"), ["notes-waits", "notes-row-0-wait", "notes-row-0-cmd", "notes-row-2-wait", "notes-row-2-ask", "notes-row-4-wait"]);
  const asked = ["\n/repo/plan.md\nSign (waiting for a decision)\nfalse", { asks: true }];
  assert.deepEqual(show(null, [asked]).filter((id) => id.startsWith("notes-row-2")), ["notes-row-2-wait", "notes-row-2-ask", "notes-row-2-yes", "notes-row-2-no"], "the answers take the place of the icon");
  // A check that runs has no second button, and its result stays drawable. Every builder is in the type file.
  const key = "\n/repo/plan.md\nGo (waiting for the user)\ntest -f x";
  assert.equal(show(null, [[key, { busy: true }]]).includes("notes-row-0-check"), false);
  assert.equal(show(null, [[key, { over: true, text: "the wait is over", at: Date.now() }]]).includes("notes-row-0-check"), true);
  // The command is drawn in the font of the terminals when the settings name one.
  const settings = globalThis.__herdr.settings;
  globalThis.__herdr.settings = () => ({ font_family: "JetBrains Mono" });
  try { used.delete("font_family"); show(null); } finally { globalThis.__herdr.settings = settings; }
  assert.ok(used.has("font_family"));
  const types = readFileSync(new URL("../../gpui-kit.d.ts", import.meta.url), "utf8");
  assert.deepEqual([...used].filter((name) => !new RegExp(`\\b${name}[<(]`).test(types)), []);
});

// The person, 2026-12-27: red "is color for error, but waiting isn't an error". Then, on the gray that came
// after it: "I appreciate that waiting isn't red, but this way it isn't standing out at all!"
test("a step that waits stands out in yellow on a tinted ground, not in the color of an error or of quiet text, and its end in the color of done", () => {
  const { theme } = globalThis.__herdr, quiet = { spawn() {}, notify() {} };
  const look = (seen) => {
    const view = new Notes();
    view.init();
    view.render(quiet);
    Object.assign(view, { at: { file: "/repo/plan.md", tab: "tab1", label: "master", plan: { root: "/repo", file: "/repo/plan.md", on: null, git: true } },
      loaded: true, text: "1. Go (waiting for the user)\n   Wait check: `test -f x`\n", info: { prds: {}, behind: 0, stale: false, dirty: false } });
    if (seen) view.checked.set("\n/repo/plan.md\nGo (waiting for the user)\ntest -f x", { ...seen, at: Date.now() });
    ids.clear();
    colors.length = grounds.length = 0;
    view.render(quiet);
    const of = (list, id) => list.find(([at]) => at === id)?.[1];
    assert.deepEqual(["notes-waits", "notes-row-0-wait"].map((id) => of(grounds, id)), ["notes-waits", "notes-row-0-wait"].map((id) => of(colors, id)), "each is a chip: its ground has the hue of its words");
    return ["notes-waits", "notes-row-0-wait", "notes-row-0-check"].map((id) => of(colors, id));
  };
  globalThis.__herdr.theme = () => new Proxy({}, { get: (_target, name) => `<${String(name)}>` });
  try {
    assert.deepEqual(look(), ["<ansi3>", "<ansi3>", "<accent>"]);
    assert.deepEqual(look({ over: false, text: "still waiting (exit 1)" }), ["<ansi3>", "<ansi3>", "<accent>"]);
    assert.equal(colors.some(([, c]) => c === "<blocked>"), false, "nothing of a wait is red");
    assert.deepEqual(look({ over: true, text: "the wait is over" }), ["<ansi3>", "<done>", "<accent>"]);
    for (const text of ["still waiting (exit 127: ghh: not found)", "still waiting (exit 126: not run: no terminal)", "still waiting (no result: timed out)", "still waiting (not run: no launcher)"]) {
      assert.deepEqual(look({ over: false, text }), ["<ansi3>", "<ansi3>", "<accent>"]);
      assert.equal(colors.filter(([, c]) => c === "<blocked>").length, 1, `a check that could not run is a failure: ${text}`);
    }
  } finally { globalThis.__herdr.theme = theme; }
});

// The person, 2026-12-27: "we have so many uncolored action buttons ... style them appropriately". The table of hues: docs/ui-design.md.
test("the hue of an action says what its click does: green starts work, yellow changes the plan, blue shows or copies, gray steps back, red deletes", () => {
  const { theme } = globalThis.__herdr, quiet = { spawn() {}, notify() {} };
  const look = (change) => {
    const view = new Notes();
    view.init();
    view.render(quiet);
    Object.assign(view, { at: { file: "/repo/plan.md", tab: "tab1", label: "master", plan: { root: "/repo", file: "/repo/plan.md", on: null, git: true } },
      loaded: true, text: "1. Go\n   - a detail\n2. Sit (waiting for the user)\n", info: { prds: {}, behind: 0, stale: false, dirty: false }, ...change });
    ids.clear();
    colors.length = 0;
    view.render(quiet);
    return (...names) => names.map((id) => colors.find(([at]) => at === id)?.[1]);
  };
  globalThis.__herdr.theme = () => new Proxy({}, { get: (_target, name) => `<${String(name)}>` });
  try {
    const row = ["notes-row-0-pen", "notes-row-0-more", "notes-row-0-copy", "notes-row-0-run"];
    assert.deepEqual(look({})(...row), ["<ansi3>", "<accent>", "<accent>", "<ansi2>"]);
    assert.deepEqual(look({})("notes-runner-start", "notes-edit", "notes-row-2-end", "notes-add"), ["<ansi2>", "<ansi3>", "<ansi3>", "<accent>"]);
    assert.deepEqual(look({ draft: { line: 0, input: {}, body: {} } })("notes-keep", "notes-drop", "notes-up", "notes-down", "notes-remove"),
      ["<accent>", "<muted>", "<ansi3>", "<ansi3>", "<blocked>"]);
    // The page icon is lit while the details show.
    const lit = (open) => { grounds.length = 0; look({ open: new Set(open) }); return grounds.find(([at]) => at === "notes-row-0-more")[1]; };
    assert.deepEqual([lit([]), lit(["notes-row 0 Go"])], ["#00000000", "<accent>"]);
    // A wait that you check yourself: Succeeded answers, Not yet steps back.
    const asked = new Map([["\n/repo/plan.md\nSit (waiting for the user)\nfalse", { asks: true }]]);
    assert.deepEqual(look({ text: "1. Sit (waiting for the user)\n   Wait check: `false`\n", checked: asked })("notes-row-0-yes", "notes-row-0-no"), ["<accent>", "<muted>"]);
    // What repairs the plan or takes the old note in changes the plan.
    assert.deepEqual(look({ text: "1. >>> Go\n", old: "- old" })("notes-fix", "notes-ask", "notes-move"), ["<ansi3>", "<ansi2>", "<ansi3>"]);
    // A plan that is behind or not committed needs care, but nothing failed: only a broken format is red.
    look({ text: "1. Go\n", info: { prds: {}, behind: 2, stale: true, dirty: true } });
    assert.equal(colors.some(([, c]) => c === "<blocked>"), false, "a plan that is behind is no failure");
    look({ text: "1. >>> Go\n" });
    assert.ok(colors.some(([, c]) => c === "<blocked>"), "a plan that breaks the format is one");
  } finally { globalThis.__herdr.theme = theme; }
});

test("the header counts the steps that wait, also a sub-step, and its tooltip names each of them", () => {
  const quiet = { spawn() {}, notify() {} };
  const chip = (text) => {
    const view = new Notes();
    view.init();
    view.render(quiet);
    Object.assign(view, { at: { file: "/repo/plan.md", tab: "tab1", label: "master", plan: { root: "/repo", file: "/repo/plan.md", on: null, git: true } },
      loaded: true, text, info: { prds: {}, behind: 0, stale: false, dirty: false } });
    ids.clear();
    said.length = tips.length = 0;
    view.render(quiet);
    return [ids.has("notes-waits"), said.filter((w) => /^\d+ steps? waits?$/.test(w)), tips.filter((tip) => tip.includes("waiting for"))];
  };
  assert.deepEqual(chip("1. Go\n2. Sign\n"), [false, [], []]);
  assert.deepEqual(chip("1. Go (waiting for the user)\n   Wait check: false\n2. Sign\n"), [true, ["1 step waits"], ["1. Go: waiting for the user"]]);
  assert.deepEqual(chip("1. Go (waiting for the user)\n   Wait check: false\n2. Sign\n   - [ ] Print (waiting for the paper)\n     Wait check: `test -f paper`\n- [x] Old (waiting for nobody)\n"),
    [true, ["2 steps wait"], ["1. Go: waiting for the user\n1. Print: waiting for the paper"]]);
});

// The person, 2026-12-13: "scroll panel to current step when it is getting focus (when I switch
// between projects)". The list kept the scroll position of the plan that was shown before.
test("the panel scrolls to the current step when it shows another plan, and a reload of the same plan moves nothing", async () => {
  const view = new Notes(), quiet = { spawn() {}, notify() {} };
  view.init();
  const plan = (file) => ({ file, tab: "tab1", label: "x", plan: { root: "/repo", file, on: null, git: true } });
  Object.assign(files, { "/a/plan.md": "# Head\n\n1. a DONE.\n>>> 2. b\n   detail\n3. c\n", "/b/plan.md": "- [x] a\n- [x] b\n" });
  scrolled.length = 0;
  view.at = plan("/a/plan.md");
  await view.load(quiet);
  assert.deepEqual(scrolled, [3], "the fourth row: a heading, a blank line and a finished step stand above it");
  await view.load(quiet);
  assert.deepEqual(scrolled, [3], "the same plan read again: the person stays where they scrolled");
  view.at = plan("/b/plan.md");
  await view.load(quiet);
  assert.deepEqual(scrolled, [3, 0], "no open step: the top");
  view.at = plan("/a/plan.md");
  await view.load(quiet);
  assert.deepEqual(scrolled, [3, 0, 3], "back on the first plan");
  view.render(quiet);
  assert.ok(used.has("track_scroll"), "the list follows the handle that is scrolled");

  // Review 2026-12-13: a checkout with no plan file yet (or a failed read) draws no list. It
  // counted as shown, so the plan that an agent wrote later appeared without the scroll.
  view.at = plan("/c/plan.md");
  await view.load(quiet);
  assert.deepEqual(scrolled, [3, 0, 3], "no file: no list to scroll");
  files["/c/plan.md"] = "1. a DONE.\n2. b\n";
  await view.load(quiet);
  assert.deepEqual(scrolled, [3, 0, 3, 1], "the plan appears: its current step");
  delete files["/c/plan.md"];
  await view.load(quiet);
  view.at = plan("/a/plan.md");
  await view.load(quiet);
  view.at = plan("/c/plan.md");
  await view.load(quiet);
  view.at = plan("/a/plan.md");
  await view.load(quiet);
  assert.deepEqual(scrolled, [3, 0, 3, 1, 3, 3], "a checkout with no plan in between does not hide the switch");
});
