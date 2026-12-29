// Issues: every open issue of the repo, in the side panel (GitHub, GitLab and
// Bitbucket). A row opens to its details and actions: start an agent on it, open
// its worktree, the host's page, copy link. Starting an agent first makes sure
// the issue has a worktree and asks which branch to use before creating one. The agent
// starts only once the checkout exists and opens as a space.
//
// Its logic (forge, worktrees, agents) is in issues.js. buvis-lib.js is a managed
// copy of lib/buvis-lib.js: edit the source, then run bin/sync-lib.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { exec, shared, setShared, notify, theme, nextCommand, checking, openOverlay } from "herdr";
import { READ, location, ago, panelShown, Recent, tilde, backTo, places, spaceAt, installedAgents, agentArgv, openRoster, ring, panelFrame, panelHeader, button, chip, listRow } from "./buvis-lib.js";
import { forgeOf, FORGE_NAME, listIssues, checkoutState, issueTree, branchFor, existingBranch, issueStart } from "./issues.js";

const ICON = (name) => `mods/ship-it/icons/${name}.svg`;
const FILTERS = [["all", "All"], ["mine", "Assigned to me"]];
const PAGE = 15;
const PICK = "roster.pick.issues"; // shared: the agent chosen in the popup (mods/roster), { key, unbound, at }

export default class Issues extends View {
  init(_p, cx) {
    this.issues = []; this.filter = "all"; this.last = null; this.limit = PAGE; this.trees = {}; this.links = {};
    this.expanded = null; this.agents = {}; // installed agents by machine
    this.memo = new Recent(12);
    this.bumpSeen = shared("ship-it.bump"); // the bar saw a PR or an issue appear, merge or close: ask again
    this.pickSeen = shared(PICK)?.at; // the agent popup's last answer, already handled
    if (checking()) return;
    this.refresh(cx);
    cx.timer.every(120000, (cx) => this.refresh(cx));
    cx.spawn(async (cx) => { for (;;) { this.command(await nextCommand(), cx); cx.notify(); } });
  }

  // ship-it-issues.more, .refresh, .all, .mine: bindable to keys.
  command(name) {
    const c = String(name).replace(/^ship-it-issues[.:]/, "");
    if (c === "more") { if (this.more) this.loadMore(this.cx); }
    else if (c === "refresh") this.refresh(this.cx, true);
    else if (FILTERS.some(([id]) => id === c)) this.pick(c, this.cx);
  }

  key() {
    this.last = location(this.last);
    return JSON.stringify([this.last.cwd, this.last.on]);
  }

  shown() { return panelShown("ship-it-issues"); }

  refresh(cx, force, rendering) {
    this.cx = cx;
    if (!this.shown()) { this.stale = true; return; }
    if (this.loading && !force && Date.now() - this.loading < 30000) return;
    const context = this.key(), { cwd, on } = this.last;
    if (context !== this.context) { this.context = context; this.limit = PAGE; this.recall(); }
    if (!cwd) return;
    const filter = this.filter, limit = this.limit, memo = this.memoKey();
    const started = this.loading = Date.now(); this.stale = false;
    if (!rendering) cx.notify();
    cx.spawn(async (cx) => {
      try {
        const top = await exec("git", [...READ, "rev-parse", "--show-toplevel"], { cwd, on });
        // Dropped for another folder: load again if this one shows, unless a newer load runs.
        if (this.key() !== context) { this.stale ||= this.loading === started; return; }
        if (top.code !== 0) { this.error = "Not a git repository"; return; }
        const root = top.stdout.trim();
        const forge = await forgeOf(root, on);
        if (!forge) { this.root = root; this.issues = []; this.error = "No supported remote"; return; }
        const [list, { trees, links }] = await Promise.all([listIssues(forge, root, on, filter === "mine", limit), checkoutState(root, on)]);
        if (this.key() !== context) { this.stale ||= this.loading === started; return; }
        if (this.filter !== filter || this.limit !== limit) return;
        this.root = root; this.on = on; this.forge = forge; this.trees = trees; this.links = links;
        if (list.error) { this.error = list.error; this.issues = []; return; }
        this.issues = list.issues; this.more = this.issues.length >= limit; this.error = null;
        this.memo.set(memo, { root, on, forge, trees, links, issues: this.issues, more: this.more, limit });
        // Shared state redraws every mod: write it only when it changes.
        const count = this.issues.length, was = shared("ship-it.issues");
        if (filter === "all" && (was?.root !== root || (was?.on ?? null) !== (on ?? null) || was?.count !== count || was?.more !== this.more)) setShared("ship-it.issues", { root, on: on ?? null, count, more: this.more });
      } catch (e) { if (this.key() === context) this.error = String(e); else this.stale ||= this.loading === started; }
      finally { if (this.loading === started) this.loading = 0; cx.notify(); }
    });
  }

  // Lists the agents installed now (Herdr keeps that check for a minute), then opens the agent
  // popup (mods/roster). The choice comes back in shared PICK.
  askAgent(issue, cx) {
    if (this.busy) return;
    const on = this.on, back = backTo();
    this.busy = { number: issue.number, button: "send-to-agent" }; cx.notify();
    cx.spawn(async (cx) => {
      try {
        const agents = this.agents[on ?? ""] = await installedAgents(on);
        this.pickingAgent = issue.number;
        openRoster({ title: `Solve #${issue.number} with`, reply: PICK,
          choices: agents.map((a) => ({ key: a.key, name: a.name, icon: a.icon ?? null, tint: Boolean(a.tint), via: "" })) });
      } catch (e) { notify({ title: "Couldn't list agents", body: String(e?.message ?? e) || "The agent check failed", level: "error", timeout: 8000, ...back }); }
      finally { this.busy = null; cx.notify(); }
    });
  }

  memoKey() { return `${this.context}#${this.filter}`; }

  recall() {
    this.root = null; this.issues = []; this.error = null; this.more = false; this.trees = {}; this.links = {}; this.forge = null;
    this.pickingAgent = null;
    const m = this.memo.get(this.memoKey());
    if (m) Object.assign(this, m);
  }

  pick(filter, cx) {
    if (filter === this.filter) return;
    this.filter = filter; this.limit = PAGE; this.recall();
    this.refresh(cx, true);
  }

  // The next page is on its way; a refresh of the rows shown is not that.
  adding() { return Boolean(this.loading) && this.limit > this.issues.length; }

  // It also works during a refresh: that load has the old limit, so its answer is dropped.
  loadMore(cx) {
    if (this.adding()) return;
    this.limit = this.issues.length + PAGE;
    this.refresh(cx, true);
  }

  work(issue, agent, cx) {
    if (this.busy || !this.root) return;
    const root = this.root, on = this.on, context = this.context, back = backTo();
    const target = issueTree(this.trees, issue, this.links);
    const launch = agent ? issueStart(issue, agent) : {};
    if (target) {
      openOverlay({ mod: "my-worktree", kind: "window", frame: "none",
        props: { target, paths: Object.values(this.trees), machine: on, ...launch } });
      return;
    }
    this.busy = { number: issue.number, button: agent ? "send-to-agent" : "tree" };
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const existing = await existingBranch(root, on, issue, this.links);
        if (this.context !== context || this.root !== root || this.expanded !== issue.number) return;
        openOverlay({ mod: "my-worktree", kind: "dialog", width: 440, height: 260,
          props: { folder: root, machine: on, suggestedBranch: existing ?? branchFor(issue),
            existingBranch: existing, issue: issue.number, ...launch } });
      } catch (e) {
        notify({ title: "Couldn't open the worktree dialog", body: String(e?.message ?? e), level: "error", ...back });
      } finally { this.busy = null; cx.notify(); }
    });
  }

  // "loader" is the shared busy ring (same as the tab bar, agents list and Ship bar).
  icon(name, color, size = 14) {
    if (name === "loader") return ring(theme(), size);
    return svg(ICON(name)).size(size).flex_none().text_color(color);
  }

  row(issue, t, where) {
    const path = issueTree(this.trees, issue, this.links), space = spaceAt(path, where, Object.values(this.trees)), busy = this.busy?.number === issue.number;
    const open = this.expanded === issue.number;
    return listRow(t, `issue-${issue.number}`, { open, onClick: (_e, cx) => { this.expanded = open ? null : issue.number; this.pickingAgent = null; cx.notify(); } })
      // An open row shows its whole title here, so the details do not repeat it.
      .child(h_flex().gap(8).when(open, (e) => e.items_start()).when(!open, (e) => e.items_center()).min_w(0)
        .child(this.icon("circle-dot", t.ansi2, 13).when(open, (e) => e.mt(4)))
        .child(div().flex_1().min_w(0).when(open, (e) => e.whitespace_normal()).when(!open, (e) => e.truncate()).text_color(t.foreground).child(issue.title)))
      .child(h_flex().pl(21).gap(6).items_center().min_w(0).text_size(11).text_color(t.dim)
        .child(div().id(`issue-n-${issue.number}`).flex_none().text_color(t.muted).rounded(4).px(2).hover((s) => s.bg(t.raised)).tooltip("Copy link")
          .on_click((_e, cx) => { cx.stop_propagation(); this.copy(issue, cx); }).child(`#${issue.number}`))
        .child(div().min_w(0).truncate().child(issue.author))
        .child(div().flex_none().child(`· ${ago(issue.updatedAt)}`))
        .child(div().flex_1())
        .when(issue.labels.length > 0, (e) => e.child(div().min_w(0).truncate().child(issue.labels.slice(0, 2).join(", "))))
        .when(Boolean(path), (e) => e.child(div().flex_none().tooltip(space ? `Worktree open in a space: ${tilde(path)}` : `Worktree: ${tilde(path)}`)
          .child(this.icon(space ? "git-branch" : "folder", t.accent, 12))))
        .when(busy, (e) => e.child(this.icon("loader", t.muted, 12))))
      .when(open, (e) => e.child(this.details(issue, path, space, t)));
  }

  copy(issue) {
    this.cx.write_to_clipboard(issue.url);
    notify({ title: `#${issue.number} link copied`, body: issue.url, level: "info", timeout: 2000 });
  }

  details(issue, path, space, t) {
    const busy = (id) => this.busy?.number === issue.number && this.busy.button === id;
    const body = (issue.body || "").replace(/\r/g, "").replace(/<!--[\s\S]*?-->/g, "").trim();
    const line = (icon, ...kids) => h_flex().gap(6).items_center().min_w(0).child(this.icon(icon, t.dim, 12)).children(kids);
    const act = (id, icon, label, options) => button(t, `issue-${id}-${issue.number}`, label, { icon: ICON(icon), busy: busy(id), ...options });
    const assigned = issue.assignees.length ? `assigned: ${issue.assignees.join(", ")}` : "unassigned";
    // The facts in one block, then the text, then the actions.
    return v_flex().pl(21).pt(6).gap(8).text_size(11).text_color(t.muted)
      .child(v_flex().gap(3)
        .child(line("circle-dot", div().min_w(0).truncate().child(`${issue.author} · ${assigned}`)))
        .when(issue.labels.length > 0, (e) => e.child(line("square", div().min_w(0).truncate().child(issue.labels.join(", ")))))
        .child(line("folder", div().min_w(0).truncate().child(path ? `${tilde(path)}${space ? "" : " · no space open"}` : "No worktree yet"))))
      .when(Boolean(body), (e) => e.child(div().whitespace_normal().text_color(t.dim).max_h(120).overflow_hidden().child(body.length > 500 ? body.slice(0, 500).trimEnd() + "…" : body)))
      .child(h_flex().gap(6).flex_wrap()
        .child(act("send-to-agent", "rocket", "Solve", { color: t.ansi2, disabled: Boolean(this.busy), onClick: (_e, cx) => this.askAgent(issue, cx) }))
        .child(act("tree", path ? "folder" : "git-branch-plus", path ? "Go to worktree" : "Worktree", { disabled: Boolean(this.busy), onClick: (_e, cx) => {
          this.pickingAgent = null;
          this.work(issue, null, cx);
        } }))
        .child(act("host", "external-link", FORGE_NAME[this.forge] ?? "Open", { onClick: (_e, cx) => cx.open_url(issue.url) }))
        .child(act("copy", "copy", "Copy", { onClick: () => this.copy(issue) })));
  }

  // The popup answered: start the chosen agent on the issue that asked. An answer is used once,
  // and only while it is fresh and its issue is still listed.
  takePick(cx) {
    const pick = shared(PICK);
    if (!pick || pick.at === this.pickSeen) return;
    this.pickSeen = pick.at;
    const number = this.pickingAgent;
    this.pickingAgent = null;
    const issue = this.issues.find((i) => i.number === number);
    const found = (this.agents[this.on ?? ""] ?? []).find((a) => a.key === pick.key);
    // The popup's "No sandbox" switch: run-agent --no-sandbox, as the *-unbound aliases do.
    const agent = found && { ...found, run: agentArgv(found, { unbound: pick.unbound }) };
    if (issue && agent && Date.now() - pick.at < 5000) {
      const context = this.context;
      // The reply is read during render. Start work on the next tick so it can notify.
      cx.timer.after(0, (cx) => {
        if (this.context === context) this.work(issue, agent, cx);
      });
    }
  }

  render(cx) {
    this.takePick(cx);
    const show = shared("runway.show"); if (show?.kind === "issue" && show.at !== this.showSeen && Date.now() - show.at < 5000) { this.showSeen = show.at; if (this.filter !== "all") { this.filter = "all"; this.limit = PAGE; this.recall(); this.stale = true; } this.expanded = show.number; this.pickingAgent = null; }
    const bump = shared("ship-it.bump");
    if (bump !== this.bumpSeen) { this.bumpSeen = bump; if (this.shown()) this.refresh(cx, true, true); else this.stale = true; }
    this.cx = cx;
    if (this.shown() && (this.stale || this.key() !== this.context)) this.refresh(cx, false, true);
    const t = theme(), list = this.issues, where = list.length ? places(this.on) : [];
    const empty = this.error || (this.loading ? "Loading issues…" : this.filter === "all" ? "No open issues" : "No open issues assigned to you");
    return panelFrame(t, "ship-it-issues")
      .child(panelHeader(t, "Issues", { count: `${list.length}${this.more ? "+" : ""} open`, busy: Boolean(this.loading),
        middle: div().flex_1().text_size(10).text_color(t.dim).whitespace_nowrap().child(FORGE_NAME[this.forge] ?? ""),
        right: [div().id("issues-refresh").size(22).flex_none().flex().items_center().justify_center().rounded(5).cursor_pointer().hover((s) => s.bg(t.hover)).tooltip("Refresh")
          .on_click((_e, cx) => this.refresh(cx, true)).child(this.icon("refresh-cw", t.dim, 12))] }))
      .child(h_flex().flex_none().px(10).py(8).gap(4).border_b(1).border_color(t.border).children(FILTERS.map(([id, label]) =>
        chip(t, `issues-filter-${id}`, label, { selected: this.filter === id, onClick: (_e, cx) => this.pick(id, cx) }))))
      .child(v_flex().id("issues-list").flex_1().min_h(0).overflow_y_scrollbar().p(6).gap(6)
        .children(list.map((i) => this.row(i, t, where)))
        .when(this.more && list.length > 0, (e) => e.child(button(t, "issues-more", `Load ${PAGE} more`, { busy: this.adding(), onClick: (_e, cx) => this.loadMore(cx) }).justify_center().py(4)))
        .when(!list.length, (e) => e.child(div().p(8).text_color(t.dim).child(empty))));
  }
}
