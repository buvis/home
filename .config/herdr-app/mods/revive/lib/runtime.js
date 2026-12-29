import { sessionIdentity } from "./core.js";

// Core identifies a conversation, but cannot recover its original CLI options.
export function nativeSessionNote(entry) {
  const persistence = entry.rememberable && entry.forkable !== false
    ? "Choose Remember to keep this session after it stops."
    : "Snapshots include the active session for this terminal.";
  return `Identified by Herdr Core. Fork and resume use Codex defaults because the original launch flags are unavailable. ${persistence}`;
}

// Freeze the scope at confirmation. Permission overrides and omp Continue
// need individual attention. Never open the same conversation twice in a batch.
export function recoveryBatch(rows, group) {
  const seen = new Set();
  return rows.filter(row => {
    if (row.group !== group || !row.action || row.warning) return false;
    if (row.action === "forget") return true;
    const id = sessionIdentity(row.rec.agent, row.rec.session);
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

export async function runRecovery(rows, engine, local, report) {
  for (const row of rows) {
    const { action, address, key } = row;
    let result;
    try {
      result = local() ? await engine(["recovery", action, address, key])
        : { ok: false, error: "Switch to a local space." };
    } catch { result = { ok: false, error: "Could not run Revive." }; }
    report(row, result.ok ? (action === "forget" ? "Forgotten" : "Resume sent") : result.error, result.ok);
  }
}

// Herdr 0.1.19 runs exec() inside the selected WSL distro, while appHome()
// still names the Windows folder containing this mod.
const inWsl = (api) => {
  try { return Boolean(api.settings?.()?.wsl); } catch { return false; }
};

export const onWindows = (api) => {
  try { return api.window?.()?.platform === "windows" && !inWsl(api); } catch { return false; }
};

export function engineRunner(api) {
  return async (args) => {
    let path = `${api.appHome()}/mods/revive/revive.mjs`;
    let r;
    try {
      if (inWsl(api)) {
        const converted = await api.exec("wslpath", ["-u", path]);
        path = converted.stdout.trim();
        if (converted.code !== 0 || !path.startsWith("/")) {
          return { ok: false, error: converted.stderr.trim() || "Couldn't resolve Revive's folder inside WSL." };
        }
      }
      r = await api.exec("node", [path, ...args]);
    } catch (e) { return { ok: false, error: `Couldn't run Revive: ${e}` }; }
    if (r.code !== 0) return { ok: false, error: (r.stderr || r.stdout).trim() || `revive.mjs exited ${r.code}` };
    return { ok: true, out: r.stdout };
  };
}

export async function openWorktreeFork(request, { local, open, status, wait, report, active = () => true }) {
  const { argv, folder, target, branch, session, error } = request;
  const destination = request.managed ? "Codex-managed worktree" : `${branch} · ${target}`;
  if (error || !local()) return { text: `${error ?? "Switch back to a local space to launch."} · ${destination}` };
  try {
    await open({ argv, folder, place: "tab" });
  } catch {
    return { text: `Couldn't confirm the Herdr tab request. Inspect Herdr before retrying. · ${destination}` };
  }
  if (!active()) return { cancelled: true };
  report(`Tab requested. Waiting for Codex to record the fork. · ${destination}`);
  for (let i = 0; i < 15; i++) {
    await wait(2000);
    if (!active()) return { cancelled: true };
    try {
      if (!local()) break;
      const result = await status(session, folder);
      if (result.session && sessionIdentity("codex", result.session) !== sessionIdentity("codex", session)) {
        return { ok: result.checkoutMatches === true, text: result.text, session: result.session, target: result.target };
      }
    } catch { /* Inventory and transcript discovery can lag startup. */ }
  }
  return { text: `Codex startup is unverified. Check the new tab and its first message. · ${destination}` };
}

// The engine holds the per-session ticket across dialogs. Never send its
// bookkeeping token to terminal.open.
export async function restoreSnapshot(snapshot, { prepare, release, acknowledge, canSubmit, open, local, onResult }) {
  const seen = new Set();
  for (const [index, entry] of snapshot.entries.entries()) {
    const key = entry.agent && entry.session ? sessionIdentity(entry.agent, entry.session) : null;
    let result, pendingToken;
    try {
      if (key && seen.has(key)) result = "duplicate";
      else if (!local()) result = "remote-space";
      else {
        const { reason, token, pending, launchBy, agent, session } = await prepare(snapshot.id, index);
        if (reason) { result = reason; pendingToken = pending; }
        else {
          try {
            if (launchBy !== undefined && Date.now() > launchBy) result = "expired";
            else {
              const request = await canSubmit(snapshot.id, index, token);
              if (request.reason) result = request.reason;
              else if (!local()) result = "remote-space";
              else if (launchBy !== undefined && Date.now() > launchBy) result = "expired";
              else {
                const { argv, folder, place } = request;
                try { await open({ argv, folder, place }); result = "requested"; }
                catch { result = "open-failed"; }
              }
            }
          } catch { result = "check-failed"; }
          if (token && result === "requested") {
            try { await acknowledge(agent, session, token); }
            catch { result = "ack-failed"; pendingToken = token; }
          } else if (token) {
            try { await release(agent, session, token); }
            catch { result = "release-failed"; pendingToken = token; }
          }
        }
      }
    } catch { result ??= "check-failed"; }
    if (key && ["requested", "pending", "ack-failed", "already-running"].includes(result)) seen.add(key);
    onResult(index, result, pendingToken);
  }
}
