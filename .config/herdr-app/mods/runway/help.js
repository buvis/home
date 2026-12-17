// The ? dialog: what each part of a card means and what each click does, drawn with the cards' own
// icons and colors. The pieces both the cards and the dialog draw (tint, the progress ring) live here.
import { div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";

export const tint = (c, alpha = "26") => (/^#[0-9a-f]{6}$/i.test(c) ? c + alpha : c);
const icon = (name, c) => svg(`mods/runway/icons/${name}.svg`).size(11).flex_none().text_color(c);

export const HELP_SIZE = { width: 560, height: 620 };

// Progress as a ring of four segments, filled clockwise from the top.
export function ringOf(level, c, t) {
  return div().relative().size(12).flex_none()
    .children([0, 1, 2, 3].map((i) => svg(`mods/runway/icons/ring-${i}.svg`).absolute().top(0).left(0).size(12)
      .text_color(i < level ? c : tint(t.foreground, "40"))));
}

// A sample of the thing, then what it means.
function row(sample, text, t) {
  return h_flex().gap(10).items_start().py(3)
    .child(h_flex().w(170).flex_none().items_center().child(sample))
    .child(div().flex_1().min_w(0).text_color(t.muted).child(text));
}

function chip(name, label, c) {
  return h_flex().gap(3).items_center().px(5).py(2).rounded(4).text_size(10).border_1()
    .border_color(tint(c, "55")).bg(tint(c, "1a")).text_color(c).child(icon(name, c)).child(label);
}

function button(name, label, c) {
  return h_flex().gap(4).items_center().px(6).py(2).rounded(4).text_size(11).border_1()
    .border_color(tint(c, "80")).bg(tint(c, "1a")).text_color(c).child(icon(name, c)).child(label);
}

function section(title, rows, t) {
  return v_flex().gap(1).pt(10)
    .child(div().pb(3).text_size(11).font_semibold().text_color(t.foreground).child(title))
    .children(rows);
}

export function renderHelp(t, colors, close) {
  const { kind, stage, chip: chipColor } = colors;
  const badge = (k, name) => h_flex().gap(4).items_center().px(5).py(1).rounded(3).font_semibold()
    .bg(tint(kind(k))).text_color(kind(k)).child(div().text_size(10).child(name)).child(div().text_size(12).child("00010"));
  const text = (s, c) => div().text_size(11).text_color(c).child(s);
  const working = stage({ kind: "spec", stage: "requirements" });
  return v_flex().id("runway-help").size_full().min_h(0).bg(t.popover).text_color(t.foreground).text_size(12)
    .child(h_flex().flex_none().items_center().pl(16).pr(8).pt(8).pb(6)
      .child(div().flex_1().text_size(14).font_semibold().child("How to read Runway"))
      .child(h_flex().id("runway-help-close").size(24).flex_none().items_center().justify_center().rounded(6)
        .cursor_pointer().text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground))
        .tooltip("Close (Esc)").on_click(() => close())
        .child(svg("mods/runway/icons/x.svg").size(14).text_color(t.muted))))
    .child(v_flex().id("runway-help-body").flex_1().min_h(0).overflow_y_scrollbar().px(16).pb(14)
      .child(div().text_color(t.muted).child(
        "Each card is one item. Click a card to open its file. Hover any badge or button to see what it does."))
      .child(section("What it is", [
        row(badge("prd", "PRD"), "A planned piece of work. Autopilot builds PRDs.", t),
        row(badge("spec", "Spec"), "A specflow item: requirements, then design, tasks and implementation.", t),
        row(badge("idea", "Idea"), "An intake note that is not planned yet.", t),
      ], t))
      .child(section("Where it is", [
        row(h_flex().gap(6).items_center().child(text("requirements", working)).child(ringOf(1, working, t)),
          "The stage, then a ring of 4 steps filled from the top. Spec: requirements, design, tasks, implementation. PRD: half the tasks built, all built, review, done.", t),
        row(text("on hold", t.blocked), "Parked in the hold folder. Autopilot skips it until you click Un-park.", t),
      ], t))
      .child(section("Why it waits", [
        row(h_flex().gap(3).items_center().child(icon("clock", t.blocked)).child(text("waits for 00009", t.blocked)),
          "Its eligibility condition fails now. Autopilot skips it, and it sits in the folded Waiting group.", t),
        row(div().px(5).py(1).rounded(3).border_1().border_color(tint(t.muted, "55")).text_size(11).text_color(t.muted)
          .child("checked at Build"),
          "Its condition needs a program (git, gh, a script). It runs at Build. Click it to run it now.", t),
      ], t))
      .child(section("What it links to (click to go there)", [
        row(chip("git-branch", "Branch only · docs/x", chipColor("branch")), "Click to create a worktree for this branch.", t),
        row(chip("folder", "Worktree · feature/x", chipColor("branch")), "This branch is checked out. Click to open its worktree.", t),
        row(chip("folder", "x-checkout", chipColor("worktree")), "A worktree that has no branch. Go to its space.", t),
        row(chip("issue", "#12", chipColor("issue")), "A GitHub issue. Shows it in the Issues panel; Cmd-click opens GitHub.", t),
        row(chip("pr", "#34", chipColor("pr")), "A pull request. Shows it in the PRs panel; Cmd-click opens GitHub.", t),
        row(chip("file", "#56", chipColor("ref")), "A number the text mentions. Opens it on GitHub.", t),
        row(chip("layers", "lane l1 (planned)", t.muted), "An autopilot lane from the wave plan. Its branch does not exist yet.", t),
      ], t))
      .child(section("What the buttons do (left to right, in the order you use them)", [
        row(button("branch-plus", "Worktree", t.ansi6), "Creates a branch and a worktree for this item. You name the branch first.", t),
        row(button("move", "Move to worktree", t.ansi6), "Moves work already started in the main checkout to a new worktree. You see what moves first.", t),
        row(button("go", "Go to worktree", t.ansi6), "Shown in place of the two above when the item already has its own worktree. Switches to its space, or opens one there.", t),
        row(button("undo", "Un-park", t.blocked), "Moves the file from hold back to backlog.", t),
        row(button("play", "Build", t.ansi2), "Opens a list of agents. The one you pick starts in a new tab on this step.", t),
      ], t))
      .child(section("The repo header", [
        row(div().px(6).py(2).rounded(4).text_size(11).bg(tint(t.accent)).text_color(t.accent).child("Implement"),
          "Starts autoclaude or autocodex. It builds every eligible backlog PRD, one after another, on the main checkout's branch.", t),
      ], t)));
}
