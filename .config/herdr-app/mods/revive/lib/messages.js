// Reboot messages: one typed into every running agent before a reboot (the
// dialog's button), one given to each session Revive brings back after it
// (`check`, when turned on). They live in a file, not in Herdr's shared state:
// `check` runs from the shell's rc file, where the app may not be up yet.
// The file holds only what differs from the defaults, so a later release's
// better default still reaches someone who never edited it.

import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readFileSync } from "node:fs";
import { homedir, uptime } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { atomicWrite, checkParents, privateDirectory, privateMode } from "./snapshots.js";

export const DEFAULTS = Object.freeze({
  pre: "This machine is about to be rebooted. Move files which should survive out of /tmp, and be ready to restore background processes.",
  post: "This thread was restored after the machine rebooted. If you had ongoing work, you can resume it. If you moved files out of /tmp before the reboot to keep them, move them back and remove the extra copies. Background processes you were running didn't survive; restart any you still need.",
});

/**
 * `$XDG_STATE_HOME/herdr-revive/messages.json`. A relative XDG_STATE_HOME is
 * ignored, as the XDG spec says: it would resolve against whatever folder a
 * shell starts in, and a checkout could then supply the message an agent gets
 * unattended. REVIVE_MESSAGES: another file, for tests; absolute too.
 */
export function messagesFile(env = process.env) {
  if (env.REVIVE_MESSAGES && isAbsolute(env.REVIVE_MESSAGES)) return env.REVIVE_MESSAGES;
  const xdg = env.XDG_STATE_HOME;
  const base = xdg && isAbsolute(xdg) ? xdg : join(env.HOME || homedir(), ".local", "state");
  return join(base, "herdr-revive", "messages.json");
}

const win = process.platform === "win32";

/**
 * The file's settings, or none. What's in it goes to agents unattended, so it
 * is held to the rules for snapshots (lib/snapshots.js): a plain file only this
 * user can read and write, in folders no one else can replace it from (on
 * Windows, by its ACLs). Anything else reads as no settings: the defaults,
 * with the post-reboot message off. On POSIX the file checked is the one read
 * (opened without following a link, then checked by its descriptor).
 */
function stored(file, opts) {
  try {
    if (!isAbsolute(file)) return {};
    let text;
    if (win) {
      const st = lstatSync(file);
      if (!st.isFile() || !privateMode(file, st, opts)) return {};
      text = readFileSync(file, "utf8");
    } else {
      checkParents(file);
      // A FIFO must not stall shell startup before we can check the descriptor.
      const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      try {
        const st = fstatSync(fd);
        if (!st.isFile() || !privateMode(file, st)) return {};
        text = readFileSync(fd, "utf8");
      } finally { closeSync(fd); }
    }
    const raw = JSON.parse(text);
    return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  } catch { return {}; }
}

/** The messages as they apply: the file's values over the defaults. The post-reboot one is off unless turned on. `patient`: wait longer for a busy Windows to check the file. */
export function readMessages(file, opts) {
  const s = stored(file, opts);
  return {
    pre: typeof s.pre === "string" ? s.pre : DEFAULTS.pre,
    post: typeof s.post === "string" ? s.post : DEFAULTS.post,
    postOn: s.postOn === true,
  };
}

/** Applies `change` and returns the messages as they now apply. A value equal to its default leaves the file. */
export function writeMessages(file, change = {}) {
  const next = { ...readMessages(file) };
  for (const k of ["pre", "post"]) if (typeof change[k] === "string") next[k] = change[k];
  if (typeof change.postOn === "boolean") next.postOn = change.postOn;
  const out = {};
  for (const k of ["pre", "post"]) if (next[k] !== DEFAULTS[k]) out[k] = next[k];
  if (next.postOn) out.postOn = true;
  const dir = dirname(file);
  if (win) privateDirectory(dir, true);
  else {
    checkParents(file);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    checkParents(file);
  }
  atomicWrite(dir, file, JSON.stringify(out, null, 2) + "\n");
  return next;
}

/**
 * When the machine booted, in ms since the epoch, or null when the uptime
 * can't be read (a sandbox may refuse it): then nothing counts as a reboot,
 * and recording and resuming go on as without reboot messages.
 * REVIVE_BOOT_MS: another time, for tests.
 */
export function bootTime(env = process.env, readUptime = uptime) {
  const fake = Number(env.REVIVE_BOOT_MS);
  if (env.REVIVE_BOOT_MS && Number.isFinite(fake)) return fake;
  try {
    const up = readUptime();
    return Number.isFinite(up) ? Date.now() - up * 1000 : null;
  } catch { return null; }
}

/**
 * Two boot times this far apart are two boots. The boot time is worked out
 * from the clock and the uptime, so it moves when the clock is corrected; a
 * correction larger than this would read as a reboot.
 */
export const BOOT_SLACK_MS = 60_000;

/**
 * Whether the machine rebooted since the session last ran. A record keeps the
 * boot it was written in (`boot`, set by every SessionStart, adoption and
 * resume), so a session resumed outside Revive after a reboot, then brought
 * back by a core restart, isn't taken for a reboot again. Check the latest
 * start and resume even if the boot label is missing or stale.
 */
export function rebooted(rec, bootMs) {
  if (!Number.isFinite(bootMs)) return false;
  const boot = Number(rec?.boot) || 0;
  const last = Math.max(Number(rec?.at) || 0, Number(rec?.started) || 0, Number(rec?.resumed) || 0);
  if (bootMs <= last) return false;
  return boot > 0 ? bootMs - boot > BOOT_SLACK_MS : last > 0;
}

/** The message a resumed session gets, or null: turned on, not empty, and after a reboot. */
export function greeting(messages, rec, bootMs) {
  if (!messages?.postOn || !messages.post?.trim() || !rec) return null;
  return rebooted(rec, bootMs) ? messages.post : null;
}
