// The plan runner in the Notes panel: its bar below the header, and the clicks that steer it. The
// runner itself is bin/plan-run.mjs, in a terminal of its own: this file reads its state and
// sends it orders. How it works: docs/plan-runner.md.
import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { exec, home, appHome, readTextFile, run, spaces, window } from "herdr";

const LIVE = ["running", "waiting", "person", "paused"], STALE = 90000, SHOWN = 10;
const PLAY = "mods/tab-notes/play.svg", PAUSE = "mods/tab-notes/pause.svg", STOP = "mods/workspace-chrome/square.svg", LOG = "mods/workspace-chrome/file-text.svg";
const WORDS = { running: "Running", waiting: "Waiting", person: "Needs you", paused: "Paused" };
// The name of a checkout in the state folder: as slugOf() of lib/plan-runner/store.mjs, which a mod
// cannot import. bin/plan-run.test.mjs compares the two.
export const slugOf = (root) => root.replace(/[^A-Za-z0-9]+/g, "-");
export const stateFile = (root) => `${home()}/.local/state/herdr-plan-runner/${slugOf(root)}/state.json`;

export class PlanRunner {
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
    if (!same || live !== this.live) { this.live = live; cx.notify(); }
  }

  // The poll of the panel: nothing is read while the window is hidden.
  poll(plan, cx) { if (window()?.visible !== false) cx.spawn((cx) => this.read(plan, cx)); }

  // Sends an order, or starts the runner. The tabs of the sessions go to the space that is shown.
  async order(plan, command, cx) {
    const space = spaces().find((s) => s.active)?.id, starts = command === "start" || command === "dry-run";
    const r = await exec("node", [`${appHome()}/bin/plan-run.mjs`, command, ...(starts && space ? ["--space", space] : [])], { cwd: plan.root, timeout: 60000 });
    if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim());
    await this.read(plan, cx);
  }

  // The bar. `ui`: the chip, the ring and the buttons of the panel
  // (`tool`: an icon). Words stay where an icon alone does not say what the click does. `free`: no action of the panel
  // runs. `act(label, cx, work)` runs one under the ring and reports its failure.
  bar(t, { plan, open, free, ui, act }) {
    const s = this.root === plan?.root ? this.state : null, live = this.live && Boolean(s);
    if (!plan || plan.on || (!open && !live)) return null;
    const click = (id, label, c, tip, command, busy) => ui.button(id, label, c, tip, (cx) => act(busy, cx, () => this.order(plan, command, cx)));
    const press = (id, icon, c, tip, command, busy) => ui.tool(id, icon, c, tip, (cx) => act(busy, cx, () => this.order(plan, command, cx)));
    // An element takes no child after it got a parent, so the parts are collected first.
    const row = [], below = [];
    if (live) this.running(row, below, s, t, free, ui, click, press);
    else {
      if (free) row.push(press("notes-runner-start", PLAY, t.accent, "Run plan: work through the open steps: one agent session for each step, in tabs of this space. The start accepts the plan as it is now.", "start", "Starting the runner"),
        click("notes-runner-dry", "Dry run", t.muted, "Open a tab that says what a run would do with each open step. It starts no step. It uses judge calls.", "dry-run", "Starting the dry run"));
      if (s) row.push(div().id("notes-runner-last").flex_1().min_w(0).truncate().text_color(t.dim).tooltip(s.line).child(LIVE.includes(s.status) ? "The last run ended without a word" : `Last run: ${s.line}`));
    }
    if (s?.log?.length) this.history(row, below, s, t, ui);
    return v_flex().flex_none().gap(4).px(14).py(6).text_size(11).border_b(1).border_color(t.border)
      .child(h_flex().flex_wrap().gap(6).items_center().children(row)).children(below);
  }

  // The parts of a live run: its state, its session, the orders, and what it does now.
  running(row, below, s, t, free, ui, click, press) {
    const calm = s.status === "running" || s.status === "waiting";
    row.push(ui.chip(s.paused && s.active ? "Paused after this step" : WORDS[s.status], calm ? t.working : t.blocked));
    if (s.status === "running") row.push(ui.ring(t));
    if (s.active?.terminal) row.push(ui.button("notes-runner-session", `Step ${s.active.label}: ${s.active.agent} ${s.active.model} ${s.active.effort}`, t.accent, `Go to its tab. ${s.active.why}`, () => run("pane.focus", { terminal: s.active.terminal })));
    if (free) {
      if (s.held.length) row.push(click("notes-runner-accept", `Accept ${s.held.length} new ${s.held.length === 1 ? "step" : "steps"}`, t.blocked, `New or changed since the run started:\n${s.held.join("\n")}`, "accept", "Accepting the steps"));
      row.push(s.paused ? press("notes-runner-resume", PLAY, t.accent, "Resume: go on, with new limits", "resume", "Resuming") : press("notes-runner-pause", PAUSE, t.muted, "Pause: start no new session. The session of this step works on.", "pause", "Pausing"),
        press("notes-runner-stop", STOP, t.muted, "Stop: end the runner. The session of this step works on.", "stop", "Stopping the runner"));
    }
    below.push(div().id("notes-runner-line").text_color(calm ? t.muted : t.blocked).child(s.line));
  }

  // The last decisions with their reasons, newest first.
  history(row, below, s, t, ui) {
    row.push(ui.tool("notes-runner-log", LOG, this.open ? t.accent : t.muted, this.open ? "Hide the decisions" : "Decisions: what the runner decided, and why", (cx) => { this.open = !this.open; cx.notify(); }));
    if (this.open) below.push(v_flex().id("notes-runner-history").gap(3).max_h(220).overflow_y_scroll().children(s.log.slice(-SHOWN).reverse().map((e) => {
      const at = new Date(e.at), two = (n) => String(n).padStart(2, "0");
      return div().text_color(t.dim).child(`${two(at.getHours())}:${two(at.getMinutes())} ${e.step ? `step ${e.step} ` : ""}${e.action}: ${e.why}${e.judge ? ` (${e.judge})` : ""}`);
    })));
  }
}
