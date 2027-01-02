// Only the coordinator writes the plan. Test the combined commit in a separate checkout.
// The only write to the original checkout is a fast-forward to that exact commit.
import { randomUUID } from "node:crypto";
import { existsSync, lstatSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, parse, relative } from "node:path";
import { P, hash } from "./plan.mjs";
import { readPeers, treeSessions } from "./peers.mjs";

const reject = (why) => { throw new Error(why); };
const branch = async (git, cwd) => (await git(cwd, "branch", "--show-current")).trim();
const head = async (git, cwd) => (await git(cwd, "rev-parse", "HEAD")).trim();
const common = async (git, cwd) => realpathSync((await git(cwd, "rev-parse", "--path-format=absolute", "--git-common-dir")).trim());

async function clean(git, cwd, ignored = false) {
  const changes = await git(cwd, "status", "--porcelain", "--untracked-files=all", "--ignore-submodules=none", ...(ignored ? ["--ignored"] : []));
  if (changes) reject(`Changes in ${cwd}: ${changes.trim().slice(0, 160)}`);
  const dir = (await git(cwd, "rev-parse", "--absolute-git-dir")).trim();
  for (const file of ["MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "rebase-merge", "rebase-apply", "sequencer", "index.lock"]) {
    if (existsSync(join(dir, file))) reject(`Git is busy in ${cwd}: ${file}`);
  }
}

const slug = text => text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

// Keep short titles intact. For a sentence, prefer the named code or link
// over its opening words, then the first file the worker will change.
function nameWorker({ title, label, decl }) {
  const { name, paths } = decl.parallel, group = slug(name), words = slug(title);
  const term = title.match(/`([^`]+)`|\[([^\[\]]+)\]/);
  const topic = words && words.length <= 30 ? words :
    slug(term?.[1] ?? term?.[2] ?? "") || slug(parse(paths[0]).name) || `step-${label}`;
  const full = topic === group || topic.startsWith(group + "-") ? topic : group + "-" + topic;
  return full.slice(0, 48).replace(/-$/, "");
}

// Only the internal space needs a run ID. Keep old checkouts and branches
// untouched. Git's worktree add -b still rejects a race after this snapshot.
function allocatePlaces(dir, refs) {
  const token = randomUUID().slice(0, 12).replace("-", "");
  const taken = new Set(refs.toLowerCase().split("\n").map(ref => ref.split("/")[0]));
  return (name, id) => {
    let leaf = name;
    for (let n = 2; taken.has(leaf) || existsSync(join(dir, "feature-" + leaf)); n++) leaf = name + "-" + n;
    taken.add(leaf);
    return { cwd: join(dir, "feature-" + leaf), branch: id === "join" ? "" : "feature/" + leaf, space: `sp-plan-${token}-${id}` };
  };
}

export function trees(plan, config, git) {
  const { root, file } = plan, path = relative(root, file);
  async function original(batch) {
    if (await branch(git, root) !== plan.branch || await head(git, root) !== batch.base || await common(git, root) !== batch.common) {
      reject(`The plan branch moved. Expected ${plan.branch} at ${batch.base.slice(0, 10)}.`);
    }
    await clean(git, root);
    if (hash(readFileSync(file, "utf8")) !== batch.digest) reject("The plan changed during the group.");
  }

  // Never adopt a pre-existing directory, even if its name and branch happen to match.
  async function owned(batch, tree) {
    const { cwd } = tree;
    if (!tree.gitDir || lstatSync(cwd).isSymbolicLink() || await common(git, cwd) !== batch.common ||
        (await git(cwd, "rev-parse", "--absolute-git-dir")).trim() !== tree.gitDir ||
        (await git(cwd, "rev-parse", "--show-toplevel")).trim() !== realpathSync(cwd) ||
        await branch(git, cwd) !== tree.branch) reject(`Worktree ownership changed: ${cwd}`);
    const tip = await head(git, cwd);
    await git(cwd, "merge-base", "--is-ancestor", batch.base, tip);
    return tip;
  }

  async function create(batch, tree, from) {
    if (existsSync(tree.cwd)) reject(`Will not reuse ${tree.cwd}`);
    await git(root, "worktree", "add", "-q", ...(tree.branch ? ["--no-track", "-b", tree.branch] : ["--detach"]), tree.cwd, from);
    tree.gitDir = (await git(tree.cwd, "rev-parse", "--absolute-git-dir")).trim();
    if (await owned(batch, tree) !== from) reject(`Unexpected starting commit in ${tree.cwd}`);
  }

  async function result(batch, job) {
    const tip = await owned(batch, job);
    await clean(git, job.cwd);
    if (job.tip && tip !== job.tip) reject(`Step ${job.label} changed after its check.`);
    const range = `${batch.base}..${tip}`;
    if (await git(root, "rev-list", "--merges", "-1", range)) reject(`Step ${job.label} merged another branch.`);
    if (!await git(root, "diff", "--name-only", batch.base, tip)) reject(`Step ${job.label} has no committed changes in ${job.cwd}.`);
    const files = (await git(root, "log", "--format=", "--name-only", "--no-renames", "-z", range)).split("\0").filter(Boolean);
    for (const file of files) if (!job.paths.some((p) => P.covers(p, file))) reject(`Step ${job.label} changed ${file} outside its paths.`);
    return tip;
  }

  return {
    treeSessions,
    peers(text, source) { return readPeers(plan, config, git, this.treeSessions, text, source); },
    async group(steps, text) {
      if (!plan.git || !plan.branch || plan.on) reject("Parallel steps need a local Git branch.");
      const base = await head(git, root), repo = await common(git, root), name = basename(dirname(repo));
      if (config.refuse_repos.includes(name)) reject(`No sessions allowed in ${name}.`);
      const dir = join(config.worktrees.replace(/^~(?=\/)/, homedir()), name);
      if (!dir.startsWith("/") || dir === root || dir.startsWith(root + "/")) reject("Use an absolute worktree folder outside the checkout.");
      if (lstatSync(file).isSymbolicLink() || await git(root, "show", `${base}:${path}`) !== text) reject("Commit the plan before starting a parallel group.");
      const place = allocatePlaces(dir, await git(root, "for-each-ref", "--format=%(refname:strip=3)", "refs/heads/feature/"));
      const group = steps[0].decl.parallel.name;
      const jobs = steps.map(step => ({ title: step.title, label: step.label, paths: step.decl.parallel.paths, check: step.decl.check,
        ...place(nameWorker(step), step.id.slice(0, 8)), active: null, status: "waiting", line: "Queued" }));
      const batch = { name: group, common: repo, base, digest: hash(text), jobs, integration: place(slug(group) + "-integration", "join") };
      await original(batch);
      return batch;
    },
    async prepare(batch, job) {
      await original(batch);
      if (job.gitDir) await owned(batch, job);
      else await create(batch, job, batch.base);
    },
    result,
    workerHead: owned,
    // Preserve the combined worktree on a failed check. Resume checks the same inputs again.
    async combine(batch, next, save) {
      const tree = batch.integration, { cwd } = tree;
      await original(batch);
      for (const job of batch.jobs) await result(batch, job);
      if (!tree.gitDir) {
        await create(batch, tree, batch.jobs[0].tip);
        Object.assign(tree, { tip: batch.jobs[0].tip, count: 1 });
        save();
      }
      if (await owned(batch, tree) !== tree.tip) reject(`Unexpected commit in ${cwd}`);
      await clean(git, cwd);
      for (const job of batch.jobs.slice(tree.count)) {
        await git(cwd, "merge", "--no-ff", "--no-edit", "--message", `chore(plan): integrate step ${job.label}`, job.tip);
        Object.assign(tree, { tip: await head(git, cwd), count: tree.count + 1 });
        save();
      }
      if (!tree.ticked) {
        if (hash(readFileSync(join(cwd, path), "utf8")) !== batch.digest) reject("A worker changed the plan.");
        writeFileSync(join(cwd, path), next);
        await git(cwd, "commit", "-q", "--message", "docs(plan): update worktree plan", "--", path);
        Object.assign(tree, { tip: await head(git, cwd), ticked: true });
        save();
      }
      for (const job of batch.jobs) {
        const check = await this.probe(job.check, { long: true, cwd });
        if (!check.over) reject(`Combined check failed for step ${job.label}: ${job.check}. ${check.text}`);
      }
      await clean(git, cwd);
      if (await owned(batch, tree) !== tree.tip || readFileSync(join(cwd, path), "utf8") !== next) reject("The combined work changed during checks.");
    },
    async land(batch) {
      const { tip } = batch.integration;
      if (await head(git, root) !== tip) {
        for (const job of batch.jobs) await result(batch, job);
        await original(batch);
        await git(root, "merge", "--ff-only", "--no-overwrite-ignore", tip);
      }
      if (await branch(git, root) !== plan.branch || await head(git, root) !== tip || await common(git, root) !== batch.common) {
        reject("The plan branch did not reach the checked commit.");
      }
      return git(root, "show", `${tip}:${path}`);
    },
    async retire(batch, tree) {
      if (!tree.gitDir || tree.removed) return;
      if (await owned(batch, tree) !== tree.tip) reject(`The tip changed in ${tree.cwd}`);
      await git(root, "merge-base", "--is-ancestor", tree.tip, "HEAD");
      await clean(git, tree.cwd, true);
      await git(root, "worktree", "remove", tree.cwd);
      tree.removed = true;
      if (tree.branch) await git(root, "branch", "-d", tree.branch);
    },
  };
}
