// Issues: every open issue of the repo, in the side panel (GitHub, GitLab and
// Bitbucket). A row opens to its details and actions: start an agent on it, open
// its worktree, the host's page, copy link. Starting an agent first makes sure
// the issue has a worktree and asks which branch to use before creating one. The agent
// starts only once the checkout exists and opens as a space.
//
// Its logic (forge, worktrees, agents) is in issues.js. buvis-lib.js is a managed
// copy of lib/buvis-lib.js: edit the source, then run bin/sync-lib.

import { withModel } from "./model-picker.js";
import { div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { exec, shared, setShared, notify, theme, openOverlay } from "herdr";
import { READ, ago, tilde, backTo, spaceAt, installedAgents, agentArgv, openRoster, ring, button, badge, listRow, ListPanel, statusDot, issueStatus } from "./buvis-lib.js";
import { forgeOf, FORGE_NAME, listIssues, checkoutState, issueTree, branchFor, existingBranch, issueStart } from "./issues.js";

const ICON = (name) => `mods/ship-it/icons/${name}.svg`;
const FILTERS = [["all", "All"], ["mine", "Assigned to me"]];
const PAGE = 15;
const PICK = "roster.pick.issues"; // shared: the agent chosen in the popup (mods/roster), { key, unbound, model, effort, at }

export default class Issues extends ListPanel {
  panelId = "ship-it-issues"; title = "Issues"; page = PAGE; interval = 120000; filters = FILTERS; showKind = "issue";

  get issues() { return this.rows; }
  set issues(rows) { this.rows = rows; }

  init(props, cx) {
    this.trees = {}; this.links = {}; this.agents = {}; // installed agents by machine
    this.pickSeen = shared(PICK)?.at; // the agent popup's last answer, already handled
    super.init(props, cx);
  }

  async load({ cwd, on, filter, limit, current }) {
    const top = await exec("git", [...READ, "rev-parse", "--show-toplevel"], { cwd, on });
    if (!current()) return null;
    if (top.code !== 0) return { error: "Not a git repository" };
    const root = top.stdout.trim();
    const forge = await forgeOf(root, on);
    if (!forge) return { root, rows: [], error: "No supported remote" };
    const [list, { trees, links }] = await Promise.all([listIssues(forge, root, on, filter === "mine", limit), checkoutState(root, on)]);
    const extra = { on, forge, trees, links };
    if (list.error) return { root, rows: [], error: list.error, extra };
    return { root, rows: list.issues, more: list.issues.length >= limit, extra };
  }

  // Shared state redraws every mod: write it only when it changes.
  publish(root, on) {
    const count = this.issues.length, was = shared("ship-it.issues");
    if (this.filter === "all" && (was?.root !== root || (was?.on ?? null) !== (on ?? null) || was?.count !== count || was?.more !== this.more)) setShared("ship-it.issues", { root, on: on ?? null, count, more: this.more });
  }

  clear() { this.trees = {}; this.links = {}; this.forge = null; this.pickingAgent = null; }
  away() { this.pickingAgent = null; }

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
        openRoster({ title: `Solve #${issue.number} with`, reply: PICK, on,
          choices: agents.map((a) => ({ key: a.key, name: a.name, icon: a.icon ?? null, tint: Boolean(a.tint), via: "" })) });
      } catch (e) { notify({ title: "Couldn't list agents", body: String(e?.message ?? e) || "The agent check failed", level: "error", timeout: 8000, ...back }); }
      finally { this.busy = null; cx.notify(); }
    });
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
    const open = this.expanded === issue.number, status = issueStatus(issue);
    return listRow(t, `issue-${issue.number}`, { open, onClick: (_e, cx) => this.toggle(this.rowKey(issue), cx) })
      // An open row shows its whole title here, so the details do not repeat it.
      .child(h_flex().gap(8).when(open, (e) => e.items_start()).when(!open, (e) => e.items_center()).min_w(0)
        .child(this.icon("circle-dot", t.ansi2, 13).when(open, (e) => e.mt(4)))
        .child(div().flex_1().min_w(0).when(open, (e) => e.whitespace_normal()).when(!open, (e) => e.truncate()).text_color(t.foreground).child(issue.title))
        .when(status.hold, (e) => e.child(badge(t, "On hold", t.blocked))))
      .child(h_flex().pl(21).gap(6).items_center().min_w(0).text_size(11).text_color(t.dim)
        .child(div().id(`issue-n-${issue.number}`).flex_none().text_color(t.muted).rounded(4).px(2).hover((s) => s.bg(t.raised)).tooltip("Copy link")
          .on_click((_e, cx) => { cx.stop_propagation(); this.copy(issue, cx); }).child(`#${issue.number}`))
        .child(div().min_w(0).truncate().child(issue.author))
        .child(div().flex_none().child(`· ${ago(issue.updatedAt)}`))
        .child(div().flex_1())
        .when(issue.labels.length > 0, (e) => e.child(div().min_w(0).truncate().child(issue.labels.slice(0, 2).join(", "))))
        .child(statusDot(t, t[status.color], status.text))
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
    const agent = found && { ...found, run: withModel(found.key, agentArgv(found, { unbound: pick.unbound }), pick) };
    if (issue && agent && Date.now() - pick.at < 5000) {
      const context = this.context;
      // The reply is read during render. Start work on the next tick so it can notify.
      cx.timer.after(0, (cx) => {
        if (this.context === context) this.work(issue, agent, cx);
      });
    }
  }

  countLabel() { return `${this.issues.length}${this.more ? "+" : ""} open`; }
  middle(t) { return div().flex_1().text_size(10).text_color(t.dim).whitespace_nowrap().child(FORGE_NAME[this.forge] ?? ""); }

  emptyText() {
    return this.error || (this.loading ? "Loading issues…" : this.filter === "all" ? "No open issues" : "No open issues assigned to you");
  }
}
