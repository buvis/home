// Agent state, filtering, focus and waiting. Methods of the sidebar (main.js).

import { dialogClose } from "./dialog-close.js";
import { div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { byAge, outByAge } from "./comfort.js";
import { spaces, panes, agents, focused, run, closeOverlay, hc, shared, notify, checking } from "herdr";
import { ASKS, LOOP, PIN, WAITING, NO_NOTE, agentText, attend as nextAgent, helperStatus, helpers, matches, stays, exempt, hiddenApp, loopAgents } from "./agents.js";
import { remembered } from "./space-focus.js";
import { warrantStates } from "./warrant-waits.js";
import { AUTOMATIONS, folders, folderOf, machineFolder, narrow, dialogButton, dialogField } from "./model.js";

// watch.mjs names the answer tab in the runner's title even when the step reports done or idle.
// The second form: a question of the run itself, and each question of a run that started before 2026-12-28.
// Check the address and the step label together. Other waits (Accept, Resume) belong to the runner.
function answerSession(a, all, raw, ps) {
  if (a.app !== "plan-runner" || a.status !== "blocked") return null;
  const match = /^Plan runner: The session of step (\S+) \(([^)]+)\) waits for your answer/.exec(a.title)
    ?? /^Plan runner: Step (\S+) needs your answer in the tab of its session \(([^)]+)\):/.exec(a.title);
  if (!match) return null;
  const [, step, address] = match;
  const session = all.find(k => k.address === address && k.state === "live" && k.labels?.["buvis.step"] === `step-${step}`);
  if (!session) return null;
  const agent = raw.find(x => x.address === address);
  if (agent) return agent.space === a.space ? agent : null;
  // A live step can have a pane without reporting an agent status.
  const pane = ps.find(p => p.terminal === address);
  const tab = pane && spaces().find(s => s.id === a.space)?.tabs.find(t => t.id === pane.tab);
  return tab ? { address, tab: tab.id, tab_name: tab.name, title: pane.title } : null;
}

const HELPER_GRACE = 5 * 60000;

export const attention = {
  // ---- agents ----

  // Agents by space. A helper in another tab owns its row and its own helpers.
  agentState(rows, all) {
    const ps = panes(), ws = spaces(), reported = agents();
    const loop = loopAgents(this.running ?? [], ps, ws, reported, this.loopMarks(), new Set(all.filter((k) => k.labels?.[PIN]).map((k) => k.address)));
    const raw = [...reported, ...loop.added];
    const known = new Set(raw.map((a) => a.address));
    const tabAt = new Map(ws.flatMap((space) => (space.tabs ?? []).map((tab, i) => [tab.id, { space, tab, i }])));
    for (const pane of ps) {
      if (!pane.terminal || known.has(pane.terminal)) continue;
      const terminal = all.find((item) => item.address === pane.terminal && item.state === "live");
      const at = tabAt.get(pane.tab);
      if (!terminal || !at) continue;
      const reviveAgent = terminal.labels?.["revive.agent"];
      const revived = Boolean(reviveAgent && terminal.labels?.["revive.session"]);
      if (!pane.program?.agent && !revived) continue;
      // No status from pane or core: the agent exited and left its name on a shell. Not working.
      if (!revived && pane.status == null && terminal.status == null) continue;
      known.add(pane.terminal);
      const appKey = ["claude", "codex", "kiro", "copilot", "pi"].includes(reviveAgent) ? reviveAgent : "agent";
      const program = revived ? { ...pane.program, key: appKey, agent: true } : pane.program;
      raw.push({
        address: pane.terminal, pane: pane.pane, space: at.space.id, space_name: at.space.name,
        tab: pane.tab, tab_index: at.i + 1, tab_name: at.tab.name,
        status: pane.status ?? "working", since: null, app: pane.app ?? (revived ? reviveAgent : null), program,
        title: pane.title, pane_name: pane.name, seq: 0, pinned: Boolean(terminal.labels?.[PIN]), focused: pane.focused,
      });
    }
    const listed = new Map(raw.map((a) => [a.address, a.status]));
    const since = new Map(raw.map((a) => [a.address, a.since ?? 0]));
    // In front: an agent, or a helper's pane whose program is no agent.
    const front = new Set([focused()?.terminal, ...raw.filter((a) => a.focused).map((a) => a.address)]);
    const notes = new Map(all.map((k) => [k.address, k.labels?.[WAITING] ?? null]));
    const open = new Map(all.map((k) => [k.address, k.labels?.[ASKS] ?? null]));
    const warrants = warrantStates(all, () => reported);
    for (const [address, state] of warrants) {
      if (listed.has(address)) listed.set(address, state.status);
      since.set(address, state.since);
    }
    const loops = new Map(all.map((k) => [k.address, k.labels?.[LOOP] || null]));
    // The registry doesn't say autoclaude or autocodex, and the row of a stopped loop doesn't either.
    for (const address of [...loop.own, ...loop.added.map((a) => a.address)]) if (!loops.get(address)) loops.set(address, "loop");
    // That loop has a line of its own: the row is another program's.
    for (const address of loop.stale) loops.set(address, null);
    // The plan runner is a loop too. It has no label and no registry entry: its report names it.
    for (const a of raw) if (a.app === "plan-runner") loops.set(a.address, a.app);
    const byAddress = new Map(raw.map((a) => [a.address, a]));
    const terminalsByAddress = new Map(all.map((k) => [k.address, k]));
    // Stop at the next tab, even through a chain of terminals without panes.
    const effective = warrants.size ? all.map(k => warrants.has(k.address) ? { ...k, status: warrants.get(k.address).status } : k) : all;
    const kids = new Map(raw.map((a) => [a.address, helpers(effective, a.address,
      (k) => !byAddress.has(k.address) || byAddress.get(k.address).tab === a.tab)]));
    const nested = new Set([...kids.values()].flat().map((h) => h.t.address));
    // The runner still reads its step's result and waits on its questions across tabs.
    const blockedStep = new Map();
    for (const a of raw) if (a.app === "plan-runner" && a.status === "working") {
      const steps = helpers(effective, a.address);
      for (const h of steps) if (listed.get(h.t.address) === "done") listed.set(h.t.address, "idle");
      blockedStep.set(a.address, steps.find((h) => helperStatus(h.t, listed) === "blocked")?.t);
    }
    const project = new Map(rows.map((r) => [r.w.id, r.g?.repo ?? r.w.id]));
    const tabs = new Map(spaces().flatMap((s) => s.tabs ?? []).map((tab) => [tab.id, tab]));
    // Herdr calls a finished agent idle the moment you look at it. Here it stays
    // done while you are on it: leaving makes it idle, a new prompt makes it working.
    for (const a of raw) {
      const on = a.status === "idle" && front.has(a.address) && (this.was.get(a.address) === "done" || this.reading.has(a.address));
      if (on) this.reading.add(a.address);
      else this.reading.delete(a.address);
    }
    this.was = listed;
    // Since when each helper is blocked: the core's time, else when this list first saw it.
    const jams = new Map(), now = Date.now();
    for (const h of [...kids.values()].flat()) if (helperStatus(h.t, listed) === "blocked")
      jams.set(h.t.address, since.get(h.t.address) || this.jams?.get(h.t.address) || now);
    this.jams = jams;
    const list = raw.filter((a) => !nested.has(a.address)).map((agent) => {
      const a = { ...agent, status: listed.get(agent.address), since: since.get(agent.address) };
      // A parent at work gets HELPER_GRACE to deal with its blocked helper. The plan runner can't answer one.
      const hushed = (h) => a.status === "working" && a.app !== "plan-runner" && now - jams.get(h.t.address) < HELPER_GRACE;
      const mine = kids.get(a.address), asking = mine.filter((h) => !hushed(h));
      const waits = [a.address, ...mine.map(h => h.t.address)].flatMap(k =>
        (warrants.get(k)?.waits ?? []).map(w => ({ ...w, source: k })));
      const blocking = waits.filter(w => warrants.get(w.source).status === "blocked" && !warrants.get(w.source).prompt);
      const jammed = asking.some((h) => helperStatus(h.t, listed) === "blocked");
      // A finished parent with a blocked helper asks through that helper, not itself.
      const own = a.status === "blocked" || (a.status === "done" && !jammed);
      // Its helpers with a pane that need you (only such a helper is "done": finished,
      // not looked at). The finished ones first, a look ends that; then the longest wait.
      const asks = asking.map((h) => h.t.address).filter((k) => ["blocked", "done"].includes(listed.get(k)))
        .sort((x, y) => (listed.get(x) === "blocked") - (listed.get(y) === "blocked") || since.get(x) - since.get(y));
      // The finished ones come first in `asks`, but a finished parent asks only through a blocked one.
      const first = a.status === "done" ? asks.find((k) => listed.get(k) === "blocked") : asks[0];
      const asker = own ? answerSession(a, all, raw, this.ps) : byAddress.get(first);
      const ask = asker?.address ?? null;
      // The plan runner only waits while its session is blocked: it must not look at work.
      const held = blockedStep.get(a.address);

      // The helper the row asks for, to name it beside its parent. A plan runner's sessions go by their tab.
      const culprit = own || a.app === "plan-runner" ? null
        : asking.find((h) => h.t.address === first) ?? asking.find((h) => helperStatus(h.t, listed) === "blocked");

      return {
        ...a,
        sessionName: terminalsByAddress.get(a.address)?.name,
        parent: terminalsByAddress.get(a.address)?.parent,
        via: culprit ? culprit.t.name || culprit.t.address : null,
        warrants: waits,
        warrantBlocked: blocking.length > 0,
        status: blocking.length ? "blocked" : this.reading.has(a.address) ? "done" : a.status,
        named: tabs.get(a.tab)?.named ?? true,
        loop: loops.get(a.address) ?? null,
        // Work again ends the wait (the mark comes off below).
        waiting: waits.length || a.status === "working" ? null : notes.get(a.address) ?? null,
        // Its work is done, but it still asks the person for something.
        asks: waits.length || a.status === "working" ? null : open.get(a.address) ?? null,
        // ponytail: the core's time only; unknown (0, an older core) counts as the longest wait.
        // Needing you only through a helper: since that helper did, not since its own work began.
        at: blocking.length ? Math.min(...blocking.map(w => w.at)) : !own && ask ? since.get(ask) : a.since ?? 0,
        project: project.get(a.space) ?? a.space,
        helpers: mine,
        // Why the runner only waits: it reports work then, so every mark here looks at this first.
        rests: held ? `Waits for its session ${held.name || held.address}, which is blocked`
          : a.app === "plan-runner" && a.status === "working" && /^Plan runner waits:/.test(a.title ?? "") ? a.title : null,
        stuck: asking.some((h) => ["blocked", "done"].includes(helperStatus(h.t, listed))),
        // Its helpers unfold for a hushed one too: seeing it is not being called to it.
        shows: mine.some((h) => ["blocked", "done"].includes(helperStatus(h.t, listed))),
        jammed,
        ask,
        // That helper as an agent, for its name in "Needs you": a row says where its click goes.
        asker: asker ? { ...asker, named: tabs.get(asker.tab)?.named ?? true } : null,
        // "In front" for the walk: the pane it would go to.
        facing: ask ? front.has(ask) : a.focused,
        held: mine.some((h) => front.has(h.t.address)),
      };
    });
    const bySpace = new Map();
    for (const a of list) bySpace.set(a.space, [...(bySpace.get(a.space) ?? []), a]);
    // Each mark is taken off once in a turn of work: a failed try is not made
    // again on every render, but the next turn of work tries again.
    for (const address of this.clearing) if (!notes.get(address) || listed.get(address) !== "working") this.clearing.delete(address);
    for (const a of raw) {

      if (listed.get(a.address) !== "working" || !notes.get(a.address) || this.clearing.has(a.address)) continue;
      this.clearing.add(a.address);
      this.wait(a.address, "");
    }

    // A loop in a helper's pane shows under its parent, not in the list: the loops block has it too.
    const tucked = raw.filter((a) => nested.has(a.address) && loops.get(a.address))
      .map((a) => ({ ...a, named: tabs.get(a.tab)?.named ?? true, loop: loops.get(a.address), at: a.since ?? 0 }));

    return { list, bySpace, listed, project, unlisted: loop.unlisted, tucked, warrants };
  },

  // What the filter and the search leave out (`this.ag.out`: agents; `gone`:
  // spaces). With the filter on, agents in a state that is off go (stays in
  // agents.js). The search keeps what has every typed word: a space by its own
  // words (`hit`: its name, repo, branch, machine, folder), with all its
  // agents; an agent by its own words and its space's. With a filter on,
  // spaces need a visible agent or a matching current or focused space.
  // A checkout stays while a worktree of it shows.
  sift(rows, all) {
    this.ag = this.agentState(rows, all);
    const query = this.query, ps = panes();
    this.ag.scoped = this.ag.list;
    if (this.focusSpace) {
      const ids = new Set(rows.map((r) => r.w.id));
      this.ag.scoped = this.ag.list.filter((a) => ids.has(a.space));
    }
    // The clock filter works on top of the states, with the same exceptions.
    const now = Date.now();
    const quiet = this.filtering ? this.ag.scoped.filter((a) => !stays(a, this.off) || (outByAge(a, this.old, now) && !exempt(a)) || hiddenApp(a, this.hideApps)) : [];
    this.ag.out = new Set(quiet.map((a) => a.address));
    this.ag.missed = new Set(); // what the search leaves out
    let folder = "", main = null;
    const automationFolder = folders(null).list.find((item) => item.id === AUTOMATIONS.id);
    const housing = new Map(); // another machine -> the name of the folder here that takes it in
    const out = rows.map((r) => {
      const mine = this.ag.bySpace.get(r.w.id) ?? [], m = r.w.machine;

      // A worktree is in its checkout's folder (see foldered).
      if (r.automation) folder = automationFolder.name;
      else if (query && (!r.tree || r.lead)) {
        const f = folders(m ?? null), kept = r.lead ? remembered(f, r.g.repo) : undefined;
        folder = f.list.find((x) => x.id === (kept !== undefined ? kept : folderOf(r.w, f, ps)))?.name ?? "";
      }

      if (query && m && !r.automation && !housing.has(m)) housing.set(m, folders(null).list.find((x) => x.id === machineFolder(m, rows.filter((k) => !k.automation && k.w.machine === m), ps))?.name ?? "");
      const words = [r.w.name, r.automation, r.g?.name, r.g?.branch, m, folder, r.automation ? null : housing.get(m)].filter(Boolean).join(" ");
      const hit = matches(query, words);
      for (const a of mine) if (!matches(query, `${words} ${agentText(a)}`)) { this.ag.out.add(a.address); this.ag.missed.add(a.address); }

      return { ...r, hit, gone: !this.showing(mine).length && !(hit && (this.focusSpace || r.w.active || !this.filtering)) };
    });
    for (const r of out) {

      // A repo heading's first worktree has no checkout row to keep.
      if (!r.tree || r.lead) main = r.lead ? null : r;

      else if (!r.gone && main) main.gone = false;
    }

    return out;
  },

  // Keep the tree and keyboard in the same order. Only a visible runner groups
  // its direct sessions. A handoff never adds another level.
  showing(mine) {
    const visible = byAge(mine.filter((a) => !this.ag.out.has(a.address)), this.oldest);
    const runs = new Map(visible.filter((a) => a.app === "plan-runner").map((a) => [a.address, []]));
    if (!runs.size) return visible;

    const roots = [];
    for (const a of visible) {
      const group = runs.has(a.address) ? roots : runs.get(a.parent) ?? roots;
      group.push(a);
    }
    return roots.flatMap((a) => {
      const steps = runs.get(a.address);
      if (!steps?.length) return [a];
      return [a, ...steps.map((step, i) => ({ ...step, runLine: i === steps.length - 1 ? "└" : "│" }))];
    });
  },

  // With the filter or a search on, a folder or a machine whose spaces all went
  // goes too. One with no spaces stays under the filter (a new folder must
  // show, to put spaces in); a search has no match in it.
  // ponytail: with the filter on, a folder that went is no place to drop a space; switch the filter off to sort spaces.
  bare(rows) {
    return rows.length ? Boolean(this.filtering || this.query) && rows.every((r) => r.gone) : Boolean(this.query);
  },

  // Enter in the search: to the first space it found, or to the first agent it
  // found when the space's own words do not match. Not to a checkout that only
  // stays above its worktree.
  go() {
    const shows = (s) => this.showing(this.ag?.bySpace.get(s.id) ?? []);
    const first = this.query && this.seen.find((s) => s.shown && (s.hit || shows(s).length));

    if (!first) return;
    this.search.blur();

    if (first.hit) run("space.select", { id: first.id });

    else run("pane.focus", { pane: shows(first)[0].pane });
  },

  clearSearch() {
    this.typed = "";
    this.search.set_value("");
    this.search.blur();
  },

  // The search box takes the keyboard. The rail has no box: the sidebar unfolds
  // first, to the width that its button (workspace-chrome) unfolds it to.
  focusSearch(cx) {
    this.focusBlock = null;
    if (narrow()) run("layout.resize", { id: "sidebar", px: shared("sidebar.width") ?? 268 });
    this.search.focus();
    // Again, twice. Soon: a sidebar that unfolds draws its box a frame later, and
    // the call above is lost there (measured 2026-12-12; a shown or a hidden
    // sidebar keeps it). Later, as the dialogs do: the popup that sent this may
    // take the keyboard back as it closes.
    for (const ms of [60, 300]) cx.timer.after(ms, () => this.search.focus());
  },

  // Pinned, an agent stays in view with the filter on. On its terminal (Herdr's own pin).
  pin(a) {
    run("terminal.pin", { terminal: a.address, pinned: !a.pinned });
  },

  focusSection(name, cx) {
    this.toggleFocus(null);
    this.hoveredBlock = null;
    this.focusBlock = name;
    cx.notify();
  },

  // A heading ends in the columns of an agent's row. The badge ends where the ages end. On hover the focus
  // button takes its place, as the wait button does with an age: the badge keeps its room, so nothing moves.
  // A folder has a + before it (`add`), in the columns that the buttons of a space have: 16 + the 9 gap + 16.
  // The press on the focus button must not fold the heading.
  focusSlot(t, id, badge, show, tip, press, lit = false, add = null) {
    return h_flex().relative().min_w(add ? 41 : 16).h(20).flex_none().justify_end()
      .when(Boolean(badge), el => el.child(show ? badge.opacity(0) : badge))
      .when(show, el => el.child(h_flex().absolute().right(0).top(2).gap(9)
        .when(Boolean(add), row => row.child(add))
        .child(div().id(id).size(16).flex_none().flex().items_center().justify_center().rounded(4).cursor_pointer()
          .text_color(lit ? t.accent : t.dim).hover(s => s.bg(t.raised).text_color(t.foreground)).tooltip(tip)
          .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
          .on_click((_e, cx) => { cx.stop_propagation(); press(cx); })
          .child(svg("mods/my-space-folders/focus.svg").size(14)))));
  },

  // The fold chevron, in the column of the agents' states: 13 + the 9 gap of a heading = 14 + the 8 gap of a row.
  foldMark(folded, t) {
    return div().w(13).flex_none().flex().justify_center()
      .child(svg(`mods/workspace-chrome/chevron-${folded ? "right" : "down"}.svg`).size(11).text_color(t.dim));
  },

  // Ends a section's heading: its badge, then the fold chevron at the edge.
  blockHeading(t, id, name, head, badge, folded) {
    return head.on_hover((over, cx) => {
      if (over) this.hoveredBlock = name;
      else if (this.hoveredBlock === name) this.hoveredBlock = null;
      cx.notify();
    }).child(this.focusSlot(t, id, badge, this.hoveredBlock === name, `Focus ${name}`, cx => this.focusSection(name, cx)))
      .child(this.foldMark(folded, t));
  },

  // A click anywhere on the bar shows all.
  focusBar(t, collapsed) {
    const folder = this.focusFolder;
    const name = this.focusBlock ?? (folder ? folders(folder.machine).list.find((f) => f.id === folder.id)?.name : spaces().find((s) => s.id === this.focusSpace)?.name);

    return h_flex().id("focus-exit").flex_none().mx(collapsed ? 4 : 10).mb(4).h(24).px(collapsed ? 0 : 8).gap(6).items_center().justify_center().rounded(6).cursor_pointer()
      .bg(t.accent + "26").text_size(12).text_color(t.foreground).hover((s) => s.bg(t.accent + "40")).tooltip("Show all spaces")
      .on_click((_e, cx) => { folder ? this.toggleFolderFocus(folder.machine, folder.id) : this.toggleFocus(this.focusSpace); cx.notify(); })
      .when(!collapsed, (el) => el.child(div().flex_1().min_w(0).truncate().child(`Focusing ${name}`)).child(div().flex_none().text_color(t.accent).child("Show all")))
      .child(div().flex_none().text_size(13).text_color(t.accent).child("×"));
  },

  // Only one folder of spaces shows, open; again to show all.
  toggleFolderFocus(machine, id) {
    this.focusBlock = null;
    const same = this.focusFolder?.id === id && (this.focusFolder.machine ?? null) === (machine ?? null);
    this.focusFolder = same ? null : { machine: machine ?? null, id };
    this.focusSpace = null;
  },

  toggleFocus(id) {
    this.focusBlock = null;
    this.focusFolder = null;
    this.focusSpace = this.focusSpace === id ? null : id ?? null;
    if (this.focusSpace && !spaces().some((s) => s.id === id && s.active)) run("space.select", { id });
  },

  // To the agent that has needed you longest, the project in front first
  // (queue in agents.js): "my-space-folders.attend".
  attend() {

    if (!this.ag) return;
    const front = spaces().find((s) => s.active);
    // A runner can direct its question to a step that also has a row. Visit it once.
    const targets = new Set(this.ag.scoped.filter((a) => a.ask && !a.waiting).map((a) => a.ask));
    const candidates = this.ag.scoped.filter((a) => !targets.has(a.address));
    const next = nextAgent(candidates, this.ag.project.get(front?.id) ?? front?.id ?? null, this.passed);

    // To its helper's pane when that is what needs you: looking at it there ends its "done".
    if (next) run("pane.focus", next.ask ? { terminal: next.ask } : { pane: next.pane });
    else notify({ title: "No other agent needs you" });
  },

  // Marks an agent as waiting for something else (`note`), or ends that (""):
  // a label on its terminal, so it stays through restarts and goes with it.
  wait(address, note) {

    if (checking()) return Promise.resolve();

    return hc(["label", address, `${WAITING}=${note}`])
      .then((r) => { if (r.code !== 0) throw new Error(r.stderr.trim()); })
      .catch((e) => notify({ title: "Could not change the waiting mark", body: e?.message || "hc label failed.", level: "error",
        action: { name: "pane.focus", args: { terminal: address } } }));
  },

  saveWait() {
    const { address, overlay } = this.waitFor;
    this.wait(address, this.note.value().trim() || NO_NOTE).finally(() => closeOverlay(overlay));
  },

  waitView(t) {
    const { address, overlay } = this.waitFor, a = agents().find((x) => x.address === address);

    return v_flex().id("agent-wait").font_family(".SystemUIFont").w_full().p(18).gap(16).bg(t.popover).text_color(t.foreground)

      .on_key_down((e, cx) => { if (e.key === "escape") { closeOverlay(overlay); cx.stop_propagation(); } })
      .child(h_flex().items_center().gap(8)
        .child(div().flex_1().min_w(0).truncate().text_size(15).font_semibold().child(a ? `${a.space_name} · ${a.tab_name} waits` : "The agent waits"))
        .child(dialogClose(t, "wait-cancel", () => closeOverlay(overlay))))
      .child(dialogField(t, "Waiting for", this.note, "Hide this agent from Needs you until it resumes work."))
      .child(h_flex().pt(4).gap(8).justify_end()
        .child(dialogButton(t, "wait-save", "Wait", true, () => this.saveWait())));
  },
};
