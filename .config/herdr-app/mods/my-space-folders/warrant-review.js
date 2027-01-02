import { dialogClose } from "./dialog-close.js";
import { div, svg } from "gpui-kit";
import { h_flex, v_flex, TextView } from "gpui-base";
import { appHome, closeOverlay, exec, focused, hc, home, notify, props, run, setShared, shared, terminals } from "herdr";
import { ring, tint } from "./buvis-lib.js";
import { dialogButton } from "./model.js";
import { MARK, programIcon } from "./look.js";
import { expireWarrants, shortId, warrantWaits } from "./warrant-waits.js";

function live(request) {
  const terminal = terminals().find(k => k.address === request.source);
  return warrantWaits(terminal).find(w => w.id === request.id);
}

export function startReview(view, cx) {
  const request = props().warrant;
  view.review = request;
  if (!live(request) || request.source.includes("/")) return;
  view.loading = true;
  cx.spawn(async next => {
    try {
      const result = await exec("node", [`${appHome()}/mods/my-space-folders/preview-warrants.mjs`, "--review", request.id], { timeout: 5000 });
      if (result.code !== 0) throw new Error(result.stderr || "Cannot inspect this request");
      view.detail = JSON.parse(result.stdout)[request.id];
    } catch (error) {
      notify({ level: "error", title: "Warrant review unavailable", body: String(error) });
    } finally {
      view.loading = false;
      next.notify();
    }
  });
  // The sidebar checked it before the row showed. Check here only when that result is missing (a restart, the cap).
  if (request.intent) view.intent = request.intent;
  else if (live(request).action === "Review warrant") checkIntent(view, request, cx);
}

// The check reads agent-written paths and talks to a port that any agent can bind. Give it an agent's rights only.
export function intentCommand(id, mark = false) {
  const h = home();
  return ["/usr/bin/sandbox-exec", ["-f", `${h}/.config/seatbelt/ai-agents.sb`, "-D", `_HOME=${h}`,
    "-D", `_PROJECT_DIR=${h}/.cache/warrant-intent`, "-D", "_TMPDIR=/private/tmp",
    "node", `${appHome()}/mods/my-space-folders/intent-check.mjs`, id, ...(mark ? ["--mark"] : [])]];
}

// Selectable text for the person to copy. Agent text is escaped, so no Markdown, HTML or link comes from it.
const plain = value => String(value).replace(/[\\`*_{}\[\]()<>#+\-.!|~:\/&]/g, "\\$&");
const words = (id, value, color) => TextView.markdown(id, plain(value)).raw_html(false).scrollable(false).selectable(true)
  .w_full().when(!!color, el => el.text_color(color));

// The local model may need a minute to load. The dialog stays usable meanwhile.
function checkIntent(view, request, cx) {
  view.intent = { busy: true };
  cx.spawn(async next => {
    try {
      const result = await exec(...intentCommand(request.id), { timeout: 360000 });
      const out = JSON.parse(result.stdout || "{}");
      view.intent = out.verdict ? out : { error: out.error || result.stderr || "No answer" };
    } catch (error) {
      view.intent = { error: String(error) };
    }
    if (view.intent.error) notify({ level: "error", title: "Warrant intent check failed", body: view.intent.error });
    next.notify();
  });
}

// Two questions, each on its own line of the card: does the command do what the agent said, and could it do harm.
// A rogue agent can state a harmful purpose honestly, so a match alone never makes the card green.
const PURPOSE = {
  match: ["Matches what the agent said", 0],
  unclear: ["Cannot be confirmed", 1],
  mismatch: ["Goes beyond what the agent said", 2],
};
const RISK = {
  low: ["Low · easy to undo, limited to the task", 0],
  medium: ["Medium · takes work to undo, or touches shared things", 1],
  high: ["High · can lose data or reach beyond the task", 2],
};
const LEVEL = [["Looks safe to approve", "ansi2", "shield-check"], ["Approve with care", "ansi3", "shield-question"],
  ["Check closely before you approve", "blocked", "shield-alert"]];

function findings(view, wait, t) {
  const d = view.detail;
  const reject = wait.action !== "Review warrant";
  // A block per question, with a heading that reads as one (2026-12-31: "subsections are easy to overlook").
  const block = (id, title, ...kids) => v_flex().id(id).flex_none().min_w(0).gap(6).p(14).rounded(8).bg(t.background)
    .child(div().text_size(13).font_semibold().text_color(t.accent).child(title)).children(kids);
  const para = (id, body) => words(id, body, t.foreground);
  const list = (id, items) => v_flex().min_w(0).gap(2).children(items.map((item, i) => h_flex().id(`${id}-${i}`).min_w(0).items_start().gap(6)
    .child(div().flex_none().text_color(t.muted).child("•")).child(div().flex_1().min_w(0).child(words(`${id}-text-${i}`, item, t.foreground)))));
  const fact = (id, label, value) => h_flex().items_start().gap(10).text_size(13)
    .child(div().w(104).flex_none().font_semibold().text_color(t.muted).child(label))
    .child(div().flex_1().min_w(0).font_family("JetBrains Mono").text_size(12.5).child(words(id, value, t.foreground)));
  const intent = reject ? null : view.intent, judged = !!intent?.verdict;
  const fallback = !judged && !intent?.busy; // keyword text only without a verdict
  const keywords = judged ? 0 : reject || d?.unread ? 0 : 1;
  // An unrated risk is never "safe": an older check answered only the purpose.
  const purpose = judged ? PURPOSE[intent.verdict] : null, risk = judged ? RISK[intent.risk] ?? ["Not rated · read the command", 1] : null;
  const worst = judged ? Math.max(purpose[1], risk[1]) : null;
  const [title, line, color, icon] = reject ? ["Reject this obsolete request", "Leave the host PIN empty and press Enter.", "ansi3", "shield"]
    : judged ? [...LEVEL[worst].slice(0, 1), null, ...LEVEL[worst].slice(1)]
    : intent?.busy ? ["Checking the request", "Comparing the command with the stated purpose and rating its risk.", "muted", null]
    : !d || d.unread ? ["Hold for review", "Read the full command and any scripts on the host first.", "ansi3", "shield"]
    : ["Review on the host", d.effects[0] || "The effects are unknown. Check the command and files on the host.", "ansi3", "shield"];
  const ink = t[color], level = n => t[LEVEL[n][1]];
  const by = judged ? `${intent.model} ${intent.local === false ? "in the cloud" : "on this computer"}`
    + " · advice only, the host review shows what runs"
    : intent?.error ? `Intent check unavailable: ${intent.error}` : !reject && !intent?.busy ? "Keyword check only" : null;
  const line2 = (id, label, [words, n]) => h_flex().id(id).items_start().gap(10)
    .child(div().w(56).flex_none().text_size(12).font_semibold().text_color(t.muted).pt(1).child(label))
    .child(div().flex_1().whitespace_normal().font_semibold().text_color(level(n)).child(words));
  const bullets = judged ? [...(intent.risks ?? []), ...intent.concerns] : [];
  const card = h_flex().id("warrant-verdict").flex_none().items_start().gap(12).p(14).rounded(8)
    .bg(tint(ink, "26")).border_1().border_color(tint(ink, "99"))
    .child(icon ? svg(`mods/my-space-folders/${icon}.svg`).size(24).flex_none().text_color(ink) : ring(t, 24))
    .child(v_flex().flex_1().min_w(0).gap(6)
      .child(div().text_size(16).font_semibold().text_color(intent?.busy ? t.foreground : ink).child(title))
      .when(!!line, el => el.child(div().whitespace_normal().text_color(t.foreground).child(line)))
      .when(judged, el => el.child(line2("verdict-purpose", "Purpose", purpose))
        .child(line2("verdict-risk", "Risk", risk)))
      .when(bullets.length > 0, el => el.child(v_flex().gap(2).pt(2)
        .children(bullets.map((c, i) => h_flex().id(`concern-${i}`).min_w(0).items_start().gap(6)
          .child(div().flex_none().text_color(ink).child("•")).child(div().flex_1().min_w(0).child(words(`concern-text-${i}`, c, t.foreground)))))))
      .when(!!by, el => el.child(div().pt(4).text_size(12).whitespace_normal().text_color(t.muted).child(by))));
  const said = block("warrant-said", "What the agent said", para("said-text", d?.reason || "No reason available"));
  const does = judged && intent.effects.length ? block("warrant-does", "What the command does", list("does", intent.effects)) : null;
  const hints = d && fallback && d.effects.length > keywords
    ? block("warrant-hints", "Keyword check", list("hint", d.effects.slice(keywords)),
      div().text_size(12).text_color(t.muted).child(d.scope + ". This check cannot verify intent or follow other scripts."))
    : null;
  const request = block("warrant-request", "Request",
    ...(d ? [fact("fact-program", "Program", d.program.endsWith("inline code") ? d.exe + " · inline code" : d.exe)] : []),
    ...(d?.script ? [fact("fact-script", "Script", d.script)] : []),
    ...(d ? [fact("fact-folder", "Folder", d.cwd)] : [div().text_color(t.muted).child("The request could not be read here. Use the host review.")]),
    fact("fact-host", "Host review", wait.command));
  return v_flex().flex_1().min_h(0).gap(12).pr(6).overflow_y_scrollbar().text_size(14).line_height(1.6)
    .child(card)
    .child(h_flex().flex_none().items_start().gap(12)
      .child(v_flex().flex_1().min_w(0).child(said))
      .when(!!does, row => row.child(v_flex().flex_1().min_w(0).child(does))))
    .when(!!hints, el => el.child(hints))
    .child(request);
}

// The broker owns the terminal and reads the PIN. Only the close button can interrupt a waiting prompt.
function openApproval(view, wait, cx) {
  const request = view.review;
  if (view.opening || request.source.includes("/") || live(request)?.action !== wait.action) return cx.notify();
  // A prompt for this request may still wait (a dialog closed too early). Show it again: a second
  // broker would refuse, because the first one holds the request.
  const waiting = terminals().find(k => isBroker(k) && k.argv.at(-1) === wait.id && k.status === "blocked");
  if (waiting) {
    setShared("warrant.peek", { terminal: waiting.address, at: Date.now() });
    return closeOverlay(props().overlay);
  }
  view.opening = true;
  view.openError = null;
  cx.notify();
  cx.spawn(async next => {
    let terminal;
    try {
      const dir = home() + "/bin";
      const result = await hc(["run", "--bg", "--json", "--rm", "--no-parent", "--no-notify", "--cwd", dir,
        "--", "/usr/bin/env", "WARRANT_DIALOG=1", "/opt/homebrew/opt/python3/bin/python3", "-I", dir + "/warrant", "approve", wait.id]);
      if (result.code !== 0) throw new Error(result.stderr || "Cannot start Warrant");
      terminal = JSON.parse(result.stdout).address;
      if (!terminal) throw new Error("Missing approval terminal");
      if (live(request)?.action !== wait.action) throw new Error("The request changed. Reopen it.");
      // Herdr's peek takes the keyboard; a terminal block in a dialog does not (2027-01-01, "I still have to
      // click in the dialog to be able to type PIN"). A peek opened under this dialog closes with it
      // ("dialog just disappears"), so the sidebar opens it after the dialog has gone (watchBrokers).
      setShared("warrant.peek", { terminal, at: Date.now() });
      terminal = null;
      closeOverlay(props().overlay);
    } catch (error) {
      view.opening = false;
      view.openError = "Cannot open the PIN prompt. Use the copy button.";
      notify({ level: "error", title: view.openError, body: String(error) });
      next.notify();
      if (terminal) run("terminal.kill", { terminal });
    }
  });
}

// An obsolete request: the broker's prompt rejects on an empty PIN, so Herdr presses Enter in it. The
// person never sees a PIN prompt here: a PIN typed into it would run the command (2027-01-02, 063bd03d).
function rejectRequest(view, wait, cx) {
  const request = view.review;
  if (view.opening || request.source.includes("/") || live(request)?.action !== wait.action) return cx.notify();
  view.opening = true;
  view.openError = null;
  cx.notify();
  cx.spawn(async next => {
    let terminal;
    try {
      const dir = home() + "/bin";
      const result = await hc(["run", "--bg", "--json", "--rm", "--no-parent", "--no-notify", "--cwd", dir,
        "--", "/usr/bin/env", "WARRANT_DIALOG=1", "/opt/homebrew/opt/python3/bin/python3", "-I", dir + "/warrant", "approve", wait.id]);
      if (result.code !== 0) throw new Error(result.stderr || "Cannot start Warrant");
      terminal = JSON.parse(result.stdout).address;
      if (!terminal) throw new Error("Missing Warrant terminal");
      await hc(["wait", terminal, "--timeout", "10"]);
      const screen = await hc(["read", terminal, "--lines", "40"]);
      const text = screen.stdout.replace(/\n/g, ""); // a narrow terminal wraps the id and the prompt
      if (screen.code !== 0 || !text.includes(`warrant request ${wait.id}`) || !text.includes("empty rejects"))
        throw new Error("Warrant did not show the prompt for this request");
      if (live(request)?.action !== wait.action) throw new Error("The request changed. Reopen it.");
      const keys = await hc(["keys", terminal, "enter"]);
      if (keys.code !== 0) throw new Error(keys.stderr || "Cannot answer the prompt");
      terminal = null;
      notify({ title: `Rejected warrant …${shortId(wait.id)}`, body: "Nothing executed." });
      closeOverlay(props().overlay);
    } catch (error) {
      view.opening = false;
      view.openError = "Cannot reject here. Use the copy button and leave the PIN empty.";
      notify({ level: "error", title: view.openError, body: String(error) });
      next.notify();
      if (terminal) run("terminal.kill", { terminal });
    }
  });
}

// Started by openApproval: the broker's `approve` for one request, shown in a peek.
export const isBroker = k => k.state === "live" && !k.address.includes("/") && Array.isArray(k.argv)
  && k.argv.includes("WARRANT_DIALOG=1") && k.argv.at(-2) === "approve";

// Each tick of the sidebar. Once a PIN prompt has had the keyboard: close its peek when the command
// starts, and leave the request pending (Ctrl-C) when the person closes the peek or goes elsewhere.
export function watchBrokers(view, cx, now = Date.now()) {
  const seen = view.brokers ??= new Map();
  const ask = shared("warrant.peek");
  if (ask) {
    setShared("warrant.peek", null);
    if (now - ask.at < 10000) seen.set(ask.terminal, { shown: false, away: null, done: false, peeks: 0, next: now });
  }
  const here = focused()?.terminal;
  for (const k of terminals().filter(isBroker)) {
    const b = seen.get(k.address) ?? { shown: false, away: null, done: false, peeks: 3, next: 0 };
    seen.set(k.address, b);
    if (b.done) continue;
    if (here === k.address) { b.shown = true; b.away = null; }
    // Open the peek, and again if it did not take the keyboard within a second (three times at most).
    if (!b.shown && b.peeks < 3 && now >= b.next) { b.peeks += 1; b.next = now + 1000; run("terminal.peek", { terminal: k.address }); }
    if (k.status === "working" && k.report?.app === "warrant") {
      b.done = true;
      if (here === k.address) run("overlay.close");
      notify({ title: "PIN accepted", body: "Warrant is running in the background." });
      continue;
    }
    if (!b.shown || here === k.address || k.status !== "blocked") continue;
    b.away ??= now;
    if (now - b.away < 1500) continue;
    b.done = true;
    cx.spawn(async () => {
      const result = await hc(["keys", k.address, "ctrl+c"]); // `hc interrupt` sends Esc, which the prompt ignores
      if (result.code !== 0) notify({ level: "error", title: "Cannot close the PIN prompt", body: result.stderr || "Press Ctrl-C in it." });
    });
  }
  for (const address of seen.keys()) if (!terminals().some(k => k.address === address && k.state === "live")) seen.delete(address);
}

export function showReview(view, cx, t) {
  const r = view.review, wait = view.detail === null ? null : live(r), close = () => closeOverlay(props().overlay);
  const program = terminals().find(k => k.address === r.source)?.program;
  if (wait) expireWarrants(view, cx, [wait]);
  const copy = (_event, context) => {
    const current = live(r);
    if (!current || current.action !== wait.action) return context.notify();
    context.write_to_clipboard(current.command);
    notify({ title: "Host command copied", body: current.action });
    close();
  };
  const hue = shared("space.colors")?.[r.spaceId] ?? "ansi6", color = hue.startsWith("#") ? hue : MARK[hue] ?? t[hue] ?? t.accent;
  const openSession = () => { close(); run("pane.focus", { pane: r.pane }); };
  const reject = wait && wait.action !== "Review warrant";
  // As the decision dialog: the agent's mark, then its space and session as a link to it, then what it asks.
  return v_flex().id("warrant-review").size_full().min_h(0).p(18).gap(14).rounded(8).bg(t.popover).font_family(".SystemUIFont")
    .text_size(13).text_color(t.foreground)
    .child(h_flex().flex_none().items_center().gap(12).pl(12).border_l(3).border_color(color)
      .child(h_flex().size(40).flex_none().items_center().justify_center().rounded(10).bg(program?.tile ?? t.raised)
        .tooltip(program?.name || "Warrant")
        .child(programIcon(program, 24, t.muted) ?? svg("mods/my-space-folders/shield.svg").size(24).text_color(t.ansi3)))
      .child(v_flex().flex_1().min_w(0).gap(3)
        .child(h_flex().id("review-session").min_w(0).items_center().gap(6).text_size(14).font_semibold().rounded(4)
          .tooltip("Open the session").accessibility_label("Open the session").cursor_pointer()
          .hover(st => st.bg(t.hover)).on_click(openSession)
          .child(div().min_w(0).truncate().text_color(color).child(r.space || "Session"))
          .when(!!r.session, el => el.child(div().flex_none().text_color(t.muted).child("·"))
            .child(div().min_w(0).truncate().text_ellipsis_middle().font_bold().child(r.session))))
        .child(div().truncate().text_size(15).font_semibold()
          .child(reject ? `Reject warrant …${shortId(r.id)}` : `${program?.name || "An agent"} asks to run a command outside the sandbox`)))
      .child(dialogClose(t, "review-close", close)))
    .child(!wait || view.loading ? h_flex().flex_1().items_start().gap(6).when(!!wait, row => row.child(ring(t))).child(wait ? "Checking the request…" : "This request is no longer active or could not be read.")
      : findings(view, wait, t))
    .child(h_flex().flex_none().items_center().gap(8)
      .when(!!wait && !view.loading && !view.opening, el => el.child(dialogButton(t, "review-copy",
        svg("mods/my-space-folders/copy.svg").size(14).flex_none().text_color(t.accent), false, copy)
        .tooltip(reject ? "Copy the command to reject on the host (empty PIN)" : `Copy the host review command: ${wait.command}`)
        .accessibility_label(reject ? "Copy to reject (empty PIN)" : "Copy the host review command")))
      .child(div().flex_1().min_w(0).whitespace_normal().text_color(t.blocked).child(view.openError ?? ""))
      .when(!!view.opening, el => el.child(ring(t)).child(div().text_color(t.muted).child(reject ? "Rejecting…" : "Opening Warrant…")))
      .when(!!wait && !view.loading && !view.opening && !r.source.includes("/"), row => row.child(dialogButton(t, "review-approve",
        reject ? "Reject" : "Continue to PIN", true, (_event, context) => (reject ? rejectRequest : openApproval)(view, wait, context)))));
}
