import { svg } from "gpui-kit";
import { h_flex } from "gpui-base";

// Keep the target in place while closing would interrupt a running action.
export function dialogClose(t, id, close, label = "Close", disabled = false) {
  return h_flex().id(id).role("button").tooltip(label).accessibility_label(label)
    .size(28).flex_none().items_center().justify_center().rounded(6).text_color(t.muted)
    .when(disabled, el => el.disabled(true).opacity(0.45))
    .when(!disabled, el => el.cursor_pointer().hover(s => s.bg(t.hover).text_color(t.foreground))
      .on_click((event, cx) => {
        cx?.stop_propagation?.();
        close(event, cx);
      }))
    .child(svg("mods/workspace-chrome/x.svg").size(16));
}
