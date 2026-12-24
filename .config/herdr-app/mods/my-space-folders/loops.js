// Autopilot loops read from autopilot's own registry, so a loop shows under the
// ↻ filter even with no status. Methods of the sidebar (main.js).

import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import * as fs from "fs/promises";
import { exec, home } from "herdr";
import { size } from "./look.js";

async function readLoops() {
  const dir = `${home()}/.claude/autopilot-loops`;
  const names = await fs.readdir(dir).catch(() => []);
  const entries = await Promise.all(names.filter((n) => n.endsWith(".json")).map(async (name) => {
    try {
      const entry = JSON.parse(await fs.readFile(`${dir}/${name}`, "utf8"));
      // `ps eww` prints the loop's environment, which names its terminal. It holds
      // secrets too: take the id and drop the rest.
      // ponytail: a reused pid reads as alive; autopilot prunes it at its next start.
      const ps = await exec("ps", ["eww", "-o", "command=", "-p", String(entry.pid)]);
      const terminal = / HC_TERMINAL_ID=(\S+)/.exec(ps.stdout)?.[1] ?? null;

      return ps.code === 0 && typeof entry.root === "string" ? { ...entry, terminal } : null;
    } catch { return null; } // written or removed under us: the next read has it
  }));

  return entries.filter(Boolean);
}

export const loopViews = {
  refreshLoops(cx) {
    cx.spawn(async (cx) => {
      const found = await readLoops();

      if (JSON.stringify(found) !== JSON.stringify(this.running)) { this.running = found; cx.notify(); }
    });
  },

  loopBlock(t) {
    const list = this.ag.unlisted;

    if (!list.length && this.ag.scoped.some((a) => a.loop)) return null;

    return v_flex().id("loops-running").flex_none().mx(10).mb(6).gap(1)
      .children(list.map((l) => h_flex().id(`loop-${l.pid}`).h(18 + size().row).flex_none().px(8).gap(6).items_center().rounded(5).text_size(11.5 + size().text)
        .tooltip(`${l.root}. No tab shows its terminal.`)
        .child(div().flex_none().text_color(t.working).child("↻"))
        .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(l.name))
        .child(div().flex_none().text_size(10.5).text_color(t.dim).child("running"))))
      .when(!list.length, (el) => el.child(div().px(8).text_size(12).text_color(t.dim).child("No loops running")));
  },
};
