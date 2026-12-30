import { div, image, svg } from "gpui-kit";
import { h_flex, v_flex, Textarea, TextareaState, TextView, ScrollHandle } from "gpui-base";
import { appHome, closeOverlay, exec, notify, panes, props, run, setShared, shared, spaces, terminals, theme, window } from "herdr";
import { openDecisions } from "./open-decisions.js";
import { answerOf, choices, commandOf, origin, retryPrompt, wordsFor } from "./question.js";

async function inbox(...args) {
  const result = await exec("node", ["--disable-warning=ExperimentalWarning", `${appHome()}/bin/decision-inbox.mjs`, ...args], { timeout: 8000 });
  if (result.code !== 0) throw new Error(result.stderr.trim() || "Decision inbox command failed.");
  return JSON.parse(result.stdout);
}

// For the count in the sidebar, and for the Answer button of the Plan panel (null: not read yet).
// "decisions.list": each question with where it comes from, for the sidebar's rows. `terminals`: the
// runner that wrote it and the session it names, so a session that asks it is not counted twice.
export function publish(requests) {
  setShared("decisions.pending", requests?.length ?? 0);
  setShared("decisions.waiting", requests?.map(({ id }) => id) ?? null);
  setShared("decisions.list", requests?.map((request) => {
    const from = origin(request);
    return { id: request.id, title: from.title, step: from.step, project: from.project,
      terminals: [...new Set([request.terminal, from.terminal].filter(Boolean))] };
  }) ?? null);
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

export { openDecisions };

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

// Dialogs get a different localStorage per overlay. Keep drafts private to this mod across opens:
// { text, pick } for each question.
const drafts = new Map();
const mark = (key, name, tint) => ({ name, icon: `icons/${key}.svg`, tint, tile: "#1c1d21", color: "#ffffff" });
const LAUNCHED = { claude: mark("claude", "Claude Code", false), codex: mark("codex", "Codex", false),
  "kiro-cli": mark("kiro", "Kiro", false), copilot: mark("copilot", "Copilot", true), pi: mark("pi", "Pi", true) };
// Match the space marks in my-space-folders/look.js.
const MARK = { red: "#dc322f", ansi3: "#e3814f", yellow: "#b58900", olive: "#859900", ansi2: "#3fae6a",
  ansi6: "#22a99a", ansi4: "#5b8def", ansi5: "#8b7cf6", ansi1: "#d9649a" };
const TRASH = "mods/tab-notes/trash.svg", COPY = "mods/tab-notes/copy.svg", CHECK = "mods/workspace-chrome/check.svg";
const ring = () => svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(theme().working).spin(900);

// Agents write Markdown or plain lines: each line break stays one.
const lines = (message) => message.replace(/([^\n])\n(?!\n)/g, "$1  \n");
const markdown = (id, message) => TextView.markdown(id, lines(message)).raw_html(false).scrollable(false).w_full();

// The open session of a plan step that waits for this answer, when it stands in a tab. The plan runner
// cannot type there (see deliver), so the dialog does it. In all other cases the asker reads the inbox.
// An agent wrote the question, so its words alone do not name a session: the asker must have started it,
// or the runner that did must be gone (the next runner takes its session over).
function sessionOf({ step, terminal }, asker) {
  const live = (address) => terminals().find((x) => x.address === address && x.state === "live");
  const session = terminal && live(terminal);
  if (session?.labels?.["buvis.step"] !== `step-${step}` || !panes().some((p) => p.terminal === terminal)) return null;
  return session.parent === asker || !live(session.parent) ? terminal : null;
}

// Types the answer of the person into the session of a step. The sandbox lets no agent type into a tab
// (~/bin/hc-relay), because a shell of the person can take the place of a program that ended. So:
// - only from the click of the person on Answer, never from a poll: an agent can write in the inbox;
// - only their answer and the id of the question (wordsFor), never text that an agent wrote;
// - only while a program reports a status there, which a shell does not.
async function deliver(cx, terminal, id, answer) {
  const words = wordsFor(id, answer);
  const hc = async (...args) => {
    const r = await exec("hc", args, { timeout: 70000 }); // hc waits up to 60 seconds for a draft in that tab.
    if (r.code === 0) return r.stdout;
    let said = (r.stderr || r.stdout).trim();
    try { said = JSON.parse(said).error.message; } catch { /* plain text */ }
    throw new Error(`Your answer did not reach the session: ${said || `hc ${args[0]} failed`}`);
  };
  const { state, status } = JSON.parse(await hc("get", terminal, "--json"));
  if (state !== "live" || !status?.state) throw new Error("Your answer did not reach the session: no agent works in its tab now, or it waits at a start prompt. Answer in its tab.");
  if (status.state === "blocked") {
    if (status.kind !== "question") throw new Error("The session asks for a permission first. Give that in its tab, then answer here.");
    // Its own question is on the screen: close that one, and the answer goes in as text.
    await hc("keys", terminal, "esc");
    await new Promise((done) => cx.timer.after(2000, done));
  }
  await hc("send", terminal, words);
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
    // Keep terminal pages out of the inbox, its drafts and all reply commands.
    this.sessions = (props().sessions ?? []).map(terminal => ({ terminal }));
    this.selected = this.sessions.find(page => page.terminal === props().session);
    this.confirming = null;
    this.busy = false;
    this.pick = null; // The option that is chosen: { n, revision } of its question.
    this.copied = null; // The option whose command went to the clipboard a moment ago.
    if (props().liveHeader) return; // Only the native terminal takes keyboard input.
    this.input = TextareaState.new({ placeholder: "In your own words…", rows: 2 });
    if (props().terminalOnly) return; // The layout still polls for new inbox questions.
    this.input.set_auto_grow(2, 8);
    this.input.focus();
    this.input.on("change", (_e, cx) => {
      this.keep();
      cx.notify();
    });
    if (checking) return;
    this.inbox.start(cx, (current) => {
      const has = (id) => current.some((r) => r.id === id);
      for (const id of drafts.keys()) if (!has(id)) drafts.delete(id);
      this.confirming = null;
      // `request`: the question that the opener wants answered, when it still waits.
      if (!this.sessions.includes(this.selected) && !has(this.selected)) this.select(has(props()?.request) ? props().request : current[0]?.id);
    });
  }

  keep() {
    if (typeof this.selected === "string") drafts.set(this.selected, { text: this.input.value(), pick: this.pick });
  }

  select(id) {
    this.confirming = null;
    // A refresh must never redirect an unfinished reply into a live terminal.
    this.selected = id;
    this.details = false;
    if (!this.selected) return closeOverlay(this.overlay);
    this.threadScroll = ScrollHandle.new(); // each question starts at its top
    const draft = drafts.get(id);
    this.pick = draft?.pick ?? null;
    this.input.set_value(draft?.text ?? "");
  }

  // A follow-up can change what the numbers mean: then the person chooses again.
  picked(request) { return this.pick?.revision === request.revision ? this.pick.n : null; }
  choose(request, n, cx) {
    this.pick = this.picked(request) === n ? null : { n, revision: request.revision };
    this.keep();
    this.input.focus();
    cx.notify();
  }
  answer(request) { return answerOf(this.picked(request), this.input.value().trim()); }

  finish(cx, request, dismiss) {
    const answer = this.answer(request);
    const index = this.inbox.requests.indexOf(request);
    if (this.busy || request.id !== this.selected || index < 0) return;
    if (dismiss ? this.confirming !== request : this.confirming || !answer) return;
    this.busy = true;
    this.failed = null;
    cx.notify();
    const { id, revision } = request, session = dismiss ? null : sessionOf(origin(request), request.terminal), terminal = session ?? request.terminal;
    cx.spawn(async (cx) => {
      try {
        if (session) await deliver(cx, session, id, answer);
        try {
          await inbox(dismiss ? "dismiss" : "reply", id, String(revision), ...(dismiss ? [] : [answer]));
        } catch (error) {
          // The runner closes a question as soon as its session goes on, and the session has the answer now.
          if (!session || (await inbox("read", id)).state === "pending") throw error;
        }
        drafts.delete(id);
        this.inbox.remove(id);
        publish(this.inbox.requests); // at once: the poll comes seconds later
        if (this.selected === id) this.select(this.inbox.requests[Math.min(index, this.inbox.requests.length - 1)]?.id);
      } catch (error) {
        const body = error?.message || "Could not save your decision.";
        // my-toast only logs an error, so the dialog says it too.
        this.failed = { id, body, terminal };
        notify({ title: "Decisions", body, level: "error",
          ...(terminal ? { action: { name: "pane.focus", args: { terminal } } } : {}) });
      } finally {
        this.busy = false;
        cx.notify();
      }
    });
  }

  pager(t, index, requests) {
    const arrow = (name, icon, tip, target) => {
      const enabled = target && !this.busy && !this.confirming;
      return h_flex().id(name).size(28).items_center().justify_center().rounded(7).border_1().border_color(t.input)
        .bg(t.raised).tooltip(tip).accessibility_label(tip)
        .when(!enabled, el => el.opacity(0.4))
        .when(Boolean(enabled), el => el.cursor_pointer().hover(s => s.bg(t.hover)).on_click((_e, cx) => {
          if (props().liveHeader || (target.terminal && !target.id && terminals().some(t => t.address === target.terminal && t.state === "live"))) {
            closeOverlay(this.overlay);
            return openDecisions(target.id, this.sessions.map(s => s.terminal), target.id ? undefined : target.terminal);
          }
          this.select(target.id ?? target);
          if (target.id) this.input.focus();
          cx.notify();
        }))
        .child(svg(`mods/workspace-chrome/chevron-${icon}.svg`).size(15).text_color(t.foreground));
    };
    return h_flex().flex_none().items_center().gap(10)
      .child(arrow("decision-prev", "left", "Previous item", requests[index - 1]))
      .child(div().text_size(12.5).font_semibold().text_color(t.accent).child(`${index + 1} of ${requests.length}`))
      .child(arrow("decision-next", "right", "Next item", requests[index + 1]));
  }

  // Use the same validated step session as finish(), or the asker that reads the inbox.
  recipient(t, address, from, close) {
    const pane = address && panes().find(p => p.terminal === address);
    const space = pane && spaces().find(s => s.tabs?.some(tab => tab.id === pane.tab));
    const tab = space?.tabs.find(tab => tab.id === pane.tab);
    const terminal = address && terminals().find(x => x.address === address && x.state === "live");
    const hue = shared("space.colors")?.[space?.id] ?? "ansi6";
    const color = hue.startsWith("#") ? hue : MARK[hue] ?? t[hue] ?? t.accent;
    const project = space?.name ?? from.project ?? "Decisions";
    const name = tab?.named ? tab.name : pane?.title || terminal?.name;
    const label = [name, pane?.name, from.step && `step ${from.step}`].filter(Boolean).join(" · ");
    const tip = [project, label, from.plan].filter(Boolean).join("\n");
    const open = () => { close(); run(pane ? "pane.focus" : "terminal.peek", { terminal: address }); };
    const source = h_flex().id("decision-source").min_w(0).items_center().gap(6).text_size(14).font_semibold()
      .tooltip(tip).accessibility_label(tip)
      .when(Boolean(pane || terminal), el => el.cursor_pointer().hover(s => s.bg(t.hover)).on_click(open))
      .child(div().id("decision-space").min_w(0).truncate().text_color(color).child(project))
      .when(Boolean(label), el => el.child(div().flex_none().text_color(t.muted).child("·"))
        .child(div().min_w(0).truncate().text_ellipsis_middle().font_bold().text_color(t.foreground).child(label)));
    const program = pane?.app === "plan-runner"
      ? { name: "Plan runner", icon: "mods/my-space-folders/plan-runner.svg", tint: true, color }
      : terminal?.program?.agent ? terminal.program : pane?.program?.agent ? pane.program
      : terminal?.argv?.map(word => LAUNCHED[word.split("/").at(-1)]).find(Boolean);
    const recipient = [space?.name, name, pane?.name].filter(Boolean).join(" › ");
    return { pane, terminal, program, source, open: pane || terminal ? open : null, color, recipient };
  }

  // Its mark and name, large: the person has many agents and must see at once which one asks.
  identity(t, program, recipient) {
    const icon = program.icon && (program.tint ? svg(program.icon).size(24).text_color(program.color ?? t.foreground) : image(program.icon).size(26));
    const named = recipient.split(" › ").some(name => name.toLowerCase().replace(/-/g, " ") === program.name.toLowerCase());
    return v_flex().id("decision-agent").flex_none().items_center().gap(4).tooltip(program.name).accessibility_label(program.name)
      .child(h_flex().size(40).items_center().justify_center().rounded(10).bg(program.tile ?? t.raised).when(Boolean(icon), (el) => el.child(icon)))
      .when(!named, el => el.child(div().text_size(13).font_bold().child(program.name)));
  }

  // One option: a click chooses it, Answer sends it. The two are apart, because an answer can allow
  // what cannot be undone, and because its command can be copied first.
  option(t, request, { n, text }) {
    const on = this.picked(request) === n, command = commandOf(text), key = `${request.id}-${n}`, copied = this.copied === key;
    return h_flex().id(`option-${n}`).flex_none().items_start().gap(10).px(12).py(9).rounded(8).border_1()
      .border_color(on ? t.accent : t.input).bg(on ? t.selected : t.raised).accessibility_label(`Option ${n}`)
      .when(!this.busy, (el) => el.cursor_pointer().hover((s) => s.border_color(t.accent)).on_click((_e, cx) => this.choose(request, n, cx)))
      .child(h_flex().size(22).flex_none().items_center().justify_center().rounded(11).border_1().border_color(on ? t.accent : t.input)
        .bg(on ? t.accent : t.popover).text_size(12).font_semibold().text_color(on ? t.accent_foreground : t.foreground).child(n))
      .child(div().flex_1().min_w(0).text_color(t.foreground).child(markdown(`option-${key}`, text)))
      .when(Boolean(command), (el) => el.child(h_flex().id(`copy-${n}`).size(22).flex_none().items_center().justify_center().rounded(4).cursor_pointer()
        .hover((s) => s.bg(t.hover)).tooltip(`Copy: ${command}`).on_click((_e, cx) => {
          cx.stop_propagation();
          cx.write_to_clipboard(command);
          this.copied = key;
          cx.notify();
          cx.timer.after(1500, (cx) => { if (this.copied === key) { this.copied = null; cx.notify(); } });
        }).child(svg(copied ? CHECK : COPY).size(14).flex_none().text_color(copied ? t.done : t.accent))));
  }

  retry(t, id, { count, summary, reason, manual, suggestion }, single) {
    const label = this.details ? "Hide details" : "Show details";
    const details = manual && !reason.includes("\n") ? reason.replace(/([.!?]) +(?=[A-Z])/g, "$1\n\n") : reason;
    return v_flex().flex_none().gap(14).text_size(14).line_height(1.6)
      .child(div().text_size(20).font_semibold().whitespace_normal().child("What should the next session do differently?"))
      .child(h_flex().flex_wrap().items_center().gap(10)
        .child(div().text_color(t.muted).child(`${count} tried  ·`))
        .child(div().flex_1().min_w(0).whitespace_normal().text_color(t.ansi3).child(summary))
        .when(summary !== reason || manual, el => el.child(button(t, "retry-details", label, false, (_e, cx) => {
          this.details = !this.details;
          cx.notify();
        }).text_color(t.accent))))
      .when(this.details, el => el.child(markdown(id + "-details", details).selectable(true))
        .when(manual, body => body.child(div().whitespace_normal().text_color(t.muted)
          .child("You can also finish the step yourself and mark it complete in the plan."))))
      .when(Boolean(single && suggestion && !this.input.value()), el => el
        .child(v_flex().gap(8).rounded(8).bg(t.background).p(14)
          .child(div().font_semibold().text_color(t.accent).child("Suggested reply"))
          .child(div().id("retry-suggestion").whitespace_normal().child(suggestion))
          .child(h_flex().child(button(t, "use-suggestion", "Use this draft", false, (_e, cx) => {
            if (this.input.value() || this.busy || this.confirming) return;
            this.input.set_value(suggestion);
            this.keep();
            this.input.focus();
            cx.notify();
          }).text_color(t.accent)))));
  }

  // The messages, each as it was written. The last one with options has them as rows to click.
  thread(t, request, { messages, plan }) {
    const parts = messages.map(choices), at = parts.findLastIndex((part) => part.options.length > 0);
    const words = (id, message) => markdown(id, message).selectable(true).text_color(t.foreground);
    return v_flex().id(`decision-thread-${request.id}`).flex_1().min_h(0).gap(12).pr(14).overflow_y_scrollbar().track_scroll(this.threadScroll)
      .children(messages.map((message, i) => {
        const { before, options, after } = i === at ? parts[i] : { before: message, options: [], after: "" }, id = `decision-${request.id}-${i}`;
        const retry = !i && plan && !options.length && retryPrompt(message);
        if (retry) return this.retry(t, id, retry, messages.length === 1);
        return v_flex().flex_none().gap(8).text_size(14).line_height(1.6)
          .when(i > 0, item => item.pt(12).border_t(1).border_color(t.border)
            .child(div().text_size(12).font_semibold().text_color(t.ansi3).child("Follow-up")))
          .when(Boolean(before), item => item.child(words(id, before)))
          .children(options.map((option) => this.option(t, request, option)))
          .when(Boolean(after), item => item.child(words(`${id}-after`, after)));
      }));
  }

  // Two ways out, and no more: answer, or leave it in the inbox. To delete a question is rare, so that is an icon.
  actions(t, request, close) {
    const row = h_flex().flex_none().items_center().gap(8);
    if (this.confirming === request) return row
      .child(div().flex_1().min_w(0).whitespace_normal().text_color(t.ansi3).child("Delete this question? The agent gets no answer."))
      .when(this.busy, el => el.child(ring()))
      .child(button(t, "keep-decision", "Keep it", false, (_e, cx) => {
        this.confirming = null;
        this.input.focus();
        cx.notify();
      }, { disabled: this.busy }))
      .child(button(t, "confirm-remove", "Delete question", false, (_e, cx) => this.finish(cx, request, true),
        { disabled: this.busy }).text_color(t.blocked).border_color(t.blocked));
    const failed = this.failed?.id === request.id ? this.failed : null;
    const there = failed && panes().some((p) => p.terminal === failed.terminal) ? failed.terminal : null;
    return row
      .child(button(t, "dismiss-decision", svg(TRASH).size(14).flex_none().text_color(t.blocked), false, (_e, cx) => { this.confirming = request; cx.notify(); },
        { disabled: this.busy, tip: "Delete this question. The agent gets no answer." }))
      .child(div().id("decision-failed").flex_1().min_w(0).whitespace_normal().text_color(t.blocked).child(failed?.body ?? ""))
      .when(this.busy, el => el.child(ring()))
      .when(Boolean(there), el => el.child(button(t, "decision-tab", "Answer in its tab", false, () => { close(); run("pane.focus", { terminal: there }); })))
      .child(button(t, "close-decisions", "Back to inbox", false, close, { tip: "Answer later (Esc). What you chose and typed stays." }))
      .child(button(t, "reply-decision", "Answer", true, (_e, cx) => this.finish(cx, request, false),
        { disabled: this.busy || !this.answer(request), tip: "Send your answer (Cmd-Enter or Ctrl-Enter)" }));
  }

  render() {
    const t = theme(), liveHeader = props().liveHeader;
    const questions = liveHeader ? shared("decisions.list") ?? [] : this.inbox.requests;
    const requests = [...questions, ...this.sessions];
    const index = requests.findIndex(r => (r.id ?? r) === this.selected);
    const page = requests[index], request = this.sessions.includes(page) ? null : page;
    const from = request ? origin(request) : {}, close = () => closeOverlay(this.overlay);
    const session = request && sessionOf(from, request.terminal);
    const title = from.plan && /^Run PRD (\d+) ([a-z0-9]+(?:-[a-z0-9]+)+)$/.exec(from.title);
    const task = title ? `PRD ${title[1]} · ${title[2].replaceAll("-", " ")}` : from.title;
    const { pane, terminal, program, source, open, color, recipient } = this.recipient(t, session ?? page?.terminal, from, close);
    const sessionTitle = pane?.title && !recipient.includes(pane.title) ? pane.title : liveHeader ? "Live terminal" : "Session input";
    const status = terminal?.status ?? pane?.status;
    const message = status === "blocked" && typeof terminal?.report?.msg === "string" && terminal.report.msg.trim();
    return v_flex().id("decisions")
      .on_key_down((e, cx) => {
        if (!request || e.key !== "enter" || !(e.modifiers?.platform || e.modifiers?.control)) return;
        this.finish(cx, request, false);
        cx.stop_propagation();
      })
      .size_full().min_h(0).p(liveHeader ? 14 : 18).gap(18).font_family(".SystemUIFont").bg(t.popover).text_color(t.foreground).text_size(13)
      .when(!page, el => el
        .child(div().flex_none().text_size(15).font_semibold().child("Decisions"))
        .child(h_flex().flex_1().items_start().gap(6).text_color(t.muted)
          .children(this.inbox.lastError ? ["The decisions could not be read."] : [ring(), "Loading decisions"]))
        .child(h_flex().flex_none().justify_end().child(button(t, "close-decisions", "Close", false, close))))
      .when(Boolean(page), el => el
        .child(h_flex().flex_none().items_center().gap(12).pl(12).border_l(3).border_color(color)
          .when(Boolean(program), row => row.child(this.identity(t, program, recipient)))
          .child(v_flex().flex_1().min_w(0).gap(3)
            .child(source)
            .child(div().text_size(15).line_height(1.4).font_semibold().when(Boolean(request), title => title.whitespace_normal())
              .when(!request, title => title.truncate().tooltip(sessionTitle)).child(task || sessionTitle)))
          .when(requests.length > 1, row => row.child(this.pager(t, index, requests)))
          .when(Boolean(liveHeader), row => row
            .when(Boolean(open), r => r.child(button(t, "open-session", "Open session", false, open)))
            .child(button(t, "close-decisions", "Close", false, close)))))
      .when(Boolean(page && !request && !liveHeader), el => el
        .child(div().id("session-prompt").min_h(0).overflow_y_scrollbar().text_size(15).whitespace_normal()
          .child(!open ? "This session is no longer open."
            : status && status !== "blocked" ? "This session no longer reports a waiting prompt."
            : message || "No prompt text was shared. Open the session to respond."))
        .child(h_flex().flex_none().items_center().gap(8)
          .when(Boolean(message), row => row.child(div().text_color(t.muted).child("Respond in the session")))
          .child(div().flex_1())
          .child(button(t, "close-decisions", "Back to inbox", false, close))
          .when(Boolean(open), row => row.child(button(t, "open-session", "Open session", true, open)))))
      .when(Boolean(request), el => el
        .child(this.thread(t, request, from))
        .child(div().id("reply-route").text_color(t.accent).font_semibold().truncate().text_ellipsis_middle()
          .child(session ? `Reply to ${recipient || "the session"} and save in the inbox`
            : recipient ? `Reply to ${recipient} via the inbox` : "Reply via the decision inbox"))
        .child(div().flex_none().px(10).py(8).rounded(8).border_1().border_color(t.input).bg(t.background)
          .child(Textarea.new(this.input).w_full().text_size(14)))
        .child(this.actions(t, request, close)));
  }
}
