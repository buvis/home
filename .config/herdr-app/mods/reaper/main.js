// Moshi keeps a phone session running on this Mac after the phone disconnects.
// Its `hc attach` follows focus and resizes each terminal to the phone's size
// on every tab switch (the narrow-then-wide flash). While you are at the laptop
// (the pager mod's presence: not idle 5 min, no screensaver, lid open), this
// ends Moshi `hc attach` sessions the phone has left. Nothing is lost: the
// core keeps the terminals. It also closes the agent sessions that are left over
// from a finished step or PRD (bin/close-finished.mjs has the rule), and names the tab of a session
// that a sandboxed agent started for a plan step (step-names.js).
// Lives in an empty floating block, draws nothing.
import { View, div } from "gpui-kit";
import { checking, exec, hc, home, appHome, notify, panes, run, setShared, spaces, terminals, window } from "herdr";
import { checkoutSpace, needsTab, stepNames } from "./step-names.js";
import { detachedAttachIds } from "./sweep.js";
import { closeRequest } from "./close-request.js";

export default class Reaper extends View {
  init(_props, cx) {
    this.osewa = `${home()}/.local/bin/osewa`;
    this.namedTabs = new Set();
    this.checked = new Set();
    cx.timer.every(5 * 60_000, (cx) => cx.spawn(async () => this.sweep()));
    cx.timer.every(5 * 60_000, (cx) => { if (window()?.visible !== false) cx.spawn(async () => this.closeFinished()); });
    cx.timer.every(5_000, (cx) => {
      if (this.closing || window()?.visible === false) return;
      const shown = spaces().find(s => s.active)?.tabs.find(t => t.active)?.id;
      const now = Date.now();
      if (terminals().some(t => {
        const request = closeRequest(t.labels, now);
        return request && ["done", "idle"].includes(t.status) && (request.explicit || t.labels?.["herdr.tab"] !== shown);
      })) {
        cx.spawn(async () => this.closeFinished(true));
      }
    });
  }

  async closeFinished(requested = false) {
    if (this.closing) return;
    this.closing = true;
    try {
      const args = [`${appHome()}/bin/close-finished.mjs`, "--close", "--json"];
      if (requested) args.push("--requested");
      const r = await exec("node", args, { timeout: 600_000 });
      if (!r.stdout.trim()) throw new Error(r.stderr.trim() || `exit ${r.code}`);
      const found = JSON.parse(r.stdout);
      setShared(requested ? "reaper.requested" : "reaper.finished", found);
      const closed = found.filter((f) => f.what === "closed"), failed = found.filter((f) => f.what === "failed");
      if (closed.length) notify({ title: closed.length === 1 ? "Closed a finished session" : `Closed ${closed.length} finished sessions`, body: `${closed.map((f) => `${f.space} / ${f.tab}`).join(", ")}. Recall, Closed brings them back.`, level: "info" });
      if (failed.length) throw new Error(failed.map((f) => `${f.space} / ${f.tab}: ${f.why}`).join("; "));
      this.closeError = null;
    } catch (e) {
      // Once for each distinct error: the next run tries again.
      if (String(e) !== this.closeError) notify({ title: "Could not close finished sessions", body: String(e.message ?? e), level: "error" });
      this.closeError = String(e);
    } finally { this.closing = false; }
  }

  async sweep() {
    try {
      const ls = JSON.parse((await exec(this.osewa, ["local", "ls"])).stdout);
      const holders = (await exec("/usr/bin/pgrep", ["-lf", "osewa holder"])).stdout;
      const ids = detachedAttachIds(ls.sessions ?? [], holders);
      if (!ids.length) return;
      const probe = await exec("python3", ["-B", `${appHome()}/mods/pager/sender.py`, "--presence"]);
      if (JSON.parse(probe.stdout).channel !== "desktop") return; // away: leave the phone's sessions
      for (const id of ids) await exec(this.osewa, ["local", "kill", id]);
      this.lastError = null;
    } catch (e) {
      // ponytail: log once per distinct error, keep retrying (osewa may be mid-update)
      if (String(e) !== this.lastError) console.log(`reaper: sweep failed: ${e}`);
      this.lastError = String(e);
    }
  }

  async placeHandoff(address, space) {
    try {
      // Only hc get confirms that the session survives its parent.
      const r = await hc(["get", address, "--json"]);
      if (r.code !== 0) throw new Error(r.stderr);
      const t = JSON.parse(r.stdout);
      if (t.die_with_parent !== false || !needsTab(t) || checkoutSpace(t, panes(), spaces()) !== space) return;
      const tab = `tb-handoff-${address}-${t.created_ms}`;
      const result = await hc(["label", address, `herdr.space=${space}`, `herdr.tab=${tab}`, "buvis.handoff-tab=1"]);
      if (result.code !== 0) throw new Error(result.stderr);
    } catch (e) {
      notify({ title: "Could not open a handoff tab", body: String(e.message ?? e), level: "error" });
    }
  }

  render(cx) {
    const all = terminals();
    for (const t of all) {
      if (this.checked.has(t.address) || !t.labels?.["buvis.step"]) continue;
      if (t.labels["herdr.tab"]) this.checked.add(t.address);
      if (!needsTab(t) || checking()) continue;
      const space = checkoutSpace(t, panes(), spaces());
      if (!space) continue;
      this.checked.add(t.address);
      cx.spawn(async () => this.placeHandoff(t.address, space));
    }
    // Once for each tab: a name that the person changes or takes away later is theirs.
    for (const tab of stepNames(all, panes, spaces)) {
      if (this.namedTabs.has(tab.id)) continue;
      this.namedTabs.add(tab.id);
      cx.spawn(async () => run("tab.rename", tab));
    }
    return div();
  }
}
