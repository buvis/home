// Pull requests: every open PR in the repo, in the side panel. A row opens to
// its details and actions (worktree, GitHub, copy link); its number copies the
// link; its branch button opens the PR in a worktree space. This branch's PR
// is marked.
//
// Its logic (checks, worktrees, spaces) is in prs.js. data.js is a managed
// copy: edit mods/ship-it/data.js, then run bin/sync-lib.

import { withModel } from "./model-picker.js";
import { div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { exec, appHome, shared, setShared, notify, theme, run, spaces, panes, machines } from "herdr";
import { READ, ago, prLook, reviewLook, tilde, forgeOf, backTo } from "./data.js";
import { installedAgents, openIn, openRoster, agentArgv, ring, button, badge, chip, listRow, ListPanel, statusDot, meter, prStatus, checkProgress } from "./buvis-lib.js";
import { checkState, checkCounts, localBranch, worktrees, addWorktree, places, spaceAt, showSpace, treeLook } from "./prs.js";
import { queueTargets, readQueue } from "./pr-queue.js";
import { FIX_ACTIONS, canFix, loadFixTask, fixCheckoutMatches, findFixAgent } from "./pr-actions.js";
const GH = () => `${appHome()}/bin/ghx`; // gh, with Bitbucket Cloud support

const ICON = (name) => `mods/ship-it/icons/${name}.svg`;
const FIELDS = "number,title,author,isDraft,state,url,headRefName,headRefOid,isCrossRepository,labels,baseRefName,reviewDecision,reviewRequests,updatedAt,additions,deletions,statusCheckRollup";
const QUEUE_FIELDS = "number,title,url,updatedAt,headRefOid,statusCheckRollup,isDraft,reviewDecision,labels";
const FILTERS = [["all", "All"], ["mine", "Mine"], ["review", "To review"]];
const SEARCH = { all: "sort:updated-desc", mine: "author:@me sort:updated-desc", review: "review-requested:@me sort:updated-desc" };
const PAGE = 10;
const PICK = "roster.pick.prs"; // shared: the agent chosen in the popup (mods/roster), { key, unbound, model, effort, at }
// All open PRs, counted without fetching them (gh fills in {owner} and {repo}).
const TOTAL = "query($owner:String!,$name:String!){repository(owner:$owner,name:$name){pullRequests(states:OPEN){totalCount}}}";

// What a review agent is told (local addition, as the Issues panel starts agents on issues).
const reviewTask = (pr) => `Review pull request #${pr.number}: ${pr.title}\n${pr.url}\n\n` +
  `You are in its checkout, on branch ${localBranch(pr)}; the base branch is ${pr.baseRefName}. Read the diff against the base (\`gh pr diff ${pr.number}\`) and the code around it. ` +
  `Report findings by severity, each with file and line and a concrete failure. This is an independent review: do not change code, push, or post comments unless asked.`;

// What a row says about its PR: the status, and how far its checks are while they run.
const signals = (pr) => ({
  status: prStatus({ labels: (pr.labels ?? []).map((l) => l.name), checks: pr.statusCheckRollup, checksFailed: pr.checksFailed, reviewDecision: pr.reviewDecision, isDraft: pr.isDraft }),
  progress: checkProgress(pr.statusCheckRollup),
});
const dot = (t, status) => statusDot(t, t[status.color], status.text);
const progressBar = (t, id, { finished, total }) => h_flex().gap(6).items_center().text_size(11).text_color(t.dim)
  .child(div().flex_1().min_w(0).child(meter(t, id, finished, total, t.ansi3)))
  .child(div().flex_none().child(`${finished} / ${total} checks`));

export default class PullRequests extends ListPanel {
  panelId = "ship-it-prs"; title = "Pull requests"; page = PAGE; interval = 60000; filters = FILTERS; showKind = "pr";

  get prs() { return this.rows; }
  set prs(rows) { this.rows = rows; }

  init(props, cx) {
    this.trees = {};
    this.scope = "space"; this.queueFilter = "open"; this.queueRows = [];
    this.pickSeen = shared(PICK)?.at; // the agent popup's last answer, already handled
    super.init(props, cx);
  }

  // Also .all-spaces, .this-space, .worktree-<n> and .details-<n>.
  command(name, cx) {
    const c = String(name).replace(/^ship-it-prs[.:]/, ""), n = /^worktree[-:](\d+)$/.exec(c)?.[1];
    if (n) { const pr = this.prs.find((p) => p.number === Number(n)); if (pr) this.worktree(pr, cx); }
    else if (/^details[-:]\d+$/.test(c)) { const d = Number(c.split(/[-:]/)[1]); this.expanded = this.expanded === d ? null : d; }
    else if (c === "all-spaces" || c === "this-space") this.setScope(c === "all-spaces" ? "all" : "space", cx);
    else super.command(name, cx);
  }

  refresh(cx, force, rendering) {
    if (this.scope === "all" && this.shown()) return this.refreshQueue(cx, rendering);
    super.refresh(cx, force, rendering);
  }

  async load({ cwd, on, filter, limit, current }) {
    const top = await exec("git", [...READ, "rev-parse", "--show-toplevel"], { cwd, on });
    if (!current()) return null;
    if (top.code !== 0) return { error: "Not a git repository" };
    const root = top.stdout.trim();
    // The newest by update, a page at a time; the filters are GitHub searches,
    // so Mine and To review aren't limited to the page already loaded.
    const [list, total, branch, trees] = await Promise.all([
      exec(GH(),["pr", "list", "--state", "open", "--limit", String(limit), "--search", SEARCH[filter], "--json", FIELDS], { cwd: root, on }),
      exec(GH(),["api", "graphql", "-F", "owner={owner}", "-F", "name={repo}", "-f", `query=${TOTAL}`, "--jq", ".data.repository.pullRequests.totalCount"], { cwd: root, on }).catch(() => null),
      exec("git", [...READ, "branch", "--show-current"], { cwd: root, on }),
      worktrees(root, on),
    ]);
    if (list.code !== 0) {
      const err = (list.stderr || "").toLowerCase();
      const error = err.includes("no git remote") || err.includes("no default remote") ? "No supported remote" : err.includes("auth") ? "gh is not logged in" : (list.stderr || "gh failed").trim().split("\n")[0];
      return { root, rows: [], error };
    }
    const rows = JSON.parse(list.stdout || "[]"), n = Number(total?.stdout?.trim());
    const counted = total?.code === 0 && total.stdout.trim() && Number.isFinite(n);
    return { root, rows, more: rows.length >= limit, extra: { on, branch: branch.stdout.trim() || null, trees, total: counted ? n : this.total } };
  }

  // Shared state redraws every mod: write it only when it changes.
  publish(root, on) {
    const count = this.total ?? this.prs.length, was = shared("ship-it.prs");
    if (was?.root !== root || (was?.on ?? null) !== (on ?? null) || was?.count !== count) setShared("ship-it.prs", { root, on: on ?? null, count });
  }

  clear() { this.branch = null; this.total = null; this.trees = {}; this.pickingFor = null; }
  away() { this.pickingFor = null; }

  // Another filter of the same repo keeps its count of all open PRs.
  pick(filter, cx) {
    const { total, context } = this;
    super.pick(filter, cx);
    if (this.context === context) this.total ??= total;
  }

  // A jump from Runway shows this space's list.
  takeShow() {
    if (!super.takeShow()) return false;
    if (this.scope === "all") this.stale = true;
    this.scope = "space";
    this.queueRequest = null;
    return true;
  }

  outdated() {
    return this.scope === "all" ? JSON.stringify([this.queueFilter, queueTargets(spaces(), panes(), machines())]) !== this.queueKey : super.outdated();
  }

  setScope(scope, cx) {
    if (scope === this.scope) return;
    this.scope = scope; this.pickingFor = null;
    this.queueRequest = null;
    this.refresh(cx, true);
    cx.notify();
  }

  refreshQueue(cx, rendering) {
    const targets = queueTargets(spaces(), panes(), machines());
    const key = JSON.stringify([this.queueFilter, targets]);
    if (this.queueRequest?.key === key && Date.now() - this.queueRequest.started < 60_000) return;
    if (key !== this.queueKey) { this.queueRows = []; this.queueErrors = []; this.queueLimited = false; this.gitLabSkipped = 0; }
    const request = { key, started: Date.now() };
    this.queueKey = key;
    this.queueRequest = request;
    this.stale = false;
    if (!rendering) cx.notify();
    const isCurrent = () => this.queueRequest === request && this.scope === "all" && this.shown();
    cx.spawn(async (cx) => {
      try {
        const result = await readQueue(targets, this.queueFilter, { exec, ghx: GH(), fields: QUEUE_FIELDS, checkState, isCurrent });
        if (!result || !isCurrent()) {
          // Dropped because the panel or the window went out of sight mid-load, not
          // because a newer request replaced it: ask again when it is back.
          if (this.queueRequest === request && this.scope === "all") this.stale = true;
          return;
        }
        this.queueRows = result.rows;
        this.queueErrors = result.errors;
        this.queueLimited = result.limited;
        this.gitLabSkipped = result.gitLabSkipped;
      } finally {
        if (this.queueRequest === request) this.queueRequest = null;
        cx.notify();
      }
    });
  }

  scopes(t) {
    return h_flex().flex_none().px(10).py(6).gap(4).border_b(1).border_color(t.border)
      .child(chip(t, "prs-this-space", "This space", { selected: this.scope === "space", onClick: (_e, cx) => this.setScope("space", cx) }))
      .child(chip(t, "prs-all-spaces", "All spaces", { selected: this.scope === "all", onClick: (_e, cx) => this.setScope("all", cx) }));
  }

  queue(t) {
    const empty = this.queueRequest ? "Loading pull requests…" : this.queueErrors?.length ? "No results from the repositories that loaded"
      : { open: "No open pull requests", review: "No review requests found", failed: "No failing checks found" }[this.queueFilter];
    const filters = [["open", "Open"], ["review", "To review"], ["failed", "Failing checks"]];
    return v_flex().flex_1().min_h(0)
      .child(h_flex().px(10).py(6).gap(4).border_b(1).border_color(t.border).children(filters.map(([filter, label]) =>
        chip(t, `queue-${filter}`, label, { selected: filter === this.queueFilter, onClick: (_e, cx) => { this.queueFilter = filter; this.refreshQueue(cx); } }))))
      .child(v_flex().id("prs-queue").flex_1().min_h(0).overflow_y_scrollbar().p(6).gap(6)
        .children(this.queueRows.map((pr) => this.queueRow(pr, t)))
        .when(!this.queueRows.length, (e) => e.child(div().p(8).text_color(t.dim).child(empty)))
        .when(Boolean(this.queueErrors?.length), (e) => e.child(div().p(8).text_color(t.blocked).child(`Incomplete results for ${this.queueErrors.join(", ")}`)))
        .when(this.gitLabSkipped > 0, (e) => e.child(div().p(8).text_color(t.dim).child("This queue covers GitHub and Bitbucket. GitLab projects are excluded.")))
        .when(this.queueLimited, (e) => e.child(div().p(8).text_color(t.dim).child("Limited to 50 results per repository."))));
  }

  queueRow(pr, t) {
    const { status, progress } = signals(pr);
    return listRow(t, `queue-${pr.key}`).child(h_flex().gap(6).items_center()
      .child(v_flex().flex_1().min_w(0)
        .child(h_flex().gap(6).items_center().min_w(0)
          .child(div().id(`queue-link-${pr.key}`).flex_1().min_w(0).truncate().cursor_pointer().tooltip("Open pull request").on_click((_e, cx) => cx.open_url(pr.url)).child(`#${pr.number} ${pr.title}`))
          .when(status.hold, (e) => e.child(badge(t, "On hold", t.blocked))))
        .child(h_flex().gap(6).items_center().min_w(0).text_size(11).text_color(t.dim)
          .child(div().min_w(0).truncate().child([pr.repo.name, pr.repo.on, ago(pr.updatedAt)].filter(Boolean).join(" · ")))
          .child(div().flex_1())
          .child(dot(t, status)))
        .when(Boolean(progress), (e) => e.child(progressBar(t, `queue-progress-${pr.key}`, progress))))
      .child(div().id(`queue-space-${pr.key}`).p(3).cursor_pointer().tooltip("Go to repository space").on_click(() => run("space.select", { id: pr.repo.space }))
        .child(this.icon("folder", t.muted, 14))));
  }

  // Lists the agents installed now (Herdr keeps that check for a minute), then opens the agent
  // popup (mods/roster). `fix`: a key of FIX_ACTIONS, or null for a review. The choice comes back
  // in shared PICK. A step away from the PR clears `pickingFor`, so no popup opens for it then.
  askAgent(pr, cx, fix = null) {
    if (this.opening || this.asking || !this.root) return;
    const on = this.on, back = backTo();
    this.asking = this.pickingFor = pr.number; this.button = fix ? `fix-${fix}` : "review"; this.picks = null; cx.notify();
    cx.spawn(async (cx) => {
      try {
        const agents = await installedAgents(on);
        if (this.opening || this.pickingFor !== pr.number) return; // while a worktree opens, an answer would start nothing
        this.picks = { agents, fix };
        openRoster({ title: `${FIX_ACTIONS[fix] ?? "Review"} #${pr.number} with`, reply: PICK, on,
          choices: agents.map((a) => ({ key: a.key, name: a.name, icon: a.icon ?? null, tint: Boolean(a.tint), via: "" })) });
      } catch (e) { notify({ title: "Couldn't list agents", body: String(e?.message ?? e) || "The agent check failed", level: "error", timeout: 8000, ...back }); }
      finally { this.asking = null; cx.notify(); }
    });
  }

  // The popup answered: start the chosen agent on the PR that asked. An answer is used once,
  // and only while it is fresh and its PR is still listed.
  takePick(cx) {
    const pick = shared(PICK);
    if (!pick || pick.at === this.pickSeen) return;
    this.pickSeen = pick.at;
    const { pickingFor, picks, context } = this;
    this.pickingFor = null;
    const pr = this.prs.find((p) => p.number === pickingFor), agent = picks?.agents.find((a) => a.key === pick.key);
    if (!pr || !agent || Date.now() - pick.at >= 5000) return;
    // The reply is read during render. Start work on the next tick so it can notify.
    cx.timer.after(0, (cx) => {
      if (this.context !== context) return;
      const chosen = { ...agent, run: withModel(agent.key, agent.run, pick), settings: pick.model ? ` · ${pick.model} ${pick.effort}` : "" };
      if (picks.fix) this.startFix(pr, picks.fix, chosen, cx, pick.unbound);
      else this.worktree(pr, cx, chosen, pick.unbound);
    });
  }

  // Open the PR in its worktree space: the one there is, else a new checkout.
  // With an agent: start it there on a review, in a new tab. `unbound`: without the sandbox.
  worktree(pr, cx, agent, unbound = false) {
    this.pickingFor = null; // the person chose this: a popup that still comes, or its answer, is out of date
    if (this.opening || !this.root) return;
    const root = this.root, on = this.on, branch = localBranch(pr), here = pr.headRefName === this.branch, back = backTo();
    if (!agent) this.button = "open-tree";
    this.opening = pr.number; cx.notify();
    cx.spawn(async (cx) => {
      try {
        const trees = await worktrees(root, on), path = here ? root : trees[branch] ?? await addWorktree(root, on, pr);
        if (!here && this.root === root) this.trees = { ...trees, [branch]: path };
        if (!agent) return showSpace(path, on, Object.values(trees));
        openIn({ folder: path, on, paths: Object.values(trees), name: `#${pr.number} ${agent.name}`, argv: agentArgv(agent, { unbound, prompt: true }), task: reviewTask(pr) });
      } catch (e) { notify({ title: `Couldn't open #${pr.number} in a worktree`, body: String(e.message ?? e), level: "error", timeout: 8000, ...back }); }
      finally { this.opening = null; cx.notify(); }
    });
  }

  startFix(pr, action, agent, cx, unbound = false) {
    if (this.opening || !this.root || !canFix(pr)) return;
    const root = this.root, on = this.on, back = backTo(), label = FIX_ACTIONS[action];
    // A repeat goes to the tab with this name. The name tells the two kinds of start apart, so a fix
    // without the sandbox never goes to a sandboxed agent, or the other way round.
    const tab = `#${pr.number} ${label} · ${agent.name}${agent.settings ?? ""} · ${pr.headRefOid.slice(0, 12)}${unbound ? " · no sandbox" : ""}`;
    const argv = agentArgv(agent, { unbound, prompt: true });
    this.opening = pr.number;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const trees = await worktrees(root, on);
        const branch = pr.headRefName, existing = Object.hasOwn(trees, branch) ? trees[branch] : null;
        const pane = existing && findFixAgent(spaces(), panes(), on, existing, tab, agent.key);
        if (pane) return run("pane.focus", { pane });
        const task = await loadFixTask(pr, action, (query, { owner, repo, number }) =>
          exec(on ? "gh" : GH(), ["api", "graphql", "--hostname", "github.com", "-f", `query=${query}`,
            "-f", `owner=${owner}`, "-f", `repo=${repo}`, "-F", `number=${number}`], { cwd: root, on }));
        const path = existing ?? await addWorktree(root, on, pr, pr.headRefOid);
        const checkout = await exec("git", [...READ, "rev-parse", "HEAD", "--symbolic-full-name", "HEAD"], { cwd: path, on });
        if (checkout.code !== 0 || !fixCheckoutMatches(pr, checkout.stdout)) {
          throw new Error("The checkout is on a different branch or commit. Update it before starting a fix.");
        }
        if (this.root === root && this.on === on) this.trees = { ...trees, [branch]: path };
        const space = spaceAt(path, places(on), Object.values(trees));
        const [command, args] = space
          ? ["tab.new", { space: space.id, folder: path, name: tab, argv, task }]
          : ["space.new", { folder: path, tab, ...(on ? { machine: on } : {}), argv, task }];
        const result = await exec("herdr-app", ["do", command, JSON.stringify(args)]);
        if (result.code !== 0) throw new Error(result.stderr?.trim() || "Herdr did not confirm the launch. Check the space before retrying.");
      } catch (e) {
        notify({ title: `Couldn't start ${label.toLowerCase()} for #${pr.number}`, body: String(e.message ?? e), level: "error", timeout: 8000, ...back });
      } finally {
        this.opening = null;
        cx.notify();
      }
    });
  }

  // "loader" is the shared busy ring (same as the tab bar, agents list and Ship bar).
  icon(name, color, size = 14) {
    if (name === "loader") return ring(theme(), size);
    return svg(ICON(name)).size(size).flex_none().text_color(color);
  }

  row(pr, t, where) {
    const look = prLook(pr), { status, progress } = signals(pr);
    const here = pr.headRefName === this.branch, open = this.expanded === pr.number;
    return listRow(t, `pr-${pr.number}`, { selected: here, open, onClick: (_e, cx) => this.toggle(this.rowKey(pr), cx) })
      // An open row shows its whole title here, so the details do not repeat it.
      .child(h_flex().gap(8).when(open, (e) => e.items_start()).when(!open, (e) => e.items_center()).min_w(0)
        .child(this.icon(look.icon, t[look.color] ?? t.muted, 13).when(open, (e) => e.mt(4)))
        .child(div().flex_1().min_w(0).when(open, (e) => e.whitespace_normal()).when(!open, (e) => e.truncate()).text_color(t.foreground).child(pr.title))
        .when(status.hold, (e) => e.child(badge(t, "On hold", t.blocked))))
      // The bar is part of the second line's block: the details stay the third one.
      .child(v_flex().gap(3).child(h_flex().pl(21).gap(6).items_center().min_w(0).text_size(11).text_color(t.dim)
        .child(div().id(`pr-n-${pr.number}`).flex_none().text_color(t.muted).rounded(4).px(2).hover((s) => s.bg(t.raised)).tooltip("Copy link")
          .on_click((_e, cx) => { cx.stop_propagation(); cx.write_to_clipboard(pr.url); notify({ title: `#${pr.number} link copied`, body: pr.url, level: "info", timeout: 2000 }); })
          .child(`#${pr.number}`))
        .child(div().min_w(0).truncate().child(pr.author?.login ?? ""))
        .child(div().flex_none().child(`· ${ago(pr.updatedAt)}`))
        .when(here, (e) => e.child(div().flex_none().text_color(t.accent).child("· this branch")))
        .child(div().flex_1())
        .when(!here, (e) => {
          const path = this.trees[localBranch(pr)], look = treeLook(path, spaceAt(path, where, Object.values(this.trees))), busy = this.opening === pr.number;
          return e.child(div().id(`pr-tree-${pr.number}`).flex_none().rounded(4).p(2).hover((s) => s.bg(t.raised)).tooltip(look.tip)
            .on_click((_e, cx) => { cx.stop_propagation(); this.worktree(pr, cx); })
            .child(this.icon(busy ? "loader" : look.icon, t[look.color], 12)));
        })
        .child(dot(t, status))
        .child(div().flex_none().text_color(t.ansi2).child(`+${pr.additions}`))
        .child(div().flex_none().text_color(t.ansi1).child(`−${pr.deletions}`)))
        .when(Boolean(progress), (e) => e.child(progressBar(t, `pr-progress-${pr.number}`, progress).pl(21))))
      .when(open, (e) => e.child(this.details(pr, here, t, where)));
  }

  // An open row: where the PR lives, what it waits on, then its actions.
  details(pr, here, t, where) {
    const n = checkCounts(pr.statusCheckRollup), review = reviewLook(pr.reviewDecision);
    const asked = (pr.reviewRequests ?? []).map((r) => r.login ?? r.name ?? r.slug).filter(Boolean);
    const path = this.trees[localBranch(pr)], space = spaceAt(path, where, Object.values(this.trees)), look = treeLook(path, space);
    // The ring is on the button that was clicked, not on each one.
    const busy = (id) => (this.opening === pr.number || this.asking === pr.number) && this.button === id;
    const line = (icon, ...kids) => h_flex().gap(6).items_center().min_w(0).child(this.icon(icon, t.dim, 12)).children(kids);
    const checks = [[n.fail, "failed", "ansi1"], [n.pending, "running", "ansi3"], [n.pass, "passed", "ansi2"]].filter(([k]) => k)
      .map(([k, what, color], i) => div().flex_none().text_color(t[color]).child(`${i ? "· " : ""}${k} ${what}`));
    const act = (id, icon, label, options) => button(t, `pr-${id}-${pr.number}`, label, { icon: ICON(icon), busy: busy(id), ...options });
    return v_flex().pl(21).pt(6).gap(8).text_size(11).text_color(t.muted)
      .child(v_flex().gap(3)
        .child(line("git-branch", div().min_w(0).truncate().child(`${pr.headRefName} → ${pr.baseRefName}`)))
        .child(line("folder", div().min_w(0).truncate().child(here ? "Checked out here" : path ? `${tilde(path)}${space ? "" : " · no space open"}` : "No worktree yet"))))
      .child(v_flex().gap(3)
        .child(line("square-check", ...(checks.length ? checks : [div().child("No checks")])))
        .child(line("message-square", div().flex_none().when(Boolean(review), (e) => e.text_color(t[review?.color] ?? t.muted)).child(review?.label ?? "No review yet"),
          ...(asked.length ? [div().min_w(0).truncate().child(`· asked: ${asked.join(", ")}`)] : [])))
        .when((pr.labels ?? []).length > 0, (e) => e.child(line("circle-dot", div().min_w(0).truncate().child(pr.labels.map((l) => l.name).join(", "))))))
      .child(h_flex().gap(6).flex_wrap()
        .child(act("review", "rocket", "Review", { color: t.ansi2, onClick: (_e, cx) => this.askAgent(pr, cx) }))
        .children(canFix(pr) ? Object.entries(FIX_ACTIONS).map(([action, label]) =>
          act(`fix-${action}`, action === "checks" ? "square-check" : "message-square", label, { color: t.ansi3, onClick: (_e, cx) => this.askAgent(pr, cx, action) })) : [])
        .when(!here, (e) => e.child(act("open-tree", look.icon, space ? "Space" : path ? "Open" : "Worktree", { onClick: (_e, cx) => this.worktree(pr, cx) })))
        .child(act("github", "external-link", forgeOf(pr.url), { onClick: (_e, cx) => cx.open_url(pr.url) }))
        .child(act("copy", "copy", "Copy", { onClick: (_e, cx) => { cx.write_to_clipboard(pr.url); notify({ title: `#${pr.number} link copied`, body: pr.url, level: "info", timeout: 2000 }); } })));
  }

  countLabel() { return this.scope === "all" ? String(this.queueRows.length) : `${this.total ?? this.prs.length} open`; }
  running() { return Boolean(this.scope === "all" ? this.queueRequest : this.loading); }

  emptyText() {
    return this.error || (this.loading ? "Loading pull requests…" : this.filter === "all" ? "No open pull requests" : this.filter === "mine" ? "No open pull requests of yours" : "Nothing waiting for your review");
  }

  body(t) { return [this.scopes(t), ...(this.scope === "all" ? [this.queue(t)] : this.list(t))]; }
}
