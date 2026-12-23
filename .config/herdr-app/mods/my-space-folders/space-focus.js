// Worktrees whose main checkout no space is in: each repo's are put together,
// at the first one's place, as the branches of a repo heading (`under`; `lead`
// on the first). A submodule's git folder sits in another .git: not a worktree.
export function gatherOrphans(rows) {
  const orphan = (row) => !row.tree && !row.automation && row.g?.linked && !row.g.repo.includes("/.git/modules/");
  const done = new Set();

  return rows.flatMap((row) => {
    if (!orphan(row)) return [row];
    if (done.has(row.g.repo)) return [];
    done.add(row.g.repo);
    const all = rows.filter((other) => orphan(other) && other.g.repo === row.g.repo);

    return all.map((other, n) => ({ ...other, under: row.g.name, lead: n === 0, tree: n === all.length - 1 ? "└─" : "├─" }));
  });
}

// A folders file's `repos` keeps each repo's last folder by the repo's git
// folder ("" for none), so worktrees without a checkout space stay there.
export const repoPath = (repo) => (repo.startsWith("[") ? JSON.parse(repo)[1] : repo);

// The folder kept for a repo: its id, null for none, undefined when nothing
// (or a folder since removed) is kept.
export function remembered({ repos, list }, repo) {
  const id = repos?.[repoPath(repo)];

  if (id === "") return null;

  return list.some((f) => f.id === id) ? id : undefined;
}

// `repos` with the folders that checkout spaces are in now (the first space of a
// repo counts), or null when nothing changes. `rows`: with their `folder`.
export function remember(repos = {}, rows) {
  const now = {};

  for (const row of rows) {
    if (row.tree || row.automation || !row.g || row.g.linked || !row.folder) continue;
    now[repoPath(row.g.repo)] ??= row.folder;
  }

  return Object.entries(now).some(([path, id]) => repos[path] !== id) ? { ...repos, ...now } : null;
}

export function focusRows(rows, id) {
  if (!id) return rows;
  const space = rows.find((row) => row.w.id === id);
  if (!space) return rows;
  if (space.automation || !space.g?.repo) return [space];

  const project = rows.filter((row) => !row.automation && row.g?.repo === space.g.repo);
  const checkout = space.g.linked ? project.find((row) => !row.g.linked) : space;
  const worktrees = project.filter((row) => row.g.linked);
  return checkout ? [checkout, ...worktrees] : worktrees;
}
