// The plan of the shown tab's worktree: docs/dev/project-management/plans/next-<branch>.md in the
// checkout of the focused pane. Every tab of that worktree, every agent and the phone read this one
// file. Outside a project the tab keeps its own note in ~/.config/herdr-app/tab-notes (deleted once
// its tab is gone; only judged on machines that are ready and have listed spaces this session, so a
// failed first read never wipes a machine's notes).
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, Editor, EditorState, Input, InputState, Textarea, TextareaState, TextView, ScrollHandle } from "gpui-base";
import { spaces, machines, panes, agents, focused, window, readTextFile, writeTextFile, appHome, home, theme, settings, exec, notify, knownAgents, openOverlay } from "herdr";
import * as fs from "fs/promises";
import { locate, state, parse, outline, unpointed, literal, lint, repair, follow, nudge, toggle, point, retitle, redetail, details, content, add, remove, shift, moved, waits, endWait, probe, verdict, visible, unhidden } from "./plan.js";
import { PlanRunner } from "./runner.js";

const dir = () => `${appHome()}/tab-notes`;
const tabFile = (id) => `${dir()}/${encodeURIComponent(id)}.md`;
const machineOf = (id) => (id.includes("/") ? id.split("/")[0] : null);
const alive = (id) => spaces().some((s) => s.tabs.some((t) => t.id === id));
const ready = (name) => machines().some((m) => m.name === name && m.layout === "ready");
const tint = (c, alpha = "26") => (/^#[0-9a-f]{6}$/i.test(c) ? c + alpha : c);
const reason = (e) => String(e?.message || e || "") || "No reason given";
// A file ends with one newline; blanks alone mean no file.
const tidy = (text) => (text.trim() ? `${text.trimEnd()}\n` : "");
function today() {
  const d = new Date(), two = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}
// The time of a wait check: 13:42, with its date before it when that is not today. `at`: ms.
function stamp(at) {
  const d = new Date(at), two = (n) => String(n).padStart(2, "0"), day = `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
  return `${day === today() ? "" : `${day} `}${two(d.getHours())}:${two(d.getMinutes())}`;
}

// The shown tab and the live folder of its focused terminal (a mod pane has none: the tab's first terminal).
function where() {
  const space = spaces().find((s) => s.active), tab = space?.tabs.find((t) => t.active);
  if (!tab) return null;
  const mine = panes().filter((p) => p.tab === tab.id && p.terminal);
  const pane = mine.find((p) => p.pane === focused()?.pane) ?? mine[0];
  return { tab, cwd: pane?.cwd ?? null, branch: pane?.branch ?? null, on: space.machine ?? null };
}

// Commits the plan file alone; what an agent has staged stays staged. One run of the shell, so it
// also ends inside the short time a closing panel gets. $1: the file, $2: the branch of the plan.
// --no-verify: a pre-commit run stashes and restores the tree, under the agents that work in it.
const COMMIT = `s=$(git status --porcelain -- "$1") || exit 1
[ -n "$s" ] || exit 0
[ "$(git branch --show-current)" = "$2" ] || { echo "the checkout is on another branch now, so the plan is not committed" >&2; exit 1; }
git add -- "$1" && git commit -q --no-verify -m "docs(plan): update worktree plan" -- "$1"`;
async function commit(plan) {
  const r = await exec("sh", ["-c", COMMIT, "sh", plan.file.slice(plan.root.length + 1), plan.branch], { cwd: plan.root });
  if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim() || "git commit failed");
}
// Not on a detached HEAD: a file committed there leaves the work tree at the next switch.
const commits = (plan) => Boolean(plan?.git && plan.branch);
const inside = (path, root) => path === root || Boolean(path?.startsWith(`${root}/`));

// Writes only over the text that was read (`base`; null: no file yet), so the newer plan of an agent
// is never replaced by an older edit. Empty text removes the file.
async function put(at, text, base) {
  if (text) {
    if (base === null) {
      const r = await exec("mkdir", ["-p", at.file.slice(0, at.file.lastIndexOf("/"))]);
      if (r.code !== 0) throw new Error(r.stderr.trim() || "the folder of the file could not be made");
    }
    await writeTextFile(at.file, text, base);
  } else if (base !== null) {
    // An empty file goes over the text that was read, then that file is moved aside and removed.
    // What an agent writes in between stays: text in the file that was moved goes back (unless a
    // newer file is there already), and a file that the agent makes after the move is not touched.
    await writeTextFile(at.file, "", base);
    const r = await exec("sh", ["-c", 't="$1.removed.$$"; mv -- "$1" "$t" || exit 1; [ -s "$t" ] && ln -- "$t" "$1" 2>/dev/null; rm -f -- "$t"', "sh", at.file]);
    if (r.code !== 0) throw new Error(r.stderr.trim() || "the file could not be removed");
  }
}

// How a new session of an agent starts: through run-agent, the sandbox launcher, so the No sandbox
// switch of the agent popup applies to it. Under run-agent Codex needs --no-daemon, and Copilot
// takes its first prompt after -i.
// strunk: a copy of `agentArgv(agent, { prompt: true })` of lib/buvis-lib.js, because this mod has
// no copy of the lib yet. When it gets one (PRD 00011), take `agentArgv` and `installedAgents`
// from the lib and delete this function and the filter in `launch`.
function argvOf(agent) {
  const argv = [...agent.run];
  if (!/(^|[/\\])run-agent$/.test(argv[0])) argv.unshift("run-agent");
  if (agent.key === "codex" && !argv.includes("--no-daemon")) argv.splice(argv[1] === "--no-sandbox" ? 3 : 2, 0, "--no-daemon");
  if (agent.key === "copilot" && !argv.includes("-i")) argv.push("-i");
  return argv;
}

const shipped = (name) => `mods/workspace-chrome/${name}.svg`, own = (name) => `mods/tab-notes/${name}.svg`;
const ARROW = shipped("chevron-right"), CHECK = shipped("check"), PEN = shipped("square-pen"), PLUS = shipped("plus"), CROSS = shipped("x"), MORE = shipped("file-text");
const UP = own("arrow-up"), DOWN = own("arrow-down"), COPY = own("copy"), TRASH = own("trash"), PLAY = own("play"), REFRESH = own("refresh"), CLOCK = shipped("clock");
const ring = (t) => svg(shipped("spinner")).size(12).flex_none().text_color(t.working).spin(900);
const chip = (label, c) => div().flex_none().px(5).py(1).rounded(4).bg(tint(c, "1a")).text_color(c).child(label);
const button = (id, label, c, tip, run) => div().id(id).flex_none().px(7).py(2).rounded(4).text_size(11).border_1()
  .border_color(tint(c, "80")).bg(tint(c, "1a")).text_color(c).cursor_pointer().hover((s) => s.bg(tint(c, "40")))
  .tooltip(tip).on_click((_e, cx) => run(cx)).child(label);
// An icon to click: `tool` has a frame (an edit, the header), `glyph` has none (the end of a row).
// Its color says what the click does (the table in docs/ui-design.md). `on`: what it shows is open.
const tool = (id, icon, c, tip, run, on = false) => h_flex().id(id).flex_none().w(26).h(22).justify_center().rounded(4).border_1()
  .border_color(tint(c, "80")).bg(tint(c, on ? "40" : "1a")).cursor_pointer().hover((s) => s.bg(tint(c, "40")))
  .tooltip(tip).on_click((_e, cx) => run(cx)).child(svg(icon).size(13).flex_none().text_color(c));
const glyph = (id, icon, c, tip, run, on = false) => h_flex().id(id).flex_none().w(18).h(18).justify_center().rounded(3).cursor_pointer()
  .bg(on ? tint(c, "33") : "#00000000").hover((s) => s.bg(tint(c, "33"))).tooltip(tip).on_click((_e, cx) => run(cx)).child(svg(icon).size(12).flex_none().text_color(c));
// What the panel shows: a file on a machine.
const place = (at) => (at ? `${at.plan?.on ?? ""}\n${at.file}` : null);
// The key of the fold of each step, by its line: where it is drawn (`id`), its text, and its
// place among the steps with the same text, so two equal steps fold alone.
function folds(text, id) {
  const seen = new Map();
  return new Map(outline(text).filter((r) => r.step).map((r) => {
    const n = seen.get(r.text) ?? 0;
    seen.set(r.text, n + 1);
    return [r.line, `${id} ${n} ${r.text}`];
  }));
}
const words = (typed) => [typed.title, typed.more].filter(Boolean).join("\n\n");

export default class Notes extends View {
  init(_props, cx) {
    this.at = null;           // what is shown: { file, tab, label, plan? }
    this.key = null;          // the tab, folder and branch `at` was found for
    this.text = null;         // the file as last read or written; null: no file
    this.loaded = false;
    this.editor = null;       // set while the person edits the whole text
    this.dirty = false;       // the person typed in the editor
    this.restored = false;    // the editor holds an edit that could not be written
    this.draft = null;        // { line, input, body? }: the one line the person edits, a step with its details
    this.open = new Set();    // the steps that show their details, by their key from folds()
    this.copied = null;       // the row whose text went to the clipboard a moment ago
    this.checked = new Map(); // a wait (file, step, command) -> what its check said, or { busy } while it runs
    this.adder = InputState.new({ placeholder: "Add a step" });
    this.adder.on("submit", (_e, cx) => this.append(cx));
    this.info = null;         // state() of a plan
    this.old = "";            // the tab's note from before plans, to move into the plan
    this.busy = null;         // label of the newest running action
    this.jobs = 0;            // running actions
    this.plans = new Map();   // folder and branch -> its plan
    this.unsaved = new Map(); // file -> the text of an edit that could not be written
    this.pending = Promise.resolve();
    this.known = new Set();
    this.gen = 0;
    this.scroll = ScrollHandle.new(); // of the list of rows
    this.revealed = null;     // the file whose current step the list was last scrolled to
    this.runner = new PlanRunner(); // the plan runner of the shown checkout (runner.js)
    cx?.timer.every(3000, (cx) => this.runner.poll(this.at?.plan, cx));
  }

  // Finds what to show for the tab and its folder: the plan of the checkout, else the tab's note.
  resolve(here, cx) {
    const gen = ++this.gen;
    cx.spawn(async (cx) => {
      const spot = here && [here.on, here.cwd, here.branch].join("\n");
      // Only a found plan is kept: a folder can become a project, and a failed look must not stick.
      const plan = here ? this.plans.get(spot) ?? await locate(here.cwd, here.on) : null;
      if (this.gen !== gen) return;
      // Herdr's branch of the pane can be behind git's: such a pair must not answer for the spot later.
      if (plan && plan.branch === (here.branch ?? null)) this.plans.set(spot, plan);
      // A worktree folder is named after its branch: the branch alone says it.
      const folder = plan?.root.split("/").pop(), named = plan?.branch?.replaceAll("/", "-") === folder;
      const at = !here ? null : plan
        ? { file: plan.file, plan, tab: here.tab.id, label: named ? plan.branch : [folder, plan.branch].filter(Boolean).join(" · ") }
        : { file: tabFile(here.tab.id), tab: here.tab.id, label: here.tab.name };
      // The same path on another machine is another file.
      const same = place(at) === place(this.at);
      // The person looks at another file: an open edit is kept, as text typed in it can be long.
      if (!same) { this.leave(); this.settle(cx); this.open.clear(); this.text = null; this.loaded = false; this.info = null; }
      this.at = at;
      this.old = "";
      if (at && !this.editor) await this.load(cx);
      cx.notify();
    });
  }

  // Reads the file, the state of a plan and the tab's old note. Never while the person edits.
  async load(cx) {
    const at = this.at;
    let pending;
    do { pending = this.pending; await pending; } while (pending !== this.pending);
    let text = null, info = null, old = null;
    try {
      [text, info, old] = await Promise.all([
        readTextFile(at.file, { on: at.plan?.on }),
        at.plan ? state(at.plan) : null,
        at.plan ? readTextFile(tabFile(at.tab)).catch(() => null) : null,
      ]);
    } catch (e) {
      // A write after this still needs the file to be absent, so a failed read cannot wipe it.
      notify({ title: "Cannot read the note", body: `${at.file}: ${reason(e)}`, level: "error" });
    }
    // A read for another tab is dropped, also for a tab of the same checkout: its old note is not
    // this tab's. A click that came during the read shows its own text, and its own read follows.
    if (this.at !== at || this.editor || pending !== this.pending) return;
    if (text !== this.text && this.draft) {
      // The file changed under an open edit: the edit follows its step, if the step is as it was.
      const line = follow(this.text, this.draft.line, text ?? "");
      if (line < 0) this.rescue("the step changed on disk"); else this.draft.line = line;
    }
    Object.assign(this, { text, info, old: old?.trim() ? old : "", loaded: true });
    // Another file is shown (the person went to another project): the list goes to its current
    // step, or to the top when no step is open. The list kept the place of the file before it.
    // The same file read again moves nothing: the person stays where they scrolled.
    // ponytail: the handle moves the list as little as it can, so the step lands at the nearer
    // edge of the panel. Go to the last row first, then to the step, if it must stand at the top.
    // No list is drawn for a missing file, or under the editor of an edit that was not written:
    // such a file counts as not shown yet, so its list scrolls when it comes.
    if (!(text || this.old) || this.unsaved.has(at.file)) this.revealed = null;
    else if (this.revealed !== place(at)) {
      this.revealed = place(at);
      this.scroll.scroll_to_item(Math.max(0, text ? outline(text).findIndex((r) => r.here) : 0));
    }
    if (this.unsaved.has(at.file) && !at.plan?.on) this.edit();
    cx.notify();
  }

  edit() {
    // ponytail: Markdown colors are read from the theme when the edit starts; a theme switch
    // shows on the next edit. Rebuild the editor on theme change if that matters.
    const t = theme(), kept = this.unsaved.get(this.at.file);
    this.editor = EditorState.new({ language: "md", value: kept ?? this.text ?? "", line_numbers: false, folding: false, soft_wrap: true,
      font_family: settings().font_family, font_size: 13,
      syntax: { heading: t.accent, strong: t.foreground, code: t.ansi2, quote: t.muted, list: t.accent, link: t.ansi4 } });
    // An edit that could not be written is back, over a newer file: only Save writes it.
    this.restored = kept !== undefined;
    this.dirty = false;
    this.editor.on("change", () => { this.dirty = true; });
  }

  // Writes run one after another, and a read waits for them, so an older write never lands after
  // a newer one. A plan in git is committed at once: the checkout stays clean for autopilot.
  store(at, text, base) {
    const run = this.pending.then(async () => {
      if (text !== tidy(base ?? "")) await put(at, text, base);
      if (commits(at.plan)) await commit(at.plan).catch((e) => notify({ title: "Plan saved, but not committed", body: reason(e), level: "error" }));
    });
    this.pending = run.catch(() => {});
    return run;
  }

  // Ends an edit when the person looks elsewhere: the text is written unless nothing changed.
  // ponytail: after a refused write the text comes back in the editor over the newer file, and
  // a second Save replaces that file. Show both texts side by side if this ever loses work.
  // Only Save removes a file: an empty text here can be an editor that died in a reload of the mod.
  // Only Save writes an edit that was refused before: the file under it is newer than the edit.
  leave() {
    if (!this.editor) return;
    const at = this.at, base = this.text, typed = this.dirty, restored = this.restored;
    let text = "";
    try { if (typed || restored) text = tidy(this.editor.value()); this.editor.release(); } catch { /* the editor died in a reload */ }
    this.editor = null;
    this.dirty = this.restored = false;
    if (restored) { if (text) this.unsaved.set(at.file, text); return; }
    if (typed && !text && base) notify({ title: "Edit not saved", body: `${at.label}: the editor was empty or closed, so the file stays as it was. Use Save to remove a file.`, level: "warning" });
    if (!text || text === tidy(base ?? "")) return;
    this.store(at, text, base).catch((e) => {
      this.unsaved.set(at.file, text);
      notify({ title: "Note not saved", body: `${at.label}: ${reason(e)}. Your text returns when you show this note again.`, level: "error" });
    });
  }

  // Runs a slow action under the busy ring, reports a failure to the log, then reads the file again.
  act(label, cx, work) {
    const at = this.at, terminal = focused()?.terminal;
    this.busy = label;
    this.jobs++;
    cx.notify();
    cx.spawn(async (cx) => {
      try { await work(cx); } // the task's own cx: the one of the click is dead by now
      catch (e) { notify({ title: `${label}: failed`, body: reason(e), level: "error", ...(terminal && { action: { name: "pane.focus", args: { terminal } } }) }); }
      if (!--this.jobs) this.busy = null;
      if (place(this.at) === place(at)) await this.load(cx);
      cx.notify();
    });
  }

  // A click on a step: the new text shows at once, so the next click builds on it, and the write
  // follows. A write that fails is reported, and the file is read again. `again(fresh)` makes the
  // change once more on the newer text that an agent wrote meanwhile; null: it cannot be made.
  // `lost(e)` runs when the change is not written at the end: it keeps what the person typed.
  change(label, next, cx, again, lost) {
    const at = this.at, base = this.text, text = tidy(next);
    if (text === tidy(base ?? "")) return;
    this.text = text || null;
    this.act(label, cx, () => this.store(at, text, base).catch(async (e) => {
      // No file and an empty file are newer texts too: an agent removed the plan, or emptied it.
      const fresh = again ? await readTextFile(at.file, { on: at.plan?.on }) : base;
      const merged = fresh !== base ? again(fresh ?? "") : null;
      if (merged === null) throw e;
      await this.store(at, tidy(merged), fresh);
    }).catch((e) => { lost?.(e, at); throw e; }));
  }

  // Edits one line: its text alone, so the indent, marker, box and >>> around it cannot break.
  // A step also shows its details, the lines below it, as one text. `title` and `had` are the two
  // texts at the start of the edit, and `now` is what the fields held when they were last read.
  rewrite(i, cx) {
    this.drop();
    const row = parse(this.text)[i], had = row.step ? details(this.text, i) : null;
    const input = InputState.new({ value: row.text });
    const body = row.step ? TextareaState.new({ value: had, placeholder: "Details: notes, or the prompt for the session of this step" }) : null;
    body?.set_auto_grow(2, 16);
    const draft = this.draft = { line: i, input, body, had, title: row.text, now: { title: row.text, more: had }, warned: null };
    // Each change is read at once: text in a field that dies in a reload of the mod stays known.
    // A change comes from a live field, so empty text here is what the person typed.
    const note = (field, key) => field?.on("change", (_e, cx) => {
      if (this.draft !== draft) return;
      try { draft.now[key] = field.value(); } catch { /* the field died in a reload */ }
      if (draft.warned) { draft.warned = null; cx.notify(); }
    });
    note(input, "title");
    note(body, "more");
    input.on("submit", (_e, cx) => this.settle(cx));
    body?.on("submit", (e, cx) => { if (e?.secondary) this.settle(cx); });
    cx.timer.after(0, () => { if (this.draft === draft) input.focus(); });
    cx.notify();
  }

  // The pencil of a row. An open edit with changed text stays, with a warning: the person saves
  // it or drops it first.
  start(i, cx) {
    if (this.draft && this.changed(true)) { this.draft.warned = JSON.stringify(this.draft.now); return cx.notify(); }
    this.rewrite(i, cx);
  }

  drop() {
    try { this.draft?.input.release(); this.draft?.body?.release(); } catch { /* the fields died in a reload */ }
    this.draft = null;
  }

  // What the person typed in the open edit. A field that died in a reload of the mod throws or
  // reads as empty: then the text of its last read counts. Each field on its own: one can die alone.
  // `live`: the person acts on the edit now, so its fields are alive and empty text is theirs.
  typed(live = false) {
    const draft = this.draft, now = (draft.now ??= { title: draft.title, more: draft.had });
    for (const [key, field] of [["title", draft.input], ["more", draft.body]]) {
      try { const text = field?.value(); if (text || (live && text === "")) now[key] = text; } catch { /* the field died in a reload */ }
    }
    return now;
  }

  // The open edit holds text that the file does not.
  changed(live = false) {
    const typed = this.typed(live), { title, had } = this.draft;
    return typed.title !== title || (typed.more ?? null) !== (had ?? null);
  }

  // Escape, and the cross of an edit. Changed text is not dropped at once: the first time warns,
  // and the next time, with the same text, drops it.
  quit(cx) {
    const changed = this.changed(true), now = JSON.stringify(this.draft.now);
    if (changed && this.draft.warned !== now) this.draft.warned = now; else this.drop();
    cx.notify();
  }

  // Ends an edit that cannot be saved. Changed text goes to the alert log, so it is not lost.
  rescue(why) {
    const typed = this.changed() ? this.typed() : null;
    this.drop();
    if (typed) notify({ title: `Edit not saved: ${why}`, body: words(typed), level: "warning" });
  }

  // Ends the edit of a line: its new text and details are kept, then the plan changes further.
  // `by` moves the step up (-1) or down (1), and the edit stays open on it for the next move;
  // `then` changes the text (a removal). What the person did not touch stays byte for byte.
  settle(cx, label = "Saving the step", then = null, by = 0) {
    if (!this.draft) return;
    const typed = this.typed(true), { line, had, title } = this.draft, base = this.text;
    const keep = (text, i) => {
      const named = typed.title === title ? text : retitle(text, i, typed.title);
      return typed.more === null || typed.more === had ? named : redetail(named, i, typed.more);
    };
    const edit = (text, i) => (by ? shift(keep(text, i), i, by) : then ? then(keep(text, i), i) : keep(text, i));
    const kept = keep(this.text, line), to = by ? moved(kept, line, by).line : line, next = edit(this.text, line);
    // The fold of the step follows its new text and place. A removed step has none.
    const fold = folds(this.text, "notes-row").get(line), after = then ? null : folds(next, "notes-row").get(to);
    if (this.open.delete(fold) && after) this.open.add(after);
    this.drop();
    // An agent changed the file meanwhile: the edit is made on its text, on the same step. A step
    // that is not as it was there, or a second refusal, sends the typed text to the alert log.
    let gone = false;
    this.change(label, next, cx, (fresh) => {
      const j = follow(base, line, fresh);
      gone = j < 0;
      return gone ? null : edit(fresh, j);
    }, (e) => notify({ title: `Edit not saved: ${gone ? "the step changed on disk" : reason(e)}`, body: words(typed), level: "warning" }));
    if (by) this.rewrite(to, cx);
    cx.notify();
  }

  // The panel closes with a line in its edit: the typed text is written.
  keep() {
    const typed = this.draft && this.typed(), at = this.at, base = this.text;
    if (!typed || !at || base === null) return;
    const { line, had, title } = this.draft;
    let next = typed.title?.trim() && typed.title !== title ? retitle(base, line, typed.title) : base;
    if (typed.more !== null && typed.more !== had) next = redetail(next, line, typed.more);
    if (tidy(next) === tidy(base)) return;
    this.store(at, tidy(next), base).catch((e) => notify({ title: "Edit not saved", level: "error", body: `${at.label}: ${reason(e)}\n\n${words(typed)}` }));
  }

  append(cx) {
    const body = this.adder.value();
    if (!body.trim() || !this.at || !this.loaded || this.editor) return;
    // A new step moves the lines below it: an open edit is saved first, on the line it was made for.
    if (this.draft) this.settle(cx);
    this.adder.set_value("");
    // The step also goes to the end of a plan that an agent wrote meanwhile. If that fails too,
    // its text returns to the field, unless the person looks at another plan by then.
    this.change("Adding the step", add(this.text ?? "", body), cx, (fresh) => add(fresh, body), (_e, at) => {
      try { if (place(this.at) === place(at) && !this.adder.value()) return this.adder.set_value(body); } catch { /* the field died in a reload */ }
      notify({ title: "Step not added", body, level: "warning" });
    });
    cx.notify();
  }

  save(cx) {
    const at = this.at, text = tidy(this.editor.value()), base = this.text;
    this.editor.release();
    this.editor = null;
    this.dirty = this.restored = false;
    this.unsaved.delete(at.file);
    this.act("Saving", cx, () => this.store(at, text, base).catch((e) => {
      this.unsaved.set(at.file, text);
      throw new Error(`${reason(e)}. Your text is back in the editor, over the file as it is now: a second Save replaces that file, Cancel keeps it.`);
    }));
  }

  cancel(cx) {
    this.editor.release();
    this.editor = null;
    this.dirty = this.restored = false;
    this.unsaved.delete(this.at.file);
    cx.notify();
    cx.spawn((cx) => this.load(cx));
  }

  // The Fix button: each `>>>` behind a marker goes where it belongs. A plan that an agent
  // changed in the meantime is not written, as for a tick: the person sees why and clicks again.
  fix(cx) {
    this.change("Fixing the format", repair(this.text), cx);
  }

  // Only the Ask agent button sends a plan request to this tab.
  ask(pane, cx) {
    const at = this.at;
    this.act("Asking the agent", cx, async () => {
      // hc waits up to 60 seconds for a draft that the person is typing there.
      const r = await exec("hc", ["send", pane.terminal, nudge(at.plan, lint(this.text ?? ""), Boolean(this.info?.stale))], { timeout: 70000 });
      if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim());
    });
  }

  move(cx) {
    const at = this.at, base = this.text, text = tidy([base, this.old].filter(Boolean).join("\n"));
    this.act("Moving the note", cx, async () => { await this.store(at, text, base); await fs.unlink(tabFile(at.tab)); });
  }

  collect(cx) {
    // No space at all is a list that is not there, not a reason to delete the note of each tab.
    if (!spaces().length) return;
    for (const s of spaces()) this.known.add(s.machine);
    cx.spawn(async () => {
      const names = await fs.readdir(dir()).catch(() => []);
      for (const n of names) {
        if (!n.endsWith(".md")) continue;
        let id;
        try { id = decodeURIComponent(n.slice(0, -3)); } catch { continue; }
        const m = machineOf(id);
        // The list of spaces can go while the folder is read: judged again for each note.
        if (spaces().length && this.known.has(m) && ready(m) && !alive(id)) await fs.unlink(`${dir()}/${n}`).catch(() => {});
      }
    });
  }

  async close() {
    this.leave();
    this.keep();
    await this.pending;
  }

  // The text of a step goes to the clipboard: its line and its details, ready for a new session.
  copy(key, text, cx) {
    cx.write_to_clipboard(text);
    this.copied = key;
    cx.notify();
    cx.timer.after(1500, (cx) => { if (this.copied === key) { this.copied = null; cx.notify(); } });
  }

  // The check icon of a step that waits: its command runs once. When it says that the wait is over,
  // the wait ends; else the row shows what it said.
  // An agent wrote the command and the app runs outside the sandbox of the agents, so the command
  // runs through run-agent, the sandbox launcher. Without the launcher it does not run at all.
  // The panel runs a check on a click only, never on its own. `at`: the plan that the button was
  // drawn for; its check runs in its own checkout, or not at all. `r`: the row of the step.
  check(at, r, id, command, cx) {
    // Not loaded: the panel goes to another plan, and the rows of the plan before it are still drawn.
    if (!this.loaded || place(this.at) !== place(at)) return;
    const plan = at.plan;
    if (!plan || plan.on || this.checked.get(id)?.busy) return;
    // This run of the check. The end of the wait takes the entry away: a result that comes after
    // that is not kept.
    const mine = { busy: true };
    this.checked.set(id, mine);
    cx.notify();
    cx.spawn(async (cx) => {
      let seen;
      try { seen = await probe(plan, command, { through: `${home()}/bin/run-agent` }); } catch (e) { seen = verdict(e, true); }
      if (this.checked.get(id) === mine) this.finish(at, r, id, seen, cx);
    });
  }

  // The result of a check, from its command or from the answer of the person: the row shows it, and
  // the wait ends when it is over.
  finish(at, r, id, seen, cx) {
    this.checked.set(id, { ...seen, at: Date.now() });
    // Not under an open edit of this step: the edit would be lost. The row shows the result then.
    if (seen.over && this.draft?.line !== r.line) this.unwait(at, r, id, cx);
    cx.notify();
  }

  // The end of a wait, by its check or by End wait: the words of the wait leave the line of the step, and the check leaves its
  // details. That takes lines away above the rows below, so an open edit of another row goes up
  // with its row. `at` and `r`: what the button was drawn for.
  unwait(at, r, id, cx) {
    if (!this.loaded || place(this.at) !== place(at) || this.text === null) return;
    // The plan changed since the draw: the line is another one now. The next draw has the right button.
    const me = parse(this.text)[r.line];
    if (me?.text !== r.text) return;
    const base = this.text, next = endWait(base, r.line);
    if (this.draft) {
      // Each line below a check line moves up by one. The count is exact where a search by text
      // is not: a row can read like another row now. The line of the edit must be as it was.
      const gone = me.checks ?? [], from = this.draft.line, to = from - gone.filter((j) => j < from).length;
      if (from === r.line || gone.includes(from) || base.split("\n")[from] !== next.split("\n")[to]) this.rescue("the plan changed");
      else this.draft.line = to;
    }
    // The fold of the step follows its new text, and what its check said goes with the wait.
    const fold = folds(base, "notes-row").get(r.line), after = folds(next, "notes-row").get(r.line);
    if (this.open.delete(fold) && after) this.open.add(after);
    this.checked.delete(id);
    // An agent changed the file meanwhile: the wait ends on its text, if the step is as it was there.
    this.change("Ending the wait", next, cx, (fresh) => { const j = follow(base, r.line, fresh); return j < 0 ? null : endWait(fresh, j); });
  }

  // The play icon of a step: a new session of an agent works on the step. The agents are listed
  // at the click (Herdr keeps that check for a minute), and `listing` drops a second click until
  // then. The popup is mods/roster, which a Runway card, an issue and a pull request open too. It
  // starts the chosen agent in a new tab of the checkout's space, or in a new space when no space
  // is in the checkout. `words`: the step as its copy icon gives it. The line above them names
  // the plan, so the session knows which step it works on and ticks at its end.
  launch(r, words, cx) {
    // Not loaded: the panel goes to another plan, and the rows of the plan before it are still drawn. Their steps are not of `this.at`.
    if (this.listing || !this.loaded) return;
    const at = this.at, plan = at.plan, n = r.label.replace(/[.)]$/, "");
    const task = `Work on step ${n} of the worktree plan ${plan.file.slice(plan.root.length + 1)}:\n\n${words}`;
    this.listing = true;
    this.act("Listing agents", cx, async () => {
      try {
        // The checkouts of the repo: a space in one that is nested below this one is not the space of this plan.
        const [known, trees] = await Promise.all([knownAgents({ on: plan.on }),
          plan.git ? exec("git", ["worktree", "list", "--porcelain"], { cwd: plan.root, on: plan.on }) : null]);
        if (trees && trees.code !== 0) throw new Error(trees.stderr.trim() || "git worktree list failed");
        const list = known.filter((a) => a.installed && a.run?.length).sort((a, b) => (b.key === "claude") - (a.key === "claude"));
        const paths = [...(trees?.stdout ?? "").matchAll(/^worktree (.+)$/gm)].map((m) => m[1]);
        // The person looks at another plan by now: a popup for a step of this one would start an agent in the wrong project.
        if (place(this.at) !== place(at)) return;
        // The height is rosterHeight(choices, []) of lib/buvis-lib.js. 78: the title, and the No sandbox switch with its line.
        // 31: a row for each agent, or the line "No agents available".
        openOverlay({ mod: "roster", kind: "popup", width: 280, height: 78 + Math.max(1, list.length) * 31,
          props: { title: `Run step ${n} with`, tips: [], reply: null, folder: plan.root, on: plan.on, paths,
            choices: list.map((a) => ({ key: a.key, name: a.name, icon: a.icon ?? null, tint: Boolean(a.tint), via: "", name_tab: `☰ Step ${n} ${a.name}`, argv: argvOf(a), task })) } });
      } finally { this.listing = false; }
    });
  }

  // How far the plan is behind, and what waits for a click. `free`: no action runs,
  // so the buttons show; the chips stay while one runs, so the rows below do not jump.
  facts(t, free) {
    const at = this.at, { behind, stale, dirty } = this.info ?? {};
    // The agent to ask works in this checkout: a tab can hold panes of other repos.
    const local = !at.plan.on, idle = panes().find((p) => p.tab === at.tab && p.terminal && p.terminal !== this.runner.state?.terminal && (p.status === "idle" || p.status === "done") && inside(p.cwd, at.plan.root));
    const parts = [];
    // Lines that break the format (docs/worktree-plan.md). The tooltip names them, and the agent repairs them.
    const problems = this.text ? lint(this.text) : [];
    if (stale) parts.push(chip(`${behind} ${behind === 1 ? "commit" : "commits"} since the plan changed`, t.ansi3));
    if (problems.length) parts.push(div().id("notes-format").flex_none().px(5).py(1).rounded(4).bg(tint(t.blocked, "1a")).text_color(t.blocked)
      .tooltip(problems.join("\n")).child(`${problems.length} format ${problems.length === 1 ? "problem" : "problems"}`));
    if (problems.length && local && free && repair(this.text) !== this.text) parts.push(button("notes-fix", "Fix", t.ansi3, 'Put each ">>>" that stands behind a marker where it belongs', (cx) => this.fix(cx)));
    if ((stale || problems.length) && idle && free) parts.push(button("notes-ask", "Ask agent", t.ansi2, "Tell this tab's idle agent to put the plan right", (cx) => this.ask(idle, cx)));
    if (dirty && local) {
      parts.push(chip("not committed", t.ansi3));
      if (free && commits(at.plan)) parts.push(button("notes-commit", "Commit", t.accent, "Commit the plan file alone", (cx) => this.act("Committing", cx, () => commit(at.plan))));
    }
    // The steps that wait, also those that are out of view or inside the details of a step. Not red: a wait is no error.
    const held = this.text ? waits(this.text) : [];
    if (held.length) parts.push(div().id("notes-waits").flex_none().px(5).py(1).rounded(4).bg(tint(t.ansi3, "1a")).text_color(t.ansi3)
      .tooltip(held.map((w) => `${w.label} ${w.title}: waiting for ${w.who}`).join("\n")).child(`${held.length} ${held.length === 1 ? "step waits" : "steps wait"}`));
    if (this.old && local) {
      parts.push(chip("this tab has an old note", t.muted));
      if (free) parts.push(button("notes-move", "Move into plan", t.ansi3, "Add the tab's note to the end of the plan, then delete the note", (cx) => this.move(cx)));
    }
    return parts.length ? h_flex().flex_none().flex_wrap().gap(6).px(14).py(6).items_center().text_size(11).border_b(1).border_color(t.border).children(parts) : null;
  }

  // The edit of one line: its text, the details of a step, and what else can happen to the line.
  editing(r, t) {
    const { input, body } = this.draft;
    // The fields are read at each draw too: their text stays known if they die in a reload of the mod.
    this.typed();
    const field = (el, c) => el.w_full().px(6).rounded(4).border_1().border_color(c).bg(t.background).text_color(t.foreground);
    return v_flex().flex_1().min_w(0).gap(4)
      .on_key_down((e, cx) => { if (e.key === "escape") { this.quit(cx); cx.stop_propagation(); } })
      .child(field(Input.new(input), t.accent).h(26))
      .when(Boolean(body), (e) => e.child(field(Textarea.new(body), t.input).py(4).text_size(12)))
      .when(Boolean(this.draft.warned), (e) => e.child(div().text_size(11).text_color(t.blocked).child("This edit has changes. Save it. Escape now drops them.")))
      .child(h_flex().gap(4)
        .child(tool("notes-keep", CHECK, t.accent, body ? "Save (Enter in the first field, Cmd+Enter in the details)" : "Save (Enter)", (cx) => this.settle(cx)))
        .child(tool("notes-drop", CROSS, t.muted, "Cancel (Escape)", (cx) => this.quit(cx)))
        .when(r.step, (e) => e
          .child(tool("notes-up", UP, t.ansi3, "Save, then move this step up", (cx) => this.settle(cx, "Moving the step", null, -1)))
          .child(tool("notes-down", DOWN, t.ansi3, "Save, then move this step down", (cx) => this.settle(cx, "Moving the step", null, 1))))
        .child(div().flex_1())
        .child(tool("notes-remove", TRASH, t.blocked, r.step ? "Delete this step and its details" : "Delete this line",
          (cx) => this.settle(cx, "Deleting", (text, line) => remove(text, line)))));
  }

  // The wait of a step, below its text: a clock, who or what the step waits for, the check that
  // tells if the wait is over, and what it said at the last click. `can`: the plan is on this
  // machine and the person can change it, so the wait can be checked and ended here.
  // Each check goes one way (the person, 2026-12-27): its icon starts it, it passes or not, and a
  // pass ends the wait. The sandbox runs a command. The person follows instructions (`hand`) and
  // answers with a button (`asks`: the row waits for that answer).
  // A check that a person cannot read before the click (`unfit`) gets no icon: it never runs. End
  // wait shows only there, and where the plan has no check: these are faults of the plan.
  waiting(r, key, t, can) {
    const at = this.at, { who, check, hand, ask, unfit } = r.wait, id = [place(at), r.text, check].join("\n"), seen = this.checked.get(id);
    const runs = Boolean(check) && !hand && !unfit, busy = Boolean(seen?.busy), asks = Boolean(seen?.asks), said = seen && !busy && !asks, c = seen?.over ? t.done : t.ansi3, mono = settings().font_family;
    const says = busy ? "Checking" : said ? `${seen.text[0].toUpperCase()}${seen.text.slice(1)}. Checked at ${stamp(seen.at)}.`
      : check ? unfit && `This check does not run: it ${unfit}.` : 'No "Wait check:" line: no command checks this wait.';
    // A check that could not run is a failure, so its words are red. The wait itself never is (verdict and probe in plan.js give these words).
    const broken = said ? /^still waiting \((?:exit 12[67]\b|no result|not run)/.test(seen.text) : Boolean(unfit);
    // A second press of an answer that was drawn once does nothing: the first one took the question away.
    const answer = (result) => (cx) => {
      if (!this.checked.get(id)?.asks) return;
      const question = this.runner.asked(at.plan, r.wait);
      if (!question) return this.finish(at, r, id, result, cx);
      // The plan runner asked for this check: it takes the answer, and it ends the wait (runner.js, answer).
      this.checked.set(id, { ...result, ...(result.over && { text: "you said that it succeeded: the plan runner ends the wait" }), at: Date.now() });
      this.act("Answering the plan runner", cx, () => this.runner.answer(question, result.over ? "Succeeded" : "Not yet").catch((e) => { this.checked.delete(id); throw e; }));
    };
    return v_flex().ml(16).mt(3).gap(2).text_size(11)
      .child(h_flex().gap(6).items_center()
        // A chip, as "N steps wait" in the header: gray text was lost between the steps (the person, 2026-12-27).
        .child(h_flex().id(`${key}-wait`).min_w(0).gap(6).items_center().px(5).py(1).rounded(4).bg(tint(c, "1a")).text_color(c)
          .child(svg(CLOCK).size(12).flex_none().text_color(c))
          .child(div().min_w(0).child(`Waiting for ${who}`)))
        .child(div().flex_1())
        .when(busy, (e) => e.child(ring(t)))
        .when(can && runs && !busy, (e) => e.child(glyph(`${key}-check`, REFRESH, t.accent, "Check now, in the agent sandbox. If the wait is over, it ends",
          (cx) => this.check(at, r, id, check, cx))))
        .when(can && hand && !asks, (e) => e.child(glyph(`${key}-check`, REFRESH, t.accent, "Check now: follow the instructions, then say if it succeeded. If the wait is over, it ends",
          (cx) => { this.checked.set(id, { asks: true }); cx.notify(); })))
        .when(can && !runs && !hand, (e) => e.child(button(`${key}-end`, "End wait", t.ansi3, "The wait is over: take it off the step",
          (cx) => this.unwait(at, r, id, cx)))))
      .when(Boolean(check) && !hand, (e) => e.child(div().id(`${key}-cmd`).text_color(t.dim).when(typeof mono === "string" && Boolean(mono), (e) => e.font_family(mono)).child(visible(check))))
      .when(hand, (e) => e.child(div().id(`${key}-ask`).text_color(asks ? t.foreground : t.dim).child(ask ? unhidden(ask) : "No instructions in the plan. Look yourself: is the wait over?")))
      .when(can && asks, (e) => e.child(h_flex().gap(6).mt(2)
        .child(button(`${key}-yes`, "Succeeded", t.accent, "The wait is over: it ends", answer({ over: true, text: "the wait is over" })))
        .child(button(`${key}-no`, "Not yet", t.muted, "The step still waits", answer({ over: false, text: "still waiting (you said: not yet)" })))))
      .when(Boolean(says), (e) => e.child(div().text_color(broken ? t.blocked : seen?.over ? t.done : said ? t.muted : t.dim).child(says)));
  }

  // The plan as rows. A step has a box to tick and its number in the list; the arrow and the
  // accent mark the current step, and finished steps fade. The details of a step (the lines
  // below it) stay folded until its icon is clicked. `can`: the person can change the rows.
  // `runs`: the text is the plan of a checkout, so an open step can start an agent there.
  rows(t, can) {
    const draw = (text, id, can, runs = false, keys = folds(text, id)) => outline(text).map((r) => {
      if (r.blank) return div().h(6).flex_none();
      const i = r.line, key = `${id}-${i}`, edited = can && this.draft?.line === i, fold = keys.get(i);
      const open = Boolean(r.details) && this.open.has(fold), copied = this.copied === key;
      // A step of a plan that waits: the words of the wait leave its text and get a line of their own.
      const wait = runs && !edited ? r.wait : null;
      return v_flex().flex_none().pl(5 + r.indent * 6).pr(8).py(3)
        .border_l(3).border_color(r.current ? t.accent : "#00000000")
        .when(Boolean(r.current), (e) => e.bg(tint(t.accent, "1f")))
        .when(Boolean(r.done) && !edited, (e) => e.opacity(0.5))
        .child(h_flex().items_start().gap(6)
          .child(h_flex().flex_none().w(10).h(18).justify_center().when(Boolean(r.here), (e) => e.child(svg(ARROW).size(12).flex_none().text_color(t.accent))))
          .when(r.step, (e) => e
            .child(h_flex().id(`${id}-box-${i}`).flex_none().mt(2).w(14).h(14).justify_center().rounded(3).border_1().border_color(r.own ? t.done : t.muted)
              .when(r.own, (e) => e.bg(tint(t.done, "40")).child(svg(CHECK).size(10).flex_none().text_color(t.done)))
              .when(can, (e) => e.cursor_pointer().hover((s) => s.border_color(t.accent)).tooltip(r.own ? "Open this step again" : "Mark this step as done")
                // The step in its edit is saved first: its new text would take a DONE mark away again.
                .on_click((_e, cx) => { if (edited) this.settle(cx); this.change("Marking the step", toggle(this.text, i, today()), cx); })))
            .child(div().id(`${id}-n-${i}`).flex_none().text_color(r.here ? t.accent : t.dim).child(r.label)
              .when(can && !r.done && !r.here, (e) => e.cursor_pointer().hover((s) => s.text_color(t.accent)).tooltip("Make this the current step")
                .on_click((_e, cx) => this.change("Moving the pointer", point(this.text, i), cx)))))
          .child(edited ? this.editing(r, t)
            : r.head ? div().flex_1().min_w(0).font_semibold().text_color(t.accent).child(r.text)
            : TextView.markdown(key, literal(wait ? wait.title : r.text) || " ").raw_html(false).selectable(true).scrollable(false).flex_1().min_w(0).text_color(t.foreground))
          // The order is the person's (2026-12-24): "let play be the last icon and edit the first one".
          .when(!edited, (e) => e
            .when(can, (e) => e.child(glyph(`${key}-pen`, PEN, t.ansi3, r.step ? "Edit this step and its details, move it or delete it" : "Edit or delete this line",
              (cx) => this.start(i, cx))))
            .when(Boolean(r.details), (e) => e.child(glyph(`${key}-more`, MORE, t.accent, open ? "Hide the details of this step" : "Show the details of this step",
              (cx) => { if (!this.open.delete(fold)) this.open.add(fold); cx.notify(); }, open)))
            .when(r.step, (e) => e.child(glyph(`${key}-copy`, copied ? CHECK : COPY, copied ? t.done : t.accent, "Copy this step with its details, for a new session",
              (cx) => this.copy(key, content(text, i), cx))))
            // A row of a plan that cannot run keeps the place of the play icon empty: its icons stay under those of an open step.
            .when(runs, (e) => e.child(r.step && !r.done ? glyph(`${key}-run`, PLAY, t.ansi2, "Run this step in a new agent session",
              (cx) => this.launch(r, content(text, i), cx)) : div().flex_none().w(18).h(18)))))
        .when(Boolean(wait), (e) => e.child(this.waiting(r, key, t, can)))
        // A pointer on a sub-step is shown by the arrow of its step.
        .when(open && !edited, (e) => e.child(v_flex().ml(16).mt(4).pl(8).border_l(1).border_color(t.border).text_size(12)
          .child(TextView.markdown(`${key}-d`, unpointed(r.details)).raw_html(false).selectable(true).scrollable(false).text_color(t.muted))));
    });
    // The tab's note from before plans stays readable until the person moves it into the plan.
    const old = this.old ? [div().flex_none().px(14).pt(this.text ? 14 : 2).pb(4).text_size(11).text_color(t.dim).child("Old note of this tab, not in the plan:"), ...draw(this.old, "notes-old", false)] : [];
    // Each row is one child of the list: load scrolls to the current step by its place in outline().
    return v_flex().id("notes-rows").flex_1().min_h(0).overflow_y_scrollbar().track_scroll(this.scroll).py(8).children([...(this.text ? draw(this.text, "notes-row", can, Boolean(this.at.plan)) : []), ...old]);
  }

  render(cx) {
    const here = where(), t = theme();
    const key = here ? [here.tab.id, here.on, here.cwd, here.branch].join("\n") : null;
    if (key !== this.key) { this.key = key; this.resolve(here, cx); }
    // An agent that starts or stops a turn may have changed the plan or HEAD: read again. Nothing
    // is read while the window is hidden; the first look after it is back catches up.
    const turn = window()?.visible === false ? this.turn : agents().map((a) => `${a.address} ${a.status}`).join();
    if (turn !== this.turn) {
      this.turn = turn;
      const calm = this.at && this.loaded && !this.editor && !this.draft && !this.busy;
      // A tab note can stand for a look for the plan that failed (a timeout, a folder that was not there yet): look again.
      if (calm && here && !this.at.plan) this.resolve(here, cx);
      else if (calm) cx.spawn((cx) => this.load(cx));
    }
    const seen = JSON.stringify([machines(), spaces().map((s) => s.tabs.map((x) => x.id))]);
    if (seen !== this.seen) { this.seen = seen; this.collect(cx); }

    // Ticks and edits stay possible while a write runs: each builds on the text that is shown.
    const at = this.at, shown = at && this.loaded && !this.editor, idle = shown && !this.busy, local = !at?.plan?.on;
    const facts = shown && at.plan ? this.facts(t, idle) : null;
    const run = shown && at.plan && { plan: at.plan, open: Boolean(this.text) && parse(this.text).some((r) => r.step && !r.done), free: idle, ui: { chip, button, tool, ring }, act: (...a) => this.act(...a) }, runner = run ? this.runner.bar(t, run) : null;
    return v_flex().id("notes").size_full().min_h(0).rounded(10).overflow_hidden().bg(t.background).border_1().border_color(t.border).text_color(t.foreground).text_size(13)
      .child(h_flex().h(42).flex_none().px(14).gap(8).items_center().border_b(1).border_color(t.border)
        .child(div().flex_none().font_semibold().child(at?.plan ? "Plan" : "Notes"))
        .child(div().id("notes-label").flex_1().min_w(0).truncate().text_size(12).text_color(t.dim).tooltip(at?.file ?? "No tab").child(at?.label ?? ""))
        .when(Boolean(this.busy), (e) => e.child(ring(t)).child(div().flex_none().text_size(11).text_color(t.muted).child(this.busy)))
        .when(Boolean(this.editor), (e) => e
          .child(tool("notes-cancel", CROSS, t.muted, "Cancel: drop this edit", (cx) => this.cancel(cx)))
          .child(tool("notes-save", CHECK, t.accent, at?.plan?.git ? "Save: write the plan and commit it" : "Save: write the note", (cx) => this.save(cx))))
        .children(run ? this.runner.controls(t, run) : [])
        .when(Boolean(shown && local), (e) => e
          .child(tool("notes-edit", PEN, t.ansi3, "Edit the whole text: headings, notes, sub-steps", (cx) => { this.settle(cx); this.edit(); this.editor.focus(); cx.notify(); }))))
      .when(Boolean(facts), (e) => e.child(facts))
      .when(Boolean(runner), (e) => e.child(runner))
      .child(this.editor ? Editor.new(this.editor).flex_1().min_h(0).p(6)
        : !at ? div().p(12).text_color(t.dim).child("No tab")
        : !this.loaded ? h_flex().p(12).gap(8).items_center().text_color(t.dim).child(ring(t)).child("Loading")
        : this.text || this.old ? this.rows(t, local)
        : div().flex_1().p(12).text_color(t.dim).child(at.plan
          ? "No plan for this checkout yet. Add the first step below. Agents keep the plan current."
          : "No note. This folder is not in a project, so the note belongs to this tab."))
      .when(Boolean(shown && local), (e) => e.child(h_flex().flex_none().gap(6).px(10).py(8).border_t(1).border_color(t.border)
        .child(tool("notes-add", PLUS, t.accent, "Add this step to the end (Enter)", (cx) => { if (this.adder.value().trim()) this.append(cx); else this.adder.focus(); }))
        .child(Input.new(this.adder).flex_1().min_w(0).h(26).px(6).rounded(4).border_1().border_color(t.border).bg(t.background).text_color(t.foreground))));
  }
}
