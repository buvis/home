// Lane planning and opening for runway cards. Pure: Herdr I/O is injected.
const PRDS = "docs/dev/project-management/prds";
const STATE = "docs/dev/project-management/autopilot/state.json";

const itemName = (card) => card.id.slice(card.id.indexOf(":") + 1);

export function laneBranch(card) {
  return card.kind === "prd"
    ? `feature/${card.file.split("/").pop().replace(/\.md$/, "").replace(/-v\d+$/, "")}`
    : `feature/specflow-${card.number}`;
}

export function planLane(card, repo, home, branch = laneBranch(card), directory = `${home}/git/src/worktrees`) {
  let name;
  if (card.kind === "prd") {
    name = card.file.slice(card.file.lastIndexOf("/") + 1);
    if (card.checkout !== repo.main || card.file !== `${repo.main}/${PRDS}/backlog/${name}`) {
      return { error: "Only a backlog PRD in the main checkout can move" };
    }
  }
  const plan = planMove(repo, branch, directory);
  if (plan.error) return plan;
  const { path } = plan;
  if (name) {
    plan.from = card.file;
    plan.to = `${path}/${PRDS}/wip/${name}`;
    plan.stale = `${path}/${PRDS}/backlog/${name}`;
  } else if (branch !== laneBranch(card)) {
    plan.spec = itemName(card);
  }
  return plan;
}

// ponytail: one module-wide flag, one lane at a time across all copies.
let busy = false;

export async function openLane(plan, io) {
  if (busy) throw new Error("A lane is already opening");
  busy = true;
  try {
    const { branch, path, from, to, stale, spec } = plan;
    if (from && !(await io.exists(from))) {
      throw new Error("The PRD is no longer in the backlog; nothing changed");
    }
    const r = await io.git(["worktree", "add", "-b", branch, path, "HEAD"], plan.main);
    if (r.code !== 0) {
      const line = r.stderr.split("\n").map((l) => l.trim()).filter(Boolean).pop() ?? "";
      throw new Error(`Could not create the worktree: ${line}; nothing changed`);
    }
    if (await io.exists(`${path}/${STATE}`)) {
      throw new Error(`The new worktree has a tracked state.json. The PRD did not move. Worktree: ${path}`);
    }
    if (spec) {
      const r = await io.git(["config", "--local", `branch.${branch}.herdr-spec`, spec], plan.main);
      if (r.code !== 0) throw new Error(`Created ${path}, but couldn't link it to spec ${spec}: ${r.stderr.trim()}`);
    }
    if (from) {
      await io.mkdir(`${path}/${PRDS}/wip`);
      await io.move(from, to);
      if ((await io.exists(from)) || !(await io.exists(to))) {
        throw new Error(`The PRD move did not complete. Check ${from} and ${to}`);
      }
      const scope = await io.git(["rev-parse", "--git-path", "autopilot-scope"], path);
      const gitPath = scope.stdout.trim();
      if (scope.code !== 0 || !gitPath) {
        throw new Error(`Could not find the autopilot scope path. Worktree: ${path}`);
      }
      const scopePath = gitPath.startsWith("/") ? gitPath : `${path}/${gitPath}`;
      try {
        await io.write(scopePath, `${to.split("/").pop()}\n`);
      } catch (e) {
        throw new Error(`Could not write the autopilot scope (${e?.message ?? e}). Worktree: ${path}`);
      }
      if (await io.exists(stale)) await io.remove(stale);
    }
    return { path, branch };
  } finally {
    busy = false;
  }
}

// Moving work already done in the main checkout to a new worktree. Only the two cases that rewrite
// nothing shared: changes not committed, and commits not pushed. Pushed commits stay where they are.
export function planMove(repo, branch, directory) {
  const slug = branch.replace(/[^\p{L}\p{M}\p{N}._-]+/gu, "-").replace(/^-+|-+$/g, "");
  if (!slug || slug === "." || slug === "..") return { error: "Enter a valid branch name" };
  const path = `${directory}/${repo.name}/${slug}`;
  if (repo.branches.includes(branch)) return { error: `Branch ${branch} exists; use its chip` };
  if (repo.worktrees.some((w) => w.path === path)) return { error: `Worktree ${path} exists` };
  return { branch, path, main: repo.main };
}

const outLines = (r) => r.stdout.split("\n").filter((l) => l.trim());

// What a move would take from the main checkout: its unpushed commits and its uncommitted changes.
export async function inspectMove(main, io) {
  const head = await io.git(["symbolic-ref", "--quiet", "--short", "HEAD"], main);
  if (head.code !== 0) throw new Error("The main checkout is not on a branch; nothing changed");
  const up = await io.git(["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{upstream}"], main);
  // Without an upstream nothing tells pushed from unpushed: only uncommitted changes can move.
  const upstream = up.code === 0 ? up.stdout.trim() : null;
  const commits = upstream ? outLines(await io.git(["log", "--oneline", `${upstream}..HEAD`], main)) : [];
  const changes = outLines(await io.git(["status", "--porcelain", "--untracked-files=all"], main));
  const sha = (await io.git(["rev-parse", "HEAD"], main)).stdout.trim();
  return { branch: head.stdout.trim(), upstream, commits, changes, sha };
}

export async function moveLane(plan, seen, io) {
  if (!seen.commits.length && !seen.changes.length) throw new Error("Nothing to move: no uncommitted changes or unpushed commits");
  const now = await inspectMove(plan.main, io);
  if (now.sha !== seen.sha || now.changes.join("\n") !== seen.changes.join("\n")) {
    throw new Error("The main checkout changed since you looked; nothing moved. Try again.");
  }
  const why = (step, r) => r.stderr.split("\n").map((l) => l.trim()).filter(Boolean).pop() ?? `${step} failed`;
  // The new branch starts at HEAD, so it already holds the unpushed commits.
  const add = await io.git(["worktree", "add", "-b", plan.branch, plan.path, seen.sha], plan.main);
  if (add.code !== 0) throw new Error(`Could not create the worktree: ${why("worktree add", add)}; nothing moved`);
  if (seen.changes.length) {
    const stash = await io.git(["stash", "push", "--include-untracked", "-m", `runway: move to ${plan.branch}`], plan.main);
    if (stash.code !== 0) throw new Error(`Created ${plan.path}, but could not stash the changes: ${why("stash", stash)}. The main checkout is unchanged.`);
    // Worktrees share the stash; both sit on the same commit, so the changes apply cleanly.
    const pop = await io.git(["stash", "pop"], plan.path);
    if (pop.code !== 0) throw new Error(`The changes are in the stash (git stash list), not in ${plan.path}: ${why("stash pop", pop)}`);
  }
  if (seen.commits.length) {
    // --keep refuses rather than lose anything; the tree is clean now, so it only moves the branch back.
    const reset = await io.git(["reset", "--keep", seen.upstream], plan.main);
    if (reset.code !== 0) throw new Error(`Moved the work to ${plan.path}, but ${seen.branch} still holds the commits: ${why("reset", reset)}`);
  }
  return { path: plan.path, branch: plan.branch };
}

export function actionFor(card, fm, env) {
  if (card.kind === "prd") {
    if (card.group !== "parked") return null;
    if (fm && Object.prototype.hasOwnProperty.call(fm, "ledger_key")) {
      return { label: "Un-park", kind: "move", disabled: true, tip: "Triage stub: promote it by writing a PRD" };
    }
    return { label: "Un-park", kind: "move" };
  }
  if (card.kind === "spec") {
    if (card.group !== "parked") return null;
    return { label: "Resume", kind: "agent", task: `/specflow:spec-workflow Resume ${itemName(card)}` };
  }
  if (card.kind === "idea") {
    if (card.stage === "discovered") return { label: "Create PRD", kind: "agent", task: `/create-prd ${card.number}` };
    return env.specflow
      ? { label: "Spec", kind: "agent", task: `/specflow:spec-workflow Create a spec for ${itemName(card)}` }
      : { label: "Elicit", kind: "agent", task: `/elicit-requirements ${card.number}` };
  }
  return null;
}
