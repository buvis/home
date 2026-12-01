// Revive resumes only terminals that carry its record. On 2026-12-01 a reboot
// found most Claude sessions without one (cause not found: the SessionStart
// hook records fine in every test). Every 10 minutes this runs Revive's own
// `adopt`, which records running Claude Code sessions that have no record, so
// a miss costs at most 10 minutes. Codex only when its first message was on
// the command line; Kiro not at all.
// Lives in an empty floating block (layouts/buvis.json), draws nothing.
import { View, div } from "gpui-kit";
import { exec, appHome, checking, window, notify } from "herdr";

export default class Muster extends View {
  init(_props, cx) {
    if (checking()) return;
    this.engine = `${appHome()}/mods/revive/revive.mjs`;
    this.adopt();
    // Polls stop while the window is hidden (AGENTS.local.md); the first one back catches up.
    cx.timer.every(10 * 60_000, () => { if (window()?.visible !== false) this.adopt(); });
  }

  async adopt() {
    try {
      const out = (await exec("node", [this.engine, "adopt"], { timeout: 60_000 })).stdout;
      // A catch is a hook miss: warn, so it lands in alerts.log as the next clue to why.
      if (out.startsWith("Remembered")) {
        notify({ title: "Muster recorded sessions Revive missed", body: out.split("\nNot remembered")[0].trim(), level: "warning" });
      }
      this.lastError = null;
    } catch (e) {
      // ponytail: report once per distinct error, keep retrying (revive may be mid-update)
      if (String(e) !== this.lastError) notify({ title: "Muster: revive adopt failed", body: String(e?.stderr || e), level: "error" });
      this.lastError = String(e);
    }
  }

  render() {
    return div();
  }
}
