// The plan runner in the Notes panel: its icons in the header, the bar below it while a run has something
// to say, and the clicks that steer it. The
// runner itself is bin/plan-run.mjs, in a terminal of its own: this file reads its state and
// sends it orders. How it works: docs/plan-runner.md.
import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { exec, home, appHome, openOverlay, readTextFile, run, shared, spaces, window } from "herdr";

const LIVE = ["running", "waiting", "person", "paused"], STALE = 90000, SHOWN = 10;
const PLAY = "mods/tab-notes/play.svg", PAUSE = "mods/tab-notes/pause.svg", STOP = "mods/workspace-chrome/square.svg", LOG = "mods/tab-notes/history.svg";
// The word and the color of a state. None is red: that is for a fault (`fault`), and a wait is none.
const WORDS = { running: "Running", waiting: "Waiting", person: "Needs you", paused: "Paused" };
const TONES = { running: "working", waiting: "muted", person: "accent", paused: "muted" };
// The name of a checkout in the state folder: as slugOf() of lib/plan-runner/store.mjs, which a mod
// cannot import. bin/plan-run.test.mjs compares the two.
export const slugOf = (root) => root.replace(/[^A-Za-z0-9]+/g, "-");
export const stateFile = (root) => `${home()}/.local/state/herdr-plan-runner/${slugOf(root)}/state.json`;

export class PlanRunner {
  // Sending Accept only writes an order. Keep the clicked batch hidden across polls and checkout switches.
  accepting = new Map();

  constructor() { Object.assign(this, { root: null, raw: null, state: null, live: false, open: false, reading: false }); }

  // Reads the state of the runner of this checkout. A plan on another machine has no runner here.
  async read(plan, cx) {
    if (!plan || plan.on) { this.root = this.raw = this.state = null; this.live = false; return; }
    if (this.reading) return;
    this.reading = true;
    let raw = null;
    try { raw = await readTextFile(stateFile(plan.root)); } catch { /* no run yet: the folder is not there */ } finally { this.reading = false; }
    const same = this.root === plan.root && raw === this.raw;
    if (!same) {
      let state = null;
      // The file is replaced whole, so a text that is no JSON is not ours.
      try { state = raw ? JSON.parse(raw) : null; } catch { /* shown as no run */ }
      Object.assign(this, { root: plan.root, raw, state: state?.version === 1 && state.root === plan.root ? state : null });
    }
    // A runner that died writes no more: its last look gets old.
    const live = Boolean(this.state && LIVE.includes(this.state.status) && Date.now() - this.state.beat < STALE);
    const pending = this.accepting.get(plan.root), s = this.state;
    if (pending && (!live || s.started_at !== pending.run || JSON.stringify(s.held) !== pending.held
      || s.log.some((e) => e.at >= pending.at && (e.action === "accepted" || e.action === "error")))) {
      this.accepting.delete(plan.root);
    }
    if (!same || live !== this.live) { this.live = live; cx.notify(); }
  }

  // The poll of the panel: nothing is read while the window is hidden.
  poll(plan, cx) { if (window()?.visible !== false) cx.spawn((cx) => this.read(plan, cx)); }

  // Sends an order, or starts the runner. The tabs of the sessions go to the space that is shown.
  async order(plan, command, cx) {
    const space = spaces().find((s) => s.active)?.id;
    const batch = command === "accept" && { run: this.state.started_at, held: JSON.stringify(this.state.held), at: Date.now() };
    const r = await exec("node", [`${appHome()}/bin/plan-run.mjs`, command, ...(command === "start" && space ? ["--space", space] : [])], { cwd: plan.root, timeout: 60000 });
    if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim());
    if (batch) this.accepting.set(plan.root, batch);
    else this.accepting.delete(plan.root); // A later order replaces the one in control.json.
    await this.read(plan, cx);
  }

  // The state to draw, for the plan that is shown only.
  shown(plan) { const s = this.root === plan?.root ? this.state : null; return { s, live: this.live && Boolean(s) }; }

  // The open question of a live run about the manual check of a step, by the wait of the step (plan.js). Else null.
  asked(plan, { title, who, check }) {
    const { s, live } = this.shown(plan);
    return (live && Object.values(s.steps ?? {}).find((r) => r.title === title.trim() && r.question?.manual && r.question.wait === `${who}\n${check}`)?.question) || null;
  }

  // Answers it, as Decisions does. The runner then ends the wait itself: a wait that is taken off in the
  // plan looks like the edit of an agent, so that step would need an Accept.
  async answer({ id }, reply) {
    const inbox = async (...args) => {
      const r = await exec("node", ["--disable-warning=ExperimentalWarning", `${appHome()}/bin/decision-inbox.mjs`, ...args], { timeout: 8000 });
      if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim());
      return JSON.parse(r.stdout);
    };
    const { state, revision } = await inbox("read", id);
    if (state !== "pending") throw new Error(`The question was ${state} before, so this answer does not count. See Decisions.`);
    await inbox("reply", id, String(revision), reply);
  }

  // The icons for the header: run, or pause (resume) and stop, and the decisions. `ui`: the chip,
  // the ring and the buttons of the panel (`tool`: an icon). `open`: the plan has open steps. `free`:
  // no action of the panel runs. `act(label, cx, work)` runs work(cx) under the ring and reports its failure.
  controls(t, { plan, open, free, ui, act }) {
    const { s, live } = this.shown(plan), out = [];
    if (!plan || plan.on || (!open && !live)) return out;
    const press = (id, icon, c, tip, command, busy) => out.push(ui.tool(id, icon, c, tip, (cx) => act(busy, cx, (cx) => this.order(plan, command, cx))));
    if (free && !live) press("notes-runner-start", PLAY, t.ansi2, s?.batch ? "Continue the saved parallel group and its sessions" : "Run plan: accept the open steps. Parallel groups use separate worktrees and integrate locally after checks.", "start", "Starting the runner");
    if (free && live) {
      if (s.paused) press("notes-runner-resume", PLAY, t.ansi2, "Resume: go on, with new limits", "resume", "Resuming");
      else press("notes-runner-pause", PAUSE, t.ansi3, "Pause: start no new sessions. Current sessions keep working.", "pause", "Pausing");
      press("notes-runner-stop", STOP, t.blocked, "Stop: terminate the runner. Current sessions keep working.", "stop", "Stopping the runner");
    }
    if (s?.log?.length) out.push(ui.tool("notes-runner-log", LOG, t.accent, this.open ? "Hide the decisions" : `Decisions: what the runner decided, and why${live ? "" : `\nLast run: ${s.line}`}`, (cx) => { this.open = !this.open; cx.notify(); }, this.open));
    return out;
  }

  // The bar below the header: what a live run does, a run that died, or the decisions. Else null:
  // no row for nothing.
  bar(t, { plan, open, free, ui, act }) {
    const { s, live } = this.shown(plan), died = Boolean(s) && !live && LIVE.includes(s.status);
    if (!plan || plan.on || !s || (!open && !live) || !(live || died || this.open || s.batch)) return null;
    // An element takes no child after it got a parent, so the parts are collected first.
    const parts = live ? this.running(s, t, free, ui, (id, label, tip, command, busy, first) => ui.button(id, label, t.accent, tip, (cx) => { first?.(); act(busy, cx, (cx) => this.order(plan, command, cx)); }))
      : [div().text_color(died ? t.blocked : t.dim).child(died ? "The last run ended without a word" : `Last run: ${s.line}`)];
    if (this.open && s.log.length) parts.push(this.history(s, t));
    return v_flex().flex_none().gap(4).px(14).py(6).text_size(11).border_b(1).border_color(t.border).children(parts);
  }

  // The parts of a live run: its state, its session, the steps to accept, and what it does now.
  // The buttons look as the others of the panel. None is red: red is for a click that deletes or terminates
  // (tests/red-controls.test.mjs). The chip says the state, and who waits: the run, or its session.
  running(s, t, free, ui, click) {
    const calm = s.status === "running" || s.status === "waiting", word = s.in_session && !s.own ? "Its session waits for you" : calm && s.paused && s.active ? "Paused after this step" : WORDS[s.status];
    const row = [ui.chip(word, s.fault ? t.blocked : t[TONES[s.status]])];
    // A call for the person does not hide that the pause was taken.
    if (s.paused && s.status === "person") row.push(ui.chip(s.active ? "Paused after this step" : WORDS.paused, t[TONES.paused]));
    if (s.status === "running") row.push(ui.ring(t));
    // `in_session`: what the run waits for is on the screen of the session, so the button to its tab says that.
    const who = s.active && `Step ${s.active.label}: ${s.active.agent} ${s.active.model} ${s.active.effort}`, tab = () => run("pane.focus", { terminal: s.active.terminal });
    // `long`: the look of the person is what the run waits for, so this click tells the run about it.
    if (s.active?.terminal) row.push(s.long && free ? click("notes-runner-session", "Look at its tab", `Go to its tab, and tell the run that you looked. ${who}. ${s.active.why}`, "looked", "Telling the runner", tab) : s.in_session ? ui.button("notes-runner-session", "Answer in its tab", t.accent, `Go to the session and answer there. ${who}. ${s.active.why}`, tab)
      : ui.button("notes-runner-session", who, t.accent, `Go to its tab. ${s.active.why}`, tab));
    for (const job of s.batch?.jobs ?? []) {
      const a = job.active;
      if (!a?.terminal) continue;
      const focus = () => run("pane.focus", { terminal: a.terminal }), id = `notes-runner-job-${a.terminal}`;
      const tip = `${job.title}\n${job.branch} · ${job.cwd}\n${a.agent} ${a.model} ${a.effort}\n${job.line}`;
      row.push(job.long && free ? click(id, `Look at step ${job.label}`, tip, `looked:${a.terminal}`, "Telling the runner", focus)
        : ui.button(id, job.in_session ? `Answer step ${job.label}` : `Step ${job.label} · ${a.agent}`, job.in_session ? t.accent : t.ansi6, tip, focus));
    }
    // Its open questions wait in the decision inbox: the dialog of the sidebar's Decisions takes the answer.
    // The runner drops an answered question only when it comes to that step again: the inbox knows sooner.
    const waiting = shared("decisions.waiting"), asked = Object.values(s.steps ?? {}).filter((r) => r.question && (!waiting || waiting.includes(r.question.id)));
    if (asked.length) row.push(ui.button("notes-runner-answer", asked.length === 1 ? "Answer" : `Answer ${asked.length} questions`, t.accent, `Read and answer:\n${asked.map((r) => r.title).join("\n")}`,
      () => openOverlay({ mod: "my-agents", kind: "dialog", width: 920, height: 0.8, props: { decisions: true, request: asked[0].question.id } })));
    if (free && s.held.length && !this.accepting.has(s.root)) row.push(click("notes-runner-accept", `Accept ${s.held.length} new ${s.held.length === 1 ? "step" : "steps"}`, `New or changed since the run started:\n${s.held.join("\n")}`, "accept", "Accepting the steps"));
    return [h_flex().flex_wrap().gap(6).items_center().children(row), div().id("notes-runner-line").text_color(s.fault ? t.blocked : calm ? t.muted : t.foreground).child(s.line)];
  }

  // The last decisions with their reasons, newest first.
  history(s, t) {
    return v_flex().id("notes-runner-history").gap(3).max_h(220).overflow_y_scroll().children(s.log.slice(-SHOWN).reverse().map((e) => {
      const at = new Date(e.at), two = (n) => String(n).padStart(2, "0");
      return div().text_color(t.dim).child(`${two(at.getHours())}:${two(at.getMinutes())} ${e.step ? `step ${e.step} ` : ""}${e.action}: ${e.why}${e.judge ? ` (Dredd, ${e.judge})` : ""}`);
    }));
  }
}
