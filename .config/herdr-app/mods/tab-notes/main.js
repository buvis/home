// The plan of the shown tab's worktree: docs/dev/project-management/plans/next-<branch>.md in the
// checkout of the focused pane. Every tab of that worktree, every agent and the phone read this one
// file. Outside a project the tab keeps its own note in ~/.config/herdr-app/tab-notes (deleted once
// its tab is gone; only judged on machines that are ready and have listed spaces this session, so a
// failed first read never wipes a machine's notes).
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, Editor, EditorState, Input, InputState, TextView } from "gpui-base";
import { spaces, machines, panes, agents, focused, window, readTextFile, writeTextFile, appHome, theme, settings, exec, notify } from "herdr";
import * as fs from "fs/promises";
import { locate, state, parse, nudge, toggle, point, retitle, add, remove, shift } from "./plan.js";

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
    if (base === null) await exec("mkdir", ["-p", at.file.slice(0, at.file.lastIndexOf("/"))]);
    await writeTextFile(at.file, text, base);
  } else if (base !== null) {
    if ((await readTextFile(at.file)) !== base) throw new Error("the file changed on disk");
    const r = await exec("rm", ["-f", "--", at.file]);
    if (r.code !== 0) throw new Error(r.stderr.trim() || "the file could not be removed");
  }
}

const ARROW = "mods/workspace-chrome/chevron-right.svg", CHECK = "mods/workspace-chrome/check.svg", PEN = "mods/workspace-chrome/square-pen.svg";
const ring = (t) => svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900);
const chip = (label, c) => div().flex_none().px(5).py(1).rounded(4).bg(tint(c, "1a")).text_color(c).child(label);
const button = (id, label, c, tip, run) => div().id(id).flex_none().px(7).py(2).rounded(4).text_size(11).border_1()
  .border_color(tint(c, "80")).bg(tint(c, "1a")).text_color(c).cursor_pointer().hover((s) => s.bg(tint(c, "40")))
  .tooltip(tip).on_click((_e, cx) => run(cx)).child(label);

export default class Notes extends View {
  init() {
    this.at = null;           // what is shown: { file, tab, label, plan? }
    this.key = null;          // the tab, folder and branch `at` was found for
    this.text = null;         // the file as last read or written; null: no file
    this.loaded = false;
    this.editor = null;       // set while the person edits the whole text
    this.dirty = false;       // the person typed in the editor
    this.restored = false;    // the editor holds an edit that could not be written
    this.draft = null;        // { line, input }: the one line the person edits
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
      const same = at?.file === this.at?.file;
      if (!same) { this.leave(); this.drop(); this.text = null; this.loaded = false; this.info = null; }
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
    if (text !== this.text) this.drop(); // the edited line can be another line now
    Object.assign(this, { text, info, old: old?.trim() ? old : "", loaded: true });
    if (this.unsaved.has(at.file)) this.edit();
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
      try { await work(); }
      catch (e) { notify({ title: `${label}: failed`, body: reason(e), level: "error", ...(terminal && { action: { name: "pane.focus", args: { terminal } } }) }); }
      if (!--this.jobs) this.busy = null;
      if (this.at?.file === at.file) await this.load(cx);
      cx.notify();
    });
  }

  // A click on a step: the new text shows at once, so the next click builds on it, and the write
  // follows. A write that fails is reported, and the file is read again.
  change(label, next, cx) {
    const at = this.at, base = this.text, text = tidy(next);
    if (text === tidy(base ?? "")) return;
    this.text = text || null;
    this.act(label, cx, () => this.store(at, text, base));
  }

  // Edits one line: its text alone, so the indent, marker, box and >>> around it cannot break.
  rewrite(i, cx) {
    this.drop();
    const input = InputState.new({ value: parse(this.text)[i].text });
    const draft = this.draft = { line: i, input };
    input.on("submit", (_e, cx) => this.settle(cx));
    cx.timer.after(0, () => { if (this.draft === draft) input.focus(); });
    cx.notify();
  }

  drop() {
    this.draft?.input.release();
    this.draft = null;
  }

  // Ends the edit of a line: its new text is kept, then `then` changes the plan further (a move, a removal).
  settle(cx, label = "Saving the step", then = (text) => text) {
    if (!this.draft) return;
    const { line, input } = this.draft, text = retitle(this.text, line, input.value());
    this.drop();
    this.change(label, then(text, line), cx);
    cx.notify();
  }

  append(cx) {
    const body = this.adder.value();
    if (!body.trim() || !this.at || !this.loaded || this.editor) return;
    this.adder.set_value("");
    this.change("Adding the step", add(this.text ?? "", body), cx);
    cx.notify();
  }

  save(cx) {
    const at = this.at, text = tidy(this.editor.value()), base = this.text;
    this.editor.release();
    this.editor = null;
    this.dirty = this.restored = false;
    this.unsaved.delete(at.file);
    this.act("Saving", cx, () => this.store(at, text, base).catch((e) => { this.unsaved.set(at.file, text); throw e; }));
  }

  cancel(cx) {
    this.editor.release();
    this.editor = null;
    this.dirty = this.restored = false;
    this.unsaved.delete(this.at.file);
    cx.notify();
    cx.spawn((cx) => this.load(cx));
  }

  // The idle agent of this tab gets the same words the pager sends when the person is away.
  ask(pane, cx) {
    const at = this.at;
    this.act("Asking the agent", cx, async () => {
      // hc waits up to 60 seconds for a draft that the person is typing there.
      const r = await exec("hc", ["send", pane.terminal, nudge(at.plan)], { timeout: 70000 });
      if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim());
    });
  }

  move(cx) {
    const at = this.at, base = this.text, text = tidy([base, this.old].filter(Boolean).join("\n"));
    this.act("Moving the note", cx, async () => { await this.store(at, text, base); await fs.unlink(tabFile(at.tab)); });
  }

  collect(cx) {
    for (const s of spaces()) this.known.add(s.machine);
    cx.spawn(async () => {
      const names = await fs.readdir(dir()).catch(() => []);
      for (const n of names) {
        if (!n.endsWith(".md")) continue;
        let id;
        try { id = decodeURIComponent(n.slice(0, -3)); } catch { continue; }
        const m = machineOf(id);
        if (this.known.has(m) && ready(m) && !alive(id)) await fs.unlink(`${dir()}/${n}`).catch(() => {});
      }
    });
  }

  async close() {
    this.leave();
    await this.pending;
  }

  // PRD counts, how far the plan is behind, and what waits for a click. `free`: no action runs,
  // so the buttons show; the chips stay while one runs, so the rows below do not jump.
  facts(t, free) {
    const at = this.at, { prds, behind, stale, dirty } = this.info ?? { prds: {} };
    // The agent to ask works in this checkout: a tab can hold panes of other repos.
    const local = !at.plan.on, idle = panes().find((p) => p.tab === at.tab && p.terminal && (p.status === "idle" || p.status === "done") && inside(p.cwd, at.plan.root));
    const parts = Object.entries(prds).filter(([, n]) => n).map(([name, n]) => chip(`${name} ${n}`, name === "backlog" ? t.accent : t.muted));
    if (stale) {
      parts.push(chip(`${behind} ${behind === 1 ? "commit" : "commits"} since the plan changed`, t.blocked));
      if (idle && free) parts.push(button("notes-ask", "Ask agent", t.blocked, "Tell this tab's idle agent to update the plan", (cx) => this.ask(idle, cx)));
    }
    if (dirty && local) {
      parts.push(chip("not committed", t.blocked));
      if (free && commits(at.plan)) parts.push(button("notes-commit", "Commit", t.blocked, "Commit the plan file alone", (cx) => this.act("Committing", cx, () => commit(at.plan))));
    }
    if (this.old && local) {
      parts.push(chip("this tab has an old note", t.muted));
      if (free) parts.push(button("notes-move", "Move into plan", t.accent, "Add the tab's note to the end of the plan, then delete the note", (cx) => this.move(cx)));
    }
    return parts.length ? h_flex().flex_none().flex_wrap().gap(6).px(14).py(6).items_center().text_size(11).border_b(1).border_color(t.border).children(parts) : null;
  }

  // The edit of one line: its text, and what else can happen to the line.
  editing(r, t) {
    const more = (id, label, tip, run) => button(`notes-${id}`, label, t.muted, tip, run);
    return v_flex().flex_1().min_w(0).gap(4)
      .on_key_down((e, cx) => { if (e.key === "escape") { this.drop(); cx.stop_propagation(); cx.notify(); } })
      .child(Input.new(this.draft.input).w_full().h(26).px(6).rounded(4).border_1().border_color(t.accent).bg(t.background).text_color(t.foreground))
      .child(h_flex().flex_wrap().gap(4)
        .child(button("notes-keep", "Save", t.accent, "Keep this text (Enter)", (cx) => this.settle(cx)))
        .child(more("drop", "Cancel", "Drop this edit (Escape)", (cx) => { this.drop(); cx.notify(); }))
        .when(r.step, (e) => e
          .child(more("up", "Up", "Move this step before the step above it", (cx) => this.settle(cx, "Moving the step", (text, line) => shift(text, line, -1))))
          .child(more("down", "Down", "Move this step after the step below it", (cx) => this.settle(cx, "Moving the step", (text, line) => shift(text, line, 1)))))
        .child(button("notes-remove", "Delete", t.blocked, r.step ? "Delete this step and the lines below it" : "Delete this line",
          (cx) => this.settle(cx, "Deleting", (text, line) => remove(text, line)))));
  }

  // The plan as rows. A step has a box to tick and its number in the list; the arrow and the
  // accent mark the current step, and finished steps fade. `can`: the person can change the rows.
  rows(t, can) {
    const draw = (text, id, can) => parse(text).map((r, i) => {
      if (r.blank) return div().h(6).flex_none();
      const edited = can && this.draft?.line === i;
      return h_flex().flex_none().items_start().gap(6).pl(5 + r.indent * 6).pr(8).py(3)
        .border_l(3).border_color(r.current ? t.accent : "#00000000")
        .when(r.current, (e) => e.bg(tint(t.accent, "1f")))
        .when(r.done && !edited, (e) => e.opacity(0.5))
        .child(h_flex().flex_none().w(10).h(18).justify_center().when(Boolean(r.here), (e) => e.child(svg(ARROW).size(12).flex_none().text_color(t.accent))))
        .when(r.step, (e) => e
          .child(h_flex().id(`${id}-box-${i}`).flex_none().mt(2).w(14).h(14).justify_center().rounded(3).border_1().border_color(r.own ? t.done : t.muted)
            .when(r.own, (e) => e.bg(tint(t.done, "40")).child(svg(CHECK).size(10).flex_none().text_color(t.done)))
            .when(can, (e) => e.cursor_pointer().hover((s) => s.border_color(t.accent)).tooltip(r.own ? "Open this step again" : "Mark this step as done")
              .on_click((_e, cx) => this.change("Marking the step", toggle(this.text, i, today()), cx))))
          .child(div().id(`${id}-n-${i}`).flex_none().text_color(r.here ? t.accent : t.dim).child(r.label)
            .when(can && !r.done && !r.here, (e) => e.cursor_pointer().hover((s) => s.text_color(t.accent)).tooltip("Make this the current step")
              .on_click((_e, cx) => this.change("Moving the pointer", point(this.text, i), cx)))))
        .child(edited ? this.editing(r, t)
          : r.head ? div().flex_1().min_w(0).font_semibold().text_color(t.accent).child(r.text)
          : TextView.markdown(`${id}-${i}`, r.text || " ").raw_html(false).selectable(true).scrollable(false).flex_1().min_w(0).text_color(t.foreground))
        .when(can && !edited, (e) => e.child(h_flex().id(`${id}-pen-${i}`).flex_none().w(18).h(18).justify_center().rounded(3).cursor_pointer()
          .hover((s) => s.bg(t.hover)).tooltip(r.step ? "Edit, move or delete this step" : "Edit or delete this line")
          .on_click((_e, cx) => this.rewrite(i, cx)).child(svg(PEN).size(12).flex_none().text_color(t.dim))));
    });
    // The tab's note from before plans stays readable until the person moves it into the plan.
    const old = this.old ? [div().flex_none().px(14).pt(this.text ? 14 : 2).pb(4).text_size(11).text_color(t.dim).child("Old note of this tab, not in the plan:"), ...draw(this.old, "notes-old", false)] : [];
    return v_flex().id("notes-rows").flex_1().min_h(0).overflow_y_scrollbar().py(8).children([...(this.text ? draw(this.text, "notes-row", can) : []), ...old]);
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
    return v_flex().id("notes").size_full().min_h(0).rounded(10).overflow_hidden().bg(t.background).border_1().border_color(t.border).text_color(t.foreground).text_size(13)
      .child(h_flex().h(42).flex_none().px(14).gap(8).items_center().border_b(1).border_color(t.border)
        .child(div().flex_none().font_semibold().child(at?.plan ? "Plan" : "Notes"))
        .child(div().id("notes-label").flex_1().min_w(0).truncate().text_size(12).text_color(t.dim).tooltip(at?.file ?? "No tab").child(at?.label ?? ""))
        .when(Boolean(this.busy), (e) => e.child(ring(t)).child(div().flex_none().text_size(11).text_color(t.muted).child(this.busy)))
        .when(Boolean(this.editor), (e) => e
          .child(button("notes-cancel", "Cancel", t.muted, "Drop this edit", (cx) => this.cancel(cx)))
          .child(button("notes-save", "Save", t.accent, at?.plan?.git ? "Write the plan and commit it" : "Write the note", (cx) => this.save(cx))))
        .when(Boolean(shown && local), (e) => e
          .child(button("notes-edit", "Text", t.muted, "Edit the whole text: headings, notes, sub-steps", (cx) => { this.drop(); this.edit(); this.editor.focus(); cx.notify(); }))))
      .when(Boolean(facts), (e) => e.child(facts))
      .child(this.editor ? Editor.new(this.editor).flex_1().min_h(0).p(6)
        : !at ? div().p(12).text_color(t.dim).child("No tab")
        : !this.loaded ? h_flex().p(12).gap(8).items_center().text_color(t.dim).child(ring(t)).child("Loading")
        : this.text || this.old ? this.rows(t, local)
        : div().flex_1().p(12).text_color(t.dim).child(at.plan
          ? "No plan for this checkout yet. Add the first step below. Agents keep the plan current."
          : "No note. This folder is not in a project, so the note belongs to this tab."))
      .when(Boolean(shown && local), (e) => e.child(h_flex().flex_none().px(10).py(8).border_t(1).border_color(t.border)
        .child(Input.new(this.adder).w_full().h(26).px(6).rounded(4).border_1().border_color(t.border).bg(t.background).text_color(t.foreground))));
  }
}
