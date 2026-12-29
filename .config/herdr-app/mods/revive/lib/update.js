// Tells the person when a newer Revive is out. Automatically at most once a day, while the
// dialog is open, one GET to GitHub's public releases API: no token, nothing
// about the person, their sessions or their folders. "Stop checking" turns it
// off for good; CHECK = false turns it off before it ever asks.
//
// The dialog hands the explicit update request to the independent engine worker.
// Nothing here imports `herdr`, so the tests can run under Node.

/** The installed version: the same as mod.json and package.json (test/version.test.js). */
export const VERSION = "0.23.1";
const CHECK = true;
export const REPO = "dmazlum/herdr-revive";
export const RELEASES = `https://github.com/${REPO}/releases`;
const KEY = "revive.update";
const DAY = 24 * 60 * 60 * 1000;
const RETRY = 60 * 60 * 1000;
// A request that neither answers nor fails is cut off here and counts as failed:
// tried again in an hour.
const TIMEOUT = 15 * 1000;
const validTag = tag => typeof tag === "string" && /^v?\d+\.\d+\.\d+$/.test(tag);

/**
 * Resolves after `ms`. The dialog hands in Herdr's own timer (`cx.timer.after`); without
 * it or `setTimeout`, the time limit simply doesn't apply.
 */
const defaultWait = (ms) => (typeof setTimeout === "function" ? new Promise((r) => setTimeout(r, ms)) : new Promise(() => {}));

/** a > b, for versions like v1.2.3 or 1.2.3. */
export function newer(a, b) {
  const parts = (v) => String(v).replace(/^v/, "").split(".").map((n) => parseInt(n, 10) || 0);
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0);
  return false;
}

/**
 * The check, kept in Herdr's shared state so it lasts across restarts and every
 * open copy of the dialog sees it. A result saved for another repository (a
 * fork, a test) counts as never checked; "Stop checking" holds for all of them.
 */
export function updater({ shared, setShared, fetch, now = () => Date.now(), check = CHECK, version = VERSION, timeout = TIMEOUT, wait = defaultWait }) {
  const state = () => {
    const s = shared(KEY) ?? {};
    if (s.repo !== REPO) return { off: s.off };
    return s.latest && !validTag(s.latest.tag) ? { ...s, latest: null } : s;
  };
  const save = (change) => setShared(KEY, { ...state(), ...change, repo: REPO });

  const available = () => {
    const s = state();
    if (!check || s.off || !s.latest || !newer(s.latest.tag, version) || s.dismissed === s.latest.tag) return null;
    return s.latest;
  };
  // Share a startup check with a manual check in this dialog only.
  let pending;
  const readRelease = async () => {
    const r = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, {
      headers: { Accept: "application/vnd.github+json", "User-Agent": "herdr-revive" },
    });
    if (!r.ok) throw new Error("Release check failed");
    return r.json();
  };
  const refresh = async () => {
    // A failed try is saved as if it were a day old less an hour: asked again in an hour.
    const retry = () => save({ checked: now() - DAY + RETRY, failed: true });
    try {
      // Nothing is saved before asking: Herdr may make a view and drop it at once, and a
      // request cut short with it (or by closing the dialog) must not count as asked.
      // Two copies open together may both ask; that is one more GET, once a day.
      const late = wait(timeout).then(() => { throw new Error("timed out"); });
      const j = await Promise.race([readRelease(), late]);
      if (!validTag(j?.tag_name)) return save({ checked: now(), failed: true });
      // Only a page of this repository's is opened from the dialog.
      const url = String(j.html_url ?? "");
      save({ checked: now(), failed: false, latest: { tag: j.tag_name, url: url.startsWith(`https://github.com/${REPO}/`) ? url : RELEASES } });
    } catch {
      // Offline, a network not up yet after a wake: try again in an hour.
      try { retry(); } catch { /* shared state gone: nothing to keep */ }
    }
  };
  const automatic = () => check && state().off !== true && state().auto === true;
  return {
    /** The release to offer, { tag, url }, or null. */
    available,
    releaseInfo() {
      const s = state();
      return { tag: s.latest?.tag, disabled: !check || !!s.off, failed: !!s.failed };
    },
    /** Automatic installs are strictly opt-in, persisted per repository. */
    autoEnabled: automatic,
    setAuto(enabled) {
      if (enabled === true && !check) return;
      save(enabled === true ? { auto: true, off: false } : { auto: false });
    },
    /** The CLI can also restore or recover; don't immediately reinstall its old target. */
    observeJob(job) {
      if (job?.id && (job.operation === "rollback" || job.rolledBack === true) && state().rollbackSeen !== job.id) save({ auto: false, rollbackSeen: job.id });
    },
    /** Reserve one automatic attempt per release across copies of the dialog. */
    claimAuto() {
      const release = available();
      if (!automatic() || !release || state().autoAttempt === release.tag) return null;
      save({ autoAttempt: release.tag });
      return automatic() && state().autoAttempt === release.tag ? release : null;
    },

    /**
     * Asks GitHub, unless it was asked in the last day (an hour, after a failed
     * try). A time in the future (a clock that was wrong) counts as long ago.
     * Never throws.
     */
    async check({ manual = false } = {}) {
      if (pending) return pending;
      const s = state();
      const since = now() - (s.checked ?? 0);
      if (!check || s.off || (!manual && since >= 0 && since < DAY)) return;
      pending = refresh();
      try { await pending; } finally { pending = null; }
    },

    /** "Later": quiet until the next release. */
    dismiss(tag) { save({ dismissed: tag }); },

    restoreHidden(backup) { return shared(`revive.hiddenRestore.${backup}`) === true; },
    hideRestore(backup) { setShared(`revive.hiddenRestore.${backup}`, true); },

    /** "Stop checking": for good, for every copy of the dialog. */
    stop() { save({ off: true, auto: false }); },
  };
}
