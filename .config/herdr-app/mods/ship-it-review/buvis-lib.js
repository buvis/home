// sync-lib: copy of lib/buvis-lib.js sha256:12362f51ab0ebcced6bc8143c61e03c83949b1adff3bdecdb9e118aebd4b93c0. Edit the source, then run bin/sync-lib.
// Helpers that several of our mods repeat. A mod cannot import from outside its folder, so
// bin/sync-lib copies this file to mods/<mod>/buvis-lib.js. Edit this one, then run bin/sync-lib.
// It imports only the host modules, so each copy is a complete unit.

import { exec, run, spaces, panes, focused, home, appHome, layout, window, knownAgents, readTextFile, openOverlay, shared, theme, nextCommand, checking } from "herdr";
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";

// Reads write nothing under .git (no index refresh or lock, no fsmonitor cookie):
// a folder watch would see it, and every refresh would start the next one.
export const READ = ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "diff.autoRefreshIndex=false"];

export const tilde = (path) => {
  const h = home();
  return !path ? "" : path === h ? "~" : path.startsWith(h + "/") ? "~" + path.slice(h.length) : path;
};

// "3m", "5h", "2d", "4mo" since an ISO time.
export function ago(iso) {
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (!isFinite(s)) return "";
  return s < 60 ? "now" : s < 3600 ? `${Math.round(s / 60)}m` : s < 86400 ? `${Math.round(s / 3600)}h` : s < 86400 * 60 ? `${Math.round(s / 86400)}d` : `${Math.round(s / 86400 / 30)}mo`;
}

// The last facts for each repo or branch, newest kept.
export class Recent {
  constructor(size = 24) { this.size = size; this.map = new Map(); }
  get(key) {
    const v = this.map.get(key);
    if (v !== undefined) { this.map.delete(key); this.map.set(key, v); }
    return v;
  }
  set(key, value) {
    this.map.delete(key); this.map.set(key, value);
    if (this.map.size > this.size) this.map.delete(this.map.keys().next().value);
  }
}

// notify() args that lead back to what is focused now (my-toast's Go to terminal).
// Capture it before the first await: by the time an error lands, focus may have moved.
export const backTo = (f = focused()) => f?.terminal || f?.pane ? { action: { name: "pane.focus", args: f.terminal ? { terminal: f.terminal } : { pane: f.pane } } } : {};

// The focused pane's live folder and the machine it is on. A mod pane has no
// folder, so the last terminal's stays (`last`).
export function location(last) {
  const space = spaces().find((s) => s.active), f = focused();
  const pane = f?.pane ? panes().find((p) => p.pane === f.pane) : null;
  if (pane && !pane.terminal && last && last.space === space?.id) return last;
  const on = f?.pane === null ? (f.terminal?.includes("/") ? f.terminal.split("/")[0] : null) : space?.machine ?? null;
  // A mod pane focused first in this space: the tab's first terminal, not the space's starting folder.
  const sibling = pane && !pane.terminal ? panes().find((p) => p.tab === pane.tab && p.terminal && p.cwd) : null;
  return { cwd: pane?.cwd || sibling?.cwd || f?.cwd || space?.folder || null, on, space: space?.id ?? null };
}

// ---- what is on screen, so hidden copies do no work
//
// A hidden window (minimized, covered, on another Space) shows nothing: polls wait,
// and each copy catches up through its own "stale" path when it is back.

const windowHidden = () => window()?.visible === false;

export function shownTab() {
  const space = spaces().find((s) => s.active);
  return space?.tabs?.find((t) => t.active)?.id ?? null;
}

// A mod pane doesn't know its own pane id, so "shown" means a pane of that mod is in the tab on screen.
export function modShown(mod) {
  if (windowHidden()) return false;
  const tab = shownTab();
  return panes().some((p) => p.mod === mod && p.tab === tab);
}

function findNode(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) { const found = findNode(child, id); if (found) return found; }
  return null;
}

// Panels are shown when the panel is open on them.
export function panelShown(id) {
  if (windowHidden()) return false;
  const root = layout(), panel = findNode(root, "panel"), body = findNode(root, "panel-body");
  return Boolean(panel && !panel.hidden && body?.active === id);
}

// ---- spaces

// Where each space on the machine is: its first terminal's folder, else the one it was made in.
export function places(on) {
  const ps = panes();
  return spaces().filter((s) => (s.machine ?? null) === (on ?? null)).map((s) => {
    const tabs = new Set((s.tabs ?? []).map((t) => t.id));
    return { s, at: ps.find((p) => tabs.has(p.tab) && p.cwd)?.cwd || s.folder || null };
  });
}

// The space showing a checkout, if one does. A space in a deeper checkout
// (.worktrees/x inside the repo's own) is that checkout's, not this one's.
export function spaceAt(path, where, paths = []) {
  if (!path) return undefined;
  const inside = (p, dir) => p === dir || p?.startsWith(dir + "/");
  return where.find(({ at }) => inside(at, path) && !paths.some((c) => c.length > path.length && inside(at, c)))?.s;
}

// Shows the space on a folder; with `argv`, also starts a program there in a new tab. A folder
// with no space gets a new one. `machine: ""` is this computer: an omitted machine would follow
// the focused space.
export function openIn({ folder, on, paths, name, argv, task }) {
  const s = spaceAt(folder, places(on), paths);
  if (s) {
    run("space.select", { id: s.id });
    if (argv) run("tab.new", { space: s.id, folder, ...(name ? { name } : {}), argv, ...(task ? { task } : {}) });
  } else {
    run("space.new", { folder, machine: on ?? "", ...(name ? { tab: name } : {}), ...(argv ? { argv } : {}), ...(task ? { task } : {}) });
  }
}

// ---- agents

// The installed agents on a machine, the preferred one (Claude Code) first. Every agent picker lists
// these only, never a "not installed" row (AGENTS.local.md, 2026-12-29).
export async function installedAgents(on) {
  const all = (await knownAgents({ on })).filter((a) => a.installed && a.run?.length);
  return all.sort((a, b) => (b.key === "claude") - (a.key === "claude"));
}

// The argv an agent really runs: through run-agent (the sandbox launcher), with Codex's
// terminal-local mode, and Copilot's first prompt after -i. Returns a new array.
export function agentArgv(agent, { argv = agent.run, unbound = false, prompt = false } = {}) {
  const out = [...argv];
  if (!/(^|[/\\])run-agent$/.test(out[0])) out.unshift("run-agent");
  if (unbound && out[1] !== "--no-sandbox") out.splice(1, 0, "--no-sandbox");
  if (agent.key === "codex" && !out.includes("--no-daemon")) out.splice(out[1] === "--no-sandbox" ? 3 : 2, 0, "--no-daemon");
  if (prompt && agent.key === "copilot" && !out.includes("-i")) out.push("-i");
  return out;
}

// The height of the agent popup (mods/roster): the title, one row per choice (or the "none" line),
// two lines per tip, and the "No sandbox" switch with its divider.
export const rosterHeight = (choices, tips) => 40 + Math.max(1, choices.length) * 31 + tips.length * 34 + 38;

// Opens the agent popup at the pointer. A choice is { key, name, icon, tint, via, disabled, tip, name_tab,
// argv, task }. With `reply`, the popup answers in that shared key: { key, unbound, model, effort, at }. Without it, the
// popup starts the chosen agent itself, in the space on `folder`.
export function openRoster({ title, choices, tips = [...new Set(choices.map((c) => c.tip).filter(Boolean))],
  reply = null, folder = null, on = null, paths = [], models = null }) {
  return openOverlay({ mod: "roster", kind: "popup", width: choices.some((c) => c.via) ? 550 : 470, height: rosterHeight(choices, tips),
    props: { title, tips, choices, reply, folder, on, paths, ...(models && Object.keys(models).length ? { models } : {}) } });
}

// ---- worktrees

// Where new worktrees go: settings.json `worktrees.directory`, as an absolute path without a
// trailing slash. `~` is the home of the machine `on`; this computer (null) asks no program.
export async function worktreeDirectory(on) {
  const raw = await readTextFile(`${appHome()}/settings.json`);
  let directory = JSON.parse(raw ?? "{}")?.worktrees?.directory ?? "~/.herdr/worktrees";
  if (typeof directory !== "string" || !directory.trim()) throw new Error("Set a valid worktree directory.");
  directory = directory.replace(/\\/g, "/");
  if (directory === "~" || directory.startsWith("~/")) {
    const base = on == null ? home() : (await exec("sh", ["-c", 'printf %s "$HOME"'], { on })).stdout.trim();
    if (!base) throw new Error("Couldn't find the home folder");
    directory = base.replace(/\/$/, "") + directory.slice(1);
  }
  if (!directory.startsWith("/") && !/^[A-Za-z]:\//.test(directory)) throw new Error("Set an absolute worktree directory.");
  return directory.replace(/\/+$/, "");
}

// ---- the busy indicator: the shared ring, beside the label of a slow action or load

export const ring = (t, size = 12) => svg("mods/workspace-chrome/spinner.svg").size(size).flex_none().text_color(t.working).spin(900);

// ---- the kit: the look of the side panels
//
// A builder takes the theme, then the id of an element that takes a click, then its content, then the
// options. It returns the element, so a panel can add to it (an id, a tooltip, more children) before the
// element gets a parent. A click calls `onClick(event, cx)`. Each color is a color of the theme.

// A color of the theme with an alpha. A color that has its own alpha stays as it is.
export const tint = (color, alpha = "26") => (/^#[0-9a-f]{6}$/i.test(color) ? color + alpha : color);

export const panelFrame = (t, id) => v_flex().id(id).size_full().min_h(0).rounded(10).overflow_hidden()
  .bg(t.background).border_1().border_color(t.border).text_color(t.foreground).text_size(13);

// `count`: a short text beside the title, in the accent color when `hot`. `busy`: the ring. `middle`: the
// element that takes the room up to `right`, the elements at the end; it needs `flex_1()`.
export const panelHeader = (t, title, { count = null, hot = false, busy = false, middle = div().flex_1(), right = [] } = {}) =>
  h_flex().h(42).flex_none().px(14).gap(8).items_center().border_b(1).border_color(t.border)
    .child(div().flex_none().font_semibold().whitespace_nowrap().child(title))
    .when(count !== null, (e) => e.child(div().flex_none().px(5).py(1).rounded(4).text_size(10).font_semibold().whitespace_nowrap()
      .bg(hot ? tint(t.accent) : t.raised).text_color(hot ? t.accent : t.muted).child(count)))
    .child(middle)
    .when(busy, (e) => e.child(ring(t)))
    .children(right);

// `color` says what kind of action it is. `primary`: the one filled button of a form or a row. `icon`: the
// path of an svg. `busy`: the ring takes the place of the icon, and the label stays. The click never
// reaches the row that the button is in, also when the button is disabled. Without `onClick` it is a
// sample (a help dialog) and does not look clickable.
export function button(t, id, label, { color = t.foreground, primary = false, disabled = false, busy = false, icon = null, tip = null, onClick } = {}) {
  const ink = primary ? t.solid_foreground : color;
  return h_flex().id(id).flex_none().gap(4).items_center().px(6).py(2).rounded(4).text_size(11).border_1()
    .border_color(primary ? t.solid : tint(color, "80")).bg(primary ? t.solid : tint(color, "1a")).text_color(ink)
    .when(disabled, (e) => e.opacity(0.5))
    .when(!disabled && Boolean(onClick), (e) => e.cursor_pointer().hover((s) => (primary ? s.opacity(0.88) : s.bg(tint(color, "40")))))
    .when(Boolean(tip), (e) => e.tooltip(tip))
    .on_click((event, cx) => {
      cx.stop_propagation();
      if (!disabled) onClick?.(event, cx);
    })
    .when(busy, (e) => e.child(ring(t, 11)))
    .when(!busy && Boolean(icon), (e) => e.child(svg(icon).size(11).flex_none().text_color(ink)))
    .child(label);
}

// A fact in a word or two. It takes no click.
export const badge = (t, label, color = t.muted) => h_flex().flex_none().gap(4).items_center().px(5).py(1).rounded(3)
  .text_size(10).font_semibold().bg(tint(color)).text_color(color).child(label);

// A link to a thing (`color` by its kind), or, when `selected` is given, one of several choices, which is
// a little larger. Without `onClick` it takes no click.
export function chip(t, id, label, { color = null, selected, icon = null, tip = null, onClick = null } = {}) {
  const choice = selected !== undefined, ink = selected ? t.foreground : color ?? t.muted;
  return h_flex().id(id).max_w_full().min_w(0).gap(3).items_center().px(choice ? 8 : 5).py(2).rounded(choice ? 6 : 4)
    .text_size(choice ? 11 : 10).border_1().border_color(color ? tint(color, "55") : t.border)
    .bg(selected ? t.selected : color ? tint(color, "1a") : t.raised).text_color(ink)
    .when(Boolean(tip), (e) => e.tooltip(tip))
    .when(Boolean(onClick), (e) => e.cursor_pointer().hover((s) => s.bg(color ? tint(color, "33") : t.hover))
      .on_click((event, cx) => {
        cx.stop_propagation();
        onClick(event, cx);
      }))
    .when(Boolean(icon), (e) => e.child(svg(icon).size(10).flex_none().text_color(ink)))
    .child(div().min_w(0).truncate().child(label));
}

// One item of a list. `selected`: the chosen one. `open`: its details show. `dim`: set aside. Without
// `onClick` only the parts inside it take clicks.
export const listRow = (t, id, { selected = false, open = false, dim = false, onClick = null } = {}) =>
  v_flex().id(id).flex_none().px(10).py(7).gap(3).rounded(7).border_1().border_color(t.border)
    .bg(open ? t.hover : selected ? t.selected : t.surface).hover((s) => s.bg(t.hover))
    .when(dim, (e) => e.opacity(0.6))
    .when(Boolean(onClick), (e) => e.cursor_pointer().on_click(onClick));

// A state as a dot with its word: a color alone does not say what it means.
export const statusDot = (_t, color, label) => h_flex().flex_none().gap(4).items_center().text_color(color)
  .child(div().size(6).flex_none().rounded(3).bg(color)).child(div().child(label));

// How much of something is finished: a thin track with its filled part.
export const meter = (t, id, finished, total, color) => div().id(id).h(3).flex_none().rounded(2).overflow_hidden()
  .bg(tint(t.foreground, "40")).child(div().h(3).w(`${(100 * finished) / total}%`).bg(color));

// ---- status: one word for a row, the first rule that matches (PRD 00012)

const HOLD = ["blocked", "on hold", "on-hold"];
export const isHold = (labels) => (labels ?? []).some((l) => HOLD.includes(String(l).trim().toLowerCase()));

const FAILED = ["FAILURE", "ERROR", "TIMED_OUT", "ACTION_REQUIRED", "STARTUP_FAILURE"];
export function checkKind(check) {
  const v = (check.conclusion || check.state || "").toUpperCase();
  if ((check.status && check.status.toUpperCase() !== "COMPLETED") || v === "PENDING" || v === "EXPECTED") return "pending";
  if (FAILED.includes(v)) return "fail";
  return v === "SUCCESS" ? "pass" : v === "SKIPPED" || v === "NEUTRAL" ? "skip" : v === "CANCELLED" ? "cancel" : "unknown";
}

const status = (text, color, hold = false) => ({ text, color, hold });

// `checksFailed`: a failed check is known, but the checks themselves are not listed.
export function prStatus({ labels, checks, checksFailed, reviewDecision, isDraft }) {
  const kinds = (checks ?? []).map(checkKind);
  if (isHold(labels)) return status("On hold", "blocked", true);
  if (checksFailed === true || kinds.includes("fail")) return status("Checks failing", "ansi1");
  if (reviewDecision === "CHANGES_REQUESTED") return status("Changes requested", "ansi1");
  if (kinds.includes("pending")) return status("Checks running", "ansi3");
  if (isDraft) return status("Draft", "muted");
  if (reviewDecision === "REVIEW_REQUIRED") return status("Review required", "ansi3");
  if (reviewDecision === "APPROVED") return status("Approved", "ansi2");
  // A skipped check did not run and did not fail; a canceled or unknown one is no pass.
  if (kinds.includes("pass") && kinds.every((k) => k === "pass" || k === "skip")) return status("Checks passed", "ansi2");
  return status("Open", "muted");
}

// How far a running batch of checks is: null unless one still runs and each state is known.
export function checkProgress(checks) {
  const kinds = (checks ?? []).map(checkKind);
  if (!kinds.includes("pending") || kinds.includes("unknown")) return null;
  return { finished: kinds.filter((k) => k !== "pending").length, total: kinds.length };
}

export function issueStatus({ labels, assignees }) {
  if (isHold(labels)) return status("On hold", "blocked", true);
  return assignees?.length ? status("Assigned", "accent") : status("Open", "muted");
}

// Progress in four steps: a ring of four segments, filled clockwise from the top up to `level`.
export const stepRing = (t, level, color) => div().relative().size(12).flex_none()
  .children([0, 1, 2, 3].map((i) => svg(`mods/runway/icons/ring-${i}.svg`).absolute().top(0).left(0).size(12)
    .text_color(i < level ? color : tint(t.foreground, "40"))));

// ---- the list skeleton of a side panel (PRD 00012)

// One forge list of the focused folder, with filters, pages, rows that open and the jump from Runway.
// A subclass gives the fields panelId ("ship-it-<name>"), title, page, interval (ms), filters
// ([[id, label]]) and showKind, and the methods load(), clear(), publish(), away(), takePick(), row(),
// countLabel() and emptyText().
//
// load({ cwd, on, filter, limit, current }) resolves to { root, rows, more, error, extra }. Without
// `rows` it only reports the error. `extra` is assigned onto the view and kept with the rows. It may
// resolve to null as soon as current() is false: that answer is dropped.
export class ListPanel extends View {
  init(_props, cx) {
    this.rows = []; this.filter = this.filters[0][0]; this.last = null; this.limit = this.page;
    this.expanded = null; // the row whose details show
    // Last list per folder: switching back shows it at once.
    this.memo = new Recent(12);
    this.bumpSeen = shared("ship-it.bump"); // the bar saw a PR or an issue appear, merge or close: ask again
    if (checking()) return;
    this.refresh(cx);
    cx.timer.every(this.interval, (cx) => this.refresh(cx));
    cx.spawn(async (cx) => { for (;;) { this.command(await nextCommand(), cx); cx.notify(); } });
  }

  // <panelId>.more, .refresh and one for each filter: bindable to keys.
  command(name, cx) {
    const c = String(name).replace(new RegExp(`^${this.panelId}[.:]`), "");
    if (c === "more") { if (this.more) this.loadMore(cx); }
    else if (c === "refresh") this.refresh(cx, true);
    else if (this.filters.some(([id]) => id === c)) this.pick(c, cx);
  }

  key() {
    this.last = location(this.last);
    return JSON.stringify([this.last.cwd, this.last.on]);
  }

  // Hidden, it only notes that it is out of date; showing it catches up.
  shown() { return panelShown(this.panelId); }

  // From render (rendering), the spinner shows in this same render: a notify
  // there is refused ("not allowed during the render phase").
  refresh(cx, force, rendering) {
    this.cx = cx;
    if (!this.shown()) { this.stale = true; return; }
    // A load that never came back (its task dropped) blocks for 30 s at most.
    if (this.loading && !force && Date.now() - this.loading < 30000) return;
    const context = this.key(), { cwd, on } = this.last;
    if (context !== this.context) { this.context = context; this.limit = this.page; this.recall(); }
    if (!cwd) return;
    const filter = this.filter, limit = this.limit, memo = this.memoKey();
    const started = this.loading = Date.now(); this.stale = false;
    if (!rendering) cx.notify();
    cx.spawn(async (cx) => {
      // Dropped for another folder: load again if this one shows, unless a newer load runs.
      const dropped = () => { this.stale ||= this.loading === started; };
      try {
        const answer = await this.load({ cwd, on, filter, limit, current: () => this.key() === context });
        if (this.key() !== context) return dropped();
        if (this.filter !== filter || this.limit !== limit) return;
        const { root, rows, more, error = null, extra } = answer;
        this.error = error;
        if (!rows) return;
        Object.assign(this, extra, { root, rows });
        if (error) return;
        this.more = more;
        this.memo.set(memo, { ...extra, root, rows, more, limit });
        this.publish(root, on);
      } catch (e) {
        if (this.key() !== context) dropped();
        else if (this.filter === filter && this.limit === limit) this.error = String(e);
      }
      finally { if (this.loading === started) this.loading = 0; cx.notify(); }
    });
  }

  memoKey() { return `${this.context}#${this.filter}`; }

  // This folder and filter's last list, or nothing: shown while it loads.
  recall() {
    this.root = null; this.rows = []; this.error = null; this.more = false;
    this.clear();
    Object.assign(this, this.memo.get(this.memoKey()));
  }

  pick(filter, cx) {
    if (filter === this.filter) return;
    this.filter = filter; this.limit = this.page; this.recall();
    this.refresh(cx, true);
  }

  // The next page is on its way; a refresh of the rows shown is not that.
  adding() { return Boolean(this.loading) && this.limit > this.rows.length; }

  // It also works during a refresh: that load has the old limit, so its answer is dropped.
  loadMore(cx) {
    if (this.adding()) return;
    this.limit = this.rows.length + this.page;
    this.refresh(cx, true);
  }

  rowKey(item) { return item.number; }

  toggle(key, cx) {
    this.expanded = this.expanded === key ? null : key;
    this.away();
    cx.notify();
  }

  // A fresh click on a chip in Runway: list everything, then open that row. No pick(), it notifies.
  takeShow() {
    const show = shared("runway.show");
    if (show?.kind !== this.showKind || show.at === this.showSeen || Date.now() - show.at >= 5000) return false;
    this.showSeen = show.at;
    // A narrowing filter may not hold the item.
    if (this.filter !== "all") { this.filter = "all"; this.limit = this.page; this.recall(); this.stale = true; }
    this.expanded = show.number;
    this.away();
    return true;
  }

  takeBump(cx) {
    const bump = shared("ship-it.bump");
    if (bump === this.bumpSeen) return;
    this.bumpSeen = bump;
    if (this.shown()) this.refresh(cx, true, true); else this.stale = true;
  }

  outdated() { return this.key() !== this.context; }

  render(cx) {
    this.takePick(cx);
    this.takeShow();
    this.takeBump(cx);
    this.cx = cx;
    if (this.shown() && (this.stale || this.outdated())) this.refresh(cx, false, true);
    const t = theme();
    return this.renderPanel(t, this.body(t));
  }

  running() { return Boolean(this.loading); } // the ring of the header
  middle() { return undefined; } // of the header
  body(t) { return this.list(t); }

  renderPanel(t, body) {
    const name = this.panelId.replace("ship-it-", "");
    return panelFrame(t, this.panelId)
      .child(panelHeader(t, this.title, { count: this.countLabel(), busy: this.running(), middle: this.middle(t),
        right: [div().id(`${name}-refresh`).size(22).flex_none().flex().items_center().justify_center().rounded(5).cursor_pointer().hover((s) => s.bg(t.hover)).tooltip("Refresh")
          .on_click((_e, cx) => this.refresh(cx, true)).child(svg("mods/ship-it/icons/refresh-cw.svg").size(12).flex_none().text_color(t.dim))] }))
      .children(body);
  }

  // The filter chips, then the rows.
  list(t) {
    const name = this.panelId.replace("ship-it-", ""), where = this.rows.length ? places(this.on) : [];
    return [
      h_flex().flex_none().px(10).py(8).gap(4).border_b(1).border_color(t.border).children(this.filters.map(([id, label]) =>
        chip(t, `${name}-filter-${id}`, label, { selected: this.filter === id, onClick: (_e, cx) => this.pick(id, cx) }))),
      v_flex().id(`${name}-list`).flex_1().min_h(0).overflow_y_scrollbar().p(6).gap(6)
        .children(this.rows.map((item) => this.row(item, t, where)))
        .when(this.more && this.rows.length > 0, (e) => e.child(button(t, `${name}-more`, `Load ${this.page} more`, { busy: this.adding(), onClick: (_e, cx) => this.loadMore(cx) }).justify_center().py(4)))
        .when(!this.rows.length, (e) => e.child(div().p(8).text_color(t.dim).child(this.emptyText()))),
    ];
  }
}
