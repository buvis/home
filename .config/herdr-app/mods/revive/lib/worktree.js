import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, realpath, rmdir } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^GIT_/i.test(name)));

async function git(cwd, ...args) {
  try {
    const { stdout } = await run("git", ["-C", cwd, "-c", "core.fsmonitor=false", ...args], {
      env: { ...env, GIT_OPTIONAL_LOCKS: "0", GIT_NO_LAZY_FETCH: "1", GIT_TERMINAL_PROMPT: "0" },
      timeout: 20_000,
      windowsHide: true,
    });
    return stdout.replace(/\r?\n$/, "");
  } catch (err) {
    if (err.code === "ENOENT") throw new Error("Git is unavailable on PATH.");
    if (err.killed) throw new Error("Git timed out. The operation may have left partial state.");
    throw new Error(String(err.stderr || err.message).trim());
  }
}

class ReservationError extends Error {}

export const canStartWorktree = (record) =>
  !record || record.stage === "dismissed" || record.stage === "completed" || record.stage === "reservation-failed";

const operationId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const outside = (path) => path === ".." || path.startsWith(".." + sep) || isAbsolute(path);

export async function inspectWorktree(cwd, id = randomUUID(), managed = false) {
  if (typeof id !== "string" || !operationId.test(id)) throw new Error("Invalid worktree request.");
  const root = await realpath(await git(cwd, "rev-parse", "--show-toplevel"));
  const prefix = relative(root, await realpath(cwd));
  if (outside(prefix)) throw new Error("The session folder is outside the Git worktree.");
  const commit = await git(root, "rev-parse", "--verify", "HEAD^{commit}").catch(() => {
    throw new Error("The repository needs a committed HEAD.");
  });
  const [branch, common, status, type, linked] = await Promise.all([
    git(root, "rev-parse", "--abbrev-ref", "HEAD"),
    git(root, "rev-parse", "--path-format=absolute", "--git-common-dir"),
    git(root, "status", "--porcelain=v1", "-z", "--untracked-files=all", "--ignore-submodules=none"),
    prefix && git(root, "cat-file", "-t", commit + ":" + prefix.split(sep).join("/")).catch(() => null),
    git(root, "worktree", "list", "--porcelain", "-z"),
  ]);
  // A linked worktree can itself be inside the primary checkout. Keep new
  // files outside every enclosing worktree registered with this repository.
  let outer = root;
  for (const line of linked.split("\0")) {
    if (!line.startsWith("worktree ")) continue;
    const path = await realpath(line.slice("worktree ".length)).catch(() => null);
    if (path && !outside(relative(path, outer))) outer = path;
  }
  const parent = dirname(outer);
  if (!managed && parent === outer) throw new Error("There is no sibling directory for this repository.");
  const reservation = join(parent, "revive-" + id);
  const target = join(reservation, "worktree");
  const changes = { staged: 0, unstaged: 0, untracked: 0 };
  const paths = status.split("\0");
  for (let i = 0; i < paths.length && paths[i]; i++) {
    const [index, worktree] = paths[i];
    if (index === "?" && worktree === "?") {
      changes.untracked++;
    } else {
      if (index !== " ") changes.staged++;
      if (worktree !== " ") changes.unstaged++;
      if (/[RC]/.test(index + worktree)) i++; // Rename/copy source path.
    }
  }
  return {
    id, root, commit, branch, common, changes,
    statusKey: createHash("sha256").update(status).digest("hex"),
    ...(managed ? { managed: true, folder: join(root, prefix) } : {
      suggestedBranch: "revive/" + id,
      reservation, target,
      folder: type === "tree" ? join(target, prefix) : target,
      rootFallback: Boolean(prefix && type !== "tree"),
    }),
  };
}

export async function createWorktree(approved, branch, readSource, beforeCreate = () => {}) {
  if (typeof branch !== "string" || !branch || branch.length > 240 ||
      branch.startsWith("-") || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(branch)) {
    throw new Error("Enter a valid Git branch name.");
  }
  const fresh = await readSource(approved.id);
  // Compare the complete confirmation, including the source process identity.
  if (JSON.stringify(fresh) !== JSON.stringify(approved)) return { changed: fresh };
  await git(fresh.root, "check-ref-format", "refs/heads/" + branch);
  const existing = await git(fresh.root, "for-each-ref", "--count=1", "--format=%(refname)", "refs/heads/" + branch);
  if (existing) throw new Error(`Git branch ${branch} conflicts with ${existing}.`);
  await beforeCreate();
  await mkdir(fresh.reservation, { mode: 0o700 }).catch(err => {
    if (err.code === "EEXIST") throw new ReservationError(`This request already has a destination. Inspect ${fresh.reservation} before retrying.`);
    throw new ReservationError(`Couldn't reserve ${fresh.reservation}: ${err.message}`);
  });
  try {
    // Git locks the common ref store for concurrent branch creation. Never
    // force or reset an existing ref. The private parent also suppresses
    // post-checkout hooks while the destination is being created.
    await git(fresh.root, "-c", "core.hooksPath=" + fresh.reservation,
      "worktree", "add", "-b", branch, fresh.target, fresh.commit);
  } catch (err) {
    // rmdir is deliberately non-recursive. A partial checkout or any
    // unexpected content is left in place, along with any created ref.
    await rmdir(fresh.reservation).catch(() => {});
    throw new Error(`Couldn't create branch ${branch} at ${fresh.target}. ${err.message}`);
  }
  return { target: fresh.target, folder: fresh.folder, branch };
}

// Codex picks the destination. Only bind a new checkout of this repository
// to a unique child rollout of the selected conversation in that checkout.
async function registered(root) {
  const list = await git(root, "worktree", "list", "--porcelain", "-z");
  return list.split("\0\0").filter(row => row.startsWith("worktree ")).map(row => {
    const [path, ...fields] = row.split("\0");
    return { root: path.slice(9), fields };
  });
}

async function managedOutcome(record, findChild, save) {
  const { preview } = record;
  const current = await registered(preview.root);
  if (record.stage === "launch-attempted" && findChild) {
    const matches = [];
    const prefix = relative(preview.root, preview.folder);
    for (const tree of current) {
      if (record.existing.includes(tree.root) || tree.fields.includes("bare")) continue;
      const folder = join(tree.root, prefix);
      const child = await findChild(record, folder);
      if (child && child !== record.session) matches.push({ child, target: tree.root, folder });
    }
    if (matches.length === 1) {
      record = { ...record, ...matches[0], stage: "completed" };
      await save(record);
    }
  }
  const checkoutMatches = current.some(tree => tree.root === record.target && tree.fields.includes("HEAD " + preview.commit));
  const text = record.child
    ? `Codex fork verified. ${checkoutMatches ? "Checkout matches the source commit." : "Checkout or HEAD changed."} · ${record.target}`
    : "Codex fork not confirmed. Check the new tab before starting another fork.";
  return { ...record, checkoutMatches, text };
}

export async function reconcileWorktree(record, { findChild, save } = {}) {
  if (record.preview.managed) return managedOutcome(record, findChild, save);
  if (record.stage === "launch-attempted" && findChild) {
    const child = await findChild(record);
    if (child && child !== record.session) {
      record = { ...record, stage: "completed", child };
      await save(record);
    }
  }
  const { preview, branch, stage } = record;
  const list = await git(preview.root, "worktree", "list", "--porcelain", "-z").catch(() => "");
  const checkout = list.split("\0\0").map(entry => entry.split("\0")).find(fields =>
    fields[0].startsWith("worktree ") && relative(fields[0].slice(9), preview.target) === "");
  const checkoutMatches = Boolean(checkout && checkout.includes("HEAD " + preview.commit) &&
    checkout.includes("branch refs/heads/" + branch));
  let gitState = "The approved checkout could not be confirmed.";
  if (checkout) {
    gitState = checkoutMatches
      ? "The approved checkout is registered."
      : "The destination branch or HEAD differs from the approved checkout.";
  }
  if (stage === "reservation-failed") gitState = record.error;
  let launchState = "No tab request was issued.";
  if (stage === "launch-attempted") launchState = "Herdr may have opened a tab. Check for the fork before taking further action.";
  if (stage === "completed") launchState = `Codex fork verified (${record.child}).`;
  return { ...record, checkoutMatches, gitState, launchState, text: `Request ${preview.id}. ${gitState} ${launchState} · ${branch} · ${preview.target}` };
}

export async function submitWorktreeOperation(approved, branch, { read, write, readSource, reconcile }) {
  const previous = read();
  const replay = previous && read(approved.id);
  if (replay) return { pending: await reconcile(replay) };
  if (previous?.preview.source === approved.source && !canStartWorktree(previous)) {
    return { pending: await reconcile(previous) };
  }
  if (approved.managed) {
    const { preview, session, argv } = await readSource(approved.id);
    if (preview.source !== approved.source) throw new Error("The source session changed. Open a new preview.");
    if (JSON.stringify(preview) !== JSON.stringify(approved)) return { changed: preview };
    const existing = (await registered(preview.root)).map(tree => tree.root);
    try {
      write({ preview, session, existing, stage: "launch-attempted", launchedAt: Date.now(), previous: previous?.preview.id }, true);
    } catch (err) {
      if (err.code !== "EEXIST") throw err;
      return { pending: await reconcile(read()) };
    }
    return { managed: true, folder: preview.folder, session, argv };
  }
  let record;
  let request;
  let result;
  try {
    result = await createWorktree(approved, branch, async () => {
      request = await readSource();
      if (request.preview.source !== approved.source) throw new Error("The source session changed. Open a new preview.");
      return request.preview;
    }, () => {
      record = { preview: approved, branch, session: request.session, stage: "creating", previous: previous?.preview.id };
      write(record, true);
    });
  } catch (err) {
    // Only a failed mkdir proves that this request never started checkout.
    // Keep the operation ID for replays and let a new preview use a fresh ID.
    if (err instanceof ReservationError) {
      const failed = { ...record, stage: "reservation-failed", error: err.message };
      write(failed);
      return { pending: await reconcile(failed) };
    }
    if (err.code !== "EEXIST") throw err;
    const competing = read();
    if (!competing) throw err;
    return { pending: await reconcile(competing) };
  }
  if (result.changed) return result;
  record.stage = "checkout-created";
  write(record);
  const current = await readSource();
  if (current.preview.source !== approved.source || current.preview.key !== approved.key ||
      current.preview.bin !== approved.bin) throw new Error("The source session changed during checkout.");
  // A lost response can leave this stage even if Herdr never saw the request.
  // Only the first response may send it. Reopen always observes, never resends.
  record.stage = "launch-attempted";
  record.launchedAt = Date.now();
  write(record);
  return { ...result, session: request.session, argv: request.argv };
}
