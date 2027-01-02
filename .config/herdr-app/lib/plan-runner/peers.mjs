// A branch owns only its own plan. A checkout normally inherits copies of other
// plans and the entire PRD backlog. Neither is evidence that it took that work.
import { readFileSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { resolve } from "node:path";
import { P, exec, stepsOf } from "./plan.mjs";
import { live, openStore } from "./store.mjs";

const number = id => id?.match(/^\d{5}(?=[-.]|$)/)?.[0];
// Older branch plans name an implementation in the title without a run line.
// This is evidence of assignment only. It never authorizes a PRD launch.
const assignment = title => title.match(/^(?:run|implement|finish|resume|build|start|complete) PRD (\d{5})\b/i)?.[1];
const brief = text => String(text).replace(/[\x00-\x1f<>]/g, " ").slice(0, 160);
const pathOverlap = (a, b) => P.covers(a, b) || P.covers(b, a);

function listTrees(data) {
  return data.split("\0\0").filter(Boolean).flatMap((record, index) => {
    const [path, ...fields] = record.split("\0");
    if (fields.includes("bare") || fields.some(f => /^prunable( |$)/.test(f))) return [];
    if (!path.startsWith("worktree ")) throw Error("Cannot identify a Git worktree");
    const branch = fields.find(f => f.startsWith("branch refs/heads/"))?.slice(18) ?? null;
    const head = fields.find(f => f.startsWith("HEAD "))?.slice(5);
    return [{ root: path.slice(9), branch, head, primary: index === 0 }];
  });
}

// A live folder can explicitly delegate work to a branch. Follow only branch
// plan links below the configured worktree folder, never arbitrary plan text.
function linkedTrees(text, folder) {
  const base = resolve(folder.replace(/^~(?=\/)/, homedir()));
  const roots = new Set();
  for (const line of text.split("\n")) {
    const path = line.trim().replace(/^Plan:\s*/, "").replace(/^~(?=\/)/, homedir());
    const at = path.lastIndexOf("/" + P.PM + "/plans/next-");
    if (at < 0 || !path.endsWith(".md") || !path.startsWith(base + "/")) continue;
    const root = resolve(path.slice(0, at));
    if (root.startsWith(base + "/")) roots.add(root);
  }
  return [...roots];
}

function branchPlan(root, branch) {
  const file = P.planPath(root, branch);
  try {
    if (realpathSync(file) !== file || !statSync(file).isFile()) throw Error("Unexpected plan path");
    const steps = stepsOf(readFileSync(file, "utf8"));
    const current = steps.find(s => s.here) ?? steps.find(s => !s.done);
    return steps.map(s => ({
      title: s.title, label: s.label, current: s === current, done: s.done, waiting: s.wait?.who, prd: s.decl.prd ?? assignment(s.title),
      paths: s.decl.parallel?.paths ?? [], check: s.decl.check,
    }));
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
}

// hc ls has no labels. Ask only about active terminals under these roots.
// Keep only the step label, never a screen, command line or message.
export async function treeSessions(roots, run = exec) {
  const result = await run("hc", ["ls", "--json"], { timeout: 5000 });
  if (result.code !== 0) return null;
  const busy = JSON.parse(result.stdout).terminals.filter(t =>
    t.state === "live" && ["working", "blocked"].includes(t.status) &&
    roots.some(root => t.cwd === root || t.cwd?.startsWith(root + "/")));
  return Promise.all(busy.map(async t => {
    const info = await run("hc", ["get", t.address, "--json"], { timeout: 5000 });
    const label = info.code === 0 && JSON.parse(info.stdout).labels?.["buvis.step"];
    return { cwd: t.cwd, step: label || t.status };
  }));
}

async function inspect(tree, git, sessions) {
  const { root, branch } = tree;
  try {
    if (realpathSync(root) !== root) throw Error("Unexpected worktree path");
    const plan = branchPlan(root, branch);
    const steps = plan?.filter(s => !s.done) ?? null;
    const saved = openStore(root).read();
    const state = saved?.root === root && saved.branch === branch ? saved : null;
    const active = state?.active && (live(state) || state.status === "stopped") ? state.active : null;
    const jobs = state?.batch?.jobs.filter(j => j.gitDir || j.active || j.tip) ?? [];
    const agents = sessions?.filter(t => t.cwd === root || t.cwd.startsWith(root + "/")).map(t => t.step);
    const [status, log, added] = await Promise.all([
      git(root, "-c", "core.fsmonitor=false", "status", "--porcelain", "-z", "--no-renames", "-uall", "--ignore-submodules=all"),
      tree.head && tree.head !== tree.base ? git(root, "log", "-1", "--format=%h %s", tree.base ? tree.base + ".." + tree.head : tree.head) : "",
      tree.base && tree.head !== tree.base ? git(root, "diff", "--name-only", "--no-renames", "-z", "--diff-filter=A",
        tree.base, tree.head, "--", P.PM + "/prds/wip", P.PM + "/prds/done") : "",
    ]);
    const changed = status.split("\0").filter(Boolean).map(line => line.slice(3));
    const work = [...(active ? [active] : []), ...jobs].map(j => ({ title: j.title, prd: j.prd ?? assignment(j.title), paths: j.paths ?? [] }));
    // A PRD can leave the plan before its branch lands. Look for its move to
    // wip/ or done/ even when there is no plan. Ignore inherited PRD files.
    const prds = new Set(log && tree.base ? plan?.filter(s => s.done).map(s => number(s.prd)).filter(Boolean) : []);
    for (const file of [...(log ? added.split("\0") : []), ...status.split("\0").filter(s => /^(A | A|\?\?)/.test(s)).map(s => s.slice(3))]) {
      const match = file.startsWith(P.PM + "/prds/") && file.match(/\/(?:wip|done)\/(\d{5})[-.]/);
      if (match) prds.add(match[1]);
    }
    return { ...tree, steps, work, changed, agents, prds: [...prds], tip: brief(log.trim()) };
  } catch (e) {
    return { ...tree, error: brief(e.message) };
  }
}

export async function readPeers(plan, config, git, sessions, text, source) {
  let peers;
  if (source || plan.git) {
    const trees = listTrees(await git(source ?? plan.root, "worktree", "list", "--porcelain", "-z"));
    const here = source ? null : realpathSync(plan.root);
    const own = trees.find(t => t.root === here);
    if (!source && !own) throw Error("Cannot identify the plan checkout in Git's worktree list");
    // Break ties the same way from either side. An assigned topic branch
    // precedes the primary checkout. A running session always takes priority.
    peers = trees.filter(t => t !== own).map(t => ({ ...t, base: own?.head,
      first: !own || (t.primary !== own.primary ? !t.primary : t.root < own.root) }));
  } else {
    peers = [];
    for (const root of linkedTrees(text, config.worktrees)) {
      try {
        if (realpathSync(root) !== root) throw Error("Unexpected worktree path");
        const tree = listTrees(await git(root, "worktree", "list", "--porcelain", "-z")).find(t => t.root === root);
        if (tree) peers.push({ ...tree, first: true });
      } catch (e) {
        peers.push({ root, error: brief(e.message) });
      }
    }
  }
  if (!peers.length) return [];
  const agents = await sessions(peers.filter(p => !p.error).map(p => p.root));
  return Promise.all(peers.map(tree => tree.error ? tree : inspect(tree, git, agents)));
}

export function conflict(peers, step, prd = step.decl.prd) {
  const id = number(prd ?? assignment(step.title));
  const paths = (step.decl.parallel?.paths ?? []).map(p => p.toLowerCase());
  const overlaps = files => paths.length && files.some(f => paths.some(p => pathOverlap(p, f.toLowerCase())));
  const matches = job => {
    if (id && number(job.prd)) return id === number(job.prd);
    if (job.waiting) return false;
    if (paths.length && job.paths.length) return overlaps(job.paths);
    return job.title === step.title && !(job.check && step.decl.check && job.check !== step.decl.check);
  };
  for (const peer of peers) {
    const where = brief(peer.branch ?? peer.root);
    if (peer.error) continue;
    if (peer.prds?.includes(id) || peer.work.some(matches) || overlaps(peer.changed) ||
        peer.steps?.some(job => (peer.first || peer.agents?.includes("step-" + job.label)) && matches(job))) {
      return `Work already assigned or in progress on ${where} (${brief(peer.root)}). Rechecking before starting.`;
    }
  }
  return null;
}

// Bound prompt size separately from matching. Never forward another checkout's
// wait commands, instructions, replies, terminal contents or file contents.
export function describePeers(peers) {
  if (!peers.length) return "";
  const lines = peers.map(p => {
    const name = `${brief(p.branch ?? "(detached)")} at ${brief(p.root)}`;
    if (p.error) return `${name}: unavailable (${p.error})`;
    const job = j => [j.current && "current", j.prd && "PRD " + number(j.prd), brief(j.title),
      j.waiting && "waiting for " + brief(j.waiting), ...j.paths.map(brief)].filter(Boolean).join(" ");
    const steps = p.steps?.toSorted((a, b) => Number(b.current) - Number(a.current)).map(job).join(" | ") || (p.steps ? "no open steps" : "no plan");
    const agents = p.agents ? p.agents.map(brief).join(", ") || "idle" : "unknown";
    const prds = p.prds?.length ? " PRDs " + p.prds.join(", ") : "";
    const changes = p.changed.slice(0, 30).map(brief).join(", ") || "clean";
    return `${name}: ${p.tip || ""}${prds} agents: ${agents}; runner: ${p.work.map(job).join(", ") || "none"}; changes: ${changes}; plan: ${steps}`;
  });
  const budget = Math.max(0, Math.floor(8000 / lines.length) - 4);
  return "<other_worktrees>\n" + lines.map(line => line.length <= budget ? line : line.slice(0, budget) + "...").join("\n").slice(0, 8000) + "\n</other_worktrees>";
}
