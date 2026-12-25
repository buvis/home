// Pull requests: every open PR in the repo, in the side panel. A row opens to
// its details and actions (worktree, GitHub, copy link); its number copies the
// link; its branch button opens the PR in a worktree space. This branch's PR
// is marked.
//
// Its logic (checks, worktrees, spaces) is in prs.js. data.js is a managed
// copy: edit mods/ship-it/data.js, then run bin/sync-lib.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { exec, appHome, shared, setShared, notify, theme, nextCommand, run, checking, spaces, panes, machines } from "herdr";
import { READ, location, ago, prLook, reviewLook, panelShown, Recent, tilde, forgeOf, backTo } from "./data.js";
import { installedAgents, openIn, openRoster, agentArgv, ring } from "./buvis-lib.js";
import { checkState, checkCounts, localBranch, worktrees, addWorktree, places, spaceAt, showSpace, treeLook } from "./prs.js";
import { queueTargets, readQueue } from "./pr-queue.js";
import { FIX_ACTIONS, canFix, loadFixTask, fixCheckoutMatches, findFixAgent } from "./pr-actions.js";
const GH = () => `${appHome()}/bin/ghx`; // gh, with Bitbucket Cloud support

const ICON = (name) => `mods/ship-it/icons/${name}.svg`;
const FIELDS = "number,title,author,isDraft,state,url,headRefName,headRefOid,isCrossRepository,labels,baseRefName,reviewDecision,reviewRequests,updatedAt,additions,deletions,statusCheckRollup";
const QUEUE_FIELDS = "number,title,url,updatedAt,headRefOid,statusCheckRollup";
const FILTERS = [["all", "All"], ["mine", "Mine"], ["review", "To review"]];
const SEARCH = { all: "sort:updated-desc", mine: "author:@me sort:updated-desc", review: "review-requested:@me sort:updated-desc" };
const PAGE = 10;
const PICK = "roster.pick.prs"; // shared: the agent chosen in the popup (mods/roster), { key, unbound, at }
// All open PRs, counted without fetching them (gh fills in {owner} and {repo}).
const TOTAL = "query($owner:String!,$name:String!){repository(owner:$owner,name:$name){pullRequests(states:OPEN){totalCount}}}";

// What a review agent is told (local addition, as the Issues panel starts agents on issues).
const reviewTask = (pr) => `Review pull request #${pr.number}: ${pr.title}\n${pr.url}\n\n` +
  `You are in its checkout, on branch ${localBranch(pr)}; the base branch is ${pr.baseRefName}. Read the diff against the base (\`gh pr diff ${pr.number}\`) and the code around it. ` +
  `Report findings by severity, each with file and line and a concrete failure. This is an independent review: do not change code, push, or post comments unless asked.`;

const CHECK = { fail: ["circle-x", "ansi1", "Checks failing"], pending: ["circle-dot", "ansi3", "Checks running"], pass: ["circle-check", "ansi2", "Checks passed"] };

export default class PullRequests extends View {
  init(_p, cx) {
    this.prs = []; this.filter = "all"; this.last = null; this.limit = PAGE; this.trees = {};
    this.scope = "space"; this.queueFilter = "open"; this.queueRows = [];
    this.expanded = null; // the PR whose details show
    this.pickSeen = shared(PICK)?.at; // the agent popup's last answer, already handled
    // Last list per folder: switching back shows it at once.
    this.memo = new Recent(12);
    this.bumpSeen = shared("ship-it.bump"); // the bar saw a PR or an issue appear, merge or close: ask again
    if (checking()) return;
    this.refresh(cx);
    cx.timer.every(60000, (cx) => this.refresh(cx));
    cx.spawn(async (cx) => { for (;;) { this.command(await nextCommand(), cx); cx.notify(); } });
  }

  // ship-it-prs.more, .refresh, .all, .mine, .review, .worktree-<n>, .details-<n>: bindable to keys.
  command(name, cx) {
    const c = String(name).replace(/^ship-it-prs[.:]/, ""), n = /^worktree[-:](\d+)$/.exec(c)?.[1];
    if (n) { const pr = this.prs.find((p) => p.number === Number(n)); if (pr) this.worktree(pr, cx); }
    else if (/^details[-:]\d+$/.test(c)) { const d = Number(c.split(/[-:]/)[1]); this.expanded = this.expanded === d ? null : d; }
    else if (c === "more") { if (this.more) this.loadMore(cx); }
    else if (c === "refresh") this.refresh(cx, true);
    else if (c === "all-spaces" || c === "this-space") this.setScope(c === "all-spaces" ? "all" : "space", cx);
    else if (SEARCH[c]) this.pick(c, cx);
  }

  key() {
    this.last = location(this.last);
    return JSON.stringify([this.last.cwd, this.last.on]);
  }

  // Hidden, it only notes that it is out of date; showing it catches up.
  shown() { return panelShown("ship-it-prs"); }

  // From render (rendering), the spinner shows in this same render: a notify
  // there is refused ("not allowed during the render phase").
  refresh(cx, force, rendering) {
    if (!this.shown()) { this.stale = true; return; }
    if (this.scope === "all") return this.refreshQueue(cx, rendering);
    // A load that never came back (its task dropped) blocks for 30 s at most.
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
        // The newest by update, a page at a time; the filters are GitHub searches,
        // so Mine and To review aren't limited to the page already loaded.
        const [list, total, branch, trees] = await Promise.all([
          exec(GH(),["pr", "list", "--state", "open", "--limit", String(limit), "--search", SEARCH[filter], "--json", FIELDS], { cwd: root, on }),
          exec(GH(),["api", "graphql", "-F", "owner={owner}", "-F", "name={repo}", "-f", `query=${TOTAL}`, "--jq", ".data.repository.pullRequests.totalCount"], { cwd: root, on }).catch(() => null),
          exec("git", [...READ, "branch", "--show-current"], { cwd: root, on }),
          worktrees(root, on),
        ]);
        if (this.key() !== context) { this.stale ||= this.loading === started; return; }
        if (this.filter !== filter) return;
        if (list.code !== 0) {
          const err = (list.stderr || "").toLowerCase();
          this.error = err.includes("no git remote") || err.includes("no default remote") ? "No supported remote" : err.includes("auth") ? "gh is not logged in" : (list.stderr || "gh failed").trim().split("\n")[0];
          this.root = root; this.prs = []; return;
        }
        this.root = root; this.on = on; this.branch = branch.stdout.trim() || null; this.trees = trees;
        this.prs = JSON.parse(list.stdout || "[]");
        this.more = this.prs.length >= limit;
        const n = Number(total?.stdout?.trim());
        if (total?.code === 0 && total.stdout.trim() && Number.isFinite(n)) this.total = n;
        this.error = null;
        this.memo.set(memo, { root, on, branch: this.branch, trees, prs: this.prs, more: this.more, total: this.total, limit });
        // Shared state redraws every mod: write it only when it changes.
        const count = this.total ?? this.prs.length, was = shared("ship-it.prs");
        if (was?.root !== root || (was?.on ?? null) !== (on ?? null) || was?.count !== count) setShared("ship-it.prs", { root, on: on ?? null, count });
      } catch (e) { if (this.key() === context) this.error = String(e); else this.stale ||= this.loading === started; }
      finally { if (this.loading === started) this.loading = 0; cx.notify(); }
    });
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

  scopeButton(id, label, selected, click, t) {
    return div().id(id).h(24).px(8).flex().items_center().rounded(6).cursor_pointer().text_size(12)
      .when(selected, (e) => e.bg(t.selected).text_color(t.foreground)).when(!selected, (e) => e.text_color(t.muted).hover((s) => s.bg(t.hover)))
      .on_click((_e, cx) => click(cx)).child(label);
  }

  scopes(t) {
    return h_flex().flex_none().px(10).py(6).gap(4).border_b(1).border_color(t.border)
      .child(this.scopeButton("prs-this-space", "This space", this.scope === "space", (cx) => this.setScope("space", cx), t))
      .child(this.scopeButton("prs-all-spaces", "All spaces", this.scope === "all", (cx) => this.setScope("all", cx), t));
  }

  queue(t) {
    const empty = this.queueRequest ? "Loading pull requests…" : this.queueErrors?.length ? "No results from the repositories that loaded"
      : { open: "No open pull requests", review: "No review requests found", failed: "No failing checks found" }[this.queueFilter];
    const filters = [["open", "Open"], ["review", "To review"], ["failed", "Failing checks"]];
    return v_flex().flex_1().min_h(0)
      .child(h_flex().px(10).py(6).gap(4).border_b(1).border_color(t.border).children(filters.map(([filter, label]) =>
        this.scopeButton(`queue-${filter}`, label, filter === this.queueFilter, (cx) => { this.queueFilter = filter; this.refreshQueue(cx); }, t))))
      .child(v_flex().id("prs-queue").flex_1().min_h(0).overflow_y_scrollbar().p(6).gap(3)
        .children(this.queueRows.map((pr) => h_flex().id(`queue-${pr.key}`).gap(6).px(8).py(5).rounded(5).items_center().hover((s) => s.bg(t.hover))
          .child(v_flex().flex_1().min_w(0)
            .child(div().id(`queue-link-${pr.key}`).truncate().cursor_pointer().tooltip("Open pull request").on_click((_e, cx) => cx.open_url(pr.url)).child(`#${pr.number} ${pr.title}`))
            .child(div().truncate().text_size(11).text_color(t.dim).child([pr.repo.name, pr.repo.on, ago(pr.updatedAt)].filter(Boolean).join(" · "))))
          .child(div().id(`queue-space-${pr.key}`).p(3).cursor_pointer().tooltip("Go to repository space").on_click(() => run("space.select", { id: pr.repo.space }))
            .child(this.icon("folder", t.muted, 14)))))
        .when(!this.queueRows.length, (e) => e.child(div().p(8).text_color(t.dim).child(empty)))
        .when(Boolean(this.queueErrors?.length), (e) => e.child(div().p(8).text_color(t.blocked).child(`Incomplete results for ${this.queueErrors.join(", ")}`)))
        .when(this.gitLabSkipped > 0, (e) => e.child(div().p(8).text_color(t.dim).child("This queue covers GitHub and Bitbucket. GitLab projects are excluded.")))
        .when(this.queueLimited, (e) => e.child(div().p(8).text_color(t.dim).child("Limited to 50 results per repository."))));
  }

  memoKey() { return `${this.context}#${this.filter}`; }

  // This folder and filter's last list, or nothing: shown while it loads.
  recall() {
    this.root = null; this.prs = []; this.error = null; this.branch = null; this.more = false; this.total = null; this.trees = {}; this.pickingFor = null;
    const m = this.memo.get(this.memoKey());
    if (m) Object.assign(this, m);
  }

  pick(filter, cx) {
    if (filter === this.filter) return;
    const total = this.total;
    this.filter = filter; this.limit = PAGE; this.recall(); this.total ??= total;
    this.refresh(cx, true);
  }

  loadMore(cx) {
    if (this.loading) return;
    this.limit = this.prs.length + PAGE;
    this.refresh(cx, true);
  }

  // Lists the agents installed now (Herdr keeps that check for a minute), then opens the agent
  // popup (mods/roster). `fix`: a key of FIX_ACTIONS, or null for a review. The choice comes back
  // in shared PICK. A step away from the PR clears `pickingFor`, so no popup opens for it then.
  askAgent(pr, cx, fix = null) {
    if (this.opening || this.asking || !this.root) return;
    const on = this.on, back = backTo();
    this.asking = this.pickingFor = pr.number; this.picks = null; cx.notify();
    cx.spawn(async (cx) => {
      try {
        const agents = await installedAgents(on);
        if (this.opening || this.pickingFor !== pr.number) return; // while a worktree opens, an answer would start nothing
        this.picks = { agents, fix };
        openRoster({ title: `${FIX_ACTIONS[fix] ?? "Review"} #${pr.number} with`, reply: PICK,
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
      if (picks.fix) this.startFix(pr, picks.fix, agent, cx, pick.unbound);
      else this.worktree(pr, cx, agent, pick.unbound);
    });
  }

  // Open the PR in its worktree space: the one there is, else a new checkout.
  // With an agent: start it there on a review, in a new tab. `unbound`: without the sandbox.
  worktree(pr, cx, agent, unbound = false) {
    this.pickingFor = null; // the person chose this: a popup that still comes, or its answer, is out of date
    if (this.opening || !this.root) return;
    const root = this.root, on = this.on, branch = localBranch(pr), here = pr.headRefName === this.branch, back = backTo();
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
    const tab = `#${pr.number} ${label} · ${agent.name} · ${pr.headRefOid.slice(0, 12)}${unbound ? " · no sandbox" : ""}`;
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
    const look = prLook(pr), review = reviewLook(pr.reviewDecision), check = CHECK[checkState(pr.statusCheckRollup)];
    const here = pr.headRefName === this.branch;
    return v_flex().id(`pr-${pr.number}`).flex_none().px(10).py(7).gap(3).rounded(7).cursor_pointer()
      .when(here, (e) => e.bg(t.selected)).hover((s) => s.bg(t.hover))
      .when(this.expanded === pr.number, (e) => e.bg(t.hover))
      .on_click((_e, cx) => { this.expanded = this.expanded === pr.number ? null : pr.number; this.pickingFor = null; cx.notify(); })
      .child(h_flex().gap(8).items_center().min_w(0)
        .child(this.icon(look.icon, t[look.color] ?? t.muted, 13))
        .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(pr.title))
        .when(Boolean(check), (e) => e.child(div().id(`pr-check-${pr.number}`).flex_none().tooltip(check[2]).child(this.icon(check[0], t[check[1]], 13)))))
      .child(h_flex().pl(21).gap(6).items_center().min_w(0).text_size(11).text_color(t.dim)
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
        .when(Boolean(review) && pr.reviewDecision !== "REVIEW_REQUIRED", (e) => e.child(div().flex_none().text_color(t[review.color]).child(review.label)))
        .child(div().flex_none().text_color(t.ansi2).child(`+${pr.additions}`))
        .child(div().flex_none().text_color(t.ansi1).child(`−${pr.deletions}`)))
      .when(this.expanded === pr.number, (e) => e.child(this.details(pr, here, t, where)));
  }

  // An open row: what the PR is and what it waits on, then its actions.
  details(pr, here, t, where) {
    const n = checkCounts(pr.statusCheckRollup), review = reviewLook(pr.reviewDecision);
    const asked = (pr.reviewRequests ?? []).map((r) => r.login ?? r.name ?? r.slug).filter(Boolean);
    const path = this.trees[localBranch(pr)], space = spaceAt(path, where, Object.values(this.trees)), look = treeLook(path, space), busy = this.opening === pr.number;
    const fix = canFix(pr) && this.fixMode?.url === pr.url ? this.fixMode.action : null;
    const line = (icon, ...kids) => h_flex().gap(6).items_center().min_w(0).child(this.icon(icon, t.dim, 12)).children(kids);
    const checks = [[n.fail, "failed", "ansi1"], [n.pending, "running", "ansi3"], [n.pass, "passed", "ansi2"]].filter(([k]) => k)
      .map(([k, what, color], i) => div().flex_none().text_color(t[color]).child(`${i ? "· " : ""}${k} ${what}`));
    const button = (id, icon, label, primary, click) => h_flex().id(`pr-${id}-${pr.number}`).h(26).px(9).gap(6).items_center().flex_none().rounded(6).cursor_pointer().text_size(12)
      .when(primary, (e) => e.bg(t.accent).text_color(t.background)).when(!primary, (e) => e.border_1().border_color(t.border).text_color(t.foreground).hover((s) => s.bg(t.raised)))
      .on_click((_e, cx) => { cx.stop_propagation(); click(cx); })
      .child(this.icon(icon, primary ? t.background : t.muted, 12)).child(label);
    return v_flex().pl(21).pt(6).gap(5).text_size(11).text_color(t.muted)
      .child(div().text_size(12).text_color(t.foreground).child(pr.title))
      .child(line("git-branch", div().min_w(0).truncate().child(`${pr.headRefName} → ${pr.baseRefName}`)))
      .child(line("square-check", ...(checks.length ? checks : [div().child("No checks")])))
      .child(line("message-square", div().flex_none().when(Boolean(review), (e) => e.text_color(t[review?.color] ?? t.muted)).child(review?.label ?? "No review yet"),
        ...(asked.length ? [div().min_w(0).truncate().child(`· asked: ${asked.join(", ")}`)] : [])))
      .when((pr.labels ?? []).length > 0, (e) => e.child(line("circle-dot", div().min_w(0).truncate().child(pr.labels.map((l) => l.name).join(", ")))))
      .child(line("folder", div().min_w(0).truncate().child(here ? "Checked out here" : path ? `${tilde(path)}${space ? "" : " · no space open"}` : "No worktree yet")))
      .when(canFix(pr), (e) => e.child(h_flex().gap(4).flex_wrap()
        .children([[null, "Review"], ...Object.entries(FIX_ACTIONS)].map(([action, label]) =>
          this.scopeButton(`pr-action-${action ?? "review"}-${pr.number}`, label, action === (fix || null), (cx) => {
            cx.stop_propagation();
            this.fixMode = { url: pr.url, action };
            cx.notify();
          }, t)))))
      .child(h_flex().pt(3).gap(6).flex_wrap()
        .child(button("review", busy || this.asking === pr.number ? "loader" : "rocket", fix ? "Fix" : "Review", true, (cx) => this.askAgent(pr, cx, fix)))
        .when(!here, (e) => e.child(button("open-tree", busy ? "loader" : look.icon, space ? "Space" : path ? "Open" : "Worktree", false, (cx) => this.worktree(pr, cx))))
        .child(button("github", "external-link", forgeOf(pr.url), false, (cx) => cx.open_url(pr.url)))
        .child(button("copy", "copy", "Copy", false, (cx) => { cx.write_to_clipboard(pr.url); notify({ title: `#${pr.number} link copied`, body: pr.url, level: "info", timeout: 2000 }); })));
  }

  render(cx) {
    this.takePick(cx);
    const show = shared("runway.show");
    if (show?.kind === "pr" && show.at !== this.showSeen && Date.now() - show.at < 5000) {
      this.showSeen = show.at;
      if (this.scope === "all") this.stale = true;
      this.scope = "space";
      this.queueRequest = null;
      // Mine / To review may not hold the item: list them all. No pick(), it notifies.
      if (this.filter !== "all") { this.filter = "all"; this.limit = PAGE; this.recall(); this.stale = true; }
      this.expanded = show.number; this.pickingFor = null;
    }
    const bump = shared("ship-it.bump");
    if (bump !== this.bumpSeen) { this.bumpSeen = bump; if (this.shown()) this.refresh(cx, true, true); else this.stale = true; }
    if (this.shown() && (this.stale || (this.scope === "all"
      ? JSON.stringify([this.queueFilter, queueTargets(spaces(), panes(), machines())]) !== this.queueKey
      : this.key() !== this.context))) this.refresh(cx, false, true);
    const t = theme(), list = this.prs, where = list.length ? places(this.on) : [];
    const empty = this.error || (this.loading ? "Loading pull requests…" : this.filter === "all" ? "No open pull requests" : this.filter === "mine" ? "No open pull requests of yours" : "Nothing waiting for your review");
    return v_flex().id("ship-it-prs").size_full().min_h(0).rounded(10).overflow_hidden().bg(t.background).border_1().border_color(t.border).text_color(t.foreground).text_size(13)
      .child(h_flex().h(42).flex_none().px(14).gap(8).items_center().border_b(1).border_color(t.border)
        .child(div().font_semibold().whitespace_nowrap().child("Pull requests"))
        .child(div().px(5).py(1).rounded(4).border_1().border_color(t.border).text_size(10).text_color(t.muted).whitespace_nowrap()
          .child(this.scope === "all" ? String(this.queueRows.length) : `${this.total ?? this.prs.length} open`))
        .child(div().flex_1())
        .child(div().id("prs-refresh").size(22).flex_none().flex().items_center().justify_center().rounded(5).cursor_pointer().hover((s) => s.bg(t.hover)).tooltip("Refresh")
          .on_click((_e, cx) => this.refresh(cx, true)).child(this.icon((this.scope === "all" ? this.queueRequest : this.loading) ? "loader" : "refresh-cw", t.dim, 12))))
      .child(this.scopes(t))
      .when(this.scope === "all", (e) => e.child(this.queue(t)))
      .when(this.scope === "space", (e) => e.child(h_flex().flex_none().px(10).py(8).gap(4).border_b(1).border_color(t.border).children(FILTERS.map(([id, label]) => {
        const on = this.filter === id;
        return div().id(`prs-filter-${id}`).h(24).px(9).flex().items_center().rounded(6).cursor_pointer().text_size(12)
          .when(on, (e) => e.bg(t.selected).text_color(t.foreground)).when(!on, (e) => e.text_color(t.muted).hover((s) => s.bg(t.hover)))
          .on_click((_e, cx) => this.pick(id, cx)).child(label);
      })))
      .child(v_flex().id("prs-list").flex_1().min_h(0).overflow_y_scrollbar().p(6).gap(2)
        .children(list.map((pr) => this.row(pr, t, where)))
        .when(this.more && list.length > 0, (e) => e.child(div().id("prs-more").mx(4).my(6).h(28).flex_none().flex().items_center().justify_center().rounded(7)
          .border_1().border_color(t.border).text_size(12).text_color(t.muted).cursor_pointer().hover((s) => s.bg(t.hover))
          .on_click((_e, cx) => this.loadMore(cx)).child(this.loading ? "Loading…" : `Load ${PAGE} more`)))
        .when(!list.length, (e) => e.child(div().p(8).text_color(t.dim).child(empty)))));
  }
}
