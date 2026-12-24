// Autopilot loops read from autopilot's own registry, so a loop shows under the
// ↻ filter even with no status. Methods of the sidebar (main.js).

import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import * as fs from "fs/promises";
import { exec, home } from "herdr";
import { size } from "./look.js";
import { hiddenLoops } from "./agents.js";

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
    // A loop with no row has no status: it is running, so "working".
    const off = this.off.includes("working");
    const list = off ? [] : this.ag.unlisted;
    const loops = this.ag.scoped.filter((a) => a.loop);
    const hidden = hiddenLoops([...loops.filter((a) => this.ag.out.has(a.address) && !this.ag.missed.has(a.address)),
      ...(off ? this.ag.unlisted.map(() => ({ status: "working" })) : [])]);
    const note = hidden ?? (loops.length || list.length ? null : "No loops running");

    if (!list.length && !note) return null;

    return v_flex().id("loops-running").flex_none().mx(10).mb(6).gap(1)
      .children(list.map((l) => h_flex().id(`loop-${l.pid}`).h(18 + size().row).flex_none().px(8).gap(6).items_center().rounded(5).text_size(11.5 + size().text)
        .tooltip(`${l.root}. No tab shows its terminal.`)
        .child(div().flex_none().text_color(t.working).child("↻"))
        .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(l.name))
        .child(div().flex_none().text_size(10.5).text_color(t.dim).child("running"))))
      .when(Boolean(note), (el) => el.child(div().px(8).text_size(12).text_color(t.dim).child(note)));
  },
};
