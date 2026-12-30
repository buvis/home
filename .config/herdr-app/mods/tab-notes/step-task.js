// The panel, wicket and the runner give every plan session the same close instructions.
export const REVIEW = "Before the final report, run /close for this session. Read ~/.agents/skills/close/SKILL.md and run its checker with --request-close in the session directory. Put SAFE TO CLOSE or KEEP OPEN on a separate line in this turn's final report and name any blockers. Herdr's automatic check is read-only and needs a fresh review.";

export function stepTask(plan, which, words) {
  return `Work on ${which} of the worktree plan ${plan.file.slice(plan.root.length + 1)}. ${REVIEW}\n\n${words}`;
}
