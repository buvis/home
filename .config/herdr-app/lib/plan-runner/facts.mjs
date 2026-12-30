// The words of the runner: the task of a session, and the facts for the judge.
import { P, stepsOf } from "./plan.mjs";

const cut = (text, max) => (text.length > max ? `${text.slice(0, max)}\n[cut: ${text.length - max} more characters]` : text);
const block = (name, text) => `<${name}>\n${text.trim() || "none"}\n</${name}>`;
const said = (rec) => rec.answers.map((a) => `- ${a}`).join("\n");
const joined = (parts) => parts.filter(Boolean).join("\n\n");

// The plan on one page: its words outside the steps, then one line for each step.
export function overview(text) {
  const notes = P.outline(text).filter((r) => !r.step && !r.blank).map((r) => r.text).join("\n");
  const list = stepsOf(text).map((s, i) => `${i}. [${s.done ? "x" : " "}] ${s.here ? "(current) " : ""}step ${s.label}: ${cut(s.title, 300)}${s.wait ? ` (waits for ${s.wait.who})` : ""}`);
  return `${cut(notes, 4000)}\n\n${cut(list.join("\n"), 16000)}`;
}

const REVIEW = "Before the final report, run the close skill (/close) for this session. Keep the runner's ownership of ticks and hand-offs. Include the verdict and any blockers. A later automatic Herdr check is read-only and needs a fresh review.";
const RULES = `Rules of the plan runner that started you:
- Do this step only. Do not start other steps, other sessions or an autopilot loop: the runner does that.
- Finish the step: the work, its tests, and the commits that the rules of this project ask for. A folder without git needs no commit. Do not ask for a confirmation of what the step says.
- Ask only what the person must decide (irreversible, or a change of direction). Ask one clear question with its options and stop.
- Do not tick this step or another step: the runner checks the evidence and ticks. You can write notes into the details of this step.
- You can add follow-up steps to the plan. The runner holds them until the person accepts them.
- ${REVIEW}
- End with a short report: what you did, which checks ran and what they said, what is open.`;

// The first message of a session. `how`: what the runner starts (engine.mjs, start).
export function task(plan, step, rec, how) {
  // `rec.limited`: a usage limit stopped a session of this step (watch.mjs), so work is there already.
  const extra = joined([how.note, rec.note && `An earlier session did not finish this step: ${rec.note}`, rec.limited, rec.answers.length && `The person said about this step:\n${said(rec)}`]);
  // The command comes first: a slash command counts at the start of a message only.
  if (how.kind === "prd") {
    const start = how.agent === "codex" ? `Use drive-autopilot for one gate of ${how.prd}. Read ~/.claude/AGENTS.md and the skill first. Keep every review lens and evidence check.`
      : `/autopilot:run-autopilot ${how.prd}`;
    return joined([start, "A plan runner started this session for this PRD only. At a hand-off, write the state and end the turn: the runner starts the next session. When this PRD is done, stop. Do not start another PRD. At a mandatory hand-off stop immediately. " + REVIEW, extra]);
  }
  const words = joined([step.title, step.details.trim()]);
  if (step.decl.parallel) return joined([
    `Do only parallel step ${step.label} in ${how.cwd} on ${how.branch}. The runner owns the plan at ${plan.file}.`,
    words, extra,
    `Change only these paths: ${step.decl.parallel.paths.join(", ")}. Use only this worktree. Leave the plan and all other checkouts alone.
Run the tests and review. Sign and commit locally. Do not push, merge, open a PR, remove worktrees or start another session.
If you need another path, a shared resource, or a decision, stop and say why. Never act beyond the scope.
Report your commit, checks and follow-ups. The runner verifies the combined work and ticks the plan.`,
    REVIEW,
  ]);
  if (!how.repo) return joined([`Work on step ${step.label} of the worktree plan ${plan.file}:`, words, extra, RULES]);
  return joined([`Work in ${how.repo}, in this new worktree (branch ${how.branch}). The work is for step ${step.label} of the plan of another checkout, ${plan.root}. Do the part of the step that belongs in ${how.repo}:`,
    words, step.wait && `The step waits for: ${step.wait.who}. Your work must make that wait end.`, extra, RULES,
    `Do not change the other checkout or its plan. Commit and push your branch, and open a pull request if ${how.repo} works with pull requests. Do not merge.`]);
}

const common = (text, step, rec) => [
  block("plan", overview(text)),
  block("step", `Step ${step.label}: ${step.title}\n\n${cut(step.details, 9000)}`),
  block("the_person_said", said(rec) || "nothing about this step"),
];

function waitFacts({ wait }, seen) {
  if (!wait) return "The step does not wait.";
  const result = wait.ask ? "Only the person can make this check. A question to the person about this wait gives these instructions and asks if it succeeded."
    : wait.hand ? "The check is `false`: no command can see the end of this wait." : seen ? `Result of the check now: ${seen.text}` : "The check cannot run.";
  return `The step waits for: ${wait.who}\nCheck: ${wait.check ?? "none"}\n${result}`;
}

export const decideFacts = ({ root, text, step, rec, seen, repos, prds, autopilot, evidence }) => joined([
  ...common(text, step, rec),
  block("wait", waitFacts(step, seen)),
  block("earlier_tries", [rec.tries && `${rec.tries} failed. The last reason: ${rec.note ?? "not known"}`,
    rec.helper && `A session in ${rec.helper.repo} finished its part for this step on branch ${rec.helper.branch} (${rec.helper.cwd}). The runner did not merge it. ${rec.helper.why}`].filter(Boolean).join("\n")),
  block("this_checkout", `${root}\n${cut(evidence, 3000)}`),
  block("open_prds_of_this_checkout", cut(prds, 4000)),
  block("autopilot_state", autopilot ? `PRD ${autopilot.prd ?? "none"}, next phase ${autopilot.phase}${autopilot.pause ? `, paused: ${autopilot.pause}` : ""}` : ""),
  block("registered_repositories", repos.join(", ")),
]);

export const reviewFacts = ({ text, step, rec, active, seen, screen, evidence, spare }) => joined([
  ...common(text, step, rec),
  block("session", `${active.agent} ${active.model} ${active.effort}, ${active.repo ? `in ${active.repo} (${active.cwd}), for its part of the step only` : `in ${active.cwd}`}${active.prd ? `, runs autopilot for ${active.prd}` : ""}.
State: ${!seen.alive ? "its terminal has ended, so a reply is not possible" : seen.state === "blocked" ? `it asks a question:\n${seen.msg}` : `its turn has ended (${seen.state ?? "it reports no state"})`}
Replies that the runner can still send: ${spare}
It ticked the step itself: ${step.done ? "yes" : "no"}`),
  block("evidence_from_git", evidence),
  block("end_of_its_screen", screen),
]);

export const freeFacts = (text, blocked) => joined([
  block("plan", overview(text)),
  block("blocked_step", `step ${blocked.step.label}: ${blocked.step.title}\nWhy: ${blocked.why}`),
  block("details_of_the_open_steps", cut(stepsOf(text).flatMap((s, i) => (s.done ? [] : [`${i}. step ${s.label}\n${cut(s.details, 1200)}`])).join("\n\n"), 20000)),
]);
