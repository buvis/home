// Why the forge refuses to merge an open PR now, or null when it would merge.
// UNSTABLE (only optional checks fail) still merges, and UNKNOWN means GitHub
// has not computed the state yet: neither blocks. No imports: tested in node.
export function mergeBlock(pr, checks) {
  if (pr.mergeable === "CONFLICTING" || pr.mergeStateStatus === "DIRTY") return `Conflicts with ${pr.baseRefName}`;
  if (pr.mergeStateStatus === "BEHIND") return `Behind ${pr.baseRefName}: update the branch first`;
  if (pr.mergeStateStatus !== "BLOCKED") return null;
  const count = (...buckets) => (checks ?? []).filter((c) => buckets.includes(c.bucket)).length;
  const n = (k, text) => (k ? [`${k} check${k > 1 ? "s" : ""} ${text}`] : []);
  // ponytail: counts every check, not only the required ones (gh pr checks does not say which are).
  const why = [...n(count("fail", "cancel"), "failing"), ...n(count("pending"), "still running")];
  if (pr.reviewDecision === "CHANGES_REQUESTED") why.push("changes requested");
  else if (pr.reviewDecision === "REVIEW_REQUIRED") why.push("not approved yet");
  return why.length ? `Merge blocked: ${why.join(", ")}` : "Merge blocked by branch rules";
}
