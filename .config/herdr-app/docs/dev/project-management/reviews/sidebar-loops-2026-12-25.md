# Sidebar loops: a stopped loop keeps a row, and one block lists all loops

Date: 2026-12-25. Session "Autoclaude loop completion status in sidebar",
attended. This was not an autopilot PRD and it is outside the worktree plan.
Commit: `feat(herdr-app): list all loops in one sidebar block, mark stopped
ones`.

## What the person asked

1. "despite adding autoclaude loops to sessions in left sidebar, I have a
   feeling that when they are gone, we don't see them as done."
2. "why these two running loops are reported differently?" One loop was a row,
   the other a line: its pane was closed while it ran, and it then vanished
   with no `done`.
3. "I think that loops deserve a special treatment like automations or "needs
   you". I need a convenient way to see them together." The same message asked
   for a flag on a repo or worktree that can take a loop. That part was thought
   through and not built: `intake/new/00020-loop-eligibility-flag/idea.md`.
4. "styling should correspond to automations", about the first Loops block, a
   framed card that the person found not consistent.
5. "I'm not dictating anything, but just wondering what is the point of filter
   loop button now that we have loop folder". The answer was: little. The
   person then said "remove it".

## What changed

- `mods/my-space-folders/loops.js`: the witness (reads autopilot's loop
  registry, keeps a mark for a loop that stopped) and the Loops block.
- `mods/my-space-folders/agents.js`: the rules, from `loopAgents` to
  `lookAtMarks`. `attention.js` and `main.js` call them.
- Tests: `tests/sidebar-loops.test.mjs`, `tests/sidebar-agents.test.mjs`,
  `tests/mod-ports.test.mjs`, `tests/window-hidden.test.mjs`.
- Notes: the loop bullets of `AGENTS.local.md` hold the rules. The page
  `mods/guide/docs/spaces.md` tells the person.
- Request 5 (v9, a commit of its own): the ↻ button of the filter row and its
  filter are gone. `filters.js` is again the file from before commit
  `f328fc9f`, which added the button. `attention.js`, `agent-rows.js`,
  `main.js` and `agents.js` lose their part of the filter. The block loses the
  two notes that showed under that filter only. Its count "+N more" now takes
  a click: all lines show, and "Show fewer" goes back (localStorage
  `loops.all`). The button was the one way to see more than 8 loops.

This record keeps the reviews, the evidence and the open items.

## Reviews

Nine builds (v1 to v9) and eight review passes. Each reviewer was a subagent
with its own context and read-only tools. The session ran the tests. The last
four passes found nothing above LOW. No subagent reviewed the fixes of pass 7
(v8) and of pass 8: tests and rule breaks prove the code (below).

| Pass | Reviewer, on | Findings | Result |
|---|---|---|---|
| 1 | `autopilot:cora`, v1 | 2 MEDIUM, 6 LOW | 7 fixed in v2, 1 kept as a limit |
| 2 | `autopilot:cora`, v2 | 3 MEDIUM, 6 LOW | all fixed in v3 |
| 2 | `autopilot:toby`, tests of v2 | 2 HIGH, 5 MEDIUM, 9 LOW | fixed in v3, 2 moot |
| 3 | `autopilot:cora`, v3 | 1 MEDIUM, 2 LOW, 1 rule conflict | 3 fixed in v4, 1 deferred |
| 4 | `autopilot:cora`, v4 delta | 2 MEDIUM, 2 LOW | all fixed in v5 |
| 5 | `autopilot:cora`, v5 delta | 3 LOW | 2 fixed in v7, 1 deferred |
| 6 | `autopilot:cora`, v6 delta (the look) | 5 LOW | all fixed in v7 |
| 7 | `autopilot:eve`, v7 delta (doubt pass) | 10 LOW | 7 fixed in v8, 1 settled by a picture, 2 kept |
| 8 | `autopilot:cora`, v9 delta (the button removed) | 2 LOW | both fixed |

Pass 1 (v1, the first witness):

- MEDIUM: your own Ctrl-C read as `blocked` (a 15 s "watched" moment and a
  tick that ran only in view). Fixed in v2, replaced in v3 by `silent` and
  `shellSpeaks`.
- MEDIUM: an entry that could not be read counted as a stopped loop. Fixed: a
  loop is stopped only on a clear answer.
- LOW: a hidden sidebar missed a look between reads. Fixed: `loopMarks` runs
  from the 150 ms timer.
- LOW: after Enter at the hold, the mark became the row. Fixed in
  `lookAtMarks`.
- LOW: "runs" is the exit code of `ps` alone. Kept as a limit (below).
- LOW: two loops that stop on one terminal gave two rows. Fixed: one mark for
  each terminal.
- LOW: wrong error reports, and errors of the registry were swallowed. Fixed.
- LOW: a mark could have no time. Fixed.

Pass 2 (v2), correctness:

- MEDIUM: the "watched" rule dropped a blocked stop of a detached loop. Fixed:
  the rule went; `silent` and `shellSpeaks` came. The fix that the reviewer
  proposed was rejected: "no row of its own" does not prove "the person's own
  Ctrl-C".
- MEDIUM: "`agents()` lists the terminal" was taken for "the terminal says how
  the loop ended". Fixed: a mark exists only where no shell speaks.
- MEDIUM: a hidden window with an empty `seen` read nothing. Fixed in v3,
  changed again in v4 (pass 3).
- LOW, six: a running loop erased a fresh mark; a live mark went with its
  terminal; `readOutcome` swallowed read errors; a bad `pid` rejected every
  read; a replaced build's timer could write a stale store; a loop in a kept
  helper terminal was missing in the block. All fixed in v3.

Pass 2 (v2), tests:

- HIGH: no test ran the two timers. HIGH: no test drew the block through
  `render()`. Both got tests in `tests/mod-ports.test.mjs`.
- LOW, confirmed as a real bug against autopilot's `loop.py`: a review that
  converges writes a `review_converged` row after the session row, so a loop
  that drained read as `blocked`. Fixed: `lastSession` reads the last 20 lines.
- The other 13: tests were added for 10, 2 were moot after the rule change,
  and 1 removed dead text.

Pass 3 (v3):

- MEDIUM: a loop turned silent from `agents()`, which leaves out a terminal
  with no pane. Fixed in v4: `reporting` reads `terminals()`.
- LOW: the row made by the sidebar showed no pin. Fixed in v4.
- Rule conflict: the 10 s read ran `ps` while the window was hidden, against
  the person's rule of 2026-11-24 ("Polls stop while the window is hidden").
  Fixed in v4: no read while hidden, and a folder watch reads on a change.
- LOW: another program that starts to report on the loop's terminal in the
  10 s after a detach takes the mark away. Deferred (shell plugin, below).

Pass 4 (v4 delta, the hidden window):

- MEDIUM: a tracon detach while the window is hidden was never seen. Fixed in
  v5: `latchLoops` and `leftLoops` on the hidden tick, by the loop's label.
- MEDIUM: a watch that ended was not started again while hidden. Fixed: each
  tick starts it.
- LOW: the wait for a list of terminals had no end. Fixed: 30 s.
- LOW: a refused watch left no trace. Fixed: one error for each reason.

Pass 5 (v5 delta):

- LOW: the label does not tell tracon's q from a shell function that bash
  drops. Probed: `caffeinate` does not die of SIGINT. It waits for its program
  and passes the exit code on (a control `sleep` died of the signal). So at
  Ctrl-C bash keeps the function, and `_loop_hold` takes the label off. No
  case found at Ctrl-C. Deferred with the shell plugin item.
- LOW: the watch started 10 s after the mod. Fixed in v7: the first read that
  finds the registry starts it. Two gaps stay as limits (below).
- LOW: no test ran the real tick of a hidden window. Fixed in v7: `loopTick`
  and a test that counts the programs.

Pass 6 (v6 delta, the look):

- LOW: a loop that the person put to wait counted as "new". Fixed: it is not
  new, it goes last, and it shows the hourglass.
- LOW: the name of the loop in front was bright with no lit line. Fixed: the
  line is lit, as a run's row.
- LOW: in a narrow sidebar the name gave way before the label. Fixed.
- LOW: the state mark did not fade with age. Fixed: the line ends with the
  tree's `stateSlot`.
- LOW: the look tests pinned numbers at one sidebar size. Fixed: the port test
  compares the block with `folderHead` and `runRows` at the three sizes.

Pass 7 (v7 delta, the doubt pass):

- LOW: a loop that waits did not go last: it shared a place with the idle
  loops. Fixed in v8: it goes after all others.
- LOW: the read started the watch before it drew its news, so a copy that
  closed during the read kept a watch flag with no watch. Fixed: the picture
  first. A closed copy with no news can still keep the flag. Nothing reads it
  again.
- LOW: two comments named the wrong caller. Fixed.
- LOW: the test of a copy that closed during a read never reached the new
  line. Fixed: it reaches it, and expects no watch.
- LOW, not confirmed by the reviewer: at 160 px, the narrowest open sidebar,
  the least widths of a line gave 2 px too many. Fixed by the sum: the name's
  least width is 48, and a test does the sum. Not seen at 160 px: the session
  did not resize the person's sidebar.
- LOW, not confirmed: the hourglass sat 2 px beside the tree's. Fixed: it has
  the box of the tree's, and a test compares the two. Not seen live: no loop
  waited.
- LOW, not confirmed: is `panes()[i].focused` one pane, or one in each tab?
  Settled by two pictures: a loop's pane, alone in its tab, was not lit while
  the person was on another tab, and lit when the person was on it. One line
  is lit.
- LOW: a line that waits showed no note and could not end the wait. The note
  is there in v8 (point at the hourglass). The row in the list ends the wait.
- Kept: the test of the label that gives way reads builder arguments, because
  the test harness cannot lay out. Kept: the read comes before the watch at
  the start, so a change in those milliseconds makes no event.

Pass 8 (v9, the button removed):

- LOW: the two docs said that the search finds the loops. The state toggles and
  the clock still apply to it, and loops at work are hidden at first. The docs
  say so now.
- LOW: no test had nine loops, the first number with a count. There is one now.

## Evidence

- Tests of the live home (`node --test tests/*.test.mjs`): 524 of 524 pass.
  The six sidebar files: 322 of 322.
- The commit content alone (the last commit plus the patch, in a scratch
  checkout): 504 pass, and `tests/window-hidden.test.mjs` cannot load, because
  `mods/automations` is not tracked (not from this change). With that folder
  copied in: 522 of 522.
- Fail first, the tests of each build against the code before it: v5 8 tests
  fail, v6 7, v7 8, v8 4.
- Rule breaks (one rule broken at a time, the tests must fail): 66 of 66
  caught at v5, 89 of 89 at v6, 106 of 106 at v7, 114 of 114 at v8.
- Live probes at v5, with a registry entry for a process of the session and a
  scratch folder as the repo: a stop was marked 279 ms after the entry went; a
  loop on a terminal that reports left no mark. No probe of the person's loops.
- Pictures of the window after each install: the head of the block lines up
  with the folder heads, the states with the tree's states, and the line of
  the loop in front is lit.
- `herdr-app check` passes, and `herdr-app status` lists no error.
- The eight code and test files hold only this work (compared build by build
  with the last commit). The two docs also hold a hunk of another session:
  the commit patch leaves it out.

The numbers above are of v8. For v9:

- Tests of the live home: 525 of 525 pass. The commit content alone: 505 pass,
  and `tests/window-hidden.test.mjs` cannot load (the same reason). With
  `mods/automations` copied in: 523 of 523.
- Fail first: 5 tests fail against v8. Rule breaks: 130 of 130 caught.
- `herdr-app check` passes, `herdr-app status` lists no error, and a picture of
  the window shows the block with its two loops. The person had the filter row
  put away, and no nine loops ran: the row without the button, the count and
  "Show fewer" were seen in tests only.

## Known limits

- `ps` alone says that a loop runs. A reused pid reads as alive. So does the
  shell of a plain `autoclaude` whose driver was killed: the entry names that
  shell. The shell plugin prunes both entries at the next start of a loop
  (`_autopilot_prune_registry`).
- No mark for a loop that stops in the 10 s after a tracon detach, and none
  when another program starts to report on its terminal in those 10 s.
- No mark when a core crash replaces the terminal while the window stays open.
- A loop that an agent runs from its own terminal leaves no mark.
- While the window is hidden: a loop that starts while no watch runs and stops
  before the window shows leaves no mark. No watch runs when Herdr took it
  back and the next tick did not come yet, when Herdr has no room for one,
  when the first read failed, or when the registry folder does not exist yet.
- A killed loop leaves its entry and makes no event: the first read with the
  window in view finds it.
- Your own stop from the phone can show `blocked` when the window is hidden
  and no watch runs.
- Your own Ctrl-C on a silent loop shows `blocked` until you leave its pane.
- A clean `--once` run reads `blocked`: the exit code is not known.
- Marks make no sound and no toast. The phone list shows no loops.
- In the block, the hourglass of a loop that waits does not end the wait. The
  row of the loop in the list does.
- Loops that ended before this work are not shown.
- The block shows 8 lines, then "+N more". With 8 lines it takes about 280 px
  above the list at the normal size (the head 31, each line 28, the count,
  the line under it). The head folds the block. After a click on the count the
  block shows all lines and takes 28 px more for each loop: it has no scroll
  of its own, and the list under it gets that much less room.
- The search word `loop` finds the rows of loops that the state toggles and
  the clock leave in the list, and also each other row that has the word in a
  name. It does not find a loop with no row.
- The store can still hold the key `agents.loops` of the removed button.
  Nothing reads it.
- After a core restart a terminal address can be used again.

## Deferred, and what closes each

- Shell plugin (`~/.config/bash/plugins/development.plugin.bash`, outside the
  agent's write scope): set a label of its own at a detach, and read it in
  `leftLoops`. It closes the limit of the 10 s after a detach and the case of
  the dropped function. Do not take `buvis.loop` off at a detach: `leftLoops`
  reads it.
- The flag for a repo or worktree that can take a loop: intake item
  `00020-loop-eligibility-flag`, options A to E, A recommended.
- `mods/automations` is not tracked, and the committed
  `tests/window-hidden.test.mjs` imports it. The session that owns the mod
  commits it.

## Not confirmed

- Whether a watch that Herdr takes back settles its promise, and whether a
  watch settles when its folder goes. If not, the tick never starts it again.
- Whether `terminals()` can lack this computer's terminals for 30 s while
  loops run. Then each running loop on a terminal turns silent for good.
- How near the app is to its limit of 64 watched folders.
- When Herdr drops a status: at the prompt, or when the foreground program
  ends.
