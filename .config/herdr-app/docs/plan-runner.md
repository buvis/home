# Plan runner

It works through the worktree plan of a checkout: one agent session for each
step, in order unless a group declares independent work. It is an interim
tool: OVCAQ takes this work over with its PRD 00071, and the `run:` and
`check:` lines of a step are written for both.

## Three parts

| Part | Where | What it does |
|---|---|---|
| Runner | `bin/plan-run.mjs`, `lib/plan-runner/` | reads the plan, starts sessions, checks evidence, ticks |
| Dredd, the judge | `lib/plan-runner/judge.mjs` | one short model call for each decision that code cannot make |
| Panel | `mods/tab-notes/runner.js` | run, pause, resume, accept, stop, the last decisions |

The runner has a terminal of its own, tab `plan-runner`, so it works on when
the Herdr window closes. It runs in the sandbox of the agents (`run-agent`)
and refuses to work outside it: it has the rights of an agent and no more.
Each session starts through herdr-core, in a sandbox of its own, tab `☰ step-N`. The relay makes the
runner its parent; `--outlive-parent` lets it live on after a stop. A runner outside
`~/.config/herdr-app` cannot name the tab. The reaper reads `buvis.step` and the optional
`buvis.phase` to set the same name. The runner counts starts per phase within each step.
For example, the second build of step 5 gets `☰ step-5 · build 2`.

Its terminal (`terminal.mjs`) shows the decisions in a block for each step: the
time, the action, what happened, then why in a dim color. Below a line it says what
happens now, in yellow when the person must act. Red is for a failure. Only that last part is drawn again,
so the person can scroll. A long text is cut after a sentence.

## The lines of a step

All are optional, in lower case, one for each line, in the details of the step:

```text
3. [ ] Build the importer
   run: session
   profile: standard
   check: npm test
```

- `run: session`: one agent session does the step. `run: prd 00231`: autopilot
  does the PRD. A step that starts with `/autopilot:run-autopilot <file>` is a
  PRD step too.
- `profile: local|light|standard|deep` selects the starting level of a session.
  Use one profile or one exact agent line. The agent rotation, retry rules
  and usage limits still apply. A change to the profile needs acceptance.
- `agent: <claude, codex, copilot, kiro or pi> <model> <low, medium, high or xhigh>`:
  the agent. A model of Pi has its provider in front: `openrouter/anthropic/claude-opus-5.6`,
  or `llamacpp/<id>` for a model of this machine.
- `check: <command>`: exit code 0 shows that the step is finished. It follows
  the rules of a wait check, but it can take 10 minutes and it can write
  (a test run does).
- `parallel: <group> <path> ...` opts adjacent sessions into a group. This
  extension belongs to Herdr. Keep the shared `run:` and `check:` syntax.

A wrong line is a fault: the run waits until the plan is right. So are two
open steps with the same text, because the runner knows a step by its text.

## Parallel groups

Use the [planning rules and example](worktree-plan.md#plan-independent-sessions).
Use a clean checkout and a committed plan. Each worker needs write access to
its own worktree and the source Git directory. On this machine keep repositories
under `~/git/src`. A repository inside Herdr's config can deny workers access
to the shared index files. The header play button starts or
continues the plan. Starting a group includes local integration after checks.
Existing plans keep their order. Dredd cannot form a group or skip through one.

- The coordinator records the commit and plan, then creates a fresh local
  branch, worktree and Herdr space for each worker as it starts. The branch
  uses the group and a short step title, for example `feature/panels-test-list`.
  For a long title the runner uses the first code span or link label, then
  the first file name as a fallback. It adds `-2`, `-3` and so on when a branch
  or directory already exists. Resume keeps the names saved with the group.
  The cap is `limits.parallel` (default 2, range 1 to 4). Run limits, agent turns
  and usage locks apply across the group. A retry stays in its own worktree.
- Each check runs in its worker's folder. The runner verifies committed changes
  in every worker commit against the declared paths. Workers cannot merge
  other branches. The combined checkout starts at the first result.
  The runner merges the rest in plan order, commits the ticks there and repeats
  every check there. Only then can it fast-forward the original branch. It never
  pushes group results. Put a push or pull request in a later step.
- The runner removes only its own clean, merged worktrees and branches, without
  force. A live terminal, a lock or extra files (including ignored files) can
  leave a tree in place. Look for `kept` in the log. Initial trust prompts still
  require the person. A group can cost more time than it saves for small tasks.
- Pause holds new starts and integration. Stop leaves workers running. Start
  recovers them by terminal and name. `stop-session` also leaves workers running.
  `status --json` keeps version 1. Inspect `state.batch.jobs` for each step's
  `active`, `cwd`, `branch`, `status` and checked commit (`tip`).
- If the checkout, plan or a checked commit changes, or a combined check fails,
  inspect `node ~/.config/herdr-app/bin/plan-run.mjs status`. Fix the cause and
  resume only if the original inputs still hold. To keep the work for manual
  integration, pause and run `node ~/.config/herdr-app/bin/plan-run.mjs detach-group`.
  This ends supervision and leaves all sessions, branches and folders in place.
  Reconcile each commit, rerun checks and update the plan before starting again.

Worktrees separate Git indexes and working files. The path checks guard what
lands. They cannot prevent a command from changing an external system or
guarantee that independent edits work together beyond the checks supplied.

## Work in other worktrees

Before choosing work and again before dispatch, the runner lists the other
Git worktrees of the repository. It also checks the destination repository of
a helper. Outside Git it follows explicit child plan paths under the configured
worktree folder. It reads only the plan for each checked-out branch. A copied
parent plan or backlog gives a branch no assignment.

The runner checks open steps, active and stopped work, Herdr step labels,
changed paths and PRDs moved into work or done. It gives Dredd and the worker
a short summary with the latest branch commit. It never runs sibling checks,
writes their plans or treats a tick on another branch as proof of delivery.
An unreadable checkout appears as unavailable in the summary.

A matching PRD, matching task title or overlapping declared paths can hold a
step, including a pinned session. A running task takes precedence. For duplicate
assignments, a linked checkout takes precedence over the primary checkout,
then the earlier checkout path wins. The runner names the owner and rechecks.
Dredd can choose independent later steps. Other members of a parallel group
can start within its limit. A linked merge wait stays with the target check
until it passes. The parent then verifies delivery.

## How a step runs

1. **Pick.** The step with `>>>`, else the first open one. If it is stuck,
   Dredd says which later steps do not depend on it, and those can go first.
2. **Unblock.** See "A step that waits". While the wait holds, Dredd looks for
   a way: wait, ask the person, or start a session that does the missing part, also
   in another registered repository, in a worktree of its own. Dredd cannot end
   a wait that its check still sees, and it cannot end a manual check.
3. **Choose the agent.** The `agent:` line wins. For a PRD, the phase decides
   (`prd` in the settings). For a session, use its planned profile. If it has
   none, Dredd picks the profile. Code selects the pair from `plan-runner.json`.
   Dredd cannot name another model.
   - For Standard and Deep sessions, Dredd can prefer Gemini via Copilot for
     visual work or Grok via Kiro for a second opinion. A usage limit keeps
     the planned level. These preferences take no turn. A named agent,
     native workflow or required review family takes precedence. PRD review
     rules still apply. The runner starts one session per step.
   - To choose a model in the picker, click the model on the Copilot row
     for Gemini or Kimi, or the Kiro row for Grok. Check the displayed
     effort before launching. The picker skips unsupported efforts.
   - **The agents take turns.** The runner remembers the last turn across runs.
     If a limit blocks an agent, an available substitute of the same model
     family and level can take its turn. For Claude, the runner tries Kiro,
     then Copilot. With no substitute it skips that turn. If all turns are
     blocked, the usual usage limit rules apply.
   - Steps with specific requirements take no turn. Dredd can require an
     Anthropic model for a review. Only native Claude, Kiro or Copilot with
     an Anthropic model can take it. A native Claude workflow or slash
     command waits for Claude. Explicit preferences permit ordinary fallback.
   - **A model of this machine goes first** (the person, 2026-12-28: it costs
     nothing, so it is preferred for a task that it is likely to finish without
     issues). Dredd picks `local` for a small change in one file with a clear
     result. The runner asks the probe of the settings (`local`) which approved
     model answers now, and starts Pi with that model.
   - The step runs at `light`, and the log says why, when no model is ready (its
     server does not run: `start_qwen` in a terminal starts it), or when a lock
     holds that route. A step that names its agent or a slash command never goes
     to a model of this machine.
   - A model of this machine that does not finish the step is no failed try. Its
     session stays open, and the next one runs at `light` or above with the reason. The
     same holds when Dredd has words for that session and only the person can
     type them into its tab: the time of the person costs more than a session
     of `light`.
4. **Supervise.** The runner answers a question of the session through
   Dredd, or gives it to the person. It never answers a permission prompt.
5. **Check.** `check:` decides when the step has one. A PRD is finished when its
   file is in `prds/done`. Else Dredd reads the screen and the commits; a
   model of the other family than the worker goes first. Claude and Codex each
   run the models of one family. For Kiro, Copilot and Pi the name of the model
   says the family: Codex looks first at the work of a Claude model there. The
   runner ticks. The
   tick of a session is no evidence: another step that a session ticks pauses
   the run.
6. **Again.** A session that did not finish gets up to 3 replies, then a new
   session tries, with a stronger profile when Dredd asks for it. After 2
   tries the person decides. A session in a tab gets its words through the
   person, and their yes gives no new replies. After the third, the question is
   "Is this step done?": a yes ticks the step, a no gives 3 more. A PRD step
   gets no such question.

A PRD takes several sessions: autopilot hands off at each phase, and the runner
starts the next session. It never starts an autopilot loop.

## Closing a session

A tick, retry, hand-off or usage limit never ends a terminal. The worker runs
`/close` before its final report, within its step. Required phase boundaries
still take precedence. A session at a usage limit can still look busy. Only
the same turn with a record that still shows the limit can be set aside.

This includes parallel steps. The worker commits locally. The runner owns
the plan, integration and cleanup. It keeps trees that a terminal still uses.

The Plan panel, wicket and runner share the instructions in
`mods/tab-notes/step-task.js`. The reaper checks eligible tabs through
`bin/close-finished.mjs`. It reads the original plan from `buvis.plan-root`
or a legacy runner parent. It skips the active worker and pending groups.
Completion reports, ticks, a finished single PRD and independent handoffs
can each trigger a check after the quiet period. The runner can start the
successor for the same step. A check before completion sets `buvis.close-open`
so a later tick or finished PRD can trigger a fresh check.

When the end-of-step checker succeeds with `--request-close`, Reaper can start
the review within five seconds once the runner releases the tab and it is out
of view. It verifies the request against the last turn's checker output and
`SAFE TO CLOSE` report. The regular sweep still runs every five minutes.

Herdr sends a fresh ticket for a read-only `/close` check. The checker
confirms the checkout and sets `buvis.close-proof` on its own terminal. The
last turn must contain its tool call, matching result and exact receipt line.
The ticket expires after 15 minutes. A missing or mismatched record keeps
the tab open. Herdr reads Claude, Codex, Copilot and Pi transcripts.

Run `node ~/.config/herdr-app/bin/close-finished.mjs` to inspect without closing.

## A step that waits

Nobody has to start a check while a run works (asked by the person 2026-12-27).

- **A command** (`Wait check: <command>`) runs again every 5 minutes, also while the
  step rests on the word of Dredd or while a question about it is open. When it
  passes, the runner ends the wait and closes that question: the person did what it
  asked for, so it needs no answer. Dredd reads the closed question before the step
  starts, also when the step names its agent.
- A question about an action that cannot be undone, or that changes the direction,
  stays open when the wait ends: the step needs that answer also then.
- While the first step is stuck, the checks of the later steps run too. When one
  passes, Dredd looks again at which steps can go first.
- **A manual check** (`Wait check: ask: <instructions>`) asks the person at once: the
  run says "Needs you", and Decisions shows the instructions. Dredd is not asked.
  `Succeeded` or `1` ends the wait. `Not yet` or `2` asks again after an hour. Other
  words go to Dredd. An answer counts only for the wait that the question was about
  (who it waits for, and its check), and an answer to another question never ends a
  manual check. When Dredd reads the words as "wait", the person is asked again.
- `Wait check: false` goes to Dredd first, because a session can perhaps do the
  missing part. When Dredd would wait, or would start the step over the wait, the
  person gets the same question as for a manual check.
- The two answers in the Plan panel go to that question (`asked` and `answer` in
  `runner.js`), and the runner ends the wait. A question that was answered or dismissed
  before takes no second answer: the panel says so. When the wait goes away in the plan in
  another way, the question closes, and the step is held until **Accept**: an agent
  can take a wait away too.
- While a session works, no wait check runs: only one step runs at a time, so
  nothing could start.
- The check of a step that is held does not run.

## A usage limit

An agent can stop a session because the account, or one model, has no usage left
until a reset. Code finds that (`limits.mjs`), and no model is asked:

- Claude: the runner starts each session with an id of its own (`--session-id`)
  and reads the end of the record of that session
  (`~/.claude/projects/<folder>/<id>.jsonl`). A refused turn is the last entry
  there, with the time of the reset and the kind of the limit (the account, or
  one model). Herdr can go on showing such a session as working, so the runner
  reads the record at each look.
- Copilot: the same way, with the record `~/.copilot/session-state/<id>/events.jsonl`.
  The stop is the event `session.error` of the kind `quota` or `rate_limit`, with no
  new turn after it. Copilot can ask to change the model then: the record counts,
  and nobody answers.
- Codex, Kiro and Pi: the notice in the last 20 lines with text of the screen, when
  the turn ended. Only the notice of the agent itself counts. Codex: "You've hit your usage limit ... try again at 3:05 PM".
  Kiro: "You've reached your monthly usage limit" (also weekly, daily, hourly, or
  with no period), "You've reached your overage limit", and "You're using credits
  faster than your rate limit allows. Please wait up to 2 hours". Pi: a line that
  starts with "Error: 429" or "Error: 402", the error of its provider (too many
  requests, or no credits left).

Then the runner does this:

1. It locks the agent, or that one model of it, until the reset. A notice with no
   time that code can read locks until the end of the period that it names: a month
   ends at the first of the next one, a week or a day at the next midnight, both
   UTC. A notice with no period locks for one hour. A limit of Pi locks the
   provider of its model only (`pi openrouter`): a model of this machine goes on.
   A step that names a model of GitHub Copilot in Pi takes the usage of Copilot,
   so the lock `copilot` holds it too.
2. It leaves the session open and opens the step again. This is no failed try. The
   commits and the work tree stay, and the next session is told to go on from
   them.
3. It starts the step again on the open route of the same level. The level of the
   stopped session is the lowest profile of the settings that has its model with
   at least its effort. A model that the settings do not name counts as `deep`.
   The next session never gets a lower level, also when Dredd picks again.
   - A limit of one model: the model that the settings give the same agent at
     that level, when that is another model. Else the next agent. Not for Pi: its
     models of the settings are of OpenRouter, which costs money for each token.
     So Pi is the last route also for a step that ran in Pi (the person,
     2026-12-28: OpenRouter is for a model that a limit stops on each other
     route).
   - A limit of the account: the next agent that the level names in the settings,
     in their order (today: claude, codex, kiro, copilot, pi), with its
     `[model, effort]` of that level. This also moves a step with an `agent:` line.
   - An agent that a level does not name is no route there: a step never goes to
     a weaker model.
   - Pi takes a model through a provider that the person logs in. Before a session
     starts in Pi, the runner asks `pi auth check --model <model>`. A model whose
     provider is not ready is no route: that model of Pi is locked for one hour,
     with the reason of Pi (`credentials_not_configured`: not logged in), and the
     step goes to the next route. Log in once with `pi auth login openrouter --api-key`.
     The lock holds until the hour ends or until you resume the run.
4. For one named PRD, the runner checks the phase and file with the
   drive-autopilot preflight. If it passes, Codex at the same level can take
   the next gate. It cannot start a batch. Other Claude slash commands wait
   for Claude. A wait uses no try.
5. When each agent of the level is at a limit, the step waits for the first reset.

The person can also lock an agent by hand (asked 2026-12-29): a middle click on its chip in the
sidebar, or `bin/agent-off.mjs off <agent> [hours]`. The mark is in
`~/.local/state/herdr-app/agents-off.json` (`lib/agent-availability.mjs`). Each turn,
`applyOff` (`engine.mjs`) turns the marks into locks with `manual: true`, so routing and Dredd
skip the agent as at a usage limit. Clearing or shortening a mark makes the runner check the affected
steps again on its next turn. A provider limit or another wait still applies. Resume keeps marks. A mark on `pi` holds all its models but those of this machine (`llamacpp/`).

A model of Dredd whose agent is locked is not asked. Kiro is the third model of
Dredd, so a run has a judge while Claude and Codex are both locked. When each of them is locked, the
run waits for the first reset and does not call Dredd: that counts no call. `status`
shows each locked route with its reset, and the log has the actions `limit` and
`moved`. **Resume** clears local readiness failures. It keeps manual marks and
shared limits. Workers, Dredd and scheduled jobs share reset times in
`~/.local/state/herdr-automations/quota.jsonl`. A later reset wins.
The planner imports recent Claude and Copilot account refusals at startup and once a minute while active.
Run `bin/agent-off.mjs sync` to refresh them. Use `list` to see active holds.
Use `check AGENT MODEL` before launch. Exit 75 means skip that route.
Only send a provider failure to `notice AGENT MODEL` on standard input.
Use `record AGENT MODEL EPOCH_MS` for a known reset, with `-` for the account.

The person asked for this rule 2026-12-27, to keep a run from a lock-out. OVCAQ
only waits for the reset today (`runtime/decision.py`, `RATE_LIMIT`). Its PRD
00072 (`itinerary-usage-limit-failover`, written 2026-12-27) carries this rule for
session steps. Retire this runner only when PRDs 00071 and 00072 of OVCAQ are
done, or the lock-out comes back. OVCAQ can start Claude and Codex only: its
intake item 00073 (`copilot-kiro-pi-drivers`) asks for the three other agents,
with what was measured here.

## What always goes to the person

- An irreversible action, and a change of direction (gate 1 of `AGENTS.md`).
  The question comes to **Decisions** in the sidebar, and **Answer** in the
  Plan panel opens it. The answer goes to the
  session, or to Dredd when no session runs.
  The relay (hc-relay) refuses text from the runner for a terminal that shows as a tab. So Decisions
  types the answer there itself, on the click of the person (`deliver` in `mods/my-agents/decisions.js`):
  their words and the id of the question, never the text of an agent. The last line of a question,
  `Session: <terminal>. Plan: <file>`, tells Decisions where. A session that goes on without the
  answer closes its question.
- Dismissing a session question pauses the run. If a single session ends while the run is paused,
  the runner still checks its work and ticks the step if the evidence supports it. Click **Resume**
  to continue the plan.
- A step that is new, or whose text, run, check or agent line changed after the
  start. It is held until **Accept**. An agent can add steps, so this is the
  gate that keeps an agent from giving itself work. The start of a run accepts
  the plan as it is then.
- A permission prompt, in the tab of the session. The session is marked then and the runner is not, so
  that "Needs you" in the sidebar goes to the prompt. `in_session` in the state says so to the panel:
  the bar says "Its session waits for you" and the tab `plan-runner` "session waits", because the run
  itself needs nothing. The sidebar finds the session of a question by the first words of the title.
  Only a question of the run about a check that fails keeps "Needs you" (`own`), with the same button.
- Words of Dredd for a session that shows as a tab (intake 00021): a question with the words, Yes and
  No. The answer goes into the tab, and the session reads the words there. That is no failed try, so it
  never ends the session.
- A limit of the run.

The runner starts nothing while another agent works in the same checkout.

## Commands

`node ~/.config/herdr-app/bin/plan-run.mjs <command>`, in the checkout: `start`,
`status [--json]`, `pause`, `resume`, `accept`, `looked`, `stop` (the session of
the step works on, and the next run takes it over), `stop-session` (an alias for `stop`).

The tab of the runner closes when the runner ends. Herdr closes a space with its
last tab (a stop closed the `.claude` space on 2026-12-27). So the shell that
`start` puts around the runner then runs `bin/keep-space.mjs`: when that tab is the
last one, a new shell opens in the space first. The runner cannot do this itself:
from the sandbox of a project it has no way to Herdr.

## Settings

Edit `plan-runner.json` to change the models in Plan, Runway, Issues, Pull
requests and the new tab menu. Each picker reads it when it opens. The runner
reads it at startup. An explicit `agent:` line keeps its own model. A wrong
runner setting stops the start and shows the reason.

Change a version once in `models`. A reference such as `$sol` uses that ID
everywhere. Kiro and Copilot have separate IDs because releases can differ.
A role can use a whole profile pair (`standard.codex`) or set its own effort
(`["$sol", "low"]`). Run `bin/agent-model.mjs` to inspect all resolved
roles or `bin/agent-model.mjs autocodex.coordinator` for one pair.

- `helper.*` supplies standalone skills and the Claude choices in Walkthrough.
  Agent summary uses `helper.haiku`. Walkthrough uses the three Codex profiles.
- `autocodex.*` separates coordinator, workers, review and bounded escalation.
  Interactive Light uses Luna medium. The mechanical Haiku worker keeps low effort.
- `autoclaude.*` supplies 1M models for Autoclaude, `autopilot loop` and
  `autopilot review-once`. Autopilot still selects the phase and handles promotions.
  The loop reads defaults on startup. Explicit phase and environment settings win.
- `claude.*`, `kiro.*` and `copilot.*` supply Anthropic review routes.
  Keep the requested tier and xhigh review effort.
- `briefing.*` and `maintenance.*` keep the tested report tiers and medium effort.
  An explicit trial stays on its selected route.

- `judge`: the models of Dredd, in order. When one fails, the next one answers. An
  agent of claude, codex or kiro: each can answer in one call with no tool. No such
  call of Copilot or Pi could be proven (2026-12-27), so they are refused there.
- `profiles`: for each level, the `[model, effort]` of each agent. The pairs of one
  level must be equal in strength: at a usage limit a step moves between them, in
  the order of the file. Each level names claude and codex. Copilot, Kiro and Pi are
  routes at the levels that name them. Kiro refuses the effort `medium` for its
  Claude models (tried 2026-12-27), so its pairs say `high` there. The pairs of Pi
  name models of OpenRouter (the person, 2026-12-27: Pi takes local models or
  OpenRouter, not the usage of GitHub Copilot). OpenRouter bills each token, so
  write no model of OpenRouter in an `agent:` line unless the person asks for it.
- `picker_models` adds manual choices after the Light model. Terra is available
  for visual work. `picker_efforts` lists supported choices in ascending order.
  The `visual.*` and `independent.*` roles select the automatic pairs for
  Copilot and Kiro. Kimi is manual only.
- `turns`: the agents that take turns for a step that names no agent, in this
  order. Each level names each of them. Pi is refused there: its models of the
  settings cost money. The list is Claude and Codex: each one finished steps
  of a run. Kiro and Copilot are not in the list, because no step of theirs
  that finishes was seen (Kiro stopped at its trust prompt in a new folder,
  2026-12-28; GitHub Copilot had no usage left until 2027-01-01). Add one when
  a step of it finishes: write a line `agent: kiro claude-sonnet-5.5 high` in
  a small step to try it.
- `local`: the route before `light`, a model of this machine in Pi. `probe` is the
  command that names the model that is ready, as a list of words: the preflight of
  the `use-qwen` skill, which takes an approved model on a server that answers one
  token. It prints `preflight: healthy (provider '<name>', model '<id>')`, and Pi
  gets `<name>/<id>`. `effort` is the word for `--thinking`. Without `local` no
  step goes to a model of this machine by itself. A step can still name one in its
  `agent:` line: that session counts as `deep`, as each model that no level names.
- `prd`: the `[model, effort]` of each phase of autopilot. `build_hard`: the build
  of a PRD with `session_model: opus` or `fable`.
- `limits`: for one run, sessions, hours and calls to Dredd (`judge_calls`); for one step, tries, replies
  and PRD sessions. At a limit the run pauses. A resume starts the counts again.
  `session_hours` pauses nothing: when a session works that long without a stop, the
  run says "Needs you". The time that it waited for an answer does not count. A new
  message to the session, or the button **Look at its tab** in the Plan panel, starts the
  time again (the runner cannot see a look that comes another way).
- `refuse_repos`: repositories where no session starts. `worktrees`: where a new
  worktree goes. `close_finished`: allow the separate check below. When disabled, new sessions carry `buvis.keep-open=1`.

## Files

`~/.local/state/herdr-plan-runner/<checkout>/`: `state.json` (what the panel shows,
and what the next run goes on from), `control.json` (an order that the runner did not
read yet), `log.jsonl` (every decision with all its words).

Other tools read the state through `status --json` (waypoint of buvis/gems, PRD
00294 there). So `version` stays 1 while fields are only added: a reader ignores a
field that it does not know. Added 2026-12-27: `locked`, `probe` in a step (its last
wait check), `told` and `unanswered` in a step, `wait`, `manual` and `own` in a question, `own` and
`fault` (a failure, not a question: the bar and the tab show it in red), and
(2026-12-28) `long` (a session works for `session_hours` without a stop), `local` in `active` (the session runs a model of this machine), `turn` (the agent that had the last turn), and the log actions `limit`, `moved` and `question closed`.

## Limits that are known

- The plan must be on this computer. The phone shows the plan, not the runner: a wait
  that ends on the phone during a run needs **Accept** in the panel.
- A folder that an agent does not know asks for trust first: Claude, Codex and Kiro
  each have such a prompt (seen 2026-12-28 in new scratch folders). That is a
  permission: the person answers it once in the tab, for each agent that gets a turn
  there. Herdr does not report the prompt of Codex or Kiro, so the run shows "starts"
  for 3 minutes and then asks the person in Decisions (seen with Kiro).
- Work in another repository stays on its branch. Nobody merges it.
- A usage limit: the rules run in the tests, and the reader of the Claude record
  was run on the 13 records of this machine that end at a limit (2026-12-27). No
  run met a real limit yet. No Codex limit and no Kiro limit was seen here: their
  notices come from the text in their programs. A notice that is not found goes to
  Dredd as before. A report of Codex, Kiro or Pi that quotes its own notice in its
  last 20 lines counts as a limit: the tab stays, and the step starts again on
  the next agent. For Pi that is each line that starts with "Error: 429" or
  "Error: 402", also in the text of a step or in the output of a tool.
- Kiro has no effort `medium`, so `high` stands for it in the settings. A step that
  names Kiro with `high` thus counts as `standard` (`light` for its Sonnet model),
  and at a limit it goes to `medium` on the next agent. Write `xhigh` for `deep`.
- The error of Pi names no period, so it locks its provider for one hour only. A
  step whose only open route is Pi tries Pi again each hour, up to the sessions of
  one run. Credits that are used up do not come back by themselves.
- Pi: OpenRouter is logged in on this machine (2026-12-28). One short turn with no
  tool ran with each pair of the settings and gave its answer; the record of the
  `xhigh` turn names the provider, the model and the effort. No step of a run went
  to Pi yet. The error line of Pi was seen with a model of GitHub Copilot; "Error:
  402" comes from the documentation of OpenRouter.
- A model of this machine needs its llama.cpp server, and the runner does not start
  it: `start_qwen` in a terminal does. Without it the probe says so, and a step of
  the level `local` runs at `light`. A step that names such a model in its `agent:`
  line starts all the same: Pi shows "Connection error" then (seen 2026-12-27),
  which is no limit, so Dredd judges that session as each session that did not
  finish. Tried live 2026-12-28 with the server on: Dredd gave a typo in one file
  the level `local`, Pi finished it with Qwen4-35B-A3B in 42 seconds, and the
  runner ticked the step. Not tried live: a model of this machine that does not
  finish its step. Dredd judges which step is small enough: the `use-qwen` skill
  measured such models as trusted for work in one file.
- Copilot: GitHub Copilot had no usage left on 2026-12-27. So the stop itself is
  proven on a real session (its record), and a turn that works is not: the model
  names passed the check of Copilot, their efforts are not tried. The rate-limit
  notices of Copilot come from the text in its program.
- Kiro as a model of Dredd reads the steering files of the person (`~/.kiro/steering`):
  Kiro has no option to leave them out. The runner checks its answer as each answer.
- A step that names a path such as `/login` or `/health` counts as a step with a
  slash command: at a limit of Claude it waits and does not move.

## Tests

`node --test lib/plan-runner/*.test.mjs bin/plan-run.test.mjs mods/tab-notes/*.test.mjs`.
Group tests use real Git repositories and stand-ins for terminals.
