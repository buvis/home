// Automations: scheduled agent prompts (herdr-automations), as a side panel.
//
// Everything goes through the herdr-automations CLI (`… --json`): this mod
// never reads or writes automations.yaml or history.jsonl itself. The files
// are watched only to know when to ask again.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, TextareaState, Textarea, TextView } from "gpui-base";
import { exec, hc, home, theme, agents, terminals, machines, spaces, panes, run, notify, pickFolder, watchFolder, knownAgents, window, readTextFile, writeTextFile, shared, setShared } from "herdr";
import { archiveFile, readReviews, recordReview, reviewLedger, savesReport } from "./briefing-reviews.mjs";
import { OTHER, SESSION_STATES, assignGroup, automationSpaces, failed, finished, groupJobs, groupOf, groupsFile, newestReports, readGroups, readHeader, reviewable, sessionRun, sessionState, sortInbox } from "./inbox.mjs";
import { button, chip, panelFrame, ring, tint } from "./buvis-lib.js";
import { createPanelIcons } from "./panel-icons.js";

const { tool, play } = createPanelIcons(tint);

const PRESETS = [
  ["Hourly", "0 * * * *"],
  ["Every morning", "0 9 * * *"],
  ["Weekdays 9:00", "0 9 * * 1-5"],
  ["Mondays 9:00", "0 9 * * 1"],
  ["Fridays 17:00", "0 17 * * 5"],
];
// The agents hc can hand a prompt to and watch to the end (config.KindTakesPromptArg).
// The form offers the ones installed here.
const AGENTS = ["claude", "codex", "pi", "copilot"];
const WORKSPACES = [["worktree", "New worktree"], ["root", "Repo root"], ["existing", "Existing space"]];
const MACHINE_SCOPES = [["local", "This machine"], ["all", "All machines"]];
// Three views that never mix: the results that wait for you, the agents still open, the schedules.
const FILTERS = [["inbox", "Inbox"], ["sessions", "Sessions"], ["schedules", "Schedules"]];
const OLD_FILTERS = { all: "inbox", plans: "schedules" }; // saved by an earlier version
const focusAction = (terminal) => terminal ? { action: { name: "pane.focus", args: { terminal } } } : {};
// The herdr API names no platform; a Windows home starts with a drive letter.
const windows = () => /^[A-Za-z]:[\\/]/.test(home());
const WINDOWS_MAX_COMMAND_LINE = 32767; // characters, the terminating NUL included
// Upper bound of the Windows command line exec builds from argv: each argument
// quoted, each " or \ possibly escaped by a backslash, a space between.
const commandLineLength = (argv) => argv.reduce((n, a) => n + a.length + (a.match(/["\\]/g)?.length ?? 0) + 3, 0);

const human = (cron) => PRESETS.find(([, c]) => c === cron)?.[0] ?? cron;
const tilde = (p) => (p && p.startsWith(home()) ? "~" + p.slice(home().length) : p ?? "");
function ago(iso) {
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (s < 60) return "now";
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}
function until(iso) {
  const s = (Date.parse(iso) - Date.now()) / 1000;
  if (s < 3600) return `in ${Math.max(1, Math.round(s / 60))}m`;
  const d = new Date(iso), hm = d.toTimeString().slice(0, 5);
  if (s < 86400 && d.getDate() === new Date().getDate()) return `today ${hm}`;
  // Spelled out: the mod runtime ignores toLocaleDateString's options.
  return `${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d.getDay()]} ${hm}`;
}
function duration(sec) {
  if (sec < 60) return `${sec}s`;
  if (sec < 3600) return `${Math.round(sec / 60)}m`;
  return `${Math.floor(sec / 3600)}h${String(Math.round((sec % 3600) / 60)).padStart(2, "0")}`;
}

export default class Automations extends View {
  init(_props, cx) {
    this.list = null; // `ls --json`
    this.runs = []; // `history --json`
    this.reviews = {};
    this.reports = new Set(); // the jobs that save a report (savesReport)
    this.headers = {}; // run ID -> { quiet, summary } of its saved report
    this.groups = { order: [], jobs: {} }; // the groups file
    this.folded = new Set(JSON.parse(localStorage.getItem("groups.folded") ?? "[]"));
    this.unread = false; // the unread runs stay folded until asked for
    const saved = OLD_FILTERS[localStorage.getItem("list.filter")] ?? localStorage.getItem("list.filter");
    this.filter = FILTERS.some(([id]) => id === saved) ? saved : "inbox";
    this.closing = null; // "Close read" was clicked once for these runs: the next click closes them
    this.told = new Set(); // problems already said (tell)
    this.view = { kind: "list" };
    this.error = null;
    this.known = null; // failed or missed run IDs already observed
    this.handle = cx.focus_handle();
    cx.spawn(async (cx) => {
      this.bin = await this.locate();
      await this.refresh(cx);
      this.watch(cx);
    });
    cx.timer.every(30000, (cx) => {
      if (window()?.visible !== false) this.refresh(cx);
    });
  }

  // The CLI on PATH, else where this platform's installer puts it: install.ps1
  // on Windows, install.sh and the dev symlink elsewhere. %LOCALAPPDATA% is
  // assumed at its default: the herdr API exposes no environment.
  async locate() {
    try { if ((await exec("herdr-automations", ["version"])).code === 0) return "herdr-automations"; } catch {}
    return windows() ? `${home()}\\AppData\\Local\\Programs\\herdr-automations\\herdr-automations.exe`
      : `${home()}/.local/bin/herdr-automations`;
  }

  async cli(args) {
    const r = await exec(this.bin, args);
    if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim().replace(/^error: /, ""));
    return r.stdout;
  }

  async refresh(cx) {
    if (!this.bin) return;
    const terminal = panes().find((p) => p.focused)?.terminal;
    try {
      const list = JSON.parse(await this.cli(["ls", "--json"]));
      this.runs = JSON.parse(await this.cli(["history", "--json"]));
      this.list = list;
      this.reports = new Set(list.automations.filter((a) => savesReport(home(), a)).map((a) => a.name));
      this.reviews = readReviews(await readTextFile(reviewLedger(home())));
      // A groups file that cannot be read keeps the last groups, and does not stop the rest.
      try { this.groups = readGroups(await readTextFile(groupsFile(home()))); }
      catch (e) { this.tell("The automation groups could not be read", e); }
      await this.readHeaders();
      this.error = null;
      this.announce();
      // The sidebar's Automations line counts the runs under Needs you: say when they change.
      const waiting = this.inbox().needs.map((r) => r.run_id).join(" ");
      if (shared("automations.needs") !== waiting) setShared("automations.needs", waiting);
    } catch (e) {
      const body = String(e.message ?? e) || "The scheduler CLI could not be read.";
      if (body !== this.error) notify({ title: "Automations could not refresh", body, level: "error", ...focusAction(terminal) });
      this.error = body;
    }
    cx.notify();
  }

  // Config and state folders: a change there is a change to show.
  watch(cx) {
    const dirs = [this.list?.config?.replace(/\/[^/]+$/, ""), this.list?.state].filter(Boolean);
    for (const dir of dirs) cx.spawn(async (cx) => {
      for (;;) {
        try { await watchFolder(dir); } catch { return; }
        if (window()?.visible !== false) await this.refresh(cx);
      }
    });
  }

  // A failure finds you (ADR 0007): toast runs that failed or were missed
  // since this copy started. The first read only learns what is there.
  announce() {
    const failures = this.runs.filter(failed);
    if (this.known) for (const r of failures) {
      if (this.known.has(r.run_id)) continue;
      notify({
        title: `${r.automation} ${r.status === "failed" ? "failed" : "missed a run"}`,
        body: [r.machine, r.error].filter(Boolean).join(" · "), level: r.status === "failed" ? "error" : "warning",
        ...focusAction(this.live(r.terminal)?.address),
      });
    }
    this.known = new Set(failures.map((r) => r.run_id));
  }

  live(address) { return terminals().find((t) => t.address === address && t.state === "live"); }
  liveFor(name) {
    return this.runs.filter((r) => r.automation === name && r.status === "running" && r.terminal)
      .map((r) => this.live(r.terminal)).find(Boolean);
  }

  machineLabel(r) {
    if (r.machine) return r.machine;
    return this.list?.automations.find((a) => a.name === r.automation)?.machine_scope === "all" ? "This machine" : "";
  }

  act(cx, args, then) {
    const terminal = panes().find((p) => p.focused)?.terminal;
    cx.spawn(async (cx) => {
      try { await this.cli(args); then?.(); } catch (e) {
        notify({ title: "Automation action failed", body: String(e.message ?? e), level: "error", ...focusAction(terminal) });
      }
      await this.refresh(cx);
    });
  }

  open(run_, cx) {
    if (!run_.seen && finished(run_)) this.act(cx, ["seen", run_.run_id]);
    if (this.canReview(run_)) this.openReview(run_, cx);
    else if (run_.terminal && this.live(run_.terminal)) run("pane.focus", { terminal: run_.terminal });
    else { this.view = { kind: "detail", name: run_.automation }; cx.notify(); }
  }

  canReview(run_) { return reviewable(home(), this.reports, run_); }

  // First the runs that need the person, one per job at most. Then the other unread runs.
  inbox() {
    return sortInbox(this.runs, {
      reviewable: (r) => this.canReview(r), reviewed: (r) => Boolean(this.reviews[r.run_id]), quiet: (r) => Boolean(this.headers[r.run_id]?.quiet),
    });
  }

  // The sessions that are still open: the agents in the spaces that the scheduler made, the
  // same agents that the sidebar counts as automations. Each has its run when the history
  // names its terminal. `closable`: it does not work or ask, and its run does not wait under
  // Needs you.
  openSessions(needs) {
    const { spaces, shared } = automationSpaces(this.list?.automations ?? [], this.runs);
    const jobs = new Map(spaces.filter(([space]) => !shared.includes(space)));
    for (const { address, labels } of terminals()) {
      const space = labels?.["herdr.space"], name = labels?.automation;
      if (space && name && !shared.includes(space)) jobs.set(address.slice(0, address.lastIndexOf("/") + 1) + space, name);
    }
    const waits = new Set(needs.map((r) => r.run_id));
    return agents().filter((a) => jobs.has(a.space)).map((a) => {
      const r = sessionRun(this.runs, a), state = sessionState(a.status, r, this.runs), inbox = Boolean(r && waits.has(r.run_id));
      const busy = a.status === "working" || a.status === "blocked";
      return { a, r, state, inbox, name: r?.automation ?? jobs.get(a.space),
        pane: { pane: a.pane, tab: a.tab }, closable: !busy && !inbox };
    });
  }

  // Ends sessions: the pane of each run, or its tab when the pane is alone there. A space goes
  // with its last tab, and Herdr asks first unless `sure`.
  closeSessions(list, sure) {
    const gone = new Set();
    for (const { pane } of list) {
      const alone = !panes().some((p) => p.tab === pane.tab && p.pane !== pane.pane && !gone.has(p.pane));
      if (alone) run("tab.close", sure ? { id: pane.tab, confirmed: true } : { id: pane.tab });
      else run("pane.close", { pane: pane.pane });
      gone.add(pane.pane);
    }
  }

  // The first lines of the newest report of each job that waits for a review: the inbox shows
  // its summary, and a report that says "nothing to do" asks for no review. The copy of a
  // finished run does not change, so each is read once.
  async readHeaders() {
    for (const r of newestReports(this.runs, (run) => this.canReview(run))) {
      if (this.reviews[r.run_id] || this.headers[r.run_id]) continue;
      try { this.headers[r.run_id] = readHeader(await readTextFile(archiveFile(home(), r))); }
      catch (e) { this.tell(`The report of ${r.automation} could not be read`, e); } // asked again at the next refresh
    }
  }

  // A problem that does not stop the list: said once, not at every refresh.
  tell(title, e) {
    const body = String(e?.message ?? e), key = `${title}\n${body}`;
    if (this.told.has(key)) return;
    this.told.add(key);
    notify({ title, body, level: "error" });
  }

  // The group is the panel's own: the scheduler's file has no place for it. No change, no write.
  async saveGroup(name, group, original) {
    const path = groupsFile(home());
    for (let tries = 0; ; tries++) {
      const before = await readTextFile(path), was = readGroups(before);
      const next = assignGroup(was, name, group, original);
      try {
        if (JSON.stringify(next) !== JSON.stringify(was)) await writeTextFile(path, JSON.stringify(next, null, 2) + "\n", before);
      } catch (e) {
        if (tries) throw e;
        continue; // another writer got there first: read again, once
      }
      this.groups = next;
      return;
    }
  }

  // The folded runs become read. A failure that still waits above them stays unread.
  markRead(needs, rest, cx) {
    if (!needs.some((r) => failed(r))) return this.act(cx, ["seen", "--all"]);
    const terminal = panes().find((p) => p.focused)?.terminal;
    cx.spawn(async (cx) => {
      try { for (const r of rest) await this.cli(["seen", r.run_id]); } catch (e) {
        notify({ title: "Automation action failed", body: String(e.message ?? e), level: "error", ...focusAction(terminal) });
      }
      await this.refresh(cx);
    });
  }

  toggleGroup(name, cx) {
    if (!this.folded.delete(name)) this.folded.add(name);
    localStorage.setItem("groups.folded", JSON.stringify([...this.folded]));
    cx.notify();
  }

  openReview(run_, cx) {
    const feedback = TextareaState.new({ placeholder: "Optional feedback for the next briefing", value: this.reviews[run_.run_id]?.feedback ?? "" });
    feedback.set_auto_grow(3, 8);
    const view = { kind: "review", run: run_, feedback, loading: true };
    this.view = view;
    cx.notify();
    cx.spawn(async (cx) => {
      try { view.report = await readTextFile(archiveFile(home(), run_)); }
      catch (error) {
        view.failed = true;
        notify({ title: "Briefing could not be opened", body: String(error.message ?? error), level: "error" });
      }
      view.loading = false;
      cx.notify();
    });
  }

  saveReview(view, cx) {
    if (view.saving) return;
    view.saving = true;
    const feedback = view.feedback.value();
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const path = reviewLedger(home());
        const before = await readTextFile(path);
        const reviews = recordReview(readReviews(before), view.run, feedback, new Date().toISOString());
        await writeTextFile(path, JSON.stringify(reviews, null, 2) + "\n", before);
        this.reviews = reviews;
        if (this.view === view) this.view = { kind: "detail", name: view.run.automation };
      } catch (error) {
        notify({ title: "Briefing review could not be saved", body: String(error.message ?? error), level: "error" });
      } finally {
        view.saving = false;
        cx.notify();
      }
    });
  }

  // ---- form ----

  edit(original, cx) {
    const a = this.list?.automations.find((x) => x.name === original) ?? {
      name: "", cron: "0 9 * * 1-5", repo: "", workspace: "worktree", agent: "claude", prompt: "", timeout_minutes: 60,
    };
    const field = (value, placeholder) => {
      const s = InputState.new({ placeholder, value: value ?? "" });
      s.on("change", (_e, cx) => this.preview(cx));
      return s;
    };
    this.form = {
      original, workspace: a.workspace ?? "worktree", workspace_id: a.workspace_id ?? "",
      machineScope: a.machine_scope ?? "local",
      remoteRepos: Object.fromEntries([...new Set([
        ...(this.list?.machine_scope_supported ? machines().map((m) => m.name).filter(Boolean) : []),
        ...Object.keys(a.remote_repos ?? {}),
      ])].sort().map((name) => [name, field(Object.hasOwn(a.remote_repos ?? {}, name) ? a.remote_repos[name] : "", "Remote working directory")])),
      close: a.close_workspace === "on-success" && a.workspace !== "existing",
      agent: a.template ? "" : a.agent ?? "claude", template: a.template ?? "",
      name: field(a.name, "issue-triage"), cron: field(a.cron, "0 9 * * 1-5"), repo: field(tilde(a.repo), "~/Projects/myapp"),
      model: field(a.model, "agent default"), timeout: field(String(a.timeout_minutes ?? 60), "60"),
      mcp: field(tilde(a.mcp_config), "optional: path to an MCP servers JSON"),
      prompt: TextareaState.new({ placeholder: "What should the agent do each time?", value: a.prompt ?? "" }),
      group: InputState.new({ placeholder: "For example Upstream", value: original && groupOf(this.groups, original) !== OTHER ? groupOf(this.groups, original) : "" }),
      result: null, seq: 0,
    };
    this.form.group.on("change", (_e, cx) => cx.notify());
    this.form.prompt.set_auto_grow(4, 12);
    this.form.prompt.on("change", (_e, cx) => this.preview(cx));
    this.view = { kind: "form" };
    cx.spawn(async (cx) => {
      try { this.templates = JSON.parse((await hc(["templates", "--json"])).stdout).templates ?? []; } catch { this.templates = []; }
      try { this.installed = (await knownAgents()).filter((a) => a.installed).map((a) => a.key); } catch { this.installed = null; }
      cx.notify();
    });
    this.preview(cx);
  }

  entry() {
    const f = this.form, num = parseInt(f.timeout.value(), 10);
    const expand = (p) => (p.startsWith("~/") ? home() + p.slice(1) : p);
    return {
      name: f.name.value().trim(), cron: f.cron.value().trim(), repo: expand(f.repo.value().trim()),
      ...(this.list?.machine_scope_supported ? {
        machine_scope: f.machineScope,
        remote_repos: Object.fromEntries(Object.entries(f.remoteRepos).map(([name, state]) => [name, state.value().trim()]).filter(([, path]) => path)),
      } : {}),
      workspace: f.workspace, workspace_id: f.workspace === "existing" ? f.workspace_id : "",
      close_workspace: f.close && f.workspace !== "existing" ? "on-success" : "never",
      agent: f.template ? "" : f.agent, template: f.template, model: f.template ? "" : f.model.value().trim(),
      prompt: f.prompt.value(), mcp_config: expand(f.mcp.value().trim()), timeout_minutes: Number.isFinite(num) ? num : 0,
    };
  }

  async put(dryRun) {
    const f = this.form, args = ["put", ...(f.original ? ["--original", f.original] : []), ...(dryRun ? ["--dry-run"] : []),
      "--entry", JSON.stringify(this.entry())]; // exec has no stdin
    // Windows refuses a longer command line before the CLI starts, with a bare
    // "filename too long": say why here. Never cut the prompt to fit.
    const size = commandLineLength([this.bin, ...args]);
    if (windows() && size >= WINDOWS_MAX_COMMAND_LINE)
      throw new Error(`Too long for Windows: ${size} characters on the command line, the limit is ${WINDOWS_MAX_COMMAND_LINE - 1}. Shorten the prompt.`);
    const r = await exec(this.bin, args);
    if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim());
    return JSON.parse(r.stdout);
  }

  preview(cx) {
    const f = this.form, seq = ++f.seq;
    f.targetChecks = null;
    cx.spawn(async (cx) => {
      let result;
      try { result = await this.put(true); } catch (e) { result = { problem: String(e.message ?? e) }; }
      if (this.form === f && seq === f.seq) { f.result = result; cx.notify(); }
    });
  }

  checkTargets(cx) {
    const f = this.form, seq = f.seq;
    if (f.checkingTargets) return;
    const { repo, workspace, machine_scope, remote_repos, agent, template } = this.entry();
    f.checkingTargets = true;
    cx.notify();
    cx.spawn(async (cx) => {
      let checks;
      try {
        checks = JSON.parse(await this.cli(["check-targets", "--entry", JSON.stringify({ repo, workspace, machine_scope, remote_repos, agent, template })]));
      } catch (error) {
        checks = [{ problem: String(error.message ?? error) }];
      }
      f.checkingTargets = false;
      if (this.form === f && f.seq === seq) f.targetChecks = checks;
      cx.notify();
    });
  }

  save(cx) {
    const f = this.form, name = this.entry().name, group = f.group.value();
    cx.spawn(async (cx) => {
      let res;
      try { res = await this.put(false); } catch (e) { res = { problem: String(e.message ?? e) }; }
      if (res.problem) f.result = res;
      else {
        // The scheduler has the job now. A group that could not be saved does not undo that.
        try { await this.saveGroup(name, group, f.original); }
        catch (e) { notify({ title: `${name} is saved, but not its group`, body: String(e.message ?? e), level: "error" }); }
        if (this.form === f) { this.view = { kind: "detail", name }; this.form = null; }
      }
      await this.refresh(cx);
    });
  }

  // ---- render ----

  render(cx) {
    if (shared("automations.open-inbox")) {
      setShared("automations.open-inbox", null);
      this.view = { kind: "list" };
      this.filter = "inbox";
      this.closing = null;
    }
    const needs = this.list ? this.inbox().needs : [];
    const t = theme();
    const body = this.view.kind === "form" && this.form ? this.renderForm(t, cx)
      : this.view.kind === "review" ? this.renderReview(t)
      : this.view.kind === "detail" ? this.renderDetail(t, cx) : this.renderList(t, cx);
    return panelFrame(t, "automations").track_focus(this.handle)
      .child(this.header(t, cx))
      .when(this.view.kind === "list", (el) => el.child(
        this.pills("filter", this.filterLabels(needs), this.filter, t, (filter, cx) => {
          if (filter === this.filter) return;
          this.filter = filter;
          this.closing = null;
          localStorage.setItem("list.filter", filter);
          cx.notify();
        }).flex_none().px(14).py(8).border_b(1).border_color(t.border)))
      .child(div().id(`automations-body-${this.view.kind === "list" ? this.filter : this.view.kind}`)
        .flex_1().min_h(0).overflow_y_scrollbar().child(body));
  }

  // Each view says how many it holds: the runs that need you or are unread, the open sessions, the schedules.
  filterLabels(needs) {
    if (!this.list) return FILTERS;
    const n = { inbox: needs.length + this.inbox().rest.length, sessions: this.openSessions(needs).length, schedules: this.list.automations.length };
    return FILTERS.map(([id, label]) => [id, n[id] ? `${label} ${n[id]}` : label]);
  }

  pills(id, options, value, t, pick) {
    return h_flex().flex_wrap().gap(5).children(options.map(([v, label]) =>
      chip(t, `${id}-${v}`, label, { selected: v === value, onClick: (_e, cx) => pick(v, cx) })));
  }

  switch_(id, on, t, toggle) {
    return h_flex().id(id).w(30).h(17).flex_none().rounded(9).p(2).cursor_pointer().bg(on ? t.accent : t.input)
      .when(on, (el) => el.justify_end()).on_click((_e, cx) => toggle(cx))
      .child(div().size(13).rounded(7).bg(t.background));
  }

  header(t, cx) {
    const paused = Boolean(this.list?.paused);
    const back = this.view.kind !== "list";
    return h_flex().h(42).flex_none().px(14).gap(8).items_center().border_b(1).border_color(t.border)
      .when(back, (el) => el.child(tool("back", "mods/workspace-chrome/chevron-left.svg", t.muted, "Back", (cx) => {
        this.view = this.view.kind === "review" ? { kind: "detail", name: this.view.run.automation } : { kind: "list" };
        this.form = null;
        cx.notify();
      })))
      .child(div().font_semibold().child("Automations"))
      .child(div().flex_1())
      .when(Boolean(this.list), (el) => el
        .child(div().text_size(11).text_color(paused || !this.list.scheduler ? t.blocked : t.dim)
          .child(!this.list.scheduler ? "Scheduler stopped" : paused ? "All paused" : "Active"))
        .child(this.switch_("pause-all", !paused, t, (cx) => this.act(cx, [paused ? "resume" : "pause", "--all"]))))
      .when(!back, (el) => el.child(tool("new", "mods/workspace-chrome/plus.svg", t.accent, "New automation", (cx) => this.edit(null, cx))));
  }

  dot(a, t) {
    const live = this.liveFor(a.name);
    const color = live ? (live.status === "blocked" ? t.blocked : t.working)
      : a.disabled || this.list.paused ? t.dim : a.last?.status === "failed" || a.last?.status === "missed" ? t.ansi1 : t.ansi2;
    return div().size(8).rounded(4).flex_none().bg(color);
  }

  renderList(t, cx) {
    if (!this.list) return h_flex().p(14).gap(6).text_color(t.dim)
      .when(!this.error, (el) => el.child(ring(t))).child(this.error ? "Unavailable. See notifications." : "Loading…");
    const col = v_flex().pb(10), { needs, rest } = this.inbox();
    if (this.filter === "inbox") this.addInbox(col, t, needs, rest);
    else if (this.filter === "sessions") this.addSessions(col, t, needs);
    else this.addPlans(col, t);
    return col;
  }

  heading(t, label, count, arrow) {
    return h_flex().px(14).pt(12).pb(4).gap(6).items_center().text_size(11).font_semibold().text_color(t.muted)
      .when(Boolean(arrow), (el) => el.child(arrow)).child(label)
      .when(count > 0, (el) => el.child(div().px(5).rounded(4).bg(t.raised).text_color(t.foreground).child(String(count))));
  }

  addInbox(col, t, needs, rest) {
    col.child(this.heading(t, "NEEDS YOU", needs.length));
    if (!needs.length) col.child(div().px(14).py(4).text_size(12).text_color(t.dim).child("Nothing needs you."));
    for (const r of needs) col.child(this.inboxRow(r, t, true));
    if (rest.length) col.child(this.fold("unread", "UNREAD", rest.length, !this.unread, t, (cx) => { this.unread = !this.unread; cx.notify(); })
      .child(div().flex_1())
      .child(div().id("seen-all").font_normal().cursor_pointer().hover((s) => s.text_color(t.foreground))
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click((_e, cx) => this.markRead(needs, rest, cx)).child("Mark all read")));
    if (this.unread) for (const r of rest.slice(0, 30)) col.child(this.inboxRow(r, t, false));
  }

  // The open sessions under their state, the most urgent first: what each agent does now.
  addSessions(col, t, needs) {
    const open = this.openSessions(needs), idle = open.filter((s) => s.closable);
    if (!open.length) return col.child(div().px(14).py(12).text_size(12).text_color(t.dim).child("No open sessions."));
    // The first click arms these sessions and no others: when the list changes before the
    // second click, that click arms again and closes nothing.
    const these = idle.map((s) => s.a.address).join(" "), armed = idle.length > 0 && this.closing === these;
    col.child(h_flex().px(14).pt(10).text_size(11).gap(8).items_center()
      .child(div().flex_1().min_w(0).truncate().text_color(t.dim).child("All still open."))
      .child(div().id("close-idle").cursor_pointer().hover((s) => s.text_color(t.foreground))
        .text_color(armed ? t.blocked : t.muted).tooltip(`Terminates the ${idle.length === 1 ? "session that does" : `${idle.length} sessions that do`} not work, ask or wait in the Inbox`)
        .on_click((_e, cx) => {
          if (armed) this.closeSessions(idle, true);
          else cx.timer.after(5000, (cx) => { if (this.closing === these) { this.closing = null; cx.notify(); } });
          this.closing = armed ? null : these;
          cx.notify();
        })
        .when(idle.length > 0, (el) => el.child(armed ? `Terminate ${idle.length}? Click again` : `Close ${idle.length} that wait for nothing`))));
    for (const [state, label] of SESSION_STATES) {
      const list = open.filter((s) => s.state === state);
      if (!list.length) continue;
      col.child(this.heading(t, label, list.length).id(`sessions-${state}`));
      for (const s of list) col.child(this.sessionRow(s, t));
    }
  }

  addPlans(col, t) {
    if (!this.list.automations.length && !this.list.invalid.length)
      col.child(div().px(14).py(12).text_size(12).text_color(t.dim).child("No automations yet. + creates one."));
    for (const g of groupJobs(this.list.automations, this.groups)) {
      const folded = this.folded.has(g.name);
      col.child(this.fold(`group-${g.name}`, g.name.toUpperCase(), g.jobs.length, folded, t, (cx) => this.toggleGroup(g.name, cx))
        .child(div().flex_1()).child(this.groupState(g.jobs, t)));
      if (!folded) for (const a of g.jobs) col.child(this.row(a, t));
    }
    for (const d of this.list.invalid) col.child(v_flex().mx(8).my(2).px(8).py(6).rounded(7).bg(t.ansi1 + "18")
      .child(div().text_size(12).font_semibold().child(d.name || `line ${d.line}`))
      .child(div().text_size(11).text_color(t.muted).child(d.message)));
  }

  // A section label that folds: chevron, name, count. The caller adds what goes at its right.
  fold(id, label, n, folded, t, toggle) {
    const arrow = svg(`mods/workspace-chrome/chevron-${folded ? "right" : "down"}.svg`).size(10).flex_none().text_color(t.muted);
    return this.heading(t, label, n, arrow).id(id).cursor_pointer().on_click((_e, cx) => toggle(cx));
  }

  // What a group says at its right, folded or not: a run at work, its failures, else its next run.
  groupState(jobs, t) {
    const active = jobs.filter((a) => !a.disabled);
    const broken = active.filter((a) => failed(a.last ?? {})).length;
    const next = active.map((a) => a.next).filter(Boolean).sort((a, b) => Date.parse(a) - Date.parse(b))[0];
    return h_flex().flex_none().gap(6).items_center().font_normal()
      .when(jobs.some((a) => this.liveFor(a.name)), (el) => el.child(ring(t)))
      .when(broken > 0, (el) => el.child(div().text_color(t.ansi1).child(`${broken} failed`)))
      .when(!broken && Boolean(next) && !this.list.paused, (el) => el.child(until(next)));
  }

  // `lead`: a run that needs the person. It gets a second line when there is one to show:
  // the error of a failed run, or the summary line of a report.
  inboxRow(r, t, lead) {
    const header = this.headers[r.run_id], color = failed(r) ? t.ansi1 : r.status === "done" ? t.ansi2 : t.dim;
    // Only the newest report of a job asks for a review: an older one is a report to open.
    const label = !this.canReview(r) ? r.status : this.reviews[r.run_id] ? "Reviewed" : header?.quiet ? "Nothing to do" : lead ? "Needs review" : "Report";
    const more = lead ? [this.machineLabel(r), r.error || header?.summary].filter(Boolean).join(" · ") : "";
    return v_flex().id(`inbox-${r.run_id}`).mx(8).px(8).py(lead ? 6 : 4).gap(2).rounded(7).cursor_pointer().hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => this.open(r, cx))
      .child(h_flex().gap(6).items_center()
        .child(div().size(7).rounded(4).flex_none().bg(color))
        .child(div().flex_1().min_w(0).truncate().text_color(lead ? t.foreground : t.muted).child(r.automation))
        .child(div().flex_none().text_size(11).text_color(lead ? color : t.dim).child(label))
        .child(div().flex_none().text_size(11).text_color(t.dim).child(ago(r.at))))
      .when(Boolean(more), (el) => el.child(div().pl(13).text_size(11).text_color(t.muted).truncate().child(more)));
  }

  // The mark of a session's state, in the colors of the sidebar.
  stateMark(state, t) {
    if (state === "failed") return div().w(12).flex_none().text_center().font_bold().text_color(t.ansi1).child("×");
    if (state === "working") return ring(t);
    if (state === "blocked") return div().w(12).flex_none().text_center().font_bold().text_color(t.blocked).child("!");
    if (state === "done") return div().size(8).mx(2).flex_none().rounded(4).bg(t.done);
    return div().size(8).mx(2).flex_none().rounded(4).border(1.5).border_color(t.idle ?? t.dim);
  }

  // An open session: its job, what its agent does and since when. A click goes there, × closes it.
  sessionRow(s, t) {
    const { a, r, state } = s;
    return h_flex().id(`session-${a.address}`).mx(8).px(8).h(28).flex_none().gap(8).items_center().rounded(7).cursor_pointer().hover((s_) => s_.bg(t.hover))
      .tooltip([s.name, a.space_name, r ? `run ${r.status}${r.error ? `: ${r.error}` : ""}` : "",
        s.inbox ? "waits in the Inbox" : ""].filter(Boolean).join(" · "))
      .on_click((_e, cx) => {
        if (r && !r.seen && finished(r)) this.act(cx, ["seen", r.run_id]);
        run("pane.focus", { terminal: a.address });
      })
      .child(this.stateMark(state, t))
      .child(div().flex_1().min_w(0).truncate().text_color(state === "idle" ? t.muted : t.foreground).child(s.name))
      .child(div().w(52).flex_none().text_size(11).text_color(t.dim).text_right().child(a.since ? ago(new Date(a.since).toISOString()) : ""))
      .child(s.closable ? div().id(`session-close-${a.address}`).w(14).flex_none().rounded(4).text_center().text_color(t.dim).tooltip("Close the session")
          .hover((s_) => s_.bg(t.raised).text_color(t.foreground))
          .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
          .on_click((_e, cx) => { cx.stop_propagation(); this.closeSessions([s], false); })
          .child("×") : div().w(14).flex_none());
  }

  // One line per job. The schedule and the agent are in the tooltip and on the detail page.
  row(a, t) {
    const live = this.liveFor(a.name);
    const when = live ? live.status ?? "starting" : a.disabled ? "paused" : this.list.paused ? "held" : a.next ? until(a.next) : "";
    return h_flex().id(`auto-${a.name}`).mx(8).pl(8).h(28).flex_none().gap(6).items_center().rounded(7).cursor_pointer().hover((s) => s.bg(t.hover))
      .tooltip(`${human(a.cron)} · ${a.template ? "template " + a.template : a.agent + (a.model ? " · " + a.model : "")} · ${a.workspace}`)
      .on_click((_e, cx) => { this.view = { kind: "detail", name: a.name }; cx.notify(); })
      .child(this.dot(a, t)).child(div().flex_1().min_w(0).truncate().child(a.name))
      .when(Boolean(live), (el) => el.child(ring(t)))
      .child(div().flex_none().text_size(11).text_color(t.muted).child(when))
      .child(play(t, `run-${a.name}`, "Run now", (cx) => this.act(cx, ["run", a.name, "--bg"])));
  }

  renderDetail(t, cx) {
    const a = this.list?.automations.find((x) => x.name === this.view.name);
    if (!a) return div().p(14).text_color(t.dim).child("This automation is gone.");
    const runs = this.runs.filter((r) => r.automation === a.name && r.status !== "scheduled").slice(0, 30);
    const kv = (k, v) => h_flex().gap(8).text_size(12).child(div().w(78).flex_none().text_color(t.dim).child(k)).child(div().flex_1().min_w(0).truncate().child(v || "—"));
    const deleting = this.deleting === a.name;
    return v_flex().p(14).gap(10)
      .child(h_flex().gap(8).items_center().child(this.dot(a, t)).child(div().flex_1().min_w(0).truncate().text_size(15).font_semibold().child(a.name)))
      .child(h_flex().gap(6).flex_wrap()
        .child(button(t, "d-run", "Run now", { color: t.ansi2, onClick: (_e, cx) => this.act(cx, ["run", a.name, "--bg"]) }))
        .child(button(t, "d-pause", a.disabled ? "Resume" : "Pause", { color: a.disabled ? t.ansi2 : t.ansi3,
          onClick: (_e, cx) => this.act(cx, [a.disabled ? "resume" : "pause", a.name]) }))
        .child(button(t, "d-edit", "Edit", { color: t.ansi3, onClick: (_e, cx) => this.edit(a.name, cx) }))
        .child(button(t, "d-rm", deleting ? "Confirm delete" : "Delete", { color: t.blocked, onClick: (_e, cx) => {
          if (!deleting) { this.deleting = a.name; cx.notify(); return; }
          this.deleting = null;
          this.act(cx, ["rm", a.name], () => { this.view = { kind: "list" }; });
        } })))
      .child(v_flex().gap(4)
        .child(kv("Group", groupOf(this.groups, a.name)))
        .child(kv("Schedule",`${human(a.cron)}${human(a.cron) !== a.cron ? ` (${a.cron})` : ""}`))
        .child(kv("Next", a.disabled ? "paused" : this.list.paused ? "held: all paused" : until(a.next)))
        .child(kv("Repo", tilde(a.repo)))
        .when(Boolean(this.list.machine_scope_supported), (el) => el.child(kv("Machines", MACHINE_SCOPES.find(([scope]) => scope === a.machine_scope)?.[1] ?? "This machine")))
        .child(kv("Runs in", WORKSPACES.find(([w]) => w === a.workspace)?.[1] ?? a.workspace))
        .child(kv("Closes", a.close_workspace === "on-success" ? "after a successful run" : "stays open"))
        .child(kv(a.template ? "Template" : "Agent", a.template || `${a.agent}${a.model ? " · " + a.model : ""}`)))
      .child(div().p(8).rounded(7).bg(t.raised).text_size(12).text_color(t.muted).child(a.prompt || a.workflow || ""))
      .child(div().pt(4).text_size(11).font_semibold().text_color(t.dim).child("HISTORY"))
      .children(runs.length ? this.renderHistory(runs, t)
        : [div().text_size(12).text_color(t.dim).child("No runs yet.")]);
  }

  renderHistory(runs, t) {
    const groups = new Map();
    for (const r of runs) {
      const key = r.occurrence || r.run_id;
      groups.set(key, [...(groups.get(key) ?? []), r]);
    }
    return [...groups.values()].map((group) => {
      const rows = group.map((r, i) => {
        const retryable = this.list.target_actions_supported && r.status === "failed" && (r.occurrence || r.machine) &&
          !group.slice(0, i).some((attempt) => (attempt.machine ?? "") === (r.machine ?? "") && attempt.status !== "skipped");
        return h_flex().id(`h-${r.run_id}`).gap(6).items_center()
          .child(h_flex().id(`open-${r.run_id}`).flex_1().min_w(0).gap(8).px(6).py(4).rounded(6).items_center().cursor_pointer()
            .hover((s) => s.bg(t.hover)).on_click((_e, cx) => this.open(r, cx))
            .child(div().w(62).flex_none().text_size(11).text_color(r.status === "done" ? t.ansi2 : failed(r) ? t.ansi1 : t.muted).child(r.status))
            .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.muted)
              .child([this.machineLabel(r), r.retry_of ? "Retry" : "", this.canReview(r) ? (this.reviews[r.run_id] ? "Reviewed" : this.headers[r.run_id]?.quiet ? "Nothing to do" : "Needs review") : r.error || (r.seconds ? duration(r.seconds) : "")].filter(Boolean).join(" · ")))
            .child(div().flex_none().text_size(11).text_color(t.dim).child(ago(r.at))))
          .when(Boolean(retryable), (el) => el.child(button(t, `retry-${r.run_id}`, "Retry", { color: t.ansi2,
            onClick: (_e, cx) => this.act(cx, ["retry", r.run_id, "--bg"]) })));
      });
      return v_flex().when(Boolean(group[0].occurrence), (el) => el.p(4).rounded(6).border_1().border_color(t.border)).children(rows);
    });
  }

  renderReview(t) {
    const view = this.view, r = view.run, review = this.reviews[r.run_id];
    return v_flex().p(14).gap(10)
      .child(div().font_semibold().child(r.automation))
      .when(Boolean(this.machineLabel(r)), (el) => el.child(div().text_size(11).text_color(t.dim).child(this.machineLabel(r))))
      .child(div().text_size(11).text_color(t.dim).child(review ? `Reviewed · ${ago(review.reviewedAt)}` : this.headers[r.run_id]?.quiet ? "Nothing to do" : "Needs review"))
      .when(Boolean(r.terminal && this.live(r.terminal)), (el) => el.child(h_flex()
        .child(button(t, "review-terminal", "Open terminal", { color: t.accent, onClick: () => run("pane.focus", { terminal: r.terminal }) }))))
      .when(view.loading, (el) => el.child(h_flex().gap(6).items_center().child(ring(t)).child("Loading briefing…")))
      .when(!view.loading && !view.report, (el) => el.child(div().text_size(12).text_color(t.dim)
        .child(view.failed ? "Saved briefing unavailable." : "No saved copy for this run.")))
      .when(Boolean(view.report), (el) => el.child(TextView.markdown("review-report", view.report ?? "")
        .text_color(t.foreground).selectable(true).scrollable(false).w_full()))
      .child(div().p(8).rounded(7).border_1().border_color(t.input).child(Textarea.new(view.feedback).w_full().text_size(12)))
      .child(h_flex().justify_end().items_center().gap(6).when(view.saving, (el) => el.child(ring(t)))
        .child(button(t, "review-save", review ? "Save feedback" : "Mark reviewed", { primary: true, onClick: (_e, cx) => this.saveReview(view, cx) })));
  }

  renderForm(t, cx) {
    const f = this.form;
    const label = (s) => div().pt(6).text_size(11).font_semibold().text_color(t.dim).child(s);
    const input = (id, state) => div().id(id).h(30).px(9).flex().items_center().rounded(7).border_1().border_color(t.input).bg(t.surface ?? t.background)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).child(Input.new(state).h_full().w_full().text_size(12));
    const cron = f.cron.value().trim();
    const presets = [...PRESETS.map(([l, c]) => [c, l]), ["custom", "Custom"]];
    const preset = PRESETS.some(([, c]) => c === cron) ? cron : "custom";
    // Installed ones, and the entry's own agent even if it is not (any more).
    const offered = AGENTS.filter((a) => !this.installed || this.installed.includes(a) || a === f.agent);
    const agents = [...offered.map((a) => [a, a]), ...(this.templates ?? []).map((tp) => [`template:${tp.name}`, `${tp.name} (template)`])];
    const agentValue = f.template ? `template:${f.template}` : f.agent;
    // The groups in use: a click fills the field, and a new name makes a new group.
    const groups = [...new Set([...this.groups.order, ...Object.values(this.groups.jobs)])];
    const res = f.result;
    return v_flex().p(14).gap(4)
      .child(div().text_size(15).font_semibold().child(f.original ? `Edit ${f.original}` : "New automation"))
      .child(label("NAME")).child(input("f-name", f.name))
      .child(label("GROUP")).child(this.pills("f-group", groups.map((g) => [g, g]), f.group.value().trim(), t, (v, cx) => { f.group.set_value(v); cx.notify(); }))
      .child(input("f-newgroup", f.group))
      .child(label("SCHEDULE")).child(this.pills("f-preset", presets, preset, t, (v, cx) => { if (v !== "custom") f.cron.set_value(v); this.preview(cx); cx.notify(); }))
      .child(input("f-cron", f.cron))
      .child(label("REPO")).child(h_flex().gap(6).child(div().flex_1().child(input("f-repo", f.repo)))
        .child(button(t, "f-pick", "Choose…", { color: t.accent, onClick: (_e, cx) => cx.spawn(async (cx) => {
          const dir = await pickFolder({ prompt: "Repository for this automation" });
          if (dir) { f.repo.set_value(tilde(dir)); this.preview(cx); }
          cx.notify();
        }) }).h(30)))
      .when(Boolean(this.list?.machine_scope_supported), (el) => el.child(label("MACHINES"))
        .child(this.pills("f-machines", MACHINE_SCOPES, f.machineScope, t, (v, cx) => {
          f.machineScope = v;
          if (v === "all" && f.workspace === "existing") f.workspace = "root";
          this.preview(cx);
          cx.notify();
        })))
      .when(f.machineScope === "all", (el) => el.children(Object.entries(f.remoteRepos).flatMap(([name, state]) => [
        label(`WORKING DIRECTORY ON ${name}`), input(`f-repo-${name}`, state),
      ])))
      .child(label("RUNS IN")).child(this.pills("f-ws", f.machineScope === "all" ? WORKSPACES.slice(0, 2) : WORKSPACES, f.workspace, t, (v, cx) => { f.workspace = v; if (v === "existing") f.close = false; this.preview(cx); cx.notify(); }))
      .when(f.workspace === "existing", (el) => el.child(this.pills("f-space",
        spaces().filter((s) => !s.machine).map((s) => [s.id, s.name]), f.workspace_id, t,
        (v, cx) => { f.workspace_id = v; this.preview(cx); cx.notify(); })))
      .child(label("CLOSE WORKSPACE")).child(h_flex().gap(8).items_center().when(f.workspace === "existing", (el) => el.opacity(0.5))
        .child(this.switch_("f-close", f.close, t, (cx) => { if (f.workspace === "existing") return; f.close = !f.close; this.preview(cx); cx.notify(); }))
        .child(div().text_size(12).text_color(t.muted).child(f.workspace === "existing" ? "Not with a shared space" : "Close after a successful run")))
      .child(label("AGENT")).child(this.pills("f-agent", agents, agentValue, t, (v, cx) => {
        if (v.startsWith("template:")) { f.template = v.slice(9); f.agent = ""; } else { f.template = ""; f.agent = v; }
        this.preview(cx); cx.notify();
      }))
      .when(!f.template, (el) => el.child(label("MODEL")).child(input("f-model", f.model)))
      .child(label("PROMPT")).child(div().id("f-prompt").p(8).rounded(7).border_1().border_color(t.input)
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).child(Textarea.new(f.prompt).w_full().text_size(12)))
      .child(label("TIMEOUT (MINUTES)")).child(input("f-timeout", f.timeout))
      .child(label("MCP CONFIG")).child(input("f-mcp", f.mcp))
      .child(div().pt(8).text_size(12)
        .when(Boolean(res?.problem), (el) => el.text_color(t.ansi1).child(res.problem))
        .when(Boolean(res && !res.problem && res.next), (el) => el.text_color(t.muted)
          .child(`Next: ${res.next.map((n) => until(n)).join(", ")}`)))
      .when(Boolean(this.list?.target_actions_supported), (el) => el
        .child(h_flex().gap(6).items_center()
          .child(button(t, "f-check-targets", "Check targets", { color: t.accent, onClick: (_e, cx) => this.checkTargets(cx) }))
          .when(Boolean(f.checkingTargets), (row) => row.child(ring(t)))))
      .children((f.targetChecks ?? []).map((check) => div().text_size(12).text_color(check.problem ? t.ansi1 : t.muted)
        .child(`${check.machine || "This machine"} · ${check.problem || "Ready"}`)))
      .child(h_flex().pt(8).gap(8).justify_end()
        .child(button(t, "f-cancel", "Cancel", { color: t.muted, onClick: (_e, cx) => {
          this.view = f.original ? { kind: "detail", name: f.original } : { kind: "list" };
          this.form = null;
          cx.notify();
        } }))
        .child(button(t, "f-save", "Save", { primary: true, onClick: (_e, cx) => this.save(cx) })));
  }
}
