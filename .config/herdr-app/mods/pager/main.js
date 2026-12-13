import { View, div } from "gpui-kit";
import { agents, terminals, panes, exec, theme, appHome, readTextFile, layoutOptions, notify } from "herdr";
import { locate, state, current, lint, nudge } from "./plan.js";
const STORAGE = "episodes-v1";
const NUDGED = "plan-nudged-v2";
const RETRY_MS = 30000;
const MAX_ATTEMPTS = 3;
// An agent that answers each plan reminder with other commits is asked this often in a row,
// then its finishes page again. A change of the plan starts the count again.
const MAX_REMINDERS = 2;
// How long a finish waits for the agent to start on the reminder before it pages after all.
const REMINDER_WAIT_MS = 5 * 60000;
const reason = (e) => String(e?.message || e || "") || "No reason given";

export default class Pager extends View {
  init() {
    try { this.episodes = JSON.parse(localStorage.getItem(STORAGE) || "{}"); }
    catch { this.episodes = {}; }
    if (!this.episodes || typeof this.episodes !== "object" || Array.isArray(this.episodes)) this.episodes = {};
    // Checkout root -> { head, asked }: the HEAD its agent was last asked about, and how often in a row.
    try { this.nudged = JSON.parse(localStorage.getItem(NUDGED) || "{}"); }
    catch { this.nudged = {}; }
    if (!this.nudged || typeof this.nudged !== "object" || Array.isArray(this.nudged)) this.nudged = {};
    this.pending = new Set();
    this.started = false;
  }

  // The current step of the worktree plan where the agent finished, for its page (see
  // mods/tab-notes). When commits came after the plan last changed, or a line of the plan breaks
  // the format (docs/worktree-plan.md), the agent is asked to put the plan right first and this
  // returns true: no page now, its next finish pages with the fresh step.
  // One request per HEAD and checkout, so an agent that answers "still correct" is not asked again.
  async step(terminal) {
    const cwd = panes().find(p => p.terminal === terminal.address)?.cwd ?? terminal.cwd;
    const plan = await locate(cwd, terminal.address.includes("/") ? terminal.address.split("/")[0] : null);
    const text = plan && await readTextFile(plan.file, { on: plan.on }).catch(() => null);
    if (!text) return null;
    const now = await state(plan), before = this.nudged[plan.root], problems = lint(text);
    // No HEAD outside git: such a plan is asked about once, until it is sound again.
    // Edits that no commit holds count only in git: elsewhere there is nothing to commit to.
    const stale = Boolean(now?.stale), unsaved = Boolean(now?.dirty) && plan.git !== false;
    const due = stale || unsaved || problems.length > 0, head = now?.head ?? "";
    if (now && !due && before) {
      // The plan is current and sound: the count of reminders starts again. A commit of a plan
      // that still breaks the format does not start it, or such an agent would be asked without end.
      delete this.nudged[plan.root];
      localStorage.setItem(NUDGED, JSON.stringify(this.nudged));
    } else if (due && before?.head !== head && (before?.asked ?? 0) < MAX_REMINDERS && layoutOptions().plan_reminders !== false) {
      // Recorded before the send: two agents that finish together in one checkout get one reminder.
      this.nudged[plan.root] = { head, asked: (before?.asked ?? 0) + 1 };
      localStorage.setItem(NUDGED, JSON.stringify(this.nudged));
      // hc waits up to 60 seconds for a draft that the person is typing there.
      const failed = await exec("hc", ["send", terminal.address, nudge(plan, problems, stale, unsaved)], { timeout: 70000 })
        .then(r => (r.code === 0 ? null : (r.stderr || r.stdout).trim() || `hc send ended with code ${r.code}`), reason);
      if (!failed) return true;
      notify({ title: "Plan reminder not sent", body: `${terminal.address}: ${failed}`, level: "warning", action: { name: "pane.focus", args: { terminal: terminal.address } } });
    }
    return current(text)?.slice(0, 200) ?? null;
  }

  save() {
    localStorage.setItem(STORAGE, JSON.stringify(this.episodes));
  }

  observe(cx) {
    const now = Date.now();
    const listed = new Map(agents().map(a => [a.address, a]));
    const all = terminals().filter(t => t.state === "live");
    const included = new Set(all.filter(t => listed.has(t.address) || t.labels?.["herdr.space"]).map(t => t.address));
    // Include children of Herdr terminals, but not unrelated core terminals.
    let previous;
    do {
      previous = included.size;
      for (const t of all) if (included.has(t.parent)) included.add(t.address);
    } while (previous !== included.size);

    let dirty = false;
    this.current = new Set();
    for (const terminal of all) {
      if (!included.has(terminal.address)) continue;
      const agent = listed.get(terminal.address);
      const status = agent?.status ?? terminal.status;
      const blocked = status === "blocked" || status === "error";
      const done = !terminal.parent && status === "done";
      const key = `${terminal.address}:${terminal.created_ms ?? ""}`;
      this.current.add(key);
      let episode = this.episodes[key];
      const turn = terminal.turn ?? 0;
      if (!episode || episode.blocked !== blocked || Boolean(episode.done) !== done || episode.turn !== turn) {
        episode = { blocked, done, turn, updated: now };
        this.episodes[key] = episode;
        dirty = true;
      }
      const name = agent?.program?.name || terminal.program?.name || agent?.app || terminal.address;
      const place = agent?.space_name || terminal.labels?.where || terminal.address;
      const message = `${name} ${blocked ? "needs you" : "finished"} in ${place} (${terminal.address}). Open Herdr to respond.`;
      if (blocked || done) {
        // Preserve successful alerts from the former two-channel implementation.
        episode.delivery ??= { attempts: 0, sent: Boolean(episode.sent || episode.desktop?.sent), next: 0 };
        this.deliver(key, episode.delivery, message, cx, blocked, blocked ? null : terminal);
      }
    }
    // Keep absent terminals briefly: an empty snapshot on reconnect must not resend alerts.
    for (const [key, episode] of Object.entries(this.episodes)) {
      if (!this.current.has(key) && now - episode.updated > 7 * 86400000) {
        delete this.episodes[key];
        dirty = true;
      }
    }
    if (dirty) this.save();
  }

  deliver(key, episode, message, cx, blocked, finished) {
    if (episode.sent || episode.attempts >= MAX_ATTEMPTS || Date.now() < episode.next || this.pending.has(key)) return;
    this.pending.add(key);
    episode.attempts += 1;
    episode.next = Date.now() + RETRY_MS;
    this.save();
    cx.spawn(async cx => {
      let ok = false;
      try {
        // A plan that cannot be read never holds back the page.
        const step = finished ? await this.step(finished).catch(e => {
          notify({ title: "Plan step not read for a page", body: `${finished.address}: ${reason(e)}`, level: "warning" });
          return null;
        }) : null;
        if (step === true) {
          // The agent was asked to update its plan, and its next finish pages with the fresh step.
          // This finish is not paged yet and not lost: if the agent starts no new turn (a usage
          // limit, a hang), it pages after the wait.
          episode.attempts -= 1;
          episode.next = Date.now() + REMINDER_WAIT_MS;
          this.pending.delete(key);
          this.save();
          cx.notify();
          return;
        }
        const title = blocked ? "Herdr: agent needs you" : "Herdr: agent finished";
        const result = await exec("python3", ["-B", `${appHome()}/mods/pager/sender.py`, title, step ? `${message}\nCurrent step: ${step}` : message]);
        ok = result.code === 0;
        try { episode.lastDelivery = JSON.parse(result.stdout); } catch { /* No diagnostic on a failed launch. */ }
      } catch { /* Show a failure without logging credentials or process output. */ }
      this.pending.delete(key);
      episode.sent = ok;
      this.save();
      cx.notify();
    });
  }

  render(cx) {
    if (!this.started) {
      this.started = true;
      // This timer only retries failed deliveries; live data triggers observation.
      cx.timer.every(RETRY_MS, cx => {
        this.observe(cx);
        cx.notify();
      });
    }
    this.observe(cx);
    const failures = Object.entries(this.episodes).flatMap(([key, e]) => {
      if (!this.current.has(key)) return [];
      return [[key, e.blocked || e.done ? e.delivery : null]]
        .filter(([id, state]) => state && !state.sent && state.attempts > 0 && !this.pending.has(id));
    });
    const label = this.pending.size ? "Alerts · sending…" : failures.length ? "Alerts · delivery failed · click to retry" : null;
    const t = theme();
    if (!label) return div().id("pager").size_full().bg(t.chrome);
    return div().id("pager").size_full().px(12).flex().items_center().text_size(11)
      .bg(t.chrome).text_color(failures.length ? t.blocked : t.muted)
      .tooltip("Needs you or finished: desktop when present; phone after 5 minutes idle, with screensaver active, or lid below 70°. Active while this layout is open.")
      .on_click((_event, cx) => {
        for (const [, e] of failures) { e.attempts = 0; e.next = 0; }
        this.save();
        this.observe(cx);
        cx.notify();
      }).child(label);
  }
}
