import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { appHome, closeOverlay, exec, hc, home, notify, openOverlay, props, run, terminals } from "herdr";
import { dialogButton } from "./model.js";
import { programIcon } from "./look.js";
import { expireWarrants, warrantWaits } from "./warrant-waits.js";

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
}

function findings(view, wait, t) {
  const d = view.detail;
  const reject = wait.action !== "Review warrant";
  const section = (title, body, color = t.foreground) => v_flex().flex_none().gap(4)
    .child(div().text_size(12).font_semibold().text_color(t.muted).child(title))
    .child(div().whitespace_normal().text_color(color).child(body));
  const advice = reject ? "Reject this obsolete request. Leave the host PIN empty and press Enter."
    : !d || d.unread ? "Hold for review. Read the full command and any scripts on the host first."
    : d.effects[0] || "The effects are unknown. Check the command and files on the host before deciding.";
  return v_flex().flex_1().min_h(0).gap(14).overflow_y_scrollbar()
    .child(section("Recommendation", advice, t.ansi3))
    .child(section("Agent’s stated purpose", d?.reason || "No reason available"))
    .when(!!d, el => el
      .when(d.effects.length > (reject || d.unread ? 0 : 1), box => box.child(section("Other possible effects",
        d.effects.slice(reject || d.unread ? 0 : 1).join("\n"))))
      .child(section("Local keyword check", d.scope + ". This check cannot verify intent or follow other scripts."))
      .child(section("Program", d.program.endsWith("inline code") ? d.exe + " · inline code" : d.exe))
      .when(!!d.script, box => box.child(section("Script", d.script)))
      .child(section("Working folder", d.cwd)))
    .when(!d, el => el.child(section("Local check unavailable", "Use the host review to see the request. No effects were checked.")))
    .child(section("Host review command", wait.command));
}

// The broker owns the terminal and reads the PIN. Never send input from the mod.
function openApproval(view, wait, cx) {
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
        "--", "/opt/homebrew/opt/python3/bin/python3", "-I", dir + "/warrant", "approve", wait.id]);
      if (result.code !== 0) throw new Error(result.stderr || "Cannot start Warrant");
      terminal = JSON.parse(result.stdout).address;
      if (!terminal) throw new Error("Missing approval terminal");
      if (live(request)?.action !== wait.action) throw new Error("The request changed. Reopen it.");
      openOverlay({ kind: "dialog", modal: true, width: 920, height: 0.8, layout: {
        type: "column", resizable: false, children: [
          { type: "block", content: { terminal } },
        ],
      } });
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

export function showReview(view, cx, t) {
  const r = view.review, wait = live(r), close = () => closeOverlay(props().overlay);
  const program = terminals().find(k => k.address === r.source)?.program;
  if (wait) expireWarrants(view, cx, [wait]);
  const copy = (_event, context) => {
    const current = live(r);
    if (!current || current.action !== wait.action) return context.notify();
    context.write_to_clipboard(current.command);
    notify({ title: "Host command copied", body: current.action });
    close();
  };
  return v_flex().id("warrant-review").size_full().min_h(0).p(18).gap(14).rounded(8).bg(t.popover).font_family(".SystemUIFont")
    .text_size(13).text_color(t.foreground)
    .child(h_flex().flex_none().gap(10).items_center()
      .child(h_flex().size(40).flex_none().items_center().justify_center().rounded(8).bg(t.raised)
        .child(programIcon(program, 24, t.muted) ?? svg("mods/my-space-folders/shield.svg").size(24).text_color(t.ansi3)))
      .child(v_flex().flex_1().min_w(0)
        .child(div().truncate().text_size(15).font_semibold().child(`${program?.name || "Warrant"} · ${r.space} · ${r.id.slice(0, 8)}`))
        .child(div().truncate().text_color(t.muted).child(r.session))))
    .child(!wait || view.loading ? div().flex_1().child(wait ? "Checking the request…" : "This request is no longer active.")
      : findings(view, wait, t))
    .when(!!view.openError, el => el.child(div().text_color(t.blocked).child(view.openError)))
    .child(h_flex().flex_none().items_center().gap(8)
      .child(dialogButton(t, "review-session", "Open session", false, () => { close(); run("pane.focus", { pane: r.pane }); }))
      .child(div().flex_1())
      .child(dialogButton(t, "review-close", "Close", false, close))
      .when(!!view.opening, el => el.child(div().text_color(t.muted).child("Opening Warrant…")))
      .when(!!wait && !view.loading && !view.opening, el => el
        .child(dialogButton(t, "review-copy", wait.action === "Review warrant" ? "Copy command" : "Copy to reject (empty PIN)", false, copy))
        .when(!r.source.includes("/"), row => row.child(dialogButton(t, "review-approve",
          wait.action === "Review warrant" ? "Continue to PIN" : "Review rejection", true,
          (_event, context) => openApproval(view, wait, context))))));
}
