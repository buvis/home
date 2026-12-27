// The dialog of ship-it's Ship button: the shipped `confirm` dialog, plus the
// advice to read the change first and a button that opens its walkthrough.
// Props: { title, detail, folder } (folder: null when the repo is on another
// machine, where walkthrough does not work). Enter ships, Esc cancels.

import { View, div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { run, props, closeOverlay, theme } from "herdr";

export default class ShipConfirm extends View {
  init(_props, cx) {
    this.handle = cx.focus_handle();
    this.handle.focus();
  }

  ship() {
    closeOverlay(props().overlay);
    run("ship-it.merge", {});
  }

  // Merges nothing: the person clicks Ship again after reading. ship-it closes this
  // dialog and opens the walkthrough (it knows the pull request, and it stays):
  // opened from here, by a dialog that closed in the same moment, the walkthrough's
  // first commands got no answer (2026-12-27). This dialog does not close itself,
  // so a lost command leaves it here for a second click.
  walkthrough() {
    run("ship-it.walkthrough", {});
  }

  render() {
    const t = theme();
    const p = props() ?? {};
    const button = (id, label, bg, fg, onClick) =>
      h_flex().id(id).h(32).px(14).items_center().rounded(8).border_1().border_color(id === "ship" ? bg : t.input).bg(bg).text_color(fg).cursor_pointer().hover((s) => s.opacity(0.88)).on_click(onClick).child(label);
    return v_flex()
      .id("ship-confirm")
      .track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (e.key === "enter") this.ship();
        else if (e.key === "escape") closeOverlay(props().overlay);
        else return;
        cx.stop_propagation();
      })
      .size_full()
      .min_h(0)
      .p(18)
      .gap(12)
      .rounded(8)
      .bg(t.popover)
      .text_size(13)
      .child(h_flex().items_center().child(div().flex_1().text_size(15).font_semibold().text_color(t.foreground).child(p.title ?? "Ship?")).child(div().text_size(11).text_color(t.dim).child("Esc")))
      .child(v_flex().flex_1().min_h(0).gap(8).overflow_y_scrollbar()
        .child(div().text_color(t.muted).child(p.detail ?? ""))
        .children(p.folder ? [div().text_color(t.foreground).child("Recommended: read the walkthrough first. Then click Ship again.")] : []))
      .child(
        h_flex()
          .gap(8)
          .text_size(12)
          .children(p.folder ? [button("walkthrough", "Read walkthrough", t.raised, t.foreground, () => this.walkthrough())] : [])
          .child(div().flex_1())
          .child(button("cancel", "Cancel", t.raised, t.foreground, () => closeOverlay(props().overlay)))
          .child(button("ship", "Ship", t.solid, t.solid_foreground, () => this.ship())),
      );
  }
}
