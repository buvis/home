# Plan runner

It works through the worktree plan of a checkout: one agent session for each
step, one step at a time. Asked by the person 2026-12-27. It is an interim
tool: OVCAQ takes this work over with its PRD 00071, and the `run:` and
`check:` lines of a step are written for both.

## Three parts

| Part | Where | What it does |
|---|---|---|
| Runner | `bin/plan-run.mjs`, `lib/plan-runner/` | reads the plan, starts sessions, checks evidence, ticks |
| Judge | `lib/plan-runner/judge.mjs` | one short model call for each decision that code cannot make |
| Panel | `mods/tab-notes/runner.js` | run, pause, resume, accept, stop, the last decisions |

The runner has a terminal of its own, tab `plan-runner`, so it works on when
the Herdr window closes. It runs in the sandbox of the agents (`run-agent`)
and refuses to work outside it: it has the rights of an agent and no more.
Each session starts through herdr-core, in a sandbox of its own, tab `step-N`. The relay makes the
runner its parent; `--outlive-parent` lets it live on after a stop. A runner outside
`~/.config/herdr-app` cannot name the tab: it shows the title of the session.

Its terminal (`terminal.mjs`) shows the decisions in a block for each step: the
time, the action, what happened, then why in a dim color. Below a line it says what
happens now, in red when the person must act. Only that last part is drawn again,
so the person can scroll. A long text is cut after a sentence.

## The lines of a step

All are optional, in lower case, one for each line, in the details of the step:

```text
3. [ ] Build the importer
   run: session
   agent: claude opus high
   check: npm test
```

- `run: session`: one agent session does the step. `run: prd 00231`: autopilot
  does the PRD. A step that starts with `/autopilot:run-autopilot <file>` is a
  PRD step too.
- `agent: <claude or codex> <model> <low, medium, high or xhigh>`: the agent.
- `check: <command>`: exit code 0 shows that the step is finished. It follows
  the rules of a wait check, but it can take 10 minutes and it can write
  (a test run does).

A wrong line is a fault: the run waits until the plan is right. So are two
open steps with the same text, because the runner knows a step by its text.

## How a step runs

1. **Pick.** The step with `>>>`, else the first open one. If it is stuck, the
   judge says which later steps do not depend on it, and those can go first.
2. **Unblock.** The runner runs the `Wait check:` of a step that waits. If the
   wait is over, the runner ends it. Else the judge looks for a way: wait, ask
   the person, or start a session that does the missing part, also in another
   registered repository, in a worktree of its own. The judge cannot end a wait
   that its check still sees.
3. **Choose the agent.** The `agent:` line wins. For a PRD, the phase decides
   (`prd` in the settings). Else the judge picks a profile (light, standard,
   deep) and an agent from the settings. It cannot name another model.
4. **Supervise.** The runner answers a question of the session through the
   judge, or gives it to the person. It never answers a permission prompt.
5. **Check.** `check:` decides when the step has one. A PRD is finished when its
   file is in `prds/done`. Else the judge reads the screen and the commits; a
   model of the other family than the worker goes first. The runner ticks. The
   tick of a session is no evidence: another step that a session ticks pauses
   the run.
6. **Again.** A session that did not finish gets up to 3 replies, then a new
   session tries, with a stronger profile when the judge asks for it. After 2
   tries the person decides.

A PRD takes several sessions: autopilot hands off at each phase, and the runner
starts the next session. It never starts an autopilot loop.

## What always goes to the person

- An irreversible action, and a change of direction (gate 1 of `AGENTS.md`).
  The question comes to **Decisions** in the sidebar, and **Answer** in the
  Plan panel opens it. The answer goes to the
  session, or to the judge when no session runs.
- A step that is new, or whose text, run, check or agent line changed after the
  start. It is held until **Accept**. An agent can add steps, so this is the
  gate that keeps an agent from giving itself work. The start of a run accepts
  the plan as it is then.
- A permission prompt, in the tab of the session. The session is marked then and the runner is not, so
  that "Needs you" in the sidebar goes to the prompt. `in_session` in the state says so to the panel.
- A question of a session that is open: in its tab too, because the relay (hc-relay) refuses text from
  the runner for a terminal that shows as a tab (intake 00021).
- Words that the relay refused: Decisions shows them, and the person pastes them in the tab of the
  session. A refused reply is no failed try, so it never ends the session.
- A limit of the run.

The runner starts nothing while another agent works in the same checkout.

## Commands

`node ~/.config/herdr-app/bin/plan-run.mjs <command>`, in the checkout: `start`,
`status [--json]`, `pause`, `resume`, `accept`, `stop` (the session of
the step works on, and the next run takes it over), `stop-session`.

The tab of the runner closes when the runner ends. Herdr closes a space with its
last tab (a stop closed the `.claude` space on 2026-12-27). So the shell that
`start` puts around the runner then runs `bin/keep-space.mjs`: when that tab is the
last one, a new shell opens in the space first. The runner cannot do this itself:
from the sandbox of a project it has no way to Herdr.

## Settings

`plan-runner.json`. A wrong value stops the start, with the reason.

- `judge`: the models of the judge, in order. When one fails, the next one answers.
- `profiles`: for each level, the `[model, effort]` of each agent.
- `prd`: the `[model, effort]` of each phase of autopilot. `build_hard`: the build
  of a PRD with `session_model: opus` or `fable`.
- `limits`: for one run, sessions, hours and judge calls; for one step, tries, replies
  and PRD sessions; hours of one session before the person is told. At a limit the
  run pauses. A resume starts the counts again.
- `refuse_repos`: repositories where no session starts. `worktrees`: where a new
  worktree goes. `close_finished`: end the terminal of a finished session.

## Files

`~/.local/state/herdr-plan-runner/<checkout>/`: `state.json` (what the panel shows,
and what the next run goes on from), `control.json` (an order that the runner did not
read yet), `log.jsonl` (every decision with all its words).

## Limits that are known

- The plan must be on this computer. The phone shows the plan, not the runner.
- A folder that Claude does not know asks for trust first. That is a permission: the
  person answers it once in the tab.
- Work in another repository stays on its branch. Nobody merges it.

## Tests

`node --test lib/plan-runner/engine.test.mjs lib/plan-runner/terminal.test.mjs lib/plan-runner/host.test.mjs
bin/plan-run.test.mjs mods/tab-notes/runner.test.mjs`. The first has a stand-in for the
machine with its own clock; add a rule there.
