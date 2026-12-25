# Flag a repo or worktree that can take a loop

Status: new. Recorded 2026-12-25.

## Idea (from the user)

I want something (and I have no idea) that will flag that a repo/worktree is
eligible for autoclaude, autocodex or autopilot run... again, I don't know
how, but think about that

## Context

Said on 2026-12-25 in the session that built the Loops block of the sidebar
(`mods/my-space-folders/loops.js`). The block shows the loops that run and the
loops that stopped. It does not show where a loop could start.

Today the answer comes from a survey: the person asks an agent, and the agent
reads every repo. The session "Repository readiness for autoclaude" did this
several times on 2026-12-24 and 2026-12-25 with throwaway scripts. A survey
costs a session and is old after an hour. That session confirmed on 2026-12-25
that it built nothing durable.

No tool gives one verdict for a checkout. Read on 2026-12-25 in the installed
autopilot 0.10.0, in `~/.config/autocodex/driver.py` and in Runway:

- `autopilot select` picks the next PRD. It runs each `eligibility:` command
  and writes the skips to `state.json`. A poll must not call it.
- `autopilot dirty` and `autopilot markers --check` only read. Each answers one
  question for one checkout.
- `autocodex status` and `autocodex --dry-run` are for one checkout too.
- Runway reads the PRD folders of the repo that it shows. `pickOf`
  (`mods/runway/start.js`) gives the PRD that autopilot starts next.
  `conditionOf` (`mods/runway/model.js`) reads an `eligibility:` line and does
  not run it.

## What "eligible" is made of

The list is from the survey session. A model wrote it from the code. The rows
with a star were checked again in the code for this note.

Facts that code can read with no side effect:

1. * A PRD can be picked: a file in `prds/wip/`, else the lowest `NNNNN-*.md`
   in `prds/backlog/`. Never one in `prds/hold/`.
2. * Its `eligibility:` line is absent, or files decide it (it waits for a PRD
   in `done/`, a file test), or it is `false` (held), or it is a command that
   must run.
3. * No loop runs for that root (`~/.claude/autopilot-loops/<pid>.json`). The
   loop itself refuses a second loop on one repo.
4. `state.json` does not say `"phase": "paused"`, and no marker file asks for a
   person (`pause-requested`, `paused-by-operator`, `park-requested`,
   `state-write-failed`, `.review-gate-failed`).
5. The tree is clean outside `docs/dev/project-management/` and `docs/dev/tmp/`.
6. No git operation is open (rebase, merge, cherry-pick).
7. No agent session works in the checkout. Herdr knows the agents and their
   folders.
8. It is a git checkout. This home is not one: it takes an attended run, not a
   loop.

Facts that cost a command:

9. An `eligibility:` command of the "must run" kind (a script, `gh`, the
   network).
10. Plugin drift (the installed plugin against its source).
11. Room on the machine: memory, and the five-hour usage window that all loops
    share.

Judgment of the person:

12. Rules of the repo: a loop only in a worktree branch (container-images), no
    loop at all (claude-autopilot, frozen).
13. The worktree plan agrees.
14. No other worktree lane owns the same backlog.

Two facts shape the design:

- In the last survey most "no" verdicts came from judgment, not from files. A
  flag from files alone says "ready" too often. Either the judgment becomes
  data (rows 12 to 14), or the flag says "candidate" and not "go".
- The selection rule exists twice already: autopilot in Python, Runway in
  JavaScript. Each more copy can drift from autopilot with no error.

## Options

### A. Ready lines in the Loops block, from a checker command in this home

A small command (`bin/loop-ready.mjs`, beside `bin/plan.mjs`) reads rows 1 to 8
for each registered repo and its worktrees. It prints one verdict with its
reasons for each checkout, as JSON. The sidebar runs it every few minutes while
the window shows (the rule "polls stop while the window is hidden") and shows a
"Ready" group below the loops that run; a click goes to the checkout and offers
the start. Agents call the same command in place of a survey.

- Good: the answer is where the loops already are. One program run for each
  scan, no model. The person and the agents read the same verdict. The start is
  one click away.
- Bad: a third copy of the selection rule. Rows 12 to 14 are not covered, so
  the group needs a short "not here" list of repos, and the word "candidate"
  for the rest.
- Ugly: each change of autopilot's selection or dirty rule must be copied by
  hand. A copy that someone forgets makes the flag wrong with no error.

### B. A read-only `ready` verb in the autopilot plugin

The plugin owns rows 1 to 5 and 10, and it has the parts: `selection`,
`store_tree.foreign_dirty`, `markers.check`, the loop registry. A new verb runs
no `eligibility:` command and writes no state. The sidebar, tracon, an agent
and a phone all read its output.

- Good: one source of truth, no copy that can drift. It works outside Herdr.
- Bad: its source is `buvis/agent-plugins`. The installed plugin comes from the
  frozen `buvis/claude-autopilot` until the cutover, so the verb cannot run on
  this machine before then. Python starts once for each checkout unless the
  verb takes a list.
- Ugly: the sidebar then depends on the plugin's command contract and version.
  A plugin change can empty the flag.

### C. Flag only what the person marked

A file in the repo says that its backlog is fit for a loop (for example
`docs/dev/project-management/autopilot/loop-ok`, written at the end of a
backlog review). The flag shows when the mark is there and rows 1 to 8 pass.
The judgment is recorded when the person makes it.

- Good: no false "ready". A very small scan. The person covers rows 12 to 14.
- Bad: a chore for each batch. The mark is old when the backlog changes, so it
  needs an expiry rule (a list of PRD names).
- Ugly: one more state file to keep true. If agents write it freely, it means
  nothing. If only the person writes it, the flag shows what the person knows
  already.

### D. A board of all repos in Runway

Runway has the readers (`snapshot`, `pickOf`, `conditionOf`) and the menu that
starts a loop. A new view lists each repo with its next PRD and a start button.

- Good: no new copy of the rule. The cards already show "waits", "held" and
  "paused".
- Bad: the panel must be open. Runway reads one repo today, so the scan of all
  repos is new work there too.
- Ugly: loops then show in two places (running in the sidebar, ready in
  Runway). The request was to see them together.

### E. A scheduled survey by an agent

A Herdr automation runs the survey each morning and posts the list. This is the
practice of today on a timer.

- Good: an agent can judge rows 12 to 14. Code cannot.
- Bad: tokens for each run. The list is old between runs. Two runs can
  disagree.
- Ugly: a model does work that is mostly deterministic, against the rule "if
  code can answer, code answers".

### Recommended: A, built so that B can replace its reader

- It answers the question now, in the place the person looks at, with no model
  and no new dependency.
- The copy problem has a limit: move `pickOf` and `conditionOf` to one shared
  file, used by Runway and by the checker.
- The verdict format is the contract. When the plugin has the verb of B, the
  checker calls it, and the sidebar does not change.
- From C, take only the "not here" rule for a repo (row 12). A list of the few
  repos that take no loop is a much smaller chore than a mark for each batch.

## Open questions

1. Which checkouts: each registered repo (gita) and its worktrees, or only the
   ones with a space?
2. What does a click on a ready line do: go there, or start the loop at once?
   Which loop is the default, autoclaude or autocodex?
3. Where does the "not here" rule live: in the repo, so that autopilot can
   refuse too, or in this home?
4. Does "ready for an attended run only" get a line (this home, a repo with a
   "worktree only" rule)?
5. Is a hint about room on the machine wanted (the loops that run now, the
   usage window), or does the person judge that?
6. Other machines: this computer only at first?
7. The taxonomy names the Flight Board: the Tower view of queued, running,
   parked and blocked work. Is the Loops block its stand-in in Herdr, and do
   its words follow (queued, parked)?
