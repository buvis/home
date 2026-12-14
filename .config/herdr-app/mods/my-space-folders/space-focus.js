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
