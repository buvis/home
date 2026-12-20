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
6. A step is one line, and the pager shows its first 200 characters. Put
   commands, prompts, evidence and conditions in the details.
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
4. Before the final report: tick the finished steps and put `>>>` before the
   current step. Find each PRD that the plan names in `prds/backlog`,
   `prds/wip`, `prds/hold` or `prds/done`, and correct its step. Add the
   follow-ups as steps.
5. Commit the plan with your last commit, or after it. Herdr compares the last
   commit of the plan with HEAD: one later commit makes the plan "older than
   HEAD". The message for a commit of the plan alone is
   `docs(plan): update worktree plan`.
6. In the `Call to action` of the final report, quote the current step as it
   is written and give its state: `Current step: 3. Open the pull request (not
   started)`. The states are: not started, in work, waiting for <who or what>.
7. Only the session that does the work of the plan changes the plan. A
   subagent, a reviewer lane or a helper reads it and leaves it as it is.

## The plan command

`node ~/.config/herdr-app/bin/plan.mjs <command>` changes the plan with the
parser of the panel, so that you never write a mark by hand. Run it inside the
checkout. It never creates a plan.

- `show`: the current step with its details, then the faults of the plan.
- `check`: the faults; exit code 1 when there are some.
- `fix`: moves each `>>>` from behind a marker to before it.
- `done [N]`: finishes step N (default: the current step). `>>>` moves to the
  next open step. It writes `[x]`, or `DONE <date>.` for a step without a box.
- `point N`: makes step N the current step.
- `add "text"`: adds an open step after the last step.
- `add "text" --before N` inserts an open step directly above N at the same
  indent. It keeps the existing labels, references and any written `>>>`.
  For example, `add "Review" --before 2` inserts `2a. Review` before
  `2. Open the PR`. The command uses the first suffix free in the whole
  plan (`a`, `b`, ... `z`, `aa`, ...). Suffixed steps do not count when
  Herdr numbers bullets. The command refuses an insertion if the text
  or a finished parent would mark the new step as finished.

For `done`, `point` and `add --before`, N is a label (`2`, `2a`) or a file
line (`L52`). A bullet gets its label from its place in the list. The count
starts again below each heading. If a label names several steps, the command
lists their lines, exits 1 and changes nothing. Repeat the command with
the line, for example `add "Review" --before L52`. Edit the file by hand
only for what the command cannot do, such as details, then run `check`.

## What Herdr checks

When an agent finishes, the pager (`mods/pager`) reads the plan of its
checkout. In three cases it sends the agent one line of text through `hc send`.
The line starts with "The worktree plan":

- A line breaks the format. The message names each line and says what to write.
- Commits came after the last commit of the plan, and the plan has no
  uncommitted change.
- The plan has changes that no commit holds (in a git checkout). The message
  asks you to commit it.

The message comes from Herdr on behalf of the person: do what it says. If the
plan is still correct after new commits, say so and change nothing. Herdr asks
once for each HEAD, and twice in a row at most. The panel shows the same
faults to the person, with an `Ask agent` button. For a `>>>` behind a marker
it also has a `Fix` button: the first such open step gets the pointer, unless
the plan has a pointer, and each other `>>>` behind a marker goes. The message
asks you for the same result.

No code checks these three: that you read the plan before work, the quote in
the final report, and a plan that you changed but did not commit.
