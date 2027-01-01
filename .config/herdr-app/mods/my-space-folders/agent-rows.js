// The rows of agents, runs and helpers. Methods of the sidebar (main.js).

import { div, svg } from "gpui-kit";
import { v_flex, h_flex, Popover } from "gpui-base";
import { byAge, middle, lastMessage, fade, outByAge } from "./comfort.js";
import { spaces, panes, agents, focused, run, openOverlay, hc, layoutOptions, checking, shared, notify, exec, appHome, terminals } from "herdr";
import { warrantChecks, warrantWaits } from "./warrant-waits.js";
import { intentCommand } from "./warrant-review.js";
import { NO_NOTE, kind, agentLabel, duration, guest, helperStatus, PRIORITY } from "./agents.js";
import { STEP, agentNames, nameInk, sessionIcon, size } from "./look.js";
import { indent, where, helperChoices, openDecisions } from "./model.js";

// A state that is a character. It has one look in rows, headings and filters: plain, in its color.
const letterMark = (char, color) => div().w(14).flex_none().text_center().text_size(12).font_bold().text_color(color).child(char);
const questionMark = (t) => letterMark("?", t.accent);

const actionRow = (id, t) => h_flex().id(id).h(18 + size().row).flex_none().px(8).gap(6).items_center().rounded(5)
  .text_size(11.5 + size().text).cursor_pointer().hover((s) => s.bg(t.hover));

export const agentRowViews = {
  hover(address, over, cx) {

    if (over) this.hovered = address;

    else if (this.hovered === address) this.hovered = null;
    cx.notify();
  },

  // Reads the last thing an agent said, for its card.
  look(address, cx) {

    if (checking()) return;
    cx.spawn(async (cx) => {
      const r = await hc(["read", address, "--lines", "80"]).catch(() => null);

      if (r?.code === 0) this.peek[address] = lastMessage(r.stdout);
      cx.notify();
    });
  },

  // The "i" on an agent's row, seen under the pointer; a press opens the card with
  // all the row has no room for. It stays in place unseen, so an open card stays.
  card(a, t) {
    const pane = this.ps.find((p) => p.pane === a.pane);
    const space = spaces().find((s) => s.id === a.space);
    const branch = space ? this.git[where(space, this.ps)]?.branch : null;
    const line = (text, color) => text ? div().w_full().text_size(11.5).text_color(color).child(text) : null;
    const age = a.since ? ` · ${duration(Date.now() - a.since)}` : "";

    const shown = this.hovered === a.address;
    const icon = div().id(`info-${a.address}`).size(14).flex_none().flex().items_center().justify_center().cursor_pointer()
      .child(svg("mods/my-space-folders/info.svg").size(13).text_color(shown ? t.muted : "#00000000"));
    const pop = Popover.new(`card-${a.address}`).anchor("top_left")
      .trigger(icon)
      .content(v_flex().w(340).p(10).gap(4).rounded(8).border_1().border_color(t.border).bg(t.popover).text_color(t.foreground)
        .children([
          div().w_full().font_semibold().text_size(12.5).child(agentLabel(a)),
          line([a.space_name, a.tab_name, a.pane_name].filter(Boolean).join(" · "), t.muted),
          line(pane?.cwd, t.dim),
          line(branch ? `branch ${branch}` : null, t.dim),
          line(`${a.waiting || a.rests ? "waiting" : a.status}${age}`, t.muted),
          line(a.asks ? `Its step is done. It still asks: ${a.asks}` : null, t.accent),
          line(this.peek[a.address], t.foreground),
        ].filter(Boolean)));

    // The press stops here: the row under it goes to the pane.
    return div().id(`card-press-${a.address}`).flex_none()
      .on_mouse_down("left", (_e, cx) => { cx.stop_propagation(); this.look(a.address, cx); })
      .on_click((_e, cx) => cx.stop_propagation())
      .child(pop);
  },

  // An agent's state, last on its row so names start at the indent, in one width
  // for every state, so the ages stay in one column.
  stateSlot(a, t, inLoops = false) {
    const slot = div().w(14).flex_none().flex().justify_center();

    if (!a.waiting) return slot.opacity(fade(a, Date.now())).child(this.mark(a, t));
    // Waiting is a state: its mark is the hourglass, and in the tree a click ends the wait.
    const tip = `Waiting${a.waiting === NO_NOTE ? "" : `: ${a.waiting}`}`;

    return slot.id(`${inLoops ? "loops-wait" : "wait"}-${a.address}`).text_color(t.muted)
      .tooltip(inLoops ? tip : `${tip}. Click to end the wait.`)
      .when(!inLoops, (el) => el.rounded(4).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click((_e, cx) => { cx.stop_propagation(); this.wait(a.address, ""); }))
      .child(svg("mods/my-space-folders/hourglass.svg").size(13));
  },

  // The characters a name has room for, after `used` px of everything else.
  room(used) {
    return Math.max(8, Math.floor((this.width - used) / (6.3 + size().text / 2)));
  },

  // Agents stuck on a question, and the questions of the decision inbox, over the list, so none
  // hides below the fold. A question is one row: the session that asks it is not listed again.
  needs(t, pending) {
    const full = this.focusBlock === "Needs you";
    const asks = shared("decisions.list"), asked = new Set((asks ?? []).flatMap((d) => d.terminals ?? []));
    const blocked = this.ag.scoped.filter((a) => !a.warrants.length && (kind(a) === "blocked" && !asked.has(a.address) && !asked.has(a.ask)));
    // The plain list starts with blocked agents unless a filter hides one.
    const listed = !full && this.flat && blocked.every((a) => this.order.includes(a.address));
    const list = byAge(listed ? [] : blocked, this.needsOldest);

    // Without the list (an older inbox poller), one row says how many questions wait.
    const questions = asks ? asks.length : pending;
    const count = list.length + (asks ? questions : questions > 0 ? 1 : 0);
    if (!count) return null;
    if (full) this.ag.scoped = list;
    const item = (id, icon, space, info, detail, action) => v_flex().id(id).flex_none().py(4).px(8)
      .border_b(1).border_color(t.border).cursor_pointer().hover(s => s.bg(t.hover))
      .text_size(11.5 + size().text)
      .child(h_flex().items_center().gap(6).h(18 + size().row).child(icon)
        .child(space.flex_1().min_w(0).truncate().text_ellipsis_middle())
        .child(div().flex_none().text_size(10.5 + size().text).text_color(action ? t.accent : t.dim).child(action || info)))
      .child(detail.ml(20));
    const sessions = list.map(a => a.ask ?? a.address);
    const visibleQuestions = asks ?? [];
    const inbox = `Decisions (${pending})`;

    const badge = this.countBadge("needs-status", count, list.length ? "blocked" : "decision", t)
      .tooltip(questions ? `${list.length} blocked, ${questions} ${questions === 1 ? "question" : "questions"} to decide` : `${list.length} blocked`);
    const { block, folded } = this.attentionFrame(t, "needs", "Needs you", "bell", t.blocked, badge);
    if (folded) return block;
    return block
      .when(!full, el => el.max_h(340).overflow_y_scroll())
      .when(!asks && pending > 0, el => el.child(actionRow("agent-decisions", t).accessibility_label(inbox).on_click(() => openDecisions(null, sessions))
        .child(questionMark(t))
        .child(div().flex_1().min_w(0).truncate().font_semibold().text_color(t.accent).child(inbox))))
      .children((full ? visibleQuestions : visibleQuestions.slice(0, 1)).map(d => this.questionRow(item, d, t, full, sessions)))
      .children((full ? list : list.slice(0, questions ? 0 : 1)).map((a) => {
        const { space, session } = agentNames(a, t);
        const label = a.via ? `${agentLabel(a)} › ${a.via}` : agentLabel(a.asker ?? a);
        const names = `Space: ${a.space_name}\nSession: ${label}`;
        const age = a.at ? duration(Date.now() - a.at) : "";
        return item(`needs-${a.address}`, sessionIcon(a.asker ?? a, t), space.child(a.space_name), age,
          session.text_ellipsis_middle().child(label))
          .tooltip(names).accessibility_label(names)
          .on_click(() => openDecisions(null, sessions, a.ask ?? a.address));
      }))
      .when(!full && count > 1, el => el.child(this.showAllRow("needs-more", "Needs you", count, t)));
  },

  showAllRow(id, title, count, t) {
    const label = `Show ${count - 1} more`;
    return actionRow(id, t).pl(28).text_color(t.accent).role("button").accessibility_label(`${title}. ${label}`)
      .on_click((_e, cx) => this.focusSection(title, cx)).child(label);
  },

  attentionFrame(t, key, title, icon, color, badge) {
    const full = this.focusBlock === title;
    const folded = !full && localStorage.getItem(key + ".folded") === "1";
    // The frame and its margin share the same 8 px as the other headings.
    const block = v_flex().id(key === "needs" ? "needs-you" : key).flex_none().mx(7).mt(4).pb(folded ? 0 : 4)
      .rounded(8).border_1().border_color(color)
      .when(!full, el => el.child(this.blockHeading(t, key + "-focus", title,
        h_flex().id(key + "-fold").h(31).flex_none().px(8).gap(this.width < 170 ? 2 : 9).items_center().rounded(8).text_color(t.foreground)
          .cursor_pointer().hover(s => s.bg(t.hover))
          .tooltip((folded ? "Show " : "Fold ") + title)
          .bg(color + "33")
          .when(!folded, el => el.rounded_bl(0).rounded_br(0).border_b(1).border_color(color))
          .on_click((_e, cx) => { localStorage.setItem(key + ".folded", folded ? "0" : "1"); cx.notify(); })
          .child(h_flex().size(20).flex_none().rounded(5).items_center().justify_center().bg(t.dim)
            .child(svg(`mods/my-space-folders/${icon}.svg`).size(14).text_color("#ffffff")))
          .child(div().flex_1().min_w(0).truncate().font_bold().text_size(12 + size().text).child(title)),
        badge, folded)));
    return { block, folded };
  },

  loadPreviews(cx, list) {
    if (!cx?.spawn) return;
    const ids = list.flatMap(a => a.warrants).filter(w => !w.source.includes("/")).map(w => w.id).sort();
    const key = ids.join(",");
    if (key === this.previewKey) return;
    this.previewKey = key;
    this.previews = {};
    if (!ids.length) return;
    cx.spawn(async next => {
      try {
        const result = await exec("node", [`${appHome()}/mods/my-space-folders/preview-warrants.mjs`, ...ids], { timeout: 5000 });
        if (key !== this.previewKey) return;
        if (result.code !== 0) throw new Error(result.stderr || "Cannot read request details");
        this.previews = JSON.parse(result.stdout);
        next.notify();
      } catch (error) {
        notify({ level: "error", title: "Warrant preview unavailable", body: String(error) });
      }
    });
  },

  // Check each new request before the broker shows it. One at a time: the model server runs one slot.
  checkIntents(cx) {
    if (!cx?.spawn) return;
    const live = new Set(terminals().filter(k => !k.address.includes("/"))
      .flatMap(k => [...warrantChecks(k), ...warrantWaits(k).map(w => w.id)]));
    // Rows that show without a check (an older broker, the 3-minute cap) get one too, so a dialog opens with it.
    const ids = terminals().filter(k => !k.address.includes("/"))
      .flatMap(k => [...warrantChecks(k), ...warrantWaits(k).filter(w => w.action === "Review warrant").map(w => w.id)]);
    this.intents = Object.fromEntries(Object.entries(this.intents ?? {}).filter(([id]) => live.has(id)));
    this.intentQueue = [...new Set([...(this.intentQueue ?? []), ...ids.filter(id => !this.intents[id])])];
    for (const id of this.intentQueue) this.intents[id] = { busy: true };
    // A reload can drop the running task. A claim older than the longest check is stale.
    if (Date.now() - (this.intentBusy || 0) < 400000 || !this.intentQueue.length) return;
    this.intentBusy = Date.now();
    cx.spawn(async next => {
      for (let id; (id = this.intentQueue.shift());) {
        try {
          const result = await exec(...intentCommand(id, true), { timeout: 360000 });
          const out = JSON.parse(result.stdout || "{}");
          this.intents[id] = out.verdict ? out : { error: out.error || result.stderr || "No answer" };
        } catch (error) {
          this.intents[id] = { error: String(error) };
        }
        if (this.intents[id].error) notify({ level: "error", title: "Warrant intent check failed", body: this.intents[id].error });
      }
      this.intentBusy = 0;
      next.notify();
    });
  },


  warrants(t) {
    const list = this.ag.scoped.filter(a => a.warrants.length);
    if (!list.length) return null;
    const full = this.focusBlock === "Warrants";
    if (full) this.ag.scoped = list;
    const requests = list.flatMap(a => a.warrants.map(w => ({ a, w })))
      .sort((x, y) => (x.w.at - y.w.at) * (this.needsOldest ? 1 : -1));
    const badge = this.countBadge("warrants-status", requests.length, "blocked", t).tooltip("Requests outside the sandbox");
    const { block, folded } = this.attentionFrame(t, "warrants", "Warrants", "shield", t.ansi3, badge);
    if (folded) return block;
    return block.child(v_flex().id("warrant-list").when(!full, el => el.max_h(252).overflow_y_scroll())
      .children((full ? requests : requests.slice(0, 1)).map(({ a, w }) => this.requestRow(a, w, t, full))))
      .when(!full && requests.length > 1, el => el.child(this.showAllRow("warrants-more", "Warrants", requests.length, t)));
  },

  requestRow(a, w, t, full) {
    const hint = !w.source.includes("/") && this.previews?.[w.id];
    const reason = hint?.reason || agentLabel(a);
    const reject = w.action !== "Review warrant";
    const age = duration(Date.now() - w.at);
    const tip = [w.action, a.space_name, agentLabel(a), reason, hint?.program, age, w.id].filter(Boolean).join("\n");
    const { space, session } = agentNames(a, t);
    return v_flex().id(`warrant-${a.address}-${w.id}`).flex_none().py(4).px(8).border_b(1).border_color(t.border)
      .cursor_pointer().hover(s => s.bg(t.hover)).role("button").tooltip(tip).accessibility_label(tip)
      .text_size(11.5 + size().text).on_click((_e, cx) => {
        if (Date.now() >= w.expires) return cx.notify();
        openOverlay({ mod: "my-space-folders", kind: "dialog", width: 920, height: 0.8,
          props: { warrant: { source: w.source, id: w.id, pane: a.pane, space: a.space_name, spaceId: a.space, session: agentLabel(a),
            intent: this.intents?.[w.id]?.busy ? null : this.intents?.[w.id] ?? null } } });
      })
      .child(h_flex().items_center().gap(6).h(18 + size().row).child(sessionIcon(a, t))
        .child(space.flex_1().min_w(0).truncate().text_ellipsis_middle().child(a.space_name))
        .child(div().flex_none().text_size(10.5 + size().text).text_color(full ? t.dim : t.accent)
          .child(full ? age : reject ? "Review rejection" : "Review")))
      .child(h_flex().ml(20).gap(4).items_center()
        .child(session.flex_1().text_ellipsis_middle().child(agentLabel(a)))
        .when(full, el => el.child(div().flex_none().text_color(reject ? t.ansi3 : t.muted)
          .child((reject ? "Reject · " : "") + w.id.slice(0, 8)))));
  },

  questionRow(item, d, t, full, sessions) {
    const from = agents().find((a) => d.terminals?.includes(a.address));
    const project = from?.space_name ?? d.project ?? "Plan runner";
    const { space } = agentNames(from ?? {}, t);
    const tip = `Decide: ${d.title}\nIn: ${project}${d.step ? ` · Step ${d.step}` : ""}`;
    return item(`decision-${d.id}`, questionMark(t), space.child(project), d.step ? `Step ${d.step}` : "",
      div().whitespace_normal().text_color(t.foreground).child(d.title ?? "Open question"), full ? null : "Answer")
      .tooltip(tip).accessibility_label(tip).on_click(() => openDecisions(d.id, sessions));
  },

  // An agent's helpers fold by its own saved choice, else the layout's; never
  // while one of them needs you (`stuck`).
  tucked(a) {

    if (!a.helpers.length || a.shows) return false;
    const saved = helperChoices()[a.address];

    return typeof saved === "boolean" ? saved : layoutOptions().helpers === "folded";
  },

  // Only the most urgent state gets a count. The tooltip keeps the breakdown.
  statusBadge(id, states, label, t, small = false) {
    const counts = PRIORITY.map((state) => [state, states.filter((s) => s === state).length]).filter(([, n]) => n);
    if (!counts.length) return null;
    const [status, count] = counts[0];
    const summary = counts.map(([s, n]) => `${n} ${s === "working" ? "at work" : s}`).join(", ");

    return this.countBadge(id, count, status, t, small).tooltip(`${label}: ${summary}`);
  },

  countMark(status, t) {
    if (status === "decision") return questionMark(t);
    if (status === "waiting") return svg("mods/my-space-folders/hourglass.svg").size(12).mx(1).flex_none();
    return this.mark({ status }, t);
  },

  // The mark has the color of the state. The number looks as an age does, close to its mark: the gap of the filters.
  countBadge(id, count, status, t, small = false) {
    return h_flex().id(id).flex_none().items_center().gap(2).h(small ? 18 : 20)
      .text_color(status === "decision" ? t.accent : t[status] ?? t.muted)
      .child(this.countMark(status, t))
      .child(div().text_size(11).text_color(t.dim).child(String(count)));
  },

  helperFold(a, t) {
    const open = !this.tucked(a);
    const badge = !open && this.statusBadge(`helper-status-${a.address}`, a.helpers.map((h) => helperStatus(h.t, this.ag.listed)), "Helpers", t, true);

    return div().id(`fold-${a.address}`).h(18).px(3).gap(3).flex().flex_none().items_center().rounded(4).text_size(11)
      .text_color(t.dim).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => {
        cx.stop_propagation();

        if (a.shows) return;
        localStorage.setItem("helpers.folded", JSON.stringify({ ...helperChoices(), [a.address]: open }));
        cx.notify();
      })
      .child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(11).flex_none())
      .when(Boolean(badge), (el) => el.child(badge));
  },

  // An agent's state: the one busy ring at work, "!" when blocked, a dot when
  // it finished, a ring when idle, "?" when its step is done but it still asks.
  mark(a, t) {

    if (a.rests) return div().id(`on-session-${a.address}`).flex_none().text_color(t.muted)
      .tooltip(a.rests)
      .child(svg("mods/my-space-folders/hourglass.svg").size(13));

    if (a.status === "working") return svg("mods/workspace-chrome/spinner.svg").size(12).mx(1).flex_none().text_color(t.working).spin(900);

    if (a.status === "blocked") return letterMark("!", t.blocked);

    if (a.asks) return questionMark(t).id(`asks-${a.address}`).tooltip(`Its step is done. It still asks: ${a.asks}`);

    if (a.status === "idle") return div().size(7).mx(3).flex_none().rounded(4).border(1.5).border_color(t.idle ?? t.dim);

    return div().size(7).mx(3).flex_none().rounded(4).bg(t[a.status] ?? t.dim);
  },

  // What ends an agent's row: its helpers' fold, time at work or waiting for you
  // (under the pointer, the button that makes it wait), its state. A waiting
  // agent keeps its age: its hourglass is its state (stateSlot).
  agentEnd(a, t, inline = false, led = false) {
    const wait = div().id(`wait-${a.address}`).flex_none().p(2).rounded(4).cursor_pointer()
      .text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground))
      .tooltip("Wait for something else")
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => {
        cx.stop_propagation();
        openOverlay({ mod: "my-space-folders", kind: "dialog", width: 420, props: { wait: a.address } });
      })
      .child(svg("mods/my-space-folders/hourglass.svg").size(13));
    const working = a.status === "working";
    // Every row has an age, as in the plain list, which also sorts by it.
    const since = (working ? a.since : a.at) || null;
    const age = since ? div().flex_none().text_size(11).text_color(t.dim)
      .when(working, (el) => el.tooltip("Time since the agent reported working"))
      .child(duration(Date.now() - since)) : null;
    // On a space's own row the state goes to the agent: the row goes to the space.
    const state = !inline ? this.mark(a, t) : div().id(`state-${a.address}`).flex_none().cursor_pointer()
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click(() => run("pane.focus", { pane: a.pane })).child(this.mark(a, t));

    // An agent at work gets no button: work ends a wait at once.
    return [
      a.pinned ? div().id(`pin-${a.address}`).flex_none().text_color(t.dim).tooltip("Pinned: it stays in view with the filter on. Right-click to unpin.")
        .child(svg("mods/workspace-chrome/pin.svg").size(11)) : null,
      a.helpers.length ? this.helperFold(a, t) : null,
      !a.waiting && this.hovered === a.address && a.status !== "working" ? wait : age,
      a.waiting || led ? null : state,
    ].filter(Boolean);
  },

  // Under a space's row: its agents when it has several (one shows on the
  // space's own row), and each agent's helpers.
  agentRows({ w, i, tree, folder, nested }, t, mine) {
    // A short step in from the space's avatar, or from a worktree's branch mark.
    const inset = indent(this.focusSpace ? null : folder, nested) + (tree ? 12 : 0) + STEP;
    // A space dragged onto these rows lands as on their space's own row, not out of its folder.
    const owned = (el) => el.on_mouse_move((_e, cx) => this.dragOver(i, w, cx)).on_mouse_up("left", (_e, cx) => this.dragEnd(i, w, folder, cx));

    const height = 26 + size().row;
    const guide = (left, last) => div().absolute().left(left - 9).top(0).w(6).h(last ? height / 2 : height)
      .border_l(1).border_color(t.dim).opacity(0.6)
      .when(last, (el) => el.border_b(1).rounded_bl(5));
    return this.showing(mine).flatMap((a) => {
      const left = inset + (a.runLine && this.width - inset >= 180 ? 16 : 0);
      const crowded = mine.filter((b) => b.tab === a.tab).length > 1;
      const row = (el, line) => this.tall(height, owned(el)
        .when(Boolean(line), (item) => item.relative().child(guide(left, line === "└"))));
      return [
        row(this.agentRow(a, left, crowded, t), a.runLine),
        ...(this.tucked(a) ? [] : a.helpers.map((h) => row(this.helperRow(h, left, t), a.runLine === "│"))),
      ];
    });
  },

  // An automation's run on one line: the automation's name, how long ago, its
  // state. A click goes to it; a right-click is the space's menu (close it there).
  runRows({ w, folder, nested }, t, a) {
    const inset = indent(this.focusSpace ? null : folder, nested);
    const line = h_flex().id(`run-${w.id}`).h(28 + size().row).flex_none().pl(inset).pr(8).gap(9).items_center().rounded(8).cursor_pointer()
      .when(a.focused, (el) => this.highlight(el, t.selected, a.address))
      .when(this.dim(a), (el) => el.opacity(0.5))
      .hover((s) => s.bg(t.hover))
      .on_hover((over, cx) => this.hover(a.address, over, cx))
      .on_click(() => run("pane.focus", { pane: a.pane }))
      .on_mouse_down("right", () => this.menu(w))
      .child(div().flex_1().min_w(0).truncate().text_color(nameInk(a, t)).child(middle(w.name, this.room(inset + 102))))
      .child(this.card(a, t))
      .children(this.agentEnd(a, t, false, true))
      .child(this.stateSlot(a, t));

    return [this.tall(28 + size().row, line),
      ...(this.tucked(a) ? [] : a.helpers.map((h) => this.tall(26 + size().row, this.helperRow(h, inset + STEP, t))))];
  },

  // A pressed space over space `w` (place `i`), or over its agents' rows: where it would land.
  dragOver(i, w, cx) {
    const source = spaces()[this.pressed];
    const over = source && (source.machine ?? null) === (w.machine ?? null) ? i : null;

    if (this.pressed !== null && (this.over !== over || this.overFolder !== null)) {
      this.over = over;
      this.overFolder = null;
      cx.notify();
    }
  },

  // The button let go on space `w`, or on its agents' rows.
  dragEnd(i, w, folder, cx) {
    const from = this.pressed;
    const over = this.over;
    this.pressed = null;
    this.over = null;
    // Dropped on a space: it goes to that place, and into that space's folder.

    if (from !== null && over === i && from !== i) { this.drop(from, folder); run("space.move", { id: spaces()[from].id, index: i + 1 }); }

    else if (from === i) run("space.select", { id: w.id });
    cx.notify();
  },

  // The agent you are on. From a shell pane, the agents of that shell's tab.
  lit(a) {
    // `held`: a helper of it is in front. That helper's row is the lit one, unless folded away.
    return a.focused || (a.held && this.tucked(a)) || (a.tab === focused()?.tab && !this.ag.scoped.some((b) => b.focused || b.held));
  },

  // Dimmed: the filter would take this agent, but you are on it.
  dim(a) {
    return !this.filtersPaused && guest(a, this.off, outByAge(a, this.old, Date.now()), this.hideApps);
  },

  // Called as the tab bar calls its tab (agentLabel); `crowded`: its tab holds
  // more of the space's agents.
  agentRow(a, inset, crowded, t) {
    const label = agentLabel(a, crowded);
    // Several handoffs can use the same step name, even after the launcher exits.
    const repeated = a.named && this.ag.bySpace.get(a.space)?.some((b) => b.tab !== a.tab && b.named && b.tab_name === a.tab_name);
    const detail = a.pane_name || (repeated && a.sessionName);
    const narrowStep = a.runLine && this.width - inset < 164;
    const runnerId = /^plan-[0-9a-f]{10}$/.test(detail);
    const compact = runnerId || ((a.runLine || repeated) && this.width - inset < 210);
    const name = narrowStep ? label.replace(/^(?:☰ )?step-(?=\d)/, "") : label;
    const more = detail && detail !== label && !compact ? detail : "";
    // Leave room for the step number even with a two-digit age and the working ring.
    const detailWidth = a.runLine && more ? Math.min(84, this.width - inset - 184) : 84;
    const used = inset + 106 + (more ? Math.min(detailWidth, more.length * 6) + 8 : 0);

    return h_flex().id(`agent-${a.address}`).h(26 + size().row).flex_none().pl(inset).pr(8).gap(8).items_center().rounded(8).text_size(12.5 + size().text).cursor_pointer()
      .when(this.lit(a), (el) => this.highlight(el, t.hover, a.address))
      .when(this.dim(a), (el) => el.opacity(0.5))
      .hover((s) => s.bg(t.hover))
      .on_hover((over, cx) => this.hover(a.address, over, cx))
      .on_click(() => run("pane.focus", { pane: a.pane }))
      .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); this.pin(a); })
      .child(sessionIcon(a, t))
      .child(div().flex_1().min_w(0).truncate().text_color(nameInk(a, t))
        .when(Boolean(narrowStep), (el) => el.mx(-4))
        .when(Boolean(compact && (detail || narrowStep)), (el) => el.tooltip(detail ? `${label} · ${detail}` : label))
        .child(middle(name, this.room(used - 22))))
      .when(Boolean(more), (el) => el.child(div().flex_shrink(0).max_w(detailWidth).text_ellipsis_middle().tooltip(more).text_size(11).text_color(t.dim).child(more)))
      .child(this.card(a, t))
      .children(this.agentEnd(a, t, false, true))
      .child(this.stateSlot(a, t));
  },

  // A helper: a click goes to its pane when it has one, else peeks at it.
  helperRow({ t: k, lines }, inset, t) {
    const status = helperStatus(k, this.ag.listed);
    // Same-step handoffs can leave both tabs open. Use the helper's own name
    // when the tab name would repeat its parent's.
    const ps = panes(), pane = ps.find((p) => p.terminal === k.address);
    const tabs = pane ? spaces().flatMap((s) => s.tabs ?? []) : [];
    const tab = pane && ps.filter((p) => p.tab === pane.tab).length === 1 ? tabs.find((b) => b.id === pane.tab) : null;
    const parentPane = ps.find((p) => p.terminal === k.parent);
    const parentTab = tabs.find((b) => b.id === parentPane?.tab);
    const own = k.name || k.template || k.program?.name || k.address;
    const repeated = tab?.named && parentTab?.named && tab.name === parentTab.name;
    const label = repeated ? (own === tab.name ? k.address : own) : tab?.named ? tab.name : own;

    return h_flex().id(`sub-${k.address}`).h(26 + size().row).flex_none().pl(inset).pr(8).gap(0).items_center().rounded(8).text_size(12.5 + size().text).cursor_pointer()
      .when(focused()?.terminal === k.address, (el) => this.highlight(el, t.hover, k.address))
      .hover((s) => s.bg(t.hover))
      .on_click(() => run(this.ag.listed.has(k.address) ? "pane.focus" : "terminal.peek", { terminal: k.address }))
      .children(lines.map((l) => div().self_start().mt(-4).w(9).h(17).mr(4).flex_none()
        .when(Boolean(l), (el) => el.border_l(1.5).border_color(t.input))
        .when(l === "└" || l === "├", (el) => el.border_b(1.5).rounded_bl(6))))
      .child(div().mr(6).child(sessionIcon({ program: k.program }, t)))
      .child(div().id(`sub-name-${k.address}`).flex_1().min_w(0).truncate().text_color(t.muted).tooltip(repeated ? tab.name : own).child(label))
      .child(this.stateSlot({ status }, t));
  },
};
