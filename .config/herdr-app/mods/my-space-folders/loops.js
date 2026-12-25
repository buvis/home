// Autopilot loops read from autopilot's own registry, so a loop shows with no
// status of its own, and one that stopped keeps its place until you have
// looked at it. The loops block lists them all together. Methods of the
// sidebar (main.js).

import { div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import * as fs from "fs/promises";
import { exec, home, focused, window, notify, terminals, agents, panes, run, checking, watchFolder } from "herdr";
import { nameInk, size } from "./look.js";
import { indent } from "./model.js";
import { NO_NOTE, agentLabel, duration, endedLoops, keepMarks, lastSession, leftLoops, lookAtMarks, loopOutcome, reporting, sameLoop, shellSpeaks, silentLoops } from "./agents.js";

// What the sidebar remembers of loops, over a restart too: `seen`, the loops
// that ran at the last read of the registry, and `ended`, the marks of those
// that stopped since (agents.js).
const STORE = "loops.log";
const FOLDED = "loops.folded";
const ALL = "loops.all"; // "1": the block shows every line, not the first ones only

// Read at each use, not kept: a build that a reload replaced can still write.
function readLog() {
  try {
    const { seen, ended } = JSON.parse(localStorage.getItem(STORE) ?? "{}");

    return { seen: (seen ?? []).filter((e) => e?.pid), ended: (ended ?? []).filter((m) => typeof m?.root === "string") };
  } catch { return { seen: [], ended: [] }; } // not this code's writing: the next save replaces it
}

// Autopilot's registry: one entry for each loop that runs.
const registry = () => `${home()}/.claude/autopilot-loops`;

// A terminal of this computer: another machine's has `machine/address`.
const local = (t) => !String(t.address).includes("/");

// How long a read waits for Herdr's list of terminals (pollLoops).
const LISTLESS = 30000;

// Trouble goes to the log once for each reason. `told`: the reasons that are there.
function tell(told, title, e) {
  const body = e?.message || String(e);

  if (!told.has(body)) notify({ level: "error", title, body });
  told.add(body);
}

// The loops that run, null with no registry. One is gone only on a clear
// answer: its entry is no more in the folder, or ps knows no such process. A
// read that gives no answer rejects, and this read with it: that is not "the
// loop stopped".
async function readLoops() {
  const dir = registry();
  let names;

  try { names = await fs.readdir(dir); } catch (e) {
    // No folder: no loop ever ran here, and that is an answer.
    if ((await exec("test", ["-d", dir])).code !== 0) return null;
    throw e;
  }
  const entries = await Promise.all(names.filter((n) => n.endsWith(".json")).map(async (name) => {
    let text;

    try { text = await fs.readFile(`${dir}/${name}`, "utf8"); } catch (e) {
      // The loop removed it since the list: it stopped.
      if ((await fs.readdir(dir)).includes(name)) throw e;

      return null;
    }
    let entry;

    try { entry = JSON.parse(text); } catch { return null; } // no entry of autopilot's: it writes each one whole

    if (typeof entry?.root !== "string" || !Number.isInteger(entry.pid)) return null;
    // `ps eww` prints the loop's environment, which names its terminal. It holds
    // secrets too: take the id and drop the rest.
    // ponytail: a reused pid reads as alive; autopilot prunes it at its next start.
    const ps = await exec("ps", ["eww", "-o", "command=", "-p", String(entry.pid)]);

    // 1 with no word: no such process.
    if (ps.code !== 0 && (ps.code !== 1 || ps.stdout.trim() || ps.stderr.trim())) throw new Error(`ps: ${ps.stderr.trim() || `exit ${ps.code}`}`);
    const terminal = / HC_TERMINAL_ID=(\S+)/.exec(ps.stdout)?.[1] ?? null;

    return ps.code === 0 ? { ...entry, terminal } : null;
  }));

  return entries.filter(Boolean);
}

// What a stopped loop left in its autopilot folder, as loopOutcome reads it.
// Through exec: Herdr's fs reads the home alone. A file that is not there, or
// that tail cannot read, has no row. A program that does not start rejects,
// and the read of the registry with it.
async function readOutcome(loop) {
  const last = async (name) => {
    const tail = await exec("tail", ["-n", "20", `${loop.ap_dir}/${name}`]);

    return tail.code === 0 ? lastSession(tail.stdout) : null;
  };
  const [stamp, ...rows] = await Promise.all([exec("test", ["-e", `${loop.ap_dir}/paused-by-operator`]), last("loop-metrics.jsonl"), last("autocodex-metrics.jsonl")]);

  return loopOutcome({ paused: stamp.code === 0, rows, started: Date.parse(loop.started_at) || 0 });
}

const ORDER = { blocked: 0, done: 1, working: 2 };
const SHOWN = 8; // lines of the block; the rest is a count, and a click on the count shows them

export const loopViews = {
  // Reads the registry: at the start (main.js), every ten seconds while the
  // window shows (loopTick), and when the registry changes (watchLoops). The
  // first read that finds the registry starts its watch.
  refreshLoops(cx) {
    // A read is out. One more after it: the registry changed since it began
    // (the entry of a loop comes in two steps).
    if (this.polling) { this.again = true; return; }
    this.polling = true;
    cx.spawn(async (cx) => {
      const had = this.hasRegistry;
      let news = false;

      try {
        do {
          this.again = false;
          try {
            if (await this.pollLoops()) news = true;
            this.loopErrors = new Set(); // a read that worked: the same trouble is news again
          } catch (e) {
            // The next read asks again.
            tell(this.loopErrors ??= new Set(), "Could not read the autopilot loops", e);
          }
        } while (this.again);
      } finally { this.polling = false; }

      // Outside the try: a copy that closed during the read has no cx, and that is no read error.
      // The picture first: such a copy stops here, and starts no watch.
      if (news) cx.notify();
      // No wait for a tick: a loop that starts in the next seconds is seen, with the window hidden too.
      if (!had && this.hasRegistry) this.watchLoops(cx);
    });
  },

  // The tick of ten seconds (main.js). No poll while the window is hidden:
  // there, a loop that starts or stops is an event (watchLoops), and one that
  // was left with tracon's q is read from what Herdr knows (latchLoops).
  // Neither runs a program.
  loopTick(cx) {
    this.watchLoops(cx);
    if (window()?.visible !== false) this.refreshLoops(cx); else this.latchLoops();
  },

  // A loop that starts or stops changes the registry, and that reads it at
  // once. An event, not a poll: it comes with the window hidden too, where the
  // ten-second read does not run, so a loop that starts and stops there leaves
  // its mark. One watch. The first read that finds the registry starts it
  // (refreshLoops). When it is over (Herdr took it back, or has no room for
  // one more), the next tick starts it again (loopTick). The tick of a hidden
  // window reads nothing: what changed in between shows at the next read.
  watchLoops(cx) {
    if (this.loopWatch || !this.hasRegistry) return;
    this.loopWatch = true;
    cx.spawn(async (cx) => {
      try {
        for (;;) {
          let changed;

          try { changed = await watchFolder(registry()); } catch (e) {
            tell(this.watchErrors ??= new Set(), "Could not watch the autopilot loops", e);

            return;
          }
          // An empty answer is a watch that is over.
          if (!changed.length) return;
          this.watchErrors = new Set(); // a watch that worked: the same trouble is news again
          this.refreshLoops(cx);
        }
      } finally { this.loopWatch = false; }
    });
  },

  // What a hidden window still learns, with no program (loopTick): a loop that
  // was left with tracon's q turns silent (leftLoops), so its end gets a mark.
  latchLoops() {
    const log = this.loopLog(), seen = leftLoops(log.seen, terminals().filter(local));

    if (seen !== log.seen) this.saveLoops({ ...log, seen });
  },

  // Reads the registry: the loops that run, and a mark for each one that
  // stopped since the last read, in this run of the app or the one before,
  // unless its shell says so itself (shellSpeaks). True when there is
  // something new to draw. A read that gives no answer rejects, and all stays
  // as the last read left it.
  async pollLoops() {
    const read = await readLoops(), entries = read ?? [], now = Date.now();
    const before = this.loopLog().seen, here = terminals().filter(local);

    this.hasRegistry = read !== null;
    // Herdr's list is empty until the core answers. With none of this
    // computer's terminals in it, nothing says what the terminal of a loop
    // does: the next read does. After half a minute the list is taken as it
    // is: this computer has no terminal.
    if (here.length) this.listless = null;
    else if ([...entries, ...before].some((e) => e.terminal)) {
      this.listless ??= now;
      if (now - this.listless < LISTLESS) return false;
    }
    const shows = new Set(agents().map((a) => a.address)), paned = new Set(panes().map((p) => p.terminal));
    const found = silentLoops(entries, before, reporting(here)), saw = this.running ?? [];
    const stopped = endedLoops(before, found).filter((e) => !shellSpeaks(e, { shows, paned, witnessed: saw.some((s) => sameLoop(s, e)) }));
    const fresh = await Promise.all(stopped.map(async (e) => {
      const { state, at } = await readOutcome(e);

      // No session row says when it ended: since this read.
      return { terminal: e.terminal, root: e.root, state, at: at ?? now, seen: false };
    }));
    // The log as it is now: a look can change the marks while the files are read.
    const log = this.loopLog(), ended = keepMarks(log.ended, fresh, found.filter((f) => !before.some((b) => sameLoop(b, f))));
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    const news = !same(found, this.running) || !same(ended, log.ended);

    this.running = found;
    if (news || !same(found, log.seen)) this.saveLoops({ seen: found, ended });

    return news;
  },

  loopLog() { return readLog(); },

  saveLoops(log) { localStorage.setItem(STORE, JSON.stringify(log)); },

  // The marks to draw (loopAgents), after what a look does to them
  // (lookAtMarks). Runs at every render and on a timer (main.js): a hidden
  // sidebar does not render, and a look counts there too. It writes only when
  // a mark changes, and never in a check: that draws with no one in front.
  loopMarks() {
    const log = this.loopLog();

    if (!log.ended.length || checking()) return log.ended;
    const at = window(), looking = at?.active !== false && at?.visible !== false;
    const ended = lookAtMarks(log.ended, focused()?.terminal ?? null, looking);

    if (ended.length !== log.ended.length || ended.some((m, i) => m !== log.ended[i])) this.saveLoops({ ...log, ended });

    return ended;
  },

  // A click on the line of a stopped loop that no tab shows: you have seen it.
  dropMark(line) {
    const log = this.loopLog();

    this.saveLoops({ ...log, ended: log.ended.filter((m) => !(m.root === line.root && m.terminal === line.terminal && m.at === line.at)) });
  },

  // Every loop, one line each: a row's (`a`: its agent in the list, or under
  // its parent) or one with no row (`l`: loopAgents' unlisted). What needs you
  // first, then the finished, then those at work, then the idle; in each, the
  // longest first. A loop that you put to wait asks for nothing (needsYou): it
  // goes after all of them, so the count of "+N more" takes it first.
  loopLines() {
    const rows = [...this.ag.list, ...(this.ag.tucked ?? [])].filter((a) => a.loop).map((a) => ({
      key: a.address, name: a.space_name ?? "", more: agentLabel(a), status: a.status, a,
      since: (a.status === "working" ? a.since : a.at) || null,
    }));
    const bare = this.ag.unlisted.map((l, i) => ({
      key: `bare-${i}`, name: l.name, more: l.pane ? "shares a tab" : "no tab", status: l.state ?? "working", l,
      since: (l.state ? l.at : Date.parse(l.started_at)) || null,
      tip: `${l.root}. ${l.state ? "This loop stopped" : "This loop runs"}. ${l.pane ? "Another program reports on its terminal. Click to go there."
        : l.state ? "No tab shows its terminal. Click to take this line away." : "No tab shows its terminal: its pane was closed, or the loop began outside Herdr."}`,
    }));

    const rank = (x) => (x.a?.waiting ? 4 : ORDER[x.status] ?? 3);

    return [...rows, ...bare].sort((x, y) => rank(x) - rank(y) || (x.since ?? 0) - (y.since ?? 0));
  },

  // A click on a line: to its pane, or, for a stopped loop that no tab shows, the line goes.
  openLine(x) {
    if (x.a) run("pane.focus", { pane: x.a.pane });
    else if (x.l.pane) run("pane.focus", { pane: x.l.pane });
    else this.dropMark(x.l);
  },

  // The loops, together, over the list: those of the rows and those with no
  // row, running or stopped. It looks as a folder of the tree does, and
  // Automations is the model: a head with a tile and a bold name (tree.js
  // folderHead), a row for each loop in the measures of a run's row
  // (agent-rows.js runRows), and a thin line under it, as between two
  // folders. The head folds it and says what the rows would: "N new" for the
  // loops that stopped and wait for a look, in red when one of them is
  // blocked; folded, also the ring while a loop works, and how many there are.
  // A loop that you put to wait is not new, as in "Needs you": its line has the
  // hourglass in place of its age, and no state. No filter of the list hides a
  // line. Past eight lines the block counts the rest: a click on the count
  // shows them all, and "Show fewer" puts them away again.
  loopBlock(t) {
    const lines = this.loopLines(), folded = localStorage.getItem(FOLDED) === "1";

    if (!lines.length) return null;
    const all = localStorage.getItem(ALL) === "1", rest = lines.length - SHOWN;
    const count = (status) => lines.filter((x) => x.status === status && !x.a?.waiting).length;
    const news = count("blocked") + count("done"), inset = indent(true, false); // a step in from the head, as the rows in a folder
    const sum = [["blocked", "blocked"], ["done", "done"], ["working", "at work"], ["idle", "idle"]].map(([status, word]) => [count(status), word])
      .concat([[lines.filter((x) => x.a?.waiting).length, "waiting"]]).filter(([n]) => n).map(([n, word]) => `${n} ${word}`).join(", ");
    // 8 px at each side, as the list under it has: heads, names and states line up with the tree's.
    const head = h_flex().id("loops-fold").h(31).flex_none().mx(8).px(8).gap(9).items_center().rounded(8).text_color(t.foreground).cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .tooltip(`Loops: ${sum}. Click to ${folded ? "show" : "fold"} them.`)
      .on_click((_e, cx) => { localStorage.setItem(FOLDED, folded ? "0" : "1"); cx.notify(); })
      .child(h_flex().size(20).flex_none().rounded(5).items_center().justify_center().bg(t.dim).child(div().text_size(12).text_color("#ffffff").child("↻")))
      .child(div().flex_1().min_w(0).truncate().font_bold().text_size(12 + size().text).child("Loops"))
      .when(folded && count("working") > 0, (el) => el.child(svg("mods/workspace-chrome/spinner.svg").size(11).flex_none().text_color(t.working).spin(900)))
      .when(news > 0, (el) => el.child(div().id("loops-new").flex_none().text_size(11.5).text_color(count("blocked") ? t.blocked : t.done).child(`${news} new`)))
      .when(folded, (el) => el.child(div().id("loops-count").flex_none().text_size(11.5).text_color(t.dim).child(String(lines.length))))
      .child(svg(`mods/workspace-chrome/chevron-${folded ? "right" : "down"}.svg`).size(11).flex_none().text_color(t.dim));
    const line = (x) => h_flex().id(`loops-${x.key}`).h(28 + size().row).flex_none().mx(8).pl(inset).pr(8).gap(9).items_center().rounded(8)
      // The loop you are on: a lit line under its bright name, as its row in the tree.
      .when(Boolean(x.a?.focused), (el) => el.bg(t.selected))
      .when(Boolean(x.a || x.l.pane || x.l.state), (el) => el.cursor_pointer().hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => { this.openLine(x); cx.notify(); }))
      .when(Boolean(x.tip), (el) => el.tooltip(x.tip))
      // The name says the state, as an agent's does in the tree. In a narrow sidebar the label gives way first.
      // The name's least width leaves room for the age and the state in the narrowest open sidebar (model.js narrow).
      .child(div().id(`loops-name-${x.key}`).flex_1().min_w(48).truncate().text_color(nameInk(x.a ?? { status: x.status, at: x.since }, t)).child(x.name))
      .child(div().flex_shrink(1).min_w(0).max_w(96).truncate().text_size(11).text_color(t.dim).child(x.more))
      // The hourglass in the box that the tree's has (agent-rows.js agentEnd), with what the loop waits for. Its row in the tree ends the wait.
      .child(x.a?.waiting ? div().id(`loops-wait-${x.key}`).flex_none().p(2).text_color(t.muted)
          .tooltip(`Waiting${x.a.waiting === NO_NOTE ? "" : `: ${x.a.waiting}`}`).child(svg("mods/my-space-folders/hourglass.svg").size(13))
        : div().flex_none().text_size(11).text_color(t.dim).child(x.since ? duration(Date.now() - x.since) : ""))
      // The state at the end of the line, as the tree's rows have it: it fades with age.
      .child(this.stateSlot(x.a ?? { status: x.status, at: x.since }, t));

    return v_flex().id("loops-all").flex_none()
      .child(head)
      .when(!folded, (el) => el.children((all ? lines : lines.slice(0, SHOWN)).map(line)))
      // In the box of a line, so its words start where the names do.
      .when(!folded && rest > 0, (el) => el.child(div().id("loops-rest").flex_none().mx(8).pl(inset).pr(8).py(2).rounded(8).text_size(11).text_color(t.dim).cursor_pointer()
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .tooltip(all ? `Click to show the first ${SHOWN} loops only.` : "Click to show all loops.")
        .on_click((_e, cx) => { localStorage.setItem(ALL, all ? "0" : "1"); cx.notify(); })
        .child(all ? "Show fewer" : `+${rest} more`)))
      .child(div().h(9).flex_none().flex().items_center().px(12).child(div().w_full().h(1).bg(t.border)));
  },
};
