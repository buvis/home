import { div, svg } from "gpui-kit";
import { h_flex, v_flex, Textarea, TextareaState, ScrollHandle } from "gpui-base";
import { appHome, closeOverlay, exec, notify, openOverlay, props, theme, window } from "herdr";

async function inbox(...args) {
  const result = await exec("node", ["--disable-warning=ExperimentalWarning", `${appHome()}/bin/decision-inbox.mjs`, ...args], { timeout: 8000 });
  if (result.code !== 0) throw new Error(result.stderr.trim() || "Decision inbox command failed.");
  return JSON.parse(result.stdout);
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

export function openDecisions() {
  openOverlay({ mod: "my-agents", kind: "dialog", width: 660, height: 480, props: { decisions: true } });
}

export function decisionsButton(t, count, compact) {
  const label = `Decisions (${count})`;
  return div().id("agent-decisions").px(7).py(3).flex_none().rounded(5)
    .text_size(11).text_color(t.blocked).cursor_pointer().tooltip(label)
    .hover((el) => el.bg(t.hover))
    .accessibility_label(label).on_click(openDecisions)
    .child(compact ? `! ${count}` : label);
}

const draftKey = (id) => `decision-draft-${id}`;

export class DecisionDialog {
  init(cx, checking) {
    this.inbox = new DecisionInbox();
    this.listScroll = ScrollHandle.new(); // keep both offsets across re-renders
    this.threadScroll = ScrollHandle.new();
    this.busy = false;
    this.input = TextareaState.new({ placeholder: "Your reply", rows: 3 });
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
    const t = theme();
    const button = (id, label, action, disabled = false) => div().id(id).px(10).py(5).rounded(5)
      .text_color(disabled ? t.dim : t.foreground)
      .when(!disabled, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)).on_click(action)).child(label);
    const requests = this.inbox.requests;
    const request = requests.find(({ id }) => id === this.selected);
    return v_flex().size_full().min_h(0).p(14).gap(12).bg(t.background).text_color(t.foreground).text_size(13)
      .child(h_flex().flex_none().justify_between()
        .child(div().text_size(16).font_semibold().child("Decisions"))
        .child(button("close-decisions", "Close", () => closeOverlay(props().overlay))))
      .when(!request && !this.inbox.loaded && !this.inbox.lastError, (el) => el.child(h_flex().gap(6)
        .child(svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900))
        .child("Loading decisions")))
      .when(!request && this.inbox.loaded, (el) => el.child(div().text_color(t.muted).child("No decisions waiting.")))
      .when(Boolean(request), (el) => el.child(h_flex().items_stretch().flex_1().min_h(0).min_w(0).gap(12)
        .child(v_flex().id("decision-list").w(180).flex_none().min_h(0).overflow_y_scrollbar().mode("always").track_scroll(this.listScroll)
          .children(requests.map(({ id, title }) => div().id(`decision-${id}`).w_full().px(7).py(6).truncate().rounded(5)
            .when(id === this.selected, (item) => item.bg(t.selected))
            .when(!this.busy, (item) => item.cursor_pointer().hover((s) => s.bg(t.hover))
              .on_click((_e, cx) => { this.select(id); cx.notify(); })).child(title))))
        .child(v_flex().flex_1().min_w(0).min_h(0).gap(9)
          .child(div().flex_none().font_semibold().whitespace_normal().child(request.title))
          .when(Boolean(request.terminal), (pane) => pane.child(div().flex_none().text_size(11).text_color(t.dim).child(request.terminal)))
          .child(v_flex().id("decision-thread").flex_1().min_h(0).gap(8).overflow_y_scrollbar().mode("always").track_scroll(this.threadScroll)
            .children(request.messages.map((message) => div().flex_none().p(8).rounded(5).bg(t.raised).whitespace_normal().child(message))))
          .child(Textarea.new(this.input).w_full().flex_none().px(8).py(6).rounded(5).border_1().border_color(t.input))
          .child(h_flex().flex_none().justify_end().gap(6)
            .when(this.busy, (row) => row.child(svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900)))
            .child(button("dismiss-decision", "Dismiss", (_e, cx) => this.finish(cx, request, true), this.busy))
            .child(button("reply-decision", "Reply", (_e, cx) => this.finish(cx, request, false), this.busy || !this.input.value().trim()))))));
  }
}
