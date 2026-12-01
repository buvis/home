// Revive resumes only terminals that carry its record. On 2026-12-01 a reboot
// found most Claude sessions without one (cause not found: the SessionStart
// hook records fine in every test). Every 10 minutes this runs Revive's own
// `adopt`, which records running Claude Code sessions that have no record, so
// a miss costs at most 10 minutes. Codex and Kiro can't be adopted.
// Lives in an empty floating block (layouts/buvis.json), draws nothing.
import { View, div } from "gpui-kit";
import { exec, appHome, checking, window } from "herdr";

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
      // Logged so a miss leaves a trace: the next clue to why the hook skipped it.
      if (out.startsWith("Remembered")) console.log(`muster: ${out.split("\nNot remembered")[0].trim()}`);
      this.lastError = null;
    } catch (e) {
      // ponytail: log once per distinct error, keep retrying (revive may be mid-update)
      if (String(e) !== this.lastError) console.log(`muster: adopt failed: ${e}`);
      this.lastError = String(e);
    }
  }

  render() {
    return div();
  }
}
