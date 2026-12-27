import { div, svg } from "gpui-kit";
import { h_flex, v_flex, Textarea, TextareaState, TextView, ScrollHandle } from "gpui-base";
import { appHome, closeOverlay, exec, notify, openOverlay, props, run, setShared, terminals, theme, window } from "herdr";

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

const draftKey = (id) => `decision-draft-${id}`;

// Agents write Markdown or plain lines: each line break stays one.
const lines = (message) => message.replace(/([^\n])\n(?!\n)/g, "$1  \n");

// The button of the dialogs here, as dialogButton() of my-space-folders/model.js.
const button = (t, id, label, primary, action, { disabled = false, tip = null } = {}) => h_flex().id(id).h(32).px(14).flex_none().items_center().rounded(8).border_1()
  .border_color(primary ? t.solid : t.input).bg(primary ? t.solid : t.raised).text_color(primary ? t.solid_foreground : t.foreground)
  .text_size(12.5).font_medium().when(Boolean(tip), (el) => el.tooltip(tip))
  .when(disabled, (el) => el.opacity(0.5)).when(!disabled, (el) => el.cursor_pointer().hover((s) => s.opacity(0.88)).on_click(action)).child(label);

export class DecisionDialog {
  init(cx, checking) {
    this.inbox = new DecisionInbox();
    this.listScroll = ScrollHandle.new(); // keep both offsets across re-renders
    this.busy = false;
    this.input = TextareaState.new({ placeholder: "Your reply", rows: 3 });
    this.input.set_auto_grow(3, 8);
    this.input.focus();
    this.input.on("change", (_e, cx) => {
      if (this.selected) localStorage.setItem(draftKey(this.selected), this.input.value());
      cx.notify();
    });
    if (checking) return;
    this.inbox.start(cx, (current) => {
      // `request`: the question that the opener wants answered, when it still waits.
      const has = (id) => current.some((r) => r.id === id);
      if (!has(this.selected)) this.select(has(props()?.request) ? props().request : current[0]?.id);
    });
  }

  select(id) {
    this.selected = id;
    this.threadScroll = ScrollHandle.new(); // each question starts at its top
    this.input.set_value(id ? localStorage.getItem(draftKey(id)) ?? "" : "");
  }

  finish(cx, request, dismiss) {
    const answer = this.input.value().trim();
    if (this.busy || (!dismiss && !answer)) return;
    this.busy = true;
    cx.notify();
    const { id, revision, terminal } = request;
    cx.spawn(async (cx) => {
      try {
        await inbox(dismiss ? "dismiss" : "reply", id, String(revision), ...(dismiss ? [] : [answer]));
        localStorage.removeItem(draftKey(id));
        this.inbox.remove(id);
        publish(this.inbox.requests); // at once: the poll comes seconds later
        if (this.selected === id) this.select(this.inbox.requests[0]?.id);
      } catch (error) {
        notify({ title: "Decisions", body: error?.message || "Could not save your decision.", level: "error",
          ...(terminal ? { action: { name: "pane.focus", args: { terminal } } } : {}) });
      } finally {
        this.busy = false;
        cx.notify();
      }
    });
  }

  render() {
    const t = theme(), requests = this.inbox.requests, request = requests.find(({ id }) => id === this.selected);
    const ring = () => svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900);
    const close = () => closeOverlay(props().overlay);
    return v_flex().id("decisions")
      .on_key_down((e, cx) => {
        if (!request || e.key !== "enter" || !(e.modifiers?.platform || e.modifiers?.control)) return;
        this.finish(cx, request, false);
        cx.stop_propagation();
      })
      .size_full().min_h(0).p(18).gap(14).bg(t.popover).text_color(t.foreground).text_size(13)
      .child(h_flex().flex_none().items_center().gap(8)
        .child(div().text_size(15).font_semibold().child("Decisions"))
        .child(div().flex_1().text_size(12).text_color(t.dim).child(requests.length > 1 ? `${requests.length} questions wait` : ""))
        .child(div().text_size(11).text_color(t.dim).child("Esc")))
      .when(!request, (el) => el
        .child(h_flex().flex_1().items_start().gap(6).text_color(t.muted)
          .children(this.inbox.loaded ? ["No decisions waiting."] : this.inbox.lastError ? ["The decisions could not be read."] : [ring(), "Loading decisions"]))
        .child(h_flex().flex_none().justify_end().child(button(t, "close-decisions", "Close", false, close))))
      .when(Boolean(request), (el) => el
        .child(h_flex().items_stretch().flex_1().min_h(0).min_w(0).gap(18)
          // One question needs no list: its text gets the width.
          .when(requests.length > 1, (row) => row.child(v_flex().id("decision-list").w(210).flex_none().min_h(0).gap(4).overflow_y_scrollbar().track_scroll(this.listScroll)
            .children(requests.map(({ id, title }) => div().id(`decision-${id}`).w_full().flex_none().px(10).py(8).rounded(8).text_size(12.5).whitespace_normal()
              .when(id === this.selected, (item) => item.bg(t.selected))
              .when(!this.busy, (item) => item.cursor_pointer().hover((s) => s.bg(t.hover))
                .on_click((_e, cx) => { this.select(id); this.input.focus(); cx.notify(); })).child(title)))))
          .child(v_flex().flex_1().min_w(0).min_h(0).gap(12)
            .child(div().flex_none().text_size(16).line_height(1.4).font_semibold().whitespace_normal().child(request.title))
            .child(v_flex().id(`decision-thread-${request.id}`).flex_1().min_h(0).gap(14).pr(16).overflow_y_scrollbar().track_scroll(this.threadScroll)
              .children(request.messages.map((message, i) => v_flex().flex_none().gap(6).text_size(14).line_height(1.6)
                .when(i > 0, (item) => item.pt(12).border_t(1).border_color(t.border).child(div().text_size(11.5).text_color(t.dim).child("Follow-up")))
                .child(TextView.markdown(`decision-${request.id}-${i}`, lines(message)).raw_html(false).selectable(true).scrollable(false).w_full().text_color(t.foreground)))))
            .child(div().flex_none().px(10).py(8).rounded(8).border_1().border_color(t.input).bg(t.background)
              .child(Textarea.new(this.input).w_full().text_size(14)))))
        .child(h_flex().flex_none().items_center().gap(8)
          .when(terminals().some((x) => x.address === request.terminal), (row) => row
            .child(button(t, "decision-session", "Go to session", false, () => { close(); run("pane.focus", { terminal: request.terminal }); }, { tip: "Close this dialog and show the terminal that asks. Your draft stays." })))
          .child(button(t, "dismiss-decision", "Dismiss", false, (_e, cx) => this.finish(cx, request, true), { disabled: this.busy, tip: "Drop the question without an answer. The agent is told that you dismissed it." }))
          .child(div().flex_1())
          .when(this.busy, (row) => row.child(ring()))
          .child(button(t, "close-decisions", "Close", false, close, { tip: "The question keeps waiting, and your draft stays." }))
          .child(button(t, "reply-decision", "Reply", true, (_e, cx) => this.finish(cx, request, false), { disabled: this.busy || !this.input.value().trim(), tip: "Cmd-Enter sends too" }))));
  }
}
