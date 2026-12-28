import { div, svg } from "gpui-kit";
import { h_flex, v_flex, Textarea, TextareaState, TextView, ScrollHandle } from "gpui-base";
import { agents, appHome, closeOverlay, exec, notify, openOverlay, panes, props, run, setShared, terminals, theme, window } from "herdr";

async function inbox(...args) {
  const result = await exec("node", ["--disable-warning=ExperimentalWarning", `${appHome()}/bin/decision-inbox.mjs`, ...args], { timeout: 8000 });
  if (result.code !== 0) throw new Error(result.stderr.trim() || "Decision inbox command failed.");
  return JSON.parse(result.stdout);
}

// For the count in the sidebar, and for the Answer button of the Plan panel (null: not read yet).
export function publish(requests) {
  setShared("decisions.pending", requests?.length ?? 0);
  setShared("decisions.waiting", requests?.map(({ id }) => id) ?? null);
}

export class DecisionInbox {
  requests = [];
  loaded = false;
  loading = false;

  start(cx, onChange = () => {}) {
    const poll = (cx) => {
      if (window()?.visible === false || this.loading) return;
      this.loading = true;
      const previous = this.requests;
      cx.spawn(async (cx) => {
        let changed = false;
        try {
          const current = await inbox("pending");
          if (previous !== this.requests) return;
          const known = new Map(previous.map(({ id, revision }) => [id, revision]));
          changed = !this.loaded || Boolean(this.lastError) || current.length !== previous.length ||
            current.some(({ id, revision }) => known.get(id) !== revision);
          if (changed) {
            this.requests = current;
            onChange(current, this.loaded ? current.filter(({ id }) => !known.has(id)) : []);
          }
          this.loaded = true;
          this.lastError = null;
        } catch (error) {
          const body = error?.message || "Could not read the decision inbox.";
          changed = body !== this.lastError;
          if (changed) notify({ title: "Decisions", body, level: "error" });
          this.lastError = body;
        } finally {
          this.loading = false;
          if (changed) cx.notify();
        }
      });
    };
    poll(cx);
    cx.timer.every(8000, poll);
  }

  remove(id) {
    this.requests = this.requests.filter((request) => request.id !== id);
  }
}

// The sidebar and the Plan panel open it too, with this same size (a mod cannot import from another).
export function openDecisions() {
  openOverlay({ mod: "my-agents", kind: "dialog", width: 920, height: 0.8, props: { decisions: true } });
}

// What the person is asked to do: the filled button. Not red: red is for a click that deletes
// (tests/red-controls.test.mjs). The sidebar draws the same button (my-space-folders/main.js).
export function decisionsButton(t, count, compact) {
  const label = `Decisions (${count})`;
  return div().id("agent-decisions").px(7).py(3).flex_none().rounded(5)
    .text_size(11).font_medium().bg(t.solid).text_color(t.solid_foreground).cursor_pointer().tooltip(label)
    .hover((el) => el.opacity(0.88))
    .accessibility_label(label).on_click(openDecisions)
    .child(compact ? `! ${count}` : label);
}

// Dialogs get a different localStorage per overlay. Keep drafts private to this mod across opens.
const drafts = new Map();
const ring = () => svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(theme().working).spin(900);

// Agents write Markdown or plain lines: each line break stays one.
const lines = (message) => message.replace(/([^\n])\n(?!\n)/g, "$1  \n");

// Only replace watch.mjs's directions when the runner's own step still has a live tab.
function answerTab(request) {
  const step = /^Plan step (\S+): /.exec(request.title)?.[1];
  if (!step || !agents().some(a => a.address === request.terminal && a.app === "plan-runner")) return null;
  const directions = /\n\nWhile its session \(([^)]+)\) is open, answer in the tab of that session: the button "Answer in its tab" in the Plan panel goes there\. Plan: (.+)$/.exec(request.messages[0]);
  if (!directions) return null;
  const [, terminal, plan] = directions;
  const live = terminals().some(x => x.address === terminal && x.state === "live" &&
    x.parent === request.terminal && x.labels?.["buvis.step"] === `step-${step}`);
  return live && panes().some(p => p.terminal === terminal) ? { terminal, plan, end: directions.index } : null;
}

// The button of the dialogs here, as dialogButton() of my-space-folders/model.js.
const button = (t, id, label, primary, action, { disabled = false, tip = null } = {}) => h_flex().id(id).h(32).px(14).flex_none().items_center().rounded(8).border_1()
  .border_color(primary ? t.solid : t.input).bg(primary ? t.solid : t.raised).text_color(primary ? t.solid_foreground : t.foreground)
  .text_size(12.5).font_medium().when(Boolean(tip), (el) => el.tooltip(tip))
  .when(disabled, (el) => el.opacity(0.5)).when(!disabled, (el) => el.cursor_pointer().hover((s) => s.opacity(0.88)).on_click(action)).child(label);

export class DecisionDialog {
  init(cx, checking) {
    this.inbox = new DecisionInbox();
    this.overlay = props().overlay;
    this.confirming = null;
    this.busy = false;
    this.input = TextareaState.new({ placeholder: "Type a reply…", rows: 2 });
    this.input.set_auto_grow(2, 8);
    this.input.focus();
    this.input.on("change", (_e, cx) => {
      if (this.selected) drafts.set(this.selected, this.input.value());
      cx.notify();
    });
    if (checking) return;
    this.inbox.start(cx, (current) => {
      const has = (id) => current.some((r) => r.id === id);
      for (const id of drafts.keys()) if (!has(id)) drafts.delete(id);
      this.confirming = null;
      // `request`: the question that the opener wants answered, when it still waits.
      if (!has(this.selected)) this.select(has(props()?.request) ? props().request : current[0]?.id);
    });
  }

  select(id) {
    this.confirming = null;
    this.selected = id;
    if (!this.inbox.requests.length) return closeOverlay(this.overlay);
    this.threadScroll = ScrollHandle.new(); // each question starts at its top
    this.input.set_value(drafts.get(id) ?? "");
  }

  finish(cx, request, dismiss) {
    const answer = this.input.value().trim();
    const index = this.inbox.requests.indexOf(request);
    if (this.busy || request.id !== this.selected || index < 0) return;
    if (dismiss ? this.confirming !== request : this.confirming || !answer) return;
    this.busy = true;
    cx.notify();
    const { id, revision, terminal } = request;
    cx.spawn(async (cx) => {
      try {
        await inbox(dismiss ? "dismiss" : "reply", id, String(revision), ...(dismiss ? [] : [answer]));
        drafts.delete(id);
        this.inbox.remove(id);
        publish(this.inbox.requests); // at once: the poll comes seconds later
        if (this.selected === id) this.select(this.inbox.requests[Math.min(index, this.inbox.requests.length - 1)]?.id);
      } catch (error) {
        notify({ title: "Decisions", body: error?.message || "Could not save your decision.", level: "error",
          ...(terminal ? { action: { name: "pane.focus", args: { terminal } } } : {}) });
      } finally {
        this.busy = false;
        cx.notify();
      }
    });
  }

  pager(t, index) {
    const requests = this.inbox.requests;
    const arrow = (name, icon, tip, target) => {
      const enabled = target && !this.busy && !this.confirming;
      return h_flex().id(name).size(28).items_center().justify_center().rounded(7).border_1().border_color(t.input)
        .bg(t.raised).tooltip(tip).accessibility_label(tip)
        .when(!enabled, el => el.opacity(0.4))
        .when(Boolean(enabled), el => el.cursor_pointer().hover(s => s.bg(t.hover)).on_click((_e, cx) => {
          this.select(target.id);
          this.input.focus();
          cx.notify();
        }))
        .child(svg(`mods/workspace-chrome/chevron-${icon}.svg`).size(15).text_color(t.foreground));
    };
    return h_flex().items_center().gap(10)
      .child(arrow("decision-prev", "left", "Previous question", requests[index - 1]))
      .child(div().text_size(12.5).font_semibold().text_color(t.accent).child(`${index + 1} of ${requests.length}`))
      .child(arrow("decision-next", "right", "Next question", requests[index + 1]));
  }

  thread(t, request, tab) {
    return v_flex().id(`decision-thread-${request.id}`).flex_1().min_h(0).gap(12).pr(14).overflow_y_scrollbar().track_scroll(this.threadScroll)
      .child(div().flex_none().text_size(15).line_height(1.4).font_semibold().text_color(t.ansi6).whitespace_normal().child(request.title))
      .children(request.messages.map((message, i) => v_flex().flex_none().gap(6).text_size(14).line_height(1.6)
        .when(i > 0, item => item.pt(12).border_t(1).border_color(t.border)
          .child(div().text_size(12).font_semibold().text_color(t.ansi3).child("Follow-up")))
        .child(TextView.markdown(`decision-${request.id}-${i}`, lines(tab && i === 0 ? message.slice(0, tab.end) : message))
          .raw_html(false).selectable(true).scrollable(false).w_full().text_color(t.foreground))));
  }

  actions(t, request, tab, close) {
    const row = h_flex().flex_none().items_center().gap(8);
    if (this.confirming === request) return row
      .child(div().flex_1().min_w(0).whitespace_normal().text_color(t.ansi3)
        .child("The agent will see this question as dismissed. Any draft will be lost."))
      .when(this.busy, el => el.child(ring()))
      .child(button(t, "keep-decision", "Keep pending", false, (_e, cx) => {
        this.confirming = null;
        this.input.focus();
        cx.notify();
      }, { disabled: this.busy }))
      .child(button(t, "confirm-remove", "Remove without reply", false, (_e, cx) => this.finish(cx, request, true),
        { disabled: this.busy }).text_color(t.blocked).border_color(t.blocked));
    return row
      .when(!tab && terminals().some(x => x.address === request.terminal), el => el
        .child(button(t, "decision-session", "Go to session", false, () => { close(); run("pane.focus", { terminal: request.terminal }); },
          { tip: "Show the terminal that asked. The question stays pending." })))
      .child(button(t, "dismiss-decision", "Remove…", false, (_e, cx) => { this.confirming = request; cx.notify(); },
        { disabled: this.busy, tip: "Remove this question without replying. You will be asked to confirm." }))
      .child(div().flex_1())
      .when(this.busy, el => el.child(ring()))
      .child(button(t, "close-decisions", "Close for now", false, close, { tip: "Keep the question pending and save your draft." }))
      .child(tab ? button(t, "answer-in-tab", "Answer in its tab", true, () => {
        close();
        run("pane.focus", { terminal: tab.terminal });
      }, { tip: `${tab.terminal} · ${tab.plan}` }) : button(t, "reply-decision", "Reply", true, (_e, cx) => this.finish(cx, request, false),
        { disabled: this.busy || !this.input.value().trim(), tip: "Send your reply (Cmd-Enter or Ctrl-Enter)" }));
  }

  render() {
    const t = theme(), requests = this.inbox.requests, index = requests.findIndex(r => r.id === this.selected);
    const request = requests[index], tab = request && answerTab(request), close = () => closeOverlay(this.overlay);
    return v_flex().id("decisions")
      .on_key_down((e, cx) => {
        if (!request || tab || e.key !== "enter" || !(e.modifiers?.platform || e.modifiers?.control)) return;
        this.finish(cx, request, false);
        cx.stop_propagation();
      })
      .size_full().min_h(0).p(18).gap(14).bg(t.popover).text_color(t.foreground).text_size(13)
      .child(h_flex().flex_none().items_center().gap(8)
        .child(div().flex_1().text_size(15).font_semibold().text_color(t.accent).child("Decisions"))
        .when(requests.length > 1, el => el.child(this.pager(t, index)))
        .child(h_flex().flex_1().justify_end().text_size(11.5).text_color(t.muted).child("Esc")))
      .when(!request, el => el
        .child(h_flex().flex_1().items_start().gap(6).text_color(t.muted)
          .children(this.inbox.lastError ? ["The decisions could not be read."] : [ring(), "Loading decisions"]))
        .child(h_flex().flex_none().justify_end().child(button(t, "close-decisions", "Close", false, close))))
      .when(Boolean(request), el => el
        .child(this.thread(t, request, tab))
        .when(!tab, body => body.child(div().flex_none().px(10).py(8).rounded(8).border_1().border_color(t.input).bg(t.background)
          .child(Textarea.new(this.input).w_full().text_size(14))))
        .child(this.actions(t, request, tab, close)));
  }
}
