# Worktree plan: format and duties

For every agent that reads or changes a worktree plan. The short rule is in
`~/.claude/AGENTS.md`, "Worktree plan"; this file has the full rules. Herdr's
Notes panel and pager read the plan with `mods/tab-notes/plan.js`.
`node --test mods/tab-notes/plan.test.mjs` runs the examples below through that
parser, so change the two together. Decided by the person 2026-12-11. The
format is strict since 2026-12-13.

## The file

- Path: `<checkout>/docs/dev/project-management/plans/next-<branch>.md`.
  `<checkout>` is `git rev-parse --show-toplevel`, so each worktree has its own
  plan. Each `/` of the branch becomes `-`. On a detached HEAD or outside git
  the file is `next.md`.
- Do not create, rename or move the file unless the person asks. The panel
  creates it when the person adds the first step.
- Keep the file while a step is open. A plan with no open step is an executed
  plan: remove it in your cleanup (`AGENTS.md`, "Workflow").

## The lines

| You write | It means |
|---|---|
| a list line: `1. text`, `1a. text`, `1) text`, `- text`, `* text`, `+ text` | a step. Headings and all other lines are notes. |
| `[ ]` or `[x]` directly behind the marker | an open step, a finished step |
| `DONE 2026-12-13` on the line of a step that has no box | a finished step |
| `>>> ` before the marker: `>>> 2. text` | the current step |
| lines indented deeper than the step | the details of the step |
| `(waiting for <who or what>)` at the end of the line of an open step, with `Wait check: <command>` in its details | a step that waits: see "A step that waits" |

1. `>>>` comes first, then one space, then the marker. A sub-step keeps its
   indent before `>>>`. Never write `2. >>> text`: Herdr reads that `>>>` as
   text and reports the line. Markdown shows `>>> 2.` as a quote. That is
   correct. Do not repair it.
2. One `>>>` in the file, on an open step. A plan without `>>>` is correct
   too: the first open step is then the current step.
3. The current step is the step in work. When no step is in work, it is the
   next step to do.
4. A finished step has one of two forms. With a box: `[x]`. Without a box:
   `DONE <date>`, in capitals, with one space and an ISO date, at the end of
   the line. A box is `[ ]` or `[x]` exactly, with one space behind it:
   Herdr reads `[x]Run`, `[x ]` and `[]` as text, and the step stays open.
5. `DONE <date>` anywhere on the line of a step finishes the whole step, and
   so does the word `DONE` at the end of the line. Write progress ("build
   DONE 2026-12-13, review open") in the details, and do not end the line of
   an open step with `DONE`.
6. A step is one line of at most 100 characters, and the pager shows its
   first 200 characters. A step line names the action and the PRD or target.
   Put commands, prompts, lists of findings, evidence, conditions and
   commit ids in the details, on indented lines. Never put the details in the
   step line.
7. The details end at the first line that is not indented deeper than the
   step. A blank line does not end them. A list line in the details is a
   sub-step. A finished step finishes its sub-steps.
8. Lines in a code fence (three or more backticks or tildes) are text: Herdr
   reads no step, no pointer and no fault there. Put a prompt or an example
   that holds list lines or `>>>` in a fence. A fence in the details of a
   step ends with the details.
9. Indent with spaces. Herdr counts a tab to the next multiple of four
   columns, as Markdown does.

A correct plan. The current step is `2. Run 00257`:

```good
1. Close the review of 00256 DONE 2026-12-12.
>>> 2. Run 00257
   Start a fresh session: /autopilot:run-autopilot 00257-example-v1.md
   - [x] build
   - [ ] review
3. Open the pull request

## Later

- [ ] Decide where 00260 runs
```

Each of these lines breaks the format. Herdr reports it:

```bad
2. >>> Run 00257
- [ ] >>> Run 00257
>>> 1. Close the review DONE 2026-12-12.
>>> ## Next phase
[ ] Run 00257
- [] Run 00257
- [~] Run 00257
- [x]Run 00257
- [x ] Run 00257
>>> 2. >>> Run 00257
2. Run 00257 (waiting for the user)
2. Run 00257 (waiting for the user).
Wait check: `test -f build.log`
```

Two lines that start with `>>>` break it too.

Herdr reads each of these steps as finished. The last line is the trap of rule 5:

```done
- [x] Run 00257
1. [X] Run 00257
1. Run 00257 DONE 2026-12-13.
1. Run 00257 DONE 2026-12-13 (two findings fixed)
1. Run 00257 DONE
1. Run 00257: build DONE 2026-12-13, review open
```

Herdr reads each of these steps as open, whatever the author meant:

```open
1. Run 00257 (done)
1. Run 00257 - Done 2026-12-13
1. Run 00257 ✅
1. ~~Run 00257~~
1. Mark the PRD DONE in the tracker
- [ ] Run 00257
```

## A step that waits

A step waits when it cannot go on until a person, another session, a job or a
date gives something. Write the wait into the plan, in two parts. Decided by
the person 2026-12-25: each wait says what it waits for, and holds a command
that tells if the wait still holds. Decided by the person 2026-12-27: a check
that no command can make is a check too. It holds instructions. The person
follows them and says if it succeeded.

```wait
3. Open the pull request (waiting for the review of 00257)
   Wait check: `test -f docs/dev/project-management/reviews/00257-example-v1-review-1.md`
   Why: the review can still change the diff.
4. Release the upload (waiting for the user)
   Wait check: ask: Attach a file in the app on your phone. The page must not show the token.
```

1. The line of the step ends with `(waiting for <who or what>)`. Name one
   thing that a reader can find: a person, a session, a PRD, a pull request,
   a job, a date. The words count for the length of the line (rule 6). The wait
   is the parenthesis that closes the line: close each `(` in the name with
   a `)`. Before the end of the line of a step the words are a fault. To
   quote them, put them in a code span.
2. One line of the details is `Wait check: <command>`. `plan.mjs wait` writes
   it as the first line of the details, as a code span. The command is one
   line of at most 300 characters, in printable ASCII. Herdr never runs a
   check that is longer, or that holds another character (a tab, a hidden
   character, a letter with an accent): a person must be able to read a
   check before it runs. Put longer work in a script, and let the check
   call the script.
3. The command answers one question: is the wait over? Exit code 0 means
   that the wait is over. Each other result means that the step still waits:
   another exit code, a command that does not start, no answer in 30 seconds.
4. The command runs with `sh -c` in the root of the checkout, in the sandbox
   of the agents. It only reads: it changes no file and starts no job. It
   gets a clean environment: the folders (`HOME`, `PATH`, `TMPDIR`), the
   locale, `GH_CONFIG_DIR`, `GIT_SSH_COMMAND` and `HERDR_SOCKET_PATH`. A
   variable that is not on the `KEEP` list of `mods/tab-notes/plan.js` does
   not pass, so no login token is in its environment. `gh` works with the
   login of the agents. The sandbox decides which files the command can
   read: the check reads what an agent can read. Herdr does not run a check
   in a process that has a controlling terminal.
5. `Wait check: ask: <instructions>` is a check that a person makes. Use it
   when no command can see the end of the wait: a look at a screen, a device,
   a decision that the person gives in the chat. Say what to do or look at,
   and what shows that the wait is over. The person reads only this line: name
   the page, the file or the button. It is one line in any language, it never
   runs, and rule 2 does not limit its length or its letters. `plan.mjs wait N
   "<who or what>" --ask "<instructions>"` writes it. The panel treats it as
   it treats a command: the same icon starts the check, the person answers
   "Succeeded" or "Not yet", and "Succeeded" ends the wait. Prefer a command:
   ask for a result that a command can see, such as a file, a commit, a label
   or a line in the plan. `Wait check: false` is the older form, with no
   instructions. Do not write it. Replace it when you revise the waits.
6. A step has one wait and one check. Join two commands with `&&`.
7. When the wait is over, remove both parts with `plan.mjs wait N --end`.
   Then do the step, or leave it as a step to do. Herdr does not judge the
   wait of a finished step.

Test the fact that ends the wait, not a sign that is near it:

| The step waits for | Wait check |
|---|---|
| a file that a person, a session or a job writes | `test -f docs/dev/project-management/reviews/00257-example-v1-review-1.md` |
| the checks of a pull request | `gh pr checks 61` |
| the merge of a pull request | `test "$(gh pr view 61 --json state -q .state)" = MERGED` |
| a PRD that is done | `ls docs/dev/project-management/prds/done/00257-*` |
| a clean tree | `test -z "$(git status --porcelain)"` |
| a tool on this computer | `command -v <tool>` |
| a date | `test "$(date +%Y%m%d)" -ge 20270115` |
| an answer or an action that leaves no trace | `ask: Open the app on your phone. The list must show today's note.` |

## Lines for the plan runner

The plan runner (`docs/plan-runner.md`) starts a session for each open step. Five
optional lines in the details of a step steer it, in lower case, one of each:

```text
run: session                 or  run: prd 00231
profile: standard            local, light, standard or deep
agent: codex gpt-6-luna medium   instead of profile, pin agent, model and effort
check: npm test              exit code 0 shows that the step is finished
parallel: panels src/list    group name followed by the paths this step can change
```

- When planning a session, choose the least costly profile likely to finish it.
  Use `profile: local` for one simple edit with a clear check, `light` for other
  mechanical work, `standard` for normal implementation and `deep` for design,
  difficult diagnosis, high risk or review. Keep PRD phase settings separate.
  If the work is still unclear, omit the line and let Dredd choose at run time.
  State any required model family or native Claude tools in the step so Dredd
  can restrict which agents take it.
- Use `agent:` instead only when a specific agent and model are needed.
  Effort is `low`, `medium`, `high` or `xhigh`. Keep the model names in
  `~/.config/herdr-app/plan-runner.json` out of the plan unless pinning one.
  A manual start shows the selected pair per agent. A click changes only this launch.
- Write a `check:` when a command can show the result: it is better evidence than a
  report. It follows rules 2 and 4 of "A step that waits", but it can write and
  can take 10 minutes.
- Give each open step its own text: the runner knows a step by its text.
- If the runner started your session, it ticks the step, not you. Your first message
  says so. A step that you add is held until the person accepts it.

### Plan independent sessions

Whenever you write or revise a plan, prefer parallel worktrees for independent
implementations. Check open branches, their own plans, active sessions and
saved runner groups first. Reuse an existing owner. Keep dependent work together.
Order changes that share files, checks or other resources and say why.

For a separate branch with its own plan, see
`~/.agents/skills/follow-up/references/worktree-planning.md`.
With permission to edit the plan, copy only the assigned open steps and all
their details, scope, dependencies, checks and review duties to the child plan.
Name its base, owner and merge target. Have that owner verify delivery there.
Check and commit the child plan. Read it back and compare it with the source.
Only then replace those steps in the parent with one merge wait per branch.
Link the child with an indented `Plan:` line and the full path to its plan.
Place the wait after independent work and before the first dependent step.
Check the merged result on the target, including the exact PR for a squash.
Ancestry alone also holds for a branch at its starting point. Check both plans
and commit the parent last. A wait starts no work. When execution is requested,
start each ready child in its checkout. Outside Git, stay in the live folder
unless the person explicitly asks for a worktree.

For short independent sessions in one plan, the runner owns its temporary
workers and merges their results locally. Never split a group into child plans.
Use a group only in a local Git checkout with a named branch and a committed plan.
Keep PRDs, waits, decisions, deployment, pushes and work in other repos outside it.

```parallel
>>> 1. [ ] Test the list filter
   run: session
   parallel: panels tests/list.test.mjs
   check: node --test tests/list.test.mjs
2. [ ] Test the tree filter
   run: session
   parallel: panels tests/tree.test.mjs
   check: node --test tests/tree.test.mjs
3. [ ] Review both filters
```

1. Put two or more open steps together. Use one name per group (a lower-case
   letter, then lower-case letters, digits or hyphens, at most 32 characters).
   Put prerequisites before the group. Put steps that need any result after it.
   Keep one pointer on the first step of the current group.
2. List every file or directory each session may change after the name. Use
   space-separated relative paths with letters, digits, dots, hyphens and
   underscores. No globs, spaces in names, parent paths, Git data or plan paths.
   Count tests, generated files, lockfiles and changelogs. If two steps need
   the same path, leave them serial. Do the same for shared ports, databases,
   writable caches, accounts or services. Worktrees do not isolate those.
3. Give each step `run: session` and a repeatable `check:` that proves its result
   in a fresh checkout. The runner repeats it with the other changes present.
   A check must leave tracked and untracked work clean. Never use a check that
   publishes or spends money. Keep the existing agent selection rules.
4. Run `node ~/.config/herdr-app/bin/plan.mjs check`, commit the plan and use
   the header play button. A group uses the runner. Do not start a member
   from its row or by hand. Older runners may ignore `parallel:`.

While `node ~/.config/herdr-app/bin/plan-run.mjs status --json` shows
`state.batch`, leave its plan and worktrees to that runner, even after Stop.
A worker stays on its assigned branch, signs local commits, and reports tests
and follow-ups. It never pushes, starts another step, edits the plan or removes
a tree. The runner alone ticks the group after integration. These rules take
precedence over the editing duties below. See [recovery](plan-runner.md#parallel-groups).

## What you do, and when

1. Before work: if the file exists, read it. Follow the details of the step
   that you do.
2. Read the file again immediately before each edit. The person changes it in
   the panel while you work, and so can another agent in the same checkout.
3. Change only the lines that your work changed. Do not rewrite the file. Do
   not reorder, renumber or reword the steps of other authors. Add a
   follow-up as a new step in execution order: before the step that needs
   it, and before the step that opens the pull request. A step that waits for
   another step comes after it. Use `plan.mjs add "text" --before N` to
   insert the step before N. Then run `check`. If you move a step, correct
   each "step N" reference that the move changes.
   Scope check, on every change that adds a step or names a PRD: read the
   scope of the plan (a `Scope:` note near the top, or a scope-guard step) and
   test the change against it. A change inside the scope goes in. A change
   outside it does not go in silently: add no step, and name the change and
   the scope line it breaks in your report, for the person to decide. When the
   plan states no scope, do not ask: write the `Scope:` line yourself from the
   purpose of the branch, and name it in your report.
   Also check, when you tick steps, that every open step that gates the
   pull request still serves the scope.
4. Before the final report: tick the finished steps and put `>>>` before the
   current step (the plan runner does this for its sessions). Find each PRD
   the plan names in `prds/backlog`, `prds/wip`, `prds/hold` or `prds/done`.
   Check intake and spec references too. Correct their steps. On every plan
   review or revision also [check Runway against the plan](#check-runway-against-the-plan).
   Add follow-ups that pass gate 3 and revise the waits (duty 8).
5. Commit the plan with your last commit, or after it. Herdr compares the last
   commit of the plan with HEAD: one later commit makes the plan "older than
   HEAD". The message for a commit of the plan alone is
   `docs(plan): update worktree plan`.
6. In the `Call to action` of the final report, quote the current step as it
   is written and give its state: `Current step: 3. Open the pull request (not
   started)`. The states are: not started, in work, waiting for <who or what>.
   For a step that waits, add its check and what the check says now:
   ``Wait check: `test -f build.log`: still waiting``.
7. Only the session that does the work of the plan changes the plan. A
   subagent, a reviewer lane or a helper reads it and leaves it as it is.
8. Waits. When a step starts to wait, write its wait in the same edit:
   `plan.mjs wait N "<who or what>" --check "<command>"`. Each time you
   revise the plan, revise its waits too: before the final report, at a
   hand-off, in a follow-up run, and when Herdr reports the plan as old. Run
   `plan.mjs waits`. End each wait that is over (`wait N --end`) and do its
   step, or tell the person that it can go on. For each wait that still
   holds, read it again: correct who or what it waits for, and correct a
   command that no longer tests the right fact. A check that a person makes
   (`ask:`) has no command: look for the result yourself. The words of the
   person in this session also end it. Do not ask the person if it is over:
   the wait stays, and your report gives its instructions. Write
   instructions in place of an older `Wait check: false`. If `waits`
   prints `not run`, it gives the reason and the command. Read the command.
   Run it yourself only if you would run it as your own command.

## Check Runway against the plan

Start from the current Runway cards, including items the plan never mentions.
This read-only command lists card IDs and their checkouts from the project root.

```sh
jq -nc --arg folder "$PWD" '{folder:$folder,view:"runway"}' |
  node ~/.config/herdr-app/bin/pocket.mjs |
  jq -r 'if .error then error(.error) else .rows[] | select(.go) | [.go.id,.go.checkout] | @tsv end'
```

1. Compare with the source records. Include backlog and WIP PRDs, new intakes
   and incomplete specs. Count waiting cards too. Check parked items separately.
   The phone reader can omit specs. Check the project's spec status when it
   uses Specflow. Report unavailable sources as unverified. Never infer an
   empty queue from a failed read.
2. Match by kind, ID and owning checkout. Check versions and work in other
   trees before adding a step. Count each card once, even across several
   phases. An open step must say what closes the item and how to verify it.
   A closed step, a prerequisite or a mention in a note does not cover it.
3. Add missing steps within scope (duty 3). Include any real wait (duty 8).
   For an intake, plan the decision and record its outcome. Link the work
   that takes it forward or give evidence for closing it. An idea alone
   gives no authority to build it.
4. For each exception give its ID, reason and owning plan or restart condition
   in the review. Respect scope, existing holds and runner ownership. Never
   widen scope to make the counts match. Recheck the cards after editing.
   Report totals for covered items, exceptions and gaps. Name any remaining
   gaps and keep the review open until each has a step or a reason.

## The plan command

`node ~/.config/herdr-app/bin/plan.mjs <command>` changes the plan with the
parser of the panel, so that you never write a mark by hand. Run it inside the
checkout. It never creates a plan.

- `show`: the current step with its details, then the faults of the plan.
- `check`: the faults; exit code 1 when there are some.
- `fix`: moves each `>>>` from behind a marker to before it, and puts the
  labels in order.
- `done [N]`: finishes step N (default: the current step). `>>>` moves to the
  next open step. It writes `[x]`, or `DONE <date>.` for a step without a box.
- `point N`: makes step N the current step.
- `add "text"`: adds an open step after the last step.
- `add "text" --before N` inserts an open step directly above N at the same
  indent. Labels always read in order: in a numbered list the later numbers
  move up, and in a list of bullets the new step is a bullet. Herdr never
  writes a suffix such as `2a`. The command prints each label that changed:
  correct each "step N" reference, and read the labels again before the next
  command. It refuses an insertion if the text or a finished parent would
  mark the new step as finished.
- `wait N "<who or what>" --check "<command>"`: makes step N wait. It writes
  the words at the end of the line and the check as the first line of the
  details. It replaces a wait that the step has.
- `wait N "<who or what>" --ask "<instructions>"`: the same for a check that
  only a person can make. The command refuses `--check false`.
- `wait N --end`: ends the wait of step N. Both parts go.
- `waits`: runs the check of each open step that waits, in the root of the
  checkout. For each step it prints the step, who or what it waits for, the
  command and the result: `the wait is over`, `still waiting` with the
  reason, `ends by hand`, or `not run` with the reason. A check runs in the
  agent sandbox only. In a session of an agent that is where the command
  runs. From a shell outside the sandbox, the command sends each check
  through `~/bin/run-agent`, as the panel does. If that launcher is not
  there, no check runs.

For `done`, `point`, `wait` and `add --before`, N is a label (`2`) or a file
line (`L52`). A bullet gets its label from its place in the list.
Never type a suffixed label. The count
starts again below each heading. If a label names several steps, the command
lists their lines, exits 1 and changes nothing. Repeat the command with
the line, for example `add "Review" --before L52`. Edit the file by hand
only for what the command cannot do, such as details, then run `check`.

## What Herdr checks

When a top-level agent finishes, the pager (`mods/pager`) adds the current
step, if any, to the desktop or phone notification. With **Settings > Look >
Plan reminders** on, the same notification also reports these conditions.

- A clean plan is behind HEAD. The notice gives the number of commits.
- The plan has uncommitted changes in Git.
- The plan has format problems. The notice gives the number of problems.

The notice requires no response. The pager never sends terminal input or
starts another agent turn. The Notes panel shows the affected lines.
Only an explicit `Ask agent` click sends a plan request to the agent.
For a `>>>` behind a marker, the panel also has a `Fix` button. The first
such open step gets the pointer unless the plan already has one. The panel
removes the other misplaced pointers.

The panel shows each step that waits with a clock, who or what it waits for,
and its check: a command, or the instructions for the person. A click on the
check icon starts the check. A command runs in the agent sandbox. For
instructions, the person answers "Succeeded" or "Not yet". The panel shows the
result, and a check that passes ends the wait. The panel never runs a check without a click, and never a check that
a person cannot read (rule 2 of "A step that waits"). A step that waits
without a `Wait check:` line is a format problem. So are a check below a
step that does not wait, and a check that cannot run.

Herdr cannot verify that an agent read the plan before work or quoted the
current step in its final report.
