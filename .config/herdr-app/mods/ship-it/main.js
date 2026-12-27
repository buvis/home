// Ship it: a fixed strip under the tab bar that says where the work is (the
// folder, and what the pull request waits on: checks, threads, review) and takes it from there
// to shipped. On the right: the PR button (number and state) opens the
// ship-it-review pane, PRs the repo's open pull requests, and Ship merges this one (after a
// confirm). Checks, threads and the review beside the branch open the review
// too. It follows the focused pane.

import { View, div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { theme, run, layout, agents, shared, setShared, spaces, panes, focused, watchFolder, exec, appHome, openOverlay, closeOverlay, nextCommand, notify, checking, window } from "herdr";
import { ring } from "./buvis-lib.js";
import { cleanupPlan, removeCheckout, checkTerminals } from "./cleanup.js";
import { mergeBlock } from "./blocked.js";
import { READ, location, gitFacts, prFacts, PR_DETAIL, checks, threads, tally, baseRef, prLook, reviewLook, forgeOf, Recent, createPr, creatingPr } from "./data.js";
const COUNT_TTL = 5 * 60 * 1000; // the badges' counts are re-asked at most this often per repo
const GH = () => `${appHome()}/bin/ghx`; // gh, with Bitbucket Cloud support

const ICON = (name) => `mods/ship-it/icons/${name}.svg`;

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

// Files, additions and deletions from `git diff --numstat -z` plus untracked files.
function countStat(numstat, untracked) {
  let files = 0, add = 0, del = 0;
  for (const entry of numstat.split("\0")) {
    const [a, d, ...p] = entry.split("\t");
    if (!p.length) continue;
    files++; add += Number(a) || 0; del += Number(d) || 0;
  }
  return { files: files + untracked.split("\0").filter(Boolean).length, add, del };
}

// Uncommitted changes against HEAD (what the Changes panel shows first); null without a commit.
async function workStat(g) {
  const run = (args) => exec("git", [...READ, ...args], { cwd: g.root, on: g.on });
  const [num, untracked] = await Promise.all([run(["diff", "HEAD", "--numstat", "-z", "--no-renames"]), run(["ls-files", "--others", "--exclude-standard", "-z"])]);
  return num.code === 0 ? countStat(num.stdout, untracked.stdout) : null;
}

export default class ShipIt extends View {
  init(_props, cx) {
    this.cx = cx;
    this.loc = null; this.git = null; this.pr = null; this.checks = null; this.threads = null; this.stat = null;
    this.width = 1200; this.first = true;
    // Last facts per folder and per branch: a worktree you come back to shows at once.
    this.gits = new Recent(); this.prs = new Recent(); this.counts = new Recent(24); // open PRs and issues per repo
    if (checking()) return;
    this.refreshGit(cx);
    // A local repo's folder watch catches edits, so its poll is only a backstop.
    // watchAgents only samples statuses and acts when an agent stops: it runs hidden too.
    cx.timer.every(5000, (cx) => { this.watchAgents(cx); if (!this.back(cx)) return; if (this.loc?.on || !this.watched || (this.poll = (this.poll ?? 0) + 1) % 6 === 0) this.refreshGit(cx); });
    cx.timer.every(30000, (cx) => {
      if (!this.back(cx)) return;
      // Pending checks move fast; settled ones are polled gently.
      const pending = tally(this.checks).pending > 0;
      if (pending || this.waitsToMerge() || (this.tick = (this.tick ?? 0) + 1) % 4 === 0) this.refreshPr(cx);
    });
    cx.timer.every(60000, (cx) => { if (this.back(cx)) this.refreshCounts(cx); }); // checks its own 5-minute age limit
    // "ship-it.merge" comes back from the confirm dialog Ship opens.
    cx.spawn(async (cx) => { for (;;) { const c = await nextCommand(); if (c === "merge" || c === "ship-it.merge") this.merge(cx); if (c === "walkthrough" || c === "ship-it.walkthrough") this.readWalkthrough(cx); if (c === "cleanup" || c === "ship-it.cleanup") this.cleanup(cx); if (c === "ask-cleanup" || c === "ship-it.ask-cleanup") this.tryAskCleanup(cx); cx.notify(); } });
  }

  // Local edit: polls wait while the window is hidden (minimized, covered, on another
  // Space). After an absence longer than one PR poll, the first poll or render catches
  // up at once; a shorter one missed nothing, so a quick app switch asks GitHub nothing.
  back(cx) {
    if (window()?.visible === false) { this.hiddenAt ??= Date.now(); return false; }
    const away = this.hiddenAt ? Date.now() - this.hiddenAt : 0;
    this.hiddenAt = null;
    if (away >= 30000) { this.refreshGit(cx); this.refreshPr(cx); }
    return true;
  }

  // Git facts for the focused folder; a new repo or branch also refreshes the PR.
  refreshGit(cx) {
    // Cleanup runs git in this folder (index locks) and then removes it: a read now
    // would fail, drop the repo facts and make the bar blink. It refreshes when done.
    if (this.gitBusy || this.cleaning) return;
    const loc = location(this.loc), key = JSON.stringify([loc.cwd, loc.on]);
    if (key !== this.locKey) {
      const known = this.gits.get(key);
      this.locKey = key; this.loc = loc; this.git = known ?? null; this.first = !known; this.arrived = true; this.gone = false;
      this.restore(known ? this.branchOf(known) : null);
    }
    if (!loc.cwd) { this.first = false; return; }
    this.gitBusy = true;
    let changed = true;
    cx.spawn(async (cx) => {
      try {
        const facts = await gitFacts(loc.cwd, loc.on);
        if (key !== this.locKey) return;
        const was = this.git, branchKey = facts ? this.branchOf(facts) : null;
        if (facts) this.gits.set(key, facts);
        // Every redraw redraws the whole window: only notify when something shows differently.
        changed = this.first || JSON.stringify(was) !== JSON.stringify(facts);
        this.git = facts; this.gone = false;
        if (facts) this.refreshCounts(cx);
        const work = facts ? await workStat(facts).catch(() => null) : null;
        if (key !== this.locKey) return;
        if (JSON.stringify(work) !== JSON.stringify(this.work)) { this.work = work; changed = true; }
        // A push (the branch gained an upstream or sent its commits) is often followed by a PR:
        // look again now and a little later.
        if (was && facts && was.root === facts.root && was.branch === facts.branch && (was.upstream !== facts.upstream || facts.ahead < was.ahead)) this.afterPush(cx);
        if (facts && !loc.on && this.watched !== facts.root) this.watch(facts.root, cx);
        const arrived = this.arrived, moved = branchKey !== this.branchKey, known = branchKey && this.prs.get(branchKey);
        this.arrived = false;
        if (moved) { this.restore(branchKey); changed = true; }
        // Arriving shares what is known at once; it asks GitHub again for a new
        // branch, or when what is known is over 20 s old.
        if (arrived || moved) this.publish();
        if (branchKey && (moved || !known?.at || (arrived && Date.now() - known.at > 20000))) this.refreshPr(cx);
        else if (facts && (!this.stat || was?.dirty !== facts.dirty || was?.sha !== facts.sha)) this.refreshStat(cx);
      } catch {
        if (key !== this.locKey) return;
        this.git = null;
        // exec rejects in a folder that no longer exists (a removed worktree): say so.
        const gone = await exec("test", ["-d", loc.cwd], { on: loc.on }).then((r) => r.code !== 0, () => false);
        changed = gone !== this.gone; this.gone = gone;
      }
      finally { this.gitBusy = false; this.first = false; if (changed) cx.notify(); }
    });
  }

  watch(root, cx) {
    this.watched = root;
    cx.spawn(async (cx) => {
      try {
        while (this.watched === root) {
          await watchFolder(root);
          // A burst of writes (a build, an agent's edits) becomes one refresh.
          await cx.sleep(1000);
          if (this.watched === root) this.refreshGit(cx);
        }
      } catch { this.watched = null; }
    });
  }

  refreshPr(cx) {
    const g = this.git, key = this.branchKey;
    // One load per branch at a time; a load for a branch left behind doesn't block this one.
    if (!g || this.prBusy === key) return;
    this.prBusy = key;
    cx.spawn(async (cx) => {
      try {
        const pr = await prFacts(g.root, g.on, PR_DETAIL), ok = pr.kind === "ok";
        // A PR that appeared, merged or closed changes the PR badge now.
        const sig = (x) => (x?.kind === "ok" ? `${x.pr.number}:${x.pr.state}` : x?.kind), before = this.prs.get(key)?.pr;
        if (before && sig(before) !== sig(pr)) this.bumpCounts(cx);
        if (key === this.branchKey) this.pr = pr;
        const [list, threadList, base] = await Promise.all([
          ok ? checks(g.root, g.on) : null,
          ok ? threads(g.root, g.on, pr.pr).catch(() => []) : [],
          baseRef(g.root, g.on, pr.pr),
        ]);
        // Cached even when the branch was left meanwhile: going back shows it.
        const entry = { ...this.prs.get(key), pr, checks: list, threads: threadList, base: { ref: base, key }, at: Date.now() };
        this.prs.set(key, entry);
        if (key !== this.branchKey) return;
        this.pr = pr; this.checks = list; this.threads = threadList; this.base = entry.base;
        this.publish();
        await this.refreshStat(cx, key);
      } catch (e) { if (key === this.branchKey) this.pr = { kind: "unavailable", reason: String(e) }; }
      finally { if (this.prBusy === key) this.prBusy = null; cx.notify(); }
    });
  }

  // Files, additions and deletions on the branch since its base, uncommitted included.
  async refreshStat(cx, key = this.branchKey) {
    // The base belongs to the branch it was found for, never to the last repo.
    const g = this.git, base = this.base?.key === key ? this.base.ref : null;
    if (!g || !base) return;
    const run = (args) => exec("git", [...READ, ...args], { cwd: g.root, on: g.on });
    const mb = (await run(["merge-base", base, "HEAD"])).stdout.trim();
    if (!mb) return;
    const [num, untracked] = await Promise.all([run(["diff", mb, "--numstat", "-z", "--no-renames"]), run(["ls-files", "--others", "--exclude-standard", "-z"])]);
    if (key !== this.branchKey) return;
    const stat = { ...countStat(num.stdout, untracked.stdout), base };
    if (JSON.stringify(stat) === JSON.stringify(this.stat)) return;
    this.stat = stat;
    this.remember(key);
    cx.notify();
  }

  branchOf(g) { return `${g.on ?? ""}:${g.root}#${g.branch ?? g.sha}`; }

  // The branch's last PR facts, or nothing: shown until the refresh lands.
  restore(branchKey) {
    const c = branchKey ? this.prs.get(branchKey) : null;
    this.branchKey = branchKey;
    this.pr = c?.pr ?? null; this.checks = c?.checks ?? null; this.threads = c?.threads ?? null;
    this.stat = c?.stat ?? null; this.base = c?.base ?? null;
  }

  // Keeps `at` (when GitHub was last asked): its age decides the next ask on arrival.
  remember(key) {
    if (key !== this.branchKey) return;
    this.prs.set(key, { ...this.prs.get(key), pr: this.pr, checks: this.checks, threads: this.threads, stat: this.stat, base: this.base });
  }

  // Shares the PR (with its details, checks and threads) and the base with the
  // panels and the review, so they show it without asking gh again. Shared
  // state redraws every mod: written only when it changes.
  publish() {
    const g = this.git, p = this.pr;
    if (!g || !p) return;
    const base = this.base?.key === this.branchKey ? this.base.ref : null, now = shared("ship-it.base");
    if (base && (now?.root !== g.root || (now?.on ?? null) !== (g.on ?? null) || now?.ref !== base)) setShared("ship-it.base", { root: g.root, on: g.on ?? null, ref: base });
    const next = { root: g.root, on: g.on ?? null, branch: g.branch, kind: p.kind, pr: p.kind === "ok" ? p.pr : null, checks: this.checks, threads: this.threads };
    const was = shared("ship-it.pr"), { at, ...old } = was ?? {};
    if (JSON.stringify(old) !== JSON.stringify(next)) setShared("ship-it.pr", { ...next, at: Date.now() });
    this.published = Date.now();
  }

  panel() {
    const root = layout(), panel = find(root, "panel"), body = find(root, "panel-body");
    const has = (id) => Boolean(body?.children?.some((c) => c.id === id));
    return { panel, body, has, open: (id) => panel && !panel.hidden && body?.active === id };
  }

  togglePanel(id) {
    const p = this.panel();
    if (!p.has(id)) return;
    if (p.open(id)) run("layout.hide", { id: "panel" });
    else { run("layout.select", { stack: "panel-body", child: id }); run("layout.show", { id: "panel" }); }
  }

  // The review: in the side panel when the layout has a ship-it-review block
  // (a second click on the same tab closes it), else this tab's review pane,
  // else a new one to the right.
  openReview(tab) {
    const g = this.git, f = focused(), p = this.panel();
    if (!g) return;
    if (p.has("ship-it-review")) {
      const now = shared("ship-it.target");
      if (p.open("ship-it-review") && now?.tab === tab && now?.root === g.root) { run("layout.hide", { id: "panel" }); return; }
      setShared("ship-it.target", { root: g.root, on: g.on, tab, at: Date.now() });
      run("layout.select", { stack: "panel-body", child: "ship-it-review" }); run("layout.show", { id: "panel" });
      return;
    }
    if (!f) return;
    setShared("ship-it.target", { root: g.root, on: g.on, tab, at: Date.now() });
    const existing = panes().find((p) => p.mod === "ship-it-review" && p.tab === f.tab);
    if (existing) { run("pane.focus", { pane: existing.pane }); return; }
    // Split from a pane in the tab on screen: focus can still sit in another space's tab.
    const own = panes().find((p) => p.pane === f.pane && p.tab === f.tab);
    const from = own?.pane ?? panes().find((p) => p.tab === f.tab)?.pane;
    run("pane.split", { direction: "right", ...(from ? { pane: from } : {}), mod: "ship-it-review", props: { root: g.root, on: g.on, tab } });
  }

  // ---- shipping

  // Local edit: an open PR the forge won't merge yet is polled as fast as pending
  // checks, so a disabled Ship turns on by itself (a click can no longer re-ask).
  waitsToMerge() {
    const pr = this.pr?.pr;
    return Boolean(pr?.state === "OPEN" && mergeBlock(pr, this.checks));
  }

  // Why Ship can't merge now, or null when it can.
  shipBlock() {
    const p = this.pr;
    if (!p || p.kind === "unavailable") return p ? p.reason : "Loading…";
    if (p.kind !== "ok") return "No pull request for this branch";
    const pr = p.pr;
    if (pr.state === "MERGED") return "Already merged";
    if (pr.state === "CLOSED") return "The pull request is closed";
    if (pr.isDraft) return "Draft: mark it ready for review first";
    // Local edit: also off when branch rules block the merge (required checks, review, behind base).
    const why = mergeBlock(pr, this.checks);
    if (why) return why;
    if (this.merging) return "Merging…";
    return null;
  }

  // Asks first: what merges into what, how, and anything that looks wrong.
  async ship(cx) {
    const g = this.git;
    if (!g || !this.pr?.pr || this.shipBlock() || this.preparing) return;
    this.origin = focused()?.terminal ?? null;
    this.preparing = true; cx.notify();
    try { await this.confirmShip(cx, g); }
    catch (e) { this.say(cx, "error", "Ship failed to start", e?.message || String(e)); }
    finally { this.preparing = false; cx.notify(); }
  }

  async confirmShip(cx, g) {
    // The shown PR can be stale (a push from elsewhere moves its head): ask GitHub now,
    // so the dialog and --match-head-commit use the head that is really there.
    const fresh = await prFacts(g.root, g.on, PR_DETAIL);
    if (fresh.kind !== "ok") throw new Error(fresh.reason || "Could not read the pull request.");
    this.pr = fresh; this.remember(this.branchKey);
    const why = this.shipBlock();
    if (why) { this.say(cx, "error", "Can't ship", why); return; }
    const pr = fresh.pr;
    const r = await exec(GH(),["repo", "view", "--json", "squashMergeAllowed,mergeCommitAllowed,rebaseMergeAllowed"], { cwd: g.root, on: g.on }).catch(() => null);
    let allowed = {};
    try { allowed = JSON.parse(r?.stdout || "{}"); } catch {}
    const method = allowed.squashMergeAllowed !== false ? "squash" : allowed.mergeCommitAllowed ? "merge" : "rebase";
    const c = tally(this.checks), warn = [];
    if (c.fail + c.cancel) warn.push(`${c.fail + c.cancel} check${c.fail + c.cancel > 1 ? "s" : ""} failing`);
    if (c.pending) warn.push(`${c.pending} check${c.pending > 1 ? "s" : ""} still running`);
    if (pr.reviewDecision === "CHANGES_REQUESTED") warn.push("changes requested");
    else if (pr.reviewDecision === "REVIEW_REQUIRED") warn.push("not approved yet");
    const open = (this.threads ?? []).filter((th) => !th.resolved).length;
    if (open) warn.push(`${open} open thread${open > 1 ? "s" : ""}`);
    this.pendingMerge = { root: g.root, on: g.on, number: pr.number, sha: pr.headRefOid, method, at: Date.now() };
    const how = { squash: "Squash and merge", merge: "Merge", rebase: "Rebase and merge" }[method];
    // Local edit: ship-confirm in place of confirm, to offer the walkthrough first.
    this.confirmOverlay = openOverlay({ mod: "ship-confirm", kind: "dialog", width: 560, height: 260, props: {
      title: `Ship #${pr.number}?`,
      detail: `${how} ${pr.headRefName} into ${pr.baseRefName}.${warn.length ? ` Note: ${warn.join(", ")}.` : ""} Then use Clean up.`,
      folder: g.on ? null : g.root,
    } });
  }

  // Local edit: "Read walkthrough" of the Ship dialog comes back here ("ship-it.walkthrough"). This panel opens
  // the walkthrough, of the pull request that the dialog named, and asks it to start writing. The dialog does not
  // open it itself: opened by the dialog while it closed, the walkthrough's first commands got no answer (2026-12-27).
  // Merges nothing: the pending merge is dropped, and Ship asks again after the reading.
  // The Ship dialog stays open until this runs, so a command that gets lost (the first one after this mod's
  // files change) leaves the dialog there for a second click.
  // The walkthrough opens a moment after the Ship dialog is closed, not in the same callback: all three
  // walkthroughs that stalled were opened in the callback that closed that dialog.
  readWalkthrough(cx) {
    const m = this.pendingMerge;
    this.pendingMerge = null;
    if (!m || m.on) return;
    if (this.confirmOverlay) closeOverlay(this.confirmOverlay);
    this.confirmOverlay = null;
    cx.timer.after(250, () => openOverlay({ mod: "walkthrough", kind: "dialog", width: 0.74, height: 0.8, props: { folder: m.root, scope: "pr", pr: m.number, generate: true } }));
  }

  // Merges exactly the commit that was shown (--match-head-commit): a push in
  // between makes GitHub refuse rather than merge something unseen.
  merge(cx) {
    const m = this.pendingMerge, g = this.git;
    this.pendingMerge = null;
    if (!m || !g || Date.now() - m.at > 120000 || m.root !== g.root || this.merging) return;
    this.merging = true;
    cx.spawn(async (cx) => {
      try {
        const args = ["pr", "merge", String(m.number), `--${m.method}`, ...(m.sha ? ["--match-head-commit", m.sha] : [])];
        const r = await exec(GH(),args, { cwd: m.root, on: m.on });
        if (r.code === 0) {
          // Shows Clean up at once instead of Ship until gh's next answer lands.
          if (this.pr?.pr?.number === m.number) this.pr = { ...this.pr, pr: { ...this.pr.pr, state: "MERGED" } };
          this.say(cx, "info", `#${m.number} shipped`, `Merged on ${forgeOf(this.pr?.pr?.url)}`);
        }
        else this.say(cx, "error", `#${m.number} not merged`, (r.stderr || r.stdout || "gh failed").trim().split("\n").slice(-2).join(" "));
      } catch (e) { this.say(cx, "error", `#${m.number} not merged`, String(e)); }
      finally { this.merging = false; this.bumpCounts(cx); this.refreshPr(cx); cx.notify(); }
    });
  }

  askCleanup(cx) {
    const g = this.git, pr = this.pr?.pr;
    this.origin = focused()?.terminal ?? null;
    const why = !g?.worktree ? "This folder is not a linked worktree." : pr?.state !== "MERGED" ? "The pull request is not merged yet." : this.cleaning ? "Cleanup is already running." : null;
    if (why) { this.say(cx, "error", "Can't clean up", why); return; }
    this.pendingCleanup = { root: g.root, on: g.on, number: pr.number, sha: pr.headRefOid, branch: pr.headRefName, space: this.loc?.space, at: Date.now() };
    openOverlay({ mod: "confirm", kind: "dialog", width: 600, height: 260, props: {
      title: `Clean up #${pr.number}?`,
      detail: `Removes ${g.root} and branch ${pr.headRefName}, local and remote. Closes this space and its terminals. Uncommitted work or new commits stop it. The merged tip stays recoverable.`,
      command: { name: "ship-it.cleanup" },
    } });
  }

  // A click handler swallows throws: say what broke.
  tryAskCleanup(cx) {
    try { this.askCleanup(cx); } catch (e) { this.say(cx, "error", "Clean up failed to open", String(e?.stack ?? e)); }
  }

  // Errors land in the status bar's log (my-toast), info shows as a toast.
  // Both offer the terminal the ship or cleanup started from.
  say(_cx, level, title, body) {
    const terminal = this.origin ?? focused()?.terminal;
    notify({ level, title, body, ...(terminal ? { action: { name: "pane.focus", args: { terminal } } } : {}), ...(level === "error" ? {} : { timeout: 6000 }) });
  }

  cleanup(cx) {
    const target = this.pendingCleanup;
    this.pendingCleanup = null;
    const why = !target ? "No cleanup was confirmed in this window. Press Clean up again." : this.cleaning ? "Cleanup is already running." : Date.now() - target.at > 120000 ? "The confirmation expired after 2 minutes. Press Clean up again." : null;
    if (why) { this.say(cx, "error", "Cleanup not started", why); return; }
    this.cleaning = true;
    cx.spawn(async (cx) => {
      try {
        const plan = await cleanupPlan(exec, GH(), target);
        if (plan.sha !== target.sha || plan.branch !== target.branch) throw new Error("The checkout changed since confirmation.");
        const space = spaces().find((s) => s.id === target.space && (s.machine ?? null) === (target.on ?? null));
        if (!space) throw new Error("The original space is no longer available.");
        const tabs = new Set(space.tabs.map((t) => t.id));
        const machineTabs = new Set(spaces().filter((s) => (s.machine ?? null) === (target.on ?? null)).flatMap((s) => s.tabs.map((t) => t.id)));
        await checkTerminals(exec, plan.root, target.on, panes().filter((p) => machineTabs.has(p.tab) && p.terminal).map((p) => ({ cwd: p.cwd, own: tabs.has(p.tab) })));
        // Recheck after inspecting terminals, immediately before removing the checkout.
        const fresh = await cleanupPlan(exec, GH(), target);
        if (fresh.sha !== plan.sha || fresh.branch !== plan.branch || fresh.main !== plan.main || fresh.remoteUrl !== plan.remoteUrl || fresh.remoteRef !== plan.remoteRef) throw new Error("The checkout changed during cleanup.");
        const result = await removeCheckout(exec, fresh);
        run("space.close", { id: target.space, confirmed: true });
        this.say(cx, result.warning ? "error" : "info", result.warning ? "Cleanup incomplete" : `#${target.number} cleaned up`, result.warning || `Worktree and local/remote branch removed. Recovery: ${result.recovery}`);
      } catch (e) { this.say(cx, "error", "Cleanup stopped", e?.message || String(e ?? "") || "A command failed without saying why."); }
      finally { this.cleaning = false; this.bumpCounts(cx); this.refreshGit(cx); cx.notify(); }
    });
  }

  // ---- drawing

  spinner(t, size = 13) { return ring(t, size); }

  icon(name, color, size = 14) { return svg(ICON(name)).size(size).flex_none().text_color(color); }

  sep(t) { return div().w(1).h(16).mx(12).flex_none().bg(t.border); }

  // A clickable group: hover lifts it a little.
  group(id, t, el, onClick, tip) {
    return h_flex().id(id).h(28).px(6).gap(6).min_w(0).items_center().rounded(6)
      .when(Boolean(onClick), (e) => e.cursor_pointer().hover((s) => s.bg(t.hover)).on_click(onClick))
      .when(Boolean(tip), (e) => e.tooltip(tip))
      .child(el);
  }

  button(id, t, { icon, label, extra, on, onClick, tip, spin }) {
    return h_flex().id(id).h(26).px(9).gap(6).flex_none().items_center().rounded(6).cursor_pointer()
      .border_1().border_color(on ? t.accent : t.border).bg(on ? t.selected : t.background)
      .hover((s) => s.bg(t.hover)).on_click(onClick).when(Boolean(tip), (e) => e.tooltip(tip))
      .child(spin ? this.spinner(t) : this.icon(icon, on ? t.accent : t.muted, 13))
      .when(Boolean(label), (e) => e.child(div().text_color(t.foreground).child(label)))
      .children(extra ?? []);
  }

  // Ship: solid when it can merge, quiet with the reason when it can't.
  shipButton(t) {
    const block = this.shipBlock(), merged = this.pr?.pr?.state === "MERGED";
    if (merged && this.git?.worktree) return this.button("cleanup", t, {
      icon: "brush-cleaning", label: this.cleaning ? "Cleaning…" : "Clean up", spin: this.cleaning,
      onClick: (_e, cx) => this.tryAskCleanup(cx), tip: "Remove the merged worktree and local/remote branch",
    });
    return h_flex().id("ship").h(26).px(10).gap(6).flex_none().items_center().rounded(6).border_1()
      .when(!block, (e) => e.border_color(t.solid).bg(t.solid).cursor_pointer().hover((s) => s.opacity(0.88)).on_click((_e, cx) => cx.spawn(async (cx) => this.ship(cx))))
      .when(Boolean(block), (e) => e.border_color(t.border).bg(t.background))
      .tooltip(block ?? `Merge #${this.pr.pr.number} into ${this.pr.pr.baseRefName}`)
      .child(this.merging || this.preparing
        ? this.spinner(t)
        : this.icon(merged ? "git-merge" : "rocket", block ? t.dim : t.solid_foreground, 13))
      .child(div().text_color(block ? t.dim : t.solid_foreground).font_semibold().child(this.merging || this.preparing ? "Shipping…" : merged ? "Shipped" : "Ship"));
  }



  folder(t) {
    const g = this.git;
    const has = this.panel().has("files");
    return this.group("folder", t, h_flex().gap(6).min_w(0).items_center()
      .child(this.icon("folder", t.muted))
      .child(div().max_w(200).truncate().text_color(t.foreground).child(g?.repo || "Files"))
      .when(Boolean(this.gone), (e) => e.child(div().flex_none().text_color(t.ansi1).whitespace_nowrap().child("folder deleted"))),
      has && !this.gone ? () => this.togglePanel("files") : null,
      this.gone ? `${this.loc?.cwd} no longer exists (a removed worktree?). Close this space or cd elsewhere.` : "Files for the focused pane")
      // Right-click: the same Copy path / Copy branch name as the pane header and spaces.
      .on_mouse_down("right", (_e, cx) => {
        cx.stop_propagation();
        const full = g ? `${g.root}${g.sub}` : this.loc?.cwd;
        openOverlay({ mod: "my-menu", kind: "popup", width: 200, height: 90, props: { tab: "path", path: full, branch: g?.branch } });
      });
  }



  // Beside the folder: the uncommitted changes (files, +, −), else what the
  // branch changes since its base, else "clean"; a click toggles the Changes panel.
  workStat(t) {
    const w = this.work, b = this.stat, on = this.panel().open("changes");
    const base = (b?.base ?? "").replace(/^origin\//, "");
    const shown = w?.files ? w : b?.files ? b : null;
    const counts = (s) => [div().text_color(t.muted).child(`${s.files}`), div().text_color(t.ansi2).child(`+${s.add}`), div().text_color(t.ansi1).child(`−${s.del}`)];
    const kids = !w ? [] : !shown ? [div().text_color(t.dim).child("clean")]
      : shown === w ? counts(w) : [...counts(b), div().text_color(t.dim).child(`vs ${base}`)];
    const tip = !shown ? "No uncommitted changes" : shown === w ? `${w.files} uncommitted file${w.files > 1 ? "s" : ""}`
      : `Nothing uncommitted; ${b.files} file${b.files > 1 ? "s" : ""} changed since ${base}`;
    return this.group("work", t, h_flex().gap(5).flex_none().items_center().whitespace_nowrap()
      .child(this.icon("file-diff", on ? t.accent : t.muted, 13)).children(kids),
      () => this.togglePanel("changes"), tip);
  }

  // What the PR waits on, beside the folder: conflicts, open threads, the
  // review (its checks are a button on the right). Each opens the review. null when there is nothing to say.
  prSignals(t) {
    const p = this.pr;
    if (!p) return this.group("pr", t, div().text_color(t.dim).child("…"));
    if (p.kind === "unavailable") return this.group("pr", t, h_flex().gap(6).items_center().child(this.icon("git-pull-request", t.dim)).child(div().text_color(t.dim).child("PR service unavailable")), null, p.reason);
    if (p.kind === "none") return null;
    const pr = p.pr, review = reviewLook(pr.reviewDecision);
    const open = (this.threads ?? []).filter((th) => !th.resolved).length;
    const conflicted = pr.mergeable === "CONFLICTING" || pr.mergeStateStatus === "DIRTY";
    if (!conflicted && !open && !review) return null;
    return h_flex().gap(2).min_w(0).items_center()
      .when(conflicted, (e) => e.child(this.group("conflicts", t, h_flex().gap(4).items_center().text_color(t.ansi1).whitespace_nowrap()
        .child(this.icon("triangle-alert", t.ansi1, 12)).child("Conflicts"), () => this.openReview("overview"), `Conflicts with ${pr.baseRefName}`)))
      .when(open > 0, (e) => e.child(this.group("threads", t, h_flex().gap(4).items_center().text_color(t.accent)
        .child(this.icon("message-square", t.accent, 12)).child(String(open)), () => this.openReview("overview"), `${open} open review thread${open > 1 ? "s" : ""}`)))
      .when(Boolean(review), (e) => e.child(this.group("review", t, div().text_color(t[review.color] ?? t.muted).whitespace_nowrap().child(review.label), () => this.openReview("overview"))));
  }

  // How many PRs and issues are open, for the badges: asked without any panel
  // open: on arrival at a repo and then at most every five minutes. Capped at 100 ("100+").
  refreshCounts(cx, again) {
    const g = this.git;
    if (!g) return;
    const key = JSON.stringify([g.root, g.on ?? null]), have = this.counts.get(key);
    if (this.counting === key || (!again && have && Date.now() - have.at < this.countTtl())) return;
    this.counting = key;
    const run1 = async (cmd, args) => { try { const r = await exec(cmd, args, { cwd: g.root, on: g.on }); return r.code === 0 ? JSON.parse(r.stdout || "[]").length : null; } catch { return null; } };
    cx.spawn(async (cx) => {
      try {
        const url = (await exec("git", [...READ, "remote", "get-url", "origin"], { cwd: g.root, on: g.on })).stdout.trim();
        const gitlab = /gitlab/.test(url) && !/bitbucket\.org/.test(url);
        const [prs, issues] = await Promise.all([
          gitlab ? null : run1(GH(), ["pr", "list", "--state", "open", "--limit", "100", "--json", "number"]),
          gitlab ? run1("glab", ["issue", "list", "-F", "json", "--per-page", "100"]) : run1(GH(), ["issue", "list", "--state", "open", "--limit", "100", "--json", "number"]),
        ]);
        const was = this.counts.get(key);
        this.counts.set(key, { prs: prs ?? was?.prs ?? null, issues: issues ?? was?.issues ?? null, at: Date.now() });
        if (JSON.stringify([was?.prs, was?.issues]) !== JSON.stringify([prs ?? was?.prs, issues ?? was?.issues])) cx.notify();
      } finally { if (this.counting === key) this.counting = null; }
    });
  }

  // Something may have created, merged or closed a PR or an issue: forget what is known about every
  // repo (the others refresh on arrival), ask again for this one, and tell the open panels.
  bumpCounts(cx) {
    this.counts = new Recent(24);
    this.refreshCounts(cx, true);
    setShared("ship-it.bump", Date.now());
  }

  // After a push: look for the PR now, then twice more while an agent or a script makes it.
  afterPush(cx) {
    if (this.pushing) return;
    this.pushing = true;
    this.refreshPr(cx);
    cx.spawn(async (cx) => {
      try { for (const wait of [8000, 25000]) { await cx.sleep(wait); this.refreshPr(cx); this.bumpCounts(cx); } }
      finally { this.pushing = false; }
    });
  }

  // An agent that stops working (done, blocked, closed) may just have opened a PR or an issue.
  watchAgents(cx) {
    const now = new Map(agents().map((a) => [a.address, a.status])), was = this.agentStatus;
    this.agentStatus = now;
    if (!was) return;
    for (const [address, status] of was) if (status === "working" && now.get(address) !== "working") { this.bumpCounts(cx); this.refreshPr(cx); return; }
  }

  // Five minutes; a minute while an agent works in the shown space (it may open a PR or an issue any time).
  countTtl() {
    const space = spaces().find((s) => s.active)?.id;
    return agents().some((a) => a.space === space && a.status === "working") ? 60000 : COUNT_TTL;
  }

  // The count badge on a pill: nothing while the count is unknown, "0" once it is known to be none (dimmer).
  badge(t, n) {
    if (n == null) return null;
    const label = n >= 100 ? "100+" : String(n);
    return div().px(5).py(1).rounded(4).border_1().border_color(n ? t.accent : t.border)
      .bg(t.background).text_color(t.foreground).text_size(10).font_semibold().whitespace_nowrap().child(label);
  }

  countOf(what) {
    const g = this.git;
    return (g && this.counts.get(JSON.stringify([g.root, g.on ?? null]))?.[what]) ?? null;
  }

  // One look for the repo's buttons (PRs, Issues): a bordered pill that fills when its panel is open.
  repoPill(id, t, { icon, label, count, on, tip, click }) {
    return h_flex().id(id).h(26).px(9).gap(6).flex_none().items_center().rounded(6)
      .border_1().border_color(on ? t.accent : t.border).bg(on ? t.selected : t.background)
      .tooltip(tip).accessibility_label(tip)
      .when(Boolean(click), (e) => e.cursor_pointer().hover((s) => s.bg(t.hover)).on_click(click))
      .child(icon?.includes("/") ? svg(icon).size(13).flex_none().text_color(on ? t.accent : t.muted) : this.icon(icon, on ? t.accent : t.muted, 13))
      .when(Boolean(label) && this.width >= 900, (e) => e.child(div().font_semibold().text_color(t.foreground).whitespace_nowrap().child(label)))
      .when(count != null, (e) => e.child(this.badge(t, count)));
  }

  // Open PRs; a click toggles the PRs panel.
  repoButton(t) {
    const g = this.git, p = this.panel(), prs = p.has("ship-it-prs") && this.showPrs(), on = prs && p.open("ship-it-prs");
    return this.repoPill("repo", t, { icon: "git-pull-request", on, tip: `Open pull requests in ${g.repo}`, click: prs ? () => { this.togglePanel("ship-it-prs"); this.refreshCounts(this.cx, true); } : null,
      label: "PRs", count: prs ? this.countOf("prs") : null });
  }

  // Open issues; a click toggles the Issues panel.
  issuesButton(t) {
    const p = this.panel();
    if (!p.has("ship-it-issues") || !this.showPrs()) return null;
    const on = p.open("ship-it-issues"), g = this.git;
    return this.repoPill("issues", t, { icon: "circle-dot", on, tip: `Open issues in ${g.repo}`, click: () => { this.togglePanel("ship-it-issues"); this.refreshCounts(this.cx, true); },
      label: "Issues", count: this.countOf("issues") });
  }

  runwayButton(t) {
    const p = this.panel();
    if (!p.has("runway")) return null;
    const count = shared("runway.count");
    return this.repoPill("runway", t, { icon: "mods/runway/runway.svg", on: p.open("runway"),
      tip: "Open Runway", click: () => this.togglePanel("runway"),
      label: "Runway", count: count?.key === this.locKey ? count?.count : null });
  }

  // CI on the right, between the changes and PRs buttons: the PR's checks
  // as passed, failed and running counts. Opens the review on Checks.
  checksButton(t) {
    if (this.pr?.kind !== "ok" || !this.checks?.length) return null;
    const c = tally(this.checks), on = this.panel().open("ship-it-review") && shared("ship-it.target")?.tab === "checks";
    if (!(c.pass + c.fail + c.cancel + c.pending)) return null; // only skipped: nothing to count
    const count = (icon, n, col) => n > 0 ? h_flex().gap(3).items_center().text_color(col).child(this.icon(icon, col, 12)).child(String(n)) : null;
    return h_flex().id("checks").h(26).px(9).gap(8).flex_none().items_center().rounded(6).cursor_pointer()
      .border_1().border_color(on ? t.accent : t.border).bg(on ? t.selected : t.background).hover((s) => s.bg(t.hover))
      .tooltip(`CI: ${c.pass} passed · ${c.fail} failed · ${c.pending} running · ${c.skipping} skipped`).on_click(() => this.openReview("checks"))
      .children([count("circle-check", c.pass, t.ansi2), count("circle-x", c.fail + c.cancel, t.ansi1), count("circle-dot", c.pending, t.ansi3)].filter(Boolean));
  }

  // The PR number and state open its review. Hover shows the full title.
  prButton(t) {
    const p = this.pr;
    if (p?.kind === "none" && this.git && creatingPr(this.git.root, this.git.on, this.git.branch)) return h_flex().id("pr-create").h(26).px(9).gap(6).flex_none().items_center().rounded(6).border_1().border_color(t.border).bg(t.background)
      .child(this.spinner(t))
      .child(div().text_color(t.muted).child("Creating PR…"));
    if (p?.kind === "none") return this.button("pr-create", t, { icon: "git-pull-request", label: "Create PR", tip: "Open a pull request for this branch on the remote host",
      onClick: (_e, cx) => {
        const g = this.git;
        cx.spawn(async (cx) => { if (await createPr(g.root, g.on, g.branch)) this.refreshPr(cx); });
      } });
    if (p?.kind !== "ok") return null;
    const pr = p.pr, look = prLook(pr), color = t[look.color] ?? t.muted;
    const target = shared("ship-it.target"), on = this.panel().open("ship-it-review") && target?.root === this.git?.root && target?.tab !== "checks";
    // Local edit: an open PR the forge won't merge carries a "!" (red for conflicts) and says why on hover.
    const why = pr.state === "OPEN" ? mergeBlock(pr, this.checks) : null;
    return h_flex().id("pr").h(26).px(9).gap(6).flex_none().items_center().rounded(6).cursor_pointer()
      .border_1().border_color(on ? t.accent : t.border).bg(on ? t.selected : t.background).hover((s) => s.bg(t.hover))
      .tooltip(`#${pr.number} ${pr.title} · ${why ?? "open the review"}`).on_click(() => this.openReview("overview"))
      .child(this.icon(look.icon, color, 13))
      .child(div().flex_none().text_color(t.muted).child(`#${pr.number}`))
      .child(div().h(18).px(7).flex_none().flex().items_center().rounded(9).bg(color + "22").text_size(10.5).font_semibold().text_color(color).child(look.label))
      .when(Boolean(why), (e) => e.child(this.icon("triangle-alert", why.startsWith("Conflicts") ? t.ansi1 : t.ansi3, 13)));
  }

  // The PR list needs a GitHub remote.
  showPrs() { return this.pr?.kind !== "none" || this.pr.remote !== false; }

  // Open PRs, as the PR list last counted them for this repo.
  prCount() {
    const s = shared("ship-it.prs"), g = this.git;
    return s && g && s.root === g.root && (s.on ?? null) === (g.on ?? null) ? s.count : 0;
  }

  // Hidden outside a repo, without a remote, and on the default branch with no PR.
  showPr() {
    const g = this.git, p = this.pr;
    if (!g) return false;
    if (p?.kind !== "none") return true;
    const base = (this.base?.ref ?? "").replace(/^origin\//, "");
    return p.remote !== false && !g.detached && g.branch !== base && !["main", "master"].includes(g.branch);
  }

  render(cx) {
    // render runs on every focus and space change: follow the new folder now,
    // not at the next poll.
    const loc = location(this.loc);
    if (JSON.stringify([loc.cwd, loc.on]) !== this.locKey) this.refreshGit(cx);
    this.back(cx);
    const t = theme(), g = this.git, p = this.panel(), runway = this.runwayButton(t), issues = g && this.issuesButton(t);
    // Each is null when there is nothing to show (prButton while the PR loads).
    const signals = this.showPr() ? this.prSignals(t) : null, prButton = this.showPr() ? this.prButton(t) : null, checks = this.checksButton(t);
    return h_flex().id("ship-it").size_full().px(10).items_center().bg(t.chrome).border_b(1).border_color(t.border)
      .text_size(12).text_color(t.foreground).overflow_x_scrollbar()
      .on_size_change((size, cx) => { if (Math.abs(size.width - this.width) > 1) { this.width = size.width; cx.notify(); } })
      .child(h_flex().flex_none().items_center()
        .when(p.has("tab-notes"), e => e.child(this.repoPill("tab-notes", t, {
          icon: "mods/tab-notes/notes.svg", tip: "Notes for this tab", on: p.open("tab-notes"),
          click: () => this.togglePanel("tab-notes"),
        })))
        .child(this.loc?.cwd ? this.folder(t) : div().text_color(t.dim).child(this.first ? "…" : "No folder"))
        .when(Boolean(g) && p.has("changes"), (e) => e.child(this.workStat(t)))
        .when(Boolean(signals), (e) => e.child(this.sep(t)).child(signals.flex_none())))
      .child(div().flex_1())
      .when(Boolean(g || runway), (e) => e.child(h_flex().ml(8).gap(6).flex_none().items_center()
        .when(Boolean(checks), (e) => e.child(checks))
        .when(Boolean(runway), (e) => e.child(runway))
        .when(Boolean(issues), (e) => e.child(issues))
        .when(Boolean(g), (e) => e.child(this.repoButton(t)))
        .when(Boolean(prButton), (e) => e.child(prButton))
        .when(this.showPr(), (e) => e.child(this.shipButton(t)))));
  }
}
