// The tree: folders, machines, spaces and their rows. Methods of the sidebar (main.js).

import { div, svg, image } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { spaces, machines, panes, agents, terminals, focused, window, run, hc, notify, openOverlay, shared, setShared, appHome, readTextFile, writeTextFile, exec } from "herdr";
import { automationNames, outsideAutomations, kind, matches, urgent } from "./agents.js";
import { middle } from "./comfort.js";
import { focusRows, gatherOrphans, remember, remembered, repoPath } from "./space-focus.js";
import { twins, mergeSpaces, nextMerge, madeFrom } from "./twins.js";
import { MARK, STEP, size } from "./look.js";
import { AUTOMATIONS, folders, indent, newSpaceIn, folderOf, machineFolder, saveFolders, rowHeight, where, glyph, tone, isPicture } from "./model.js";
import { ring } from "./buvis-lib.js";

// The Notes panel (mods/tab-notes) keeps a tab's own note in a file with the tab's id as its
// name, and removes the note of a tab that is gone. A merge gives a tab a new id.
const noteFile = (tab) => `${appHome()}/tab-notes/${encodeURIComponent(tab)}.md`;

export const treeViews = {
  // A machine's folders, each with its spaces and the machines it takes in,
  // then the spaces in none. A worktree goes where its checkout's space goes.
  // Every space goes in `seen` in this order, folded away (`hidden`) or not,
  // for the keys that step through the list.
  foldered(rows, machine, t, collapsed, { guests = [], nested = false, hidden = false, seen = [] } = {}) {
    const headed = new Set(); // repos whose heading is out (see gatherOrphans)
    // The heading goes above the first of its worktrees that shows.
    const under = (r) => {
      if (!r.under || collapsed || headed.has(r.g.repo)) return [];
      headed.add(r.g.repo);

      // Drawn as a space row: the repo's icon (read in a worktree; no tabs, so no
      // program icon), else its letter, in a color that stays the repo's.
      const hues = Object.values(MARK), fill = hues[[...r.g.repo].reduce((sum, c) => sum + c.charCodeAt(0), 0) % hues.length];

      return [this.tall(rowHeight({}), h_flex().id(`repo-${r.g.repo}`).h(rowHeight({})).flex_none().pl(indent(this.focusSpace ? null : r.folder, r.nested)).pr(8).gap(9).items_center().rounded(8).text_color(fill)
        .hover((s) => s.bg(t.hover))
        // A handle for the whole group, and the same target as its spaces.
        .on_mouse_down("left", () => { this.pressed = r.i; this.over = r.i; })
        .on_mouse_up("left", (_e, cx) => {
          if (this.pressed !== null && this.pressed !== r.i) this.drop(this.pressed, r.folder);
          // A click: a space on the main checkout takes the heading's place, in
          // its folder (see adopt).
          else if (this.pressed === r.i) {
            const on = r.w.machine ?? null;
            setShared("space-folders.new", { machine: on, id: r.folder, at: r.i, color: fill, before: spaces().map((s) => s.id), until: Date.now() + 60000 });
            run("space.new", { ...(on ? { machine: on } : {}), name: r.under, folder: repoPath(r.g.repo).replace(/\/\.git$/, "") });
          }
          this.pressed = null; this.over = null; this.overFolder = null;
          cx.stop_propagation();
          cx.notify();
        })
        .child(this.avatar({ ...r.w, tabs: [], name: r.under }, r.g, t, fill))
        .child(div().flex_1().min_w(0).truncate().child(r.under)))];
    };
    const draw = (r, folded) => {
      const away = folded || r.gone, mine = this.ag.bySpace.get(r.w.id) ?? [];
      seen.push({ id: r.w.id, shown: !away, folder: r.folder, hit: r.hit });
      // agent.next and agent.prev go to the agents that show first; Herdr adds the rest after them.

      if (!away) this.order.push(...this.showing(mine).map((a) => a.address));

      if (away) return [];

      if (collapsed) return [this.compact(r, t)];
      // An automation with its one agent takes one line, not two.
      const [only, more] = this.showing(mine);

      return r.automation && only && !more ? this.runRows(r, t, only) : [...under(r), this.tall(rowHeight(r), this.row(r, t, mine)), ...this.agentRows(r, t, mine)];
    };
    const f = folders(machine);
    const ps = panes();
    // A machine inside the focused folder comes whole: the focus picked it, not its own folders.
    const focus = nested ? null : this.focusFolder;
    const list = focus ? f.list.filter((x) => x.id === focus.id) : f.list;
    let parent = null;
    const placed = rows.map((r) => {

      if (!r.tree || r.lead) {
        const kept = r.lead ? remembered(f, r.g.repo) : undefined;
        parent = r.automation ? AUTOMATIONS.id : kept !== undefined ? kept : folderOf(r.w, f, ps);
      }

      return { ...r, folder: parent, nested };
    });
    // Not in focus: it may show another of a repo's checkout spaces first.
    const repos = this.focusSpace ? null : remember(f.repos, placed);

    if (repos) saveFolders(machine, { ...f, repos });

    if (this.focusSpace) return placed.flatMap((r) => draw(r, false));

    let drawn = false; // a folder is out, so the next one needs a line over it
    const folded = [
      ...list.flatMap((f, n) => {
        const inside = placed.filter((r) => r.folder === f.id);
        const visitors = guests.filter((g) => g.folder === f.id);
        const counted = [...inside, ...visitors.flatMap((g) => g.rows)];
        const inbox = f.id === AUTOMATIONS.id;
        const needs = inbox && !machine ? this.visibleAutomationNeeds(f.name) : [];
        if (inbox && !counted.length && !needs.length) return [];
        // A search looks into a folded folder.
        const open = this.query || this.focusFolder ? { ...f, folded: false } : f, away = hidden || open.folded;

        const headless = hidden || (inbox ? !needs.length && this.bare(counted) && Boolean(this.query) : this.bare(counted));
        const line = drawn && !collapsed && f.id !== AUTOMATIONS.id;
        // Automations is pinned, so the next folder's line stands under it, as under any folder.
        if (!headless) drawn = true;

        return [
          ...(headless ? [] : [
            // A gap and a thin line show where the folder above ends.
            ...(line ? [this.tall(9, div().h(9).flex_none().flex().items_center().px(4).child(div().w_full().h(1).bg(t.border)))] : []),
            this.folderHead(open, n, machine, counted, t, collapsed, nested, needs),
          ]),
          ...(!away && !collapsed ? this.automationAttentionRows(needs, t, nested) : []),
          ...inside.flatMap((r) => draw(r, away)),
          ...visitors.flatMap((g) => this.machineSection(g.m, g.rows, t, collapsed, { nested: true, hidden: away, seen })),
        ];
      }),
    ];
    const loose = focus ? [] : placed.filter((r) => !r.folder).flatMap((r) => draw(r, hidden));
    if (loose.length) this.heads.set(loose[0], null);

    return [...folded, ...loose];
  },

  folderHead(f, n, machine, inside, t, collapsed, nested, needs) {
    const target = this.pressed !== null && this.overFolder === f.id;
    const inFocus = this.focusFolder?.id === f.id && (this.focusFolder.machine ?? null) === (machine ?? null);
    // A folder dragged over this one: a line where it would go, as for spaces.
    const moving = this.moving, aimed = moving && moving.id !== f.id && this.overMove === f.id;
    // As tall as a space's row, with an 18px tile where a space has its avatar.
    const head = h_flex().relative().id(`folder-${f.id}`).h(collapsed ? 36 : 31).flex_none().px(collapsed ? 5 : 8).when(!collapsed, (el) => el.pl(indent(null, nested))).gap(9).items_center().rounded(8)
      .text_color(t.foreground).cursor_pointer()
      .when(target, (el) => el.bg(t.selected).border_1().border_color(t.accent))
      .when(!target, (el) => el.hover((s) => s.bg(t.hover)))
      .when(Boolean(moving) && moving.id === f.id && this.overMove !== f.id, (el) => el.opacity(0.5))
      .when(Boolean(aimed), (el) => el.child(div().absolute().left(0).right(0).h(2).bg(t.accent)
        .when(moving.index < n, (line) => line.bottom(0)).when(moving.index > n, (line) => line.top(0))))
      .on_mouse_down("left", () => { this.moving = { machine, id: f.id, index: n }; this.overMove = f.id; })
      .on_hover((over, cx) => {
        if (over) this.hoveredFolder = f.id;
        else if (this.hoveredFolder === f.id) this.hoveredFolder = null;
        cx.notify();
      })
      .on_mouse_move((_e, cx) => {

        if (this.pressed !== null && this.overFolder !== f.id) { this.overFolder = f.id; this.over = null; cx.notify(); }
        const over = this.moving && (this.moving.machine ?? null) === (machine ?? null) ? f.id : null;

        if (this.moving && this.overMove !== over) { this.overMove = over; cx.notify(); }
      })
      .on_mouse_up("left", (_e, cx) => {

        if (this.pressed !== null) this.drop(this.pressed, f.id);

        else if (this.moving && this.moving.id !== f.id && this.overMove === f.id) this.reorder(machine, this.moving.id, f.id);
        this.pressed = null; this.over = null; this.overFolder = null; this.moving = null; this.overMove = null;
        cx.notify();
      })
      // In a search every folder shows open: a fold would change nothing in view.
      .on_click(() => {
        if (!this.query) this.toggleFolder(machine, f.id);
      })
      .on_mouse_down("right", () => openOverlay({ mod: "my-space-folders", kind: "popup", width: 280,
        height: f.id === AUTOMATIONS.id ? 190 : 160, props: { folderMenu: f.id, machine } }));
    this.tall(collapsed ? 36 : 31, head);
    this.heads.set(head, { f, machine });
    // Built like a space's avatar, with the folder's emoji or the standard mark.
    const tile = h_flex().size(20).flex_none().rounded(5).items_center().justify_center().bg(f.color ? (MARK[f.color] ?? f.color) : isPicture(f.icon) ? "#00000000" : f.icon ? "#073642" : t.dim)
      .child(isPicture(f.icon) ? (this.pics[f.icon.trim()] ? image(this.pics[f.icon.trim()]).size(f.color ? 14 : 20) : div().size(14))
        : f.icon ? div().max_w(19).overflow_hidden().text_size(11).text_color("#ffffff").child(f.icon)
        : svg("mods/workspace-chrome/folder.svg").size(11).text_color("#ffffff"));

    if (collapsed) return head.justify_center().child(tile);
    // Ordinary folders count spaces. Automations counts runs, even in a shared space.
    // A waiting agent can still be blocked in Herdr.
    const inbox = f.id === AUTOMATIONS.id;
    const states = inside.flatMap(({ w }) => {
      const mine = this.ag.bySpace.get(w.id);
      const own = mine?.length ? (inbox ? this.showing(mine) : mine).map(kind) : [w.status];
      const visible = own.filter((state) => !(state === "working" && !this.filtersPaused && this.off.includes("working")));
      return inbox ? visible : [urgent(visible)];
    });
    const badge = inbox ? this.automationsBadge(needs, states, t) : f.folded && this.statusBadge(`folder-status-${f.id}`, states, "Spaces", t);

    const showFocus = inFocus || this.hoveredFolder === f.id;
    const add = this.rowButton(`folder-add-${f.id}`, "plus", `New space in ${f.name}`, t, () => newSpaceIn(machine, f.id));

    return head
      .child(tile)
      .child(div().flex_1().min_w(0).truncate().font_bold().text_size(12 + size().text).text_color(f.color ? (MARK[f.color] ?? f.color) : t.foreground).child(f.name))
      .child(this.focusSlot(t, `folder-focus-${f.id}`, badge, showFocus, inFocus ? "Show all folders" : `Focus ${f.name}`,
        (cx) => { this.toggleFolderFocus(machine, f.id); cx.notify(); }, inFocus, add))
      .child(this.foldMark(f.folded, t));
  },

  // The automations' runs: each space the scheduler made, with its agent.
  automationNames(all = terminals()) {
    if (!this.autoSharedSpaces) return new Map();
    return automationNames(all, this.autoSpaces, this.autoSharedSpaces);
  },

  runs() {
    const names = this.automationNames(), list = agents();

    return spaces().filter((w) => names.has(w.id))
      .map((w) => ({ w, name: w.named ? w.name : names.get(w.id), a: list.find((a) => a.space === w.id) ?? null }));
  },

  visibleAutomationNeeds(folder) {
    return (this.autoNeeds ?? []).filter(({ name, machine, status }) =>
      matches(this.query, [folder, name, machine, status].filter(Boolean).join(" ")));
  },

  automationAttentionRows(needs, t, nested) {
    const height = 28 + size().row;
    const inset = indent(AUTOMATIONS.id, nested);
    return needs.map(({ id, name, machine, status }) => {
      const label = status === "review" ? "Review" : status === "missed" ? "Missed" : "Failed";
      const title = machine ? `${name} · ${machine}` : name;
      return this.tall(height, h_flex().id(`automation-attention-${id}`).h(height).flex_none()
        .pl(inset).pr(8).gap(9).items_center().rounded(8).cursor_pointer().role("button")
        .hover((s) => s.bg(t.hover)).tooltip(`${title} · ${label} · Open Automations inbox`)
        .accessibility_label(`${title}, ${label}, open Automations inbox`)
        .on_click(() => {
          setShared("automations.open-inbox", true);
          run("layout.select", { stack: "panel-body", child: "automations" });
          run("layout.show", { id: "panel" });
        })
        .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(middle(title, this.room(inset + 114))))
        .child(div().flex_none().text_size(11).text_color(t.dim).child(label))
        .child(div().w(14).flex_none().flex().justify_center().child(this.countMark(status === "review" ? "decision" : "blocked", t))));
    });
  },

  automationsBadge(needs, states, t) {
    if (!needs.length) return this.statusBadge("folder-status-automations", states.filter((s) => s === "working"), "Runs", t);
    const reports = needs.filter(({ status }) => status === "review").length;
    const failed = needs.length - reports;
    const said = [failed && `${failed} failed`, reports && `${reports} to review`].filter(Boolean).join(", ");

    return this.countBadge("folder-status-automations", needs.length, failed ? "blocked" : "decision", t).tooltip(`Automations need you: ${said}`);
  },

  // The count is the panel's: a mod cannot import from another mod, so node runs the panel's
  // script (mods/automations/needs-you.mjs). One read at a time: a request that comes during
  // a read makes one more read after it, so a change that the panel signals is not lost.
  refreshAutomations(cx) {
    cx.spawn(async (cx) => {
      if (this.autoBusy) { this.autoAgain = true; return; }
      this.autoBusy = true;

      try {
        do {
          this.autoAgain = false;
          await this.readAutomations(cx);
        } while (this.autoAgain);
      } finally { this.autoBusy = false; }
    });
  },

  // A failure is said once for each reason, and the last count stays.
  async readAutomations(cx) {
    try {
      const r = await exec("node", [`${appHome()}/mods/automations/needs-you.mjs`], { timeout: 30000 });

      if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim().split("\n").pop() || `The count script ended with code ${r.code}`);
      const { needs, spaces, sharedSpaces } = JSON.parse(r.stdout);

      if (!Array.isArray(needs) || needs.some((item) => typeof item?.id !== "string" || typeof item.name !== "string" ||
        !["failed", "missed", "review"].includes(item.status) || (item.machine != null && typeof item.machine !== "string"))) {
        throw new Error("Invalid Automations attention list");
      }
      if (!Array.isArray(spaces) || spaces.some((entry) => !Array.isArray(entry) || entry.length !== 2 ||
        entry.some((value) => typeof value !== "string" || !value))) {
        throw new Error("Invalid Automations space list");
      }
      if (!Array.isArray(sharedSpaces) || sharedSpaces.some((space) => typeof space !== "string" || !space)) {
        throw new Error("Invalid shared project space list");
      }
      this.autoSaid = null;

      if (JSON.stringify(needs) !== JSON.stringify(this.autoNeeds) || JSON.stringify(spaces) !== JSON.stringify(this.autoSpaces) ||
        JSON.stringify(sharedSpaces) !== JSON.stringify(this.autoSharedSpaces)) {
        this.autoNeeds = needs;
        this.autoSpaces = spaces;
        this.autoSharedSpaces = sharedSpaces;
        cx.notify();
      }
    } catch (e) {
      const body = String(e?.message ?? e);

      if (body !== this.autoSaid) notify({ level: "error", title: "The Automations count could not be read", body });
      this.autoSaid = body;
    }
  },

  // Spaces in order, each worktree space moved under its main checkout's. `twin`: the
  // earlier space that shows the same name (see twins.js), else null.
  ordered(names) {
    const sp = spaces(), ps = panes();
    const ready = (w) => this.shown.has(w.id) || where(w, ps) in this.git || Date.now() - (this.born[w.id] ??= Date.now()) > 1500;

    for (const w of sp) if (!this.shown.has(w.id) && ready(w)) this.shown.add(w.id);
    const list = sp.map((w, i) => {
      const automation = names.get(w.id);
      return { w: automation && !w.named ? { ...w, name: automation } : w, i, automation, g: this.git[where(w, ps)] ?? null };
    }).filter((r) => this.shown.has(r.w.id));
    const mains = new Set(list.filter((r) => !r.automation && r.g && !r.g.linked).map((r) => r.g.repo));
    // Share the same parent names with the agent panel, including remote worktrees.
    const parentNames = new Map(list.filter(r => !r.automation && r.g && !r.g.linked).map(r => [r.g.repo, r.w.name]));
    const agentNames = Object.fromEntries(list.map(r => [r.w.id, !r.automation && r.g?.linked ? (parentNames.get(r.g.repo) || r.g.name) : r.w.name]));
    if (JSON.stringify(shared("workspace.agent-space-names")) !== JSON.stringify(agentNames)) {
      setShared("workspace.agent-space-names", agentNames);
    }
    const nested = (r) => !r.automation && r.g?.linked && mains.has(r.g.repo);
    const out = [];
    const placed = new Set(); // repos whose worktrees are listed (under the first of its spaces)
    for (const r of list) {

      if (nested(r)) continue;
      out.push({ ...r, tree: null });

      if (r.automation || !r.g || r.g.linked || placed.has(r.g.repo)) continue;
      placed.add(r.g.repo);
      const kids = list.filter((k) => nested(k) && k.g.repo === r.g.repo);
      kids.forEach((k, n) => out.push({ ...k, tree: n === kids.length - 1 ? "└─" : "├─" }));
    }

    const rows = gatherOrphans(out), same = twins(rows);

    return rows.map((r) => ({ ...r, twin: same.get(r.w.id) ?? null }));
  },

  // Whether a machine's spaces are still coming in.
  machineLoading(m) {
    const layout = machines().find(k => k.name === m)?.layout;

    return layout === "loading" || (!layout && this.machines.some(k => k.name === m && k.state === "connected"))
      || spaces().some(s => (s.machine ?? null) === m && !this.shown.has(s.id));
  },

  loadingRow(m, t, collapsed) {

    // The one busy indicator: the same ring as the tab bar, agents list and Ship bar.
    return h_flex().id(`machine-loading-${m ?? "local"}`).h(28).flex_none().px(8).gap(6).items_center().text_size(12).text_color(t.dim)
      .child(ring(t))
      .when(!collapsed, (e) => e.child("Loading…"));
  },

  // A machine's header and, unless it's folded, its folders and spaces. In a
  // folder on this computer (`nested`) the header is indented like the
  // folder's spaces, and the machine's folders and spaces a step further (see indent).
  machineSection(m, mine, t, collapsed, { nested = false, guests = [], hidden = false, seen = [] } = {}) {
    const machine = this.machines.find(k => k.name === m);
    const connected = !m || machine?.state === "connected";
    // A search looks into a folded machine.
    const folded = this.folded.has(m) && !this.query;
    const head = h_flex().id(`machine-${m ?? "local"}`).h(26).flex_none().pl(collapsed ? 2 : nested ? 8 + STEP : 8).pr(collapsed ? 2 : 8).gap(7).items_center().text_size(11).text_color(t.dim)
      .cursor_pointer().hover(s => s.bg(t.hover))
      .on_click((_e, cx) => {

        if (this.query) return;
        folded ? this.folded.delete(m) : this.folded.add(m);
        localStorage.setItem("machines.folded", JSON.stringify([...this.folded]));
        cx.notify();
      })
      .child(svg(`mods/workspace-chrome/${m ? "server" : "monitor"}.svg`).size(13).flex_none())
      .when(!collapsed, el => el.child(div().flex_1().truncate().child(m ?? "This computer"))
        .when(!connected, el => el.child(div().flex_none().child((machine?.state ?? "asleep").replace(/_/g, " "))))
        .when(connected, el => el.child(div().id(`machine-folder-${m ?? "local"}`).flex_none().px(3).rounded(4).hover(s => s.bg(t.hover).text_color(t.foreground))
          .on_click((_e, cx) => { cx.stop_propagation(); this.newFolder(m); }).child(svg("mods/workspace-chrome/folder-plus.svg").size(12))))
        .when(connected, el => el.child(div().id(`machine-add-${m ?? "local"}`).flex_none().px(4).rounded(4).hover(s => s.bg(t.hover).text_color(t.foreground))
          .on_click((_e, cx) => { cx.stop_propagation(); newSpaceIn(m, null); }).child("+")))
        .child(div().size(6).rounded(3).flex_none().bg(connected ? t.ansi2 : t.dim))
        .child(svg(`mods/workspace-chrome/chevron-${folded ? "right" : "down"}.svg`).size(11).flex_none()));
    const empty = h_flex().id(`machine-new-${m ?? "local"}`).h(28).flex_none().pl(indent(null, nested)).pr(8).gap(7).items_center().rounded(7)
      .text_size(12).text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground))
      .on_click(() => newSpaceIn(m, null))
      .child(svg("mods/workspace-chrome/plus.svg").size(12)).when(!collapsed, el => el.child("New space there"));
    const body = mine.length || guests.length ? this.foldered(mine, m, t, collapsed, { guests, nested, hidden: hidden || folded, seen })
      : [this.machineLoading(m) ? this.loadingRow(m, t, collapsed) : empty];

    this.tall(26, head);
    this.heads.set(head, null);
    // The one row under a machine with no spaces.
    if (!mine.length && !guests.length) this.tall(28, body[0]);

    return hidden || this.bare([...mine, ...guests.flatMap((g) => g.rows)]) ? [] : [head, ...(folded ? [] : body)];
  },

  // The rows, under a header per machine once one isn't this computer. A
  // machine a folder here takes in shows in that folder instead. `seen`
  // collects the spaces in this order (see foldered).
  grouped(t, collapsed, seen = []) {
    const all = terminals(), rowsInOrder = this.ordered(this.automationNames(all));
    const ordered = this.sift(focusRows(rowsInOrder, this.focusSpace), all);
    // The status bar shows the sidebar's own split: agents the state chips count, and those in automation runs.
    const listed = this.ag?.list ?? [], counted = outsideAutomations(listed, this.automationNames(all)).length;
    const split = { agents: counted, automations: listed.length - counted };
    if (JSON.stringify(shared("agents.split")) !== JSON.stringify(split)) setShared("agents.split", split);
    if (this.focusFolder) {
      const { machine, id } = this.focusFolder, ps = panes();
      const away = machine ? [] : ordered.filter((r) => !r.automation && r.w.machine);
      const guests = [...new Set(away.map((r) => r.w.machine))].sort().map((m) => {
        const mine = away.filter((r) => r.w.machine === m);

        return { m, rows: mine, folder: machineFolder(m, mine, ps) };
      }).filter((g) => g.folder === id);

      return this.foldered(ordered.filter((r) => (r.w.machine ?? null) === machine), machine, t, collapsed, { guests, seen });
    }
    if (this.focusSpace) {
      const anchor = ordered.find((r) => r.w.id === this.focusSpace);
      return anchor ? this.foldered(ordered, anchor.w.machine ?? null, t, collapsed, { seen }) : [];
    }

    const ps = panes();
    const automation = ordered.filter((r) => r.automation);
    const rows = ordered.filter((r) => !r.automation);
    // Decluttered: only show a machine header when that machine has spaces here.
    const remote = [...new Set(rows.map(r => r.w.machine).filter(Boolean))].sort();
    const guests = remote.map((m) => {
      const mine = rows.filter((r) => r.w.machine === m);

      return { m, rows: mine, folder: machineFolder(m, mine, ps) };
    });
    const housed = guests.filter((g) => g.folder);
    const loose = guests.filter((g) => !g.folder);
    const local = [...automation, ...rows.filter((r) => !r.w.machine)];

    if (!loose.length) {
      return this.machineLoading(null) && !local.length && !housed.length
        ? [this.loadingRow(null, t, collapsed)]
        : this.foldered(local, null, t, collapsed, { guests: housed, seen });
    }

    return [
      ...this.machineSection(null, local, t, collapsed, { guests: housed, seen }),
      ...loose.flatMap((g) => this.machineSection(g.m, g.rows, t, collapsed, { seen })),
    ];
  },

  // The folder-derived avatar: a folder's own icon (.herdr/icon.svg|png) first,
  // else the icon of the program running in the space, else the repo name's
  // first letter (falling back to the space name) on the color tile.
  avatar(w, g, t, fill) {
    const ps = panes();
    const committed = this.spaceIcon(w, ps);

    if (committed) {

      if (committed.tint) {

        return h_flex().size(18).flex_none().rounded(5).bg(fill).items_center().justify_center()
          .child(svg(committed.path).size(14).text_color("#ffffff"));
      }

      return h_flex().size(18).flex_none().rounded(5).items_center().justify_center()
        .child(image(committed.path).size(16));
    }
    const tabs = new Set((w.tabs ?? []).map((c) => c.id));
    const inSpace = ps.filter((p) => tabs.has(p.tab));
    const program = (inSpace.find((p) => p.program?.agent && p.program?.icon) ?? inSpace.find((p) => p.program?.icon))?.program;

    if (program?.icon) {

      if (program.tint) {

        return h_flex().size(18).flex_none().rounded(5).bg(fill).items_center().justify_center()
          .child(svg(program.icon).size(14).text_color("#ffffff"));
      }

      return h_flex().size(18).flex_none().rounded(5).items_center().justify_center()
        .child(image(program.icon).size(16));
    }
    const label = (g?.name?.[0] ?? w.name?.[0] ?? "?").toUpperCase();

    return h_flex().size(18).flex_none().rounded(5).bg(fill).items_center().justify_center().text_size(10.5).font_bold().text_color("#ffffff").child(label);
  },

  // Where a space is, to tell two spaces that show one name apart: the checkout of its first
  // terminal (`repo`: true), else that terminal's folder (`repo`: false when git says that it
  // is in no repo, null while git has not said).
  spot(w, ps) {
    const key = where(w, ps), top = this.git[key]?.top;

    return top ? { at: top, repo: true } : { at: JSON.parse(key)[1] ?? null, repo: key in this.git && this.git[key] === null && !this.unsure.has(key) ? false : null };
  },

  // Two spaces that show one name merge by themselves, with no click (see nextMerge in
  // twins.js). One look a second is enough for a wait of a minute, and the rows are not cheap
  // (a look takes about 4 ms here, measured 2026-12-25 with 46 spaces).
  // A look that finds one of these holds starts each wait again: a merge runs (it closes a
  // space, and the pair that it tries must stay tried), the person drags a row or a folder (a
  // space that closes moves the rows under the pointer), or the window is out of sight (nobody
  // would see the note, and the recall mod would list the moved tabs as closed later). A merge
  // that is over within a second is seen by no look: pairs that are due together merge a second
  // or two apart.
  mergeSettled(cx, now) {
    if (now - (this.looked ?? -Infinity) < 1000) return;
    this.looked = now;
    const held = this.merging?.size ? "a merge runs" : this.pressed !== null || this.moving ? "a row or a folder is dragged"
      : window()?.visible === false ? "the window is out of sight" : null;

    if (held) { this.settling = { ...this.settling, waits: new Map() }; this.tell({ held }); return; }
    const all = terminals(), ps = panes();
    const names = this.autoSharedSpaces ? this.automationNames(all) : automationNames(all);
    const { pair, why, ...kept } = nextMerge(this.ordered(names),
      { panes: ps, terminals: all, place: (w) => this.spot(w, ps), typing: focused()?.terminal ?? null }, this.settling ?? {}, now);
    this.settling = kept;
    this.tell({ pairs: why });

    if (pair) this.mergeTwin(pair.from, pair.to, cx, true);
  },

  // Why two spaces that show one name are still two, for whoever asks: "twins.why" in this
  // mod's store (data/my-space-folders/store.json). Written when it changes.
  tell(why) {
    const text = JSON.stringify(why);

    if (text === this.told) return;
    this.told = text;
    localStorage.setItem("twins.why", text);
  },

  // Two spaces that show one name become one: the terminals of `w` go to the space `to`.
  // One merge at a time: each one closes a space, and the next would start from an old list.
  // `quiet`: nobody clicked (see mergeSettled). The view stays, and a note leads to the tabs.
  mergeTwin(w, to, cx, quiet = false) {
    this.merging ??= new Set();

    if (this.merging.size) return;
    const tabs = new Set(w.tabs.map((tab) => tab.id));
    // Read before the first await: where the log's entry leads back to.
    const terminal = panes().find((p) => tabs.has(p.tab) && p.terminal)?.terminal;
    this.merging.add(w.id);
    cx.notify();
    cx.spawn(async (cx) => {
      const notes = new Map();
      // After a merge that nobody asked for, a toast leads to the tabs that moved (`front`: a
      // terminal of them). `part`: why only some of them did.
      const announce = (moved, front, part) => {
        if (quiet && moved) notify({ title: `Merged ${part ? "a part of " : ""}two spaces called ${w.name}`, body: `${part ? `${part} Some tabs` : "The tabs of one of them"} are in the other one now. Click to go to them.`, action: { name: "pane.focus", args: { terminal: front } } });
      };

      try {
        // Read before a tab goes: its note does not outlive it (see noteFile).
        for (const [id, text] of await this.tabNotes(w.tabs)) notes.set(id, text);
        // Each note goes to its tab as soon as the tab is there: a reload of this mod can end
        // this task before the merge is over.
        const landed = async (was, now) => { if (notes.has(was)) { await this.keepNote(now, notes.get(was)); notes.delete(was); } };
        const { moved, stayed, ended, front, stopped } = await mergeSpaces({ from: w.id, to, quiet }, { spaces, panes, terminals, run, hc, sleep: (ms) => cx.sleep(ms), landed });
        announce(moved, front, stopped && "The merge stopped when you came to one of them.");

        if (stayed) notify({ title: `${w.name} stays open`, body: `${stayed === 1 ? "A tab with a panel stays" : `${stayed} tabs with a panel stay`} there: a panel cannot move.` });

        // Said, not only skipped: if Herdr's list was wrong, the address is what finds the terminal.
        if (ended.length) notify({ title: `Merged ${w.name} without ${ended.join(", ")}`, body: `${ended.length === 1 ? "It" : "They"} closed during the merge.` });
      } catch (e) {
        notify({ level: "error", title: `Could not merge ${w.name}`, body: e?.message || String(e), ...(terminal ? { action: { name: "pane.focus", args: { terminal } } } : {}) });
        // The error log is not in view, and the tabs that moved before the failure stay moved.
        announce(e?.moved, e?.front, "The merge failed on its way (see the error log).");
      } finally {
        // First what needs no `cx`: after a reload of this mod, the next use of it ends this task.
        await this.keepNotes(notes);
        this.uncloseMoved(w.tabs);
        // The merge closed the space in front and showed where its tabs went: `closed` must not
        // go to its neighbor now. (If no tab moved, or the merge was a quiet one, Herdr's own
        // choice of the next space stays.)
        if (this.front?.id === w.id && !spaces().some((s) => s.id === w.id)) this.front = null;
        this.merging.delete(w.id);
        cx.notify();
      }
    });
  },

  // The recall mod lists a tab whose id is gone as a closed tab (its shared
  // "recall.closed-tabs"). A tab that the merge made again under a new id did not close, and
  // neither did one that went back to its space: its row goes from that list. The rows of
  // other tabs stay.
  uncloseMoved(tabs) {
    const ids = spaces().flatMap((s) => s.tabs.map((tab) => tab.id));
    const open = new Set(tabs.map((tab) => tab.id).filter((id) => ids.includes(id) || ids.some(madeFrom(id))));
    const closed = shared("recall.closed-tabs");

    if (Array.isArray(closed) && closed.some((row) => open.has(row?.id))) setShared("recall.closed-tabs", closed.filter((row) => !open.has(row?.id)));
  },

  // The notes of these tabs: [tab id, text] for each tab that has one.
  async tabNotes(tabs) {
    const notes = [];

    for (const { id } of tabs) {
      const text = await readTextFile(noteFile(id));

      if (text) notes.push([id, text]);
    }

    return notes;
  },

  // A note for the tab `tab`, written only where no note is. A note that cannot be written
  // goes to the log with its text: the Notes panel has removed its file by now.
  async keepNote(tab, text) {
    try {
      if (await readTextFile(noteFile(tab)) === null) await writeTextFile(noteFile(tab), text, null);
    } catch (e) {
      notify({ level: "error", title: "The note of a merged tab was not kept", body: `${e?.message || String(e)}. The note: ${text}` });
    }
  },

  // After a merge each note that is left is with the tab that its tab is now: the same one
  // (it stayed, or it went back), else the one that the merge made from it. A note whose tab
  // is nowhere goes to the log with its text.
  async keepNotes(notes) {
    const ids = spaces().flatMap((s) => s.tabs.map((tab) => tab.id));

    for (const [id, text] of notes) {
      const now = ids.includes(id) ? id : ids.find(madeFrom(id));

      if (now) await this.keepNote(now, text);
      else notify({ level: "error", title: "The note of a merged tab was not kept", body: `Its tab is not there any more. The note: ${text}` });
    }
  },

  // On the later of two spaces that show one name, always in view: the rows look the same.
  mergeButton(w, twin, t) {
    const busy = Boolean(this.merging?.has(w.id));

    return div().id(`merge-${w.id}`).size(16).flex_none().flex().items_center().justify_center().rounded(4).cursor_pointer()
      .text_color(t.dim)
      .hover((s) => s.bg(t.raised).text_color(t.foreground))
      .tooltip(busy ? "Moving its tabs" : `Another space is called ${w.name} too. Click to move this one's tabs there.`)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => { cx.stop_propagation(); this.mergeTwin(w, twin, cx); })
      .child(busy ? ring(t) : svg("mods/my-space-folders/merge.svg").size(14));
  },

  row({ w, i, g, tree, folder, nested, automation, twin }, t, mine = []) {
    // A lit agent row carries the highlight. A shell tab with no agent lights its space.
    const on = w.active && !this.showing(mine).some((a) => this.lit(a) || a.held);
    const inFocus = this.focusSpace === w.id;
    const showFocus = inFocus || this.hoveredSpace === w.id;
    const showMerge = Boolean(twin || this.merging?.has(w.id));
    const colors = shared("space.colors") ?? {};
    const color = colors[w.id] ?? "ansi6";
    const fill = color.startsWith("#") ? color : (MARK[color] ?? t[color]);
    // Every agent gets a row of its own (see agentRows), so this row never says "no agent".
    const repo = g && !tree && g.name.toLowerCase() !== w.name.toLowerCase() ? g.name : "";
    // Under its checkout a worktree's "feature-" says nothing, and the row is short.
    const label = tree ? w.name.replace(/^(feature|bugfix|hotfix|release|support)-/, "") : w.name;

    return v_flex()
      .relative()
      .id(`space-${w.id}`)
      .pl(indent(this.focusSpace ? null : folder, nested))
      // Focus shows in the headings' focus column: 8 padding + 13 fold chevron + 9 gap.
      // Merge stays still when it appears (9 gap + 16 button more).
      .pr(showFocus ? 30 : showMerge ? 55 : 8)
      .h(rowHeight({ tree }))
      .flex_none()
      .justify_center()
      .rounded(8)
      .when(on, (el) => this.highlight(el, t.selected, w.id))
      .when(!on, (el) => el.hover((s) => s.bg(t.hover)))
      .when(this.pressed === i && this.over !== i, (el) => el.opacity(0.5))
      .when(this.pressed !== null && this.over === i && this.pressed !== i, (el) => el.child(
        div().absolute().left(0).right(0).h(2).bg(t.accent)
          .when(this.pressed < i, line => line.bottom(0))
          .when(this.pressed > i, line => line.top(0)),
      ))
      .on_mouse_down("left", () => {
        this.pressed = i;
        this.over = i;
      })
      .on_mouse_move((_e, cx) => this.dragOver(i, w, cx))
      .on_mouse_up("left", (_e, cx) => this.dragEnd(i, w, folder, cx))
      .on_mouse_down("right", () => this.menu(w))
      .on_hover((over, cx) => {
        if (over) this.hoveredSpace = w.id;
        else if (this.hoveredSpace === w.id) this.hoveredSpace = null;

        cx.notify();
      })
      .child(
        h_flex()
          .gap(9)
          .items_center()
          .when(Boolean(tree), el => el.pl(12).child(svg("mods/workspace-chrome/branch.svg").size(13).flex_none().text_color(t.dim)))
          .when(!tree, el => el.child(this.avatar(w, g, t, fill)))
          // The name takes the room left by the agent's state and the extra words.
          .child(div().min_w(0).truncate().text_color(fill)
            .when(!repo, (el) => el.flex_1())
            .when(Boolean(automation) || label !== w.name, (el) => el.tooltip(w.name)).child(label))
          .when(Boolean(repo), (el) => el.child(div().flex_1().min_w(0).truncate().text_right().text_size(11.5).text_color(t.dim).child(repo)))
          // + is next to focus, in the column of the headings' +.
          .when(this.hoveredSpace === w.id, (el) => el
            .when(Boolean(g && !g.linked), (el) => el.child(this.rowButton(`worktree-${w.id}`, "branch", "Open or create a worktree", t, () => this.worktrees(w))))
            .child(this.rowButton(`tab-${w.id}`, "plus", "New tab", t, () => run("tab.new", { space: w.id }))))
          .when(showMerge, el => el.child(this.mergeButton(w, twin, t)))
          .when(showFocus, (el) => el.child(div().id(`focus-${w.id}`).size(16).flex_none().flex().items_center().justify_center().rounded(4).cursor_pointer()
            .text_color(inFocus ? t.accent : t.dim)
            .hover((s) => s.bg(t.raised).text_color(t.foreground))
            .tooltip(inFocus ? "Show all spaces" : `Focus ${w.name} and its worktrees`)
            .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
            .on_click((_e, cx) => { cx.stop_propagation(); this.toggleFocus(w.id); cx.notify(); })
            .child(svg("mods/my-space-folders/focus.svg").size(14)))),
      );
  },

  compact({ w, i, automation }, t) {
    // With work filtered out, it is not news.
    // A space whose only "work" is a runner that waits is not at work.
    const mine = this.ag.list.filter((a) => a.space === w.id), seen = mine.some((a) => a.rests) ? urgent(mine.map(kind)) : w.status;
    const status = !this.filtersPaused && this.off.includes("working") && seen === "working" ? null : seen;

    return h_flex()
      .id(`space-${w.id}`)
      .h(26)
      .flex_none()
      .justify_center()
      .gap(4)
      .when(Boolean(automation), (el) => el.tooltip(w.name))
      .when(w.active, (el) => this.highlight(el, t.raised, w.id))
      .hover((s) => s.bg(t.hover))
      .on_click(() => run("space.select", { id: w.id }))
      .child(div().text_color(w.active ? t.foreground : t.muted).child(String(i + 1)))
      .child(div().text_color(tone(t, status)).child(glyph(status)));
  },
};
