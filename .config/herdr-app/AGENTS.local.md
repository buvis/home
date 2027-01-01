# This machine's Herdr setup

Notes for every agent that works in this folder. Herdr never writes this file.
A date marks when a fact was last checked. Started 2026-11-24 from Claude's
project memory, so that Codex, Copilot, Kiro and Pi see the same facts.

## Where things are

- **Before you draw or change anything that the person sees, read
  `docs/ui-design.md`.** The person corrected the looks of new parts many times.
- **Visual consistency comes first** (the person, 2026-12-28: "Remember: visual
  consistency!"). Things with the same job have one look everywhere: the same mark,
  size, color, gap and column, at rest and under the pointer. Before you report a
  look as done, take a picture (`herdr-app shot`), compare the part with each
  neighbour, and fix each difference in it. Report a fault that you see elsewhere.
- **After any change here, update the in-app help** (`mods/guide/docs/`). The
  rule is in "Guide".
- The shown layout is `layouts/buvis.json`, not `main`.
- This folder is not a git repository. Its files are tracked in the bare
  dotfiles repo `~/.buvis` (work-tree `$HOME`, branch `master`). The agent
  sandbox cannot write that repo: stage and commit through `~/bin/warrant`.
  Anchor every pathspec with `:(top)`.
- `/run-autopilot` and `autoclaude` cannot run here (no repository). PRDs in
  `docs/dev/project-management/prds/` are built in attended sessions.
- Several agent sessions edit this home at the same time. Read a file again
  immediately before you edit it. Do not revert a change you did not make.
- `GALLERY.md` is the ledger of installed gallery mods, their keys, their
  local edits, and the declined mods. Update it with each change.
- `gallery-ledger.jsonl` holds one verdict for each gallery mod that was
  looked at (installed, declined, skip, defer, candidate), so that no gallery
  check asks about a mod twice. Agent's note, 2026-12-01: the
  `catchup-herdr-gallery` skill writes it through its `record` command. Do
  not edit rows by hand. `GALLERY.md` stays the place for why a class of mods
  is refused; the skill reads those rules at the start of each run.
- After a Herdr update, the review of what to use is in
  `docs/dev/project-management/reviews/herdr-<version>-opportunities-<date>.md`.

## Scheduled jobs

- Edit `~/.local/.config/herdr-automations/automations.yaml`. Herdr reads the
  same file through the `~/.config/herdr/plugins/config/dnzzl.automations` link.
- Run `herdr-automations list` to see jobs and next run times. Run
  `herdr-automations history` to see results. Read the digest in its Herdr space.
- For a briefing, open the run in Automations and select **Mark reviewed**.
  Add feedback for the next run if needed. The review ledger is
  `~/.local/state/herdr-automations/reviews.json`. The briefing template loads
  `mods/automations/briefing-hooks.json` to save run copies in
  `~/.local/state/herdr-automations/archive/` and supply the latest feedback.
- Use `herdr-automations run <name>` to run a job now. Use
  `herdr-automations pause <name>` or `herdr-automations resume <name>` to
  change its schedule state.
- Check the login service with `launchctl print gui/$(id -u)/dev.dnzzl.herdr-automations`.
- A job saves a report when its prompt names its own report file, as a full
  path: `~/.local/state/herdr-automations/briefings/<job>.md`, and no report
  file of another job (`savesReport` in `mods/automations/briefing-reviews.mjs`).
  Such a job gets the run copy, the review and the feedback. No list of job
  names decides this.
- The first 12 lines of a report can hold `Status: nothing to do` and
  `Summary: <one line>`. The first stops the review request, the second shows
  in the panel. The hc templates `herdr-maintenance` and `herdr-maintenance-light`
  tell the agent to write them.
- For scheduled jobs prefer local commands for fixed reports, then Kiro CLI
  or Codex with a tested model and effort (the person, 2026-12-29). Keep Claude Code
  where a trial cannot yet match the tools, controls or result. Only the
  model calls listed in `lib/briefings/recovery.mjs` can switch at a limit.
  Keep trials pinned. See `mods/guide/docs/automations.md`, "Usage limits".
  Install `bin/retry-briefings.mjs` in `~/.local/bin/` and the maintenance
  folder's `com.buvis.retry-briefings.plist` in `~/Library/LaunchAgents/`.
  The login service starts only existing jobs through the scheduler.
  `agents-model-review` checks the choices each Saturday. The launcher
  `bin/run-briefing.mjs` uses the same archive hook as Claude. Recreate
  `~/.kiro/agents/herdr-report.json` as a link to this home's
  `docs/dev/project-management/discovery/maintenance-automations/kiro/herdr-report.json`.
  The Codex SDK uses the sandboxed run-agent login and the mise binary.
  Install its project dependencies with `npm ci --prefix lib/briefings --omit=optional --ignore-scripts`.
  The three web and four BIM prompts stay in the scheduler. Use `herdr-codex`
  for those jobs. A digest trial leaves the vault and registry alone.
  The new templates use `sh trial.sh <job>` inside the sandbox. Trials print
  the report, leave the last file alone and reuse the last standup collection.
- The model of a job is in its template (`~/.config/herdr-core/templates/`), not
  in the job: the list shows "agent default" for each job. Do not pick a model
  for a job without a comparison (the person, 2026-12-29: "are you sure all our
  automations absolutely need claude and default model? Couldn't we determine
  the cheapest option that still deliveres the same quality?"). Measured that
  day: `herdr-maintenance-light` (Haiku) gives the same report at about one
  twentieth of the cost for a job that runs named commands and copies their
  result (five jobs). Haiku was worse where the job judges or builds a long list
  (five jobs stay on Sonnet). To compare: `trial.sh <job> haiku` and
  `trial.sh <job>`, each with the report file moved away first. The table and
  what was not measured (the BIM digests, the web briefings, a model of this
  machine in Pi): `docs/dev/project-management/discovery/maintenance-automations-2026-12-27.md`,
  "The model of each job". `tests/maintenance-jobs.test.mjs` holds the list.
- The panel's groups are in `~/.local/state/herdr-automations/groups.json`
  (`order`: groups top to bottom, `jobs`: job to group). The scheduler's YAML
  has no group field and drops unknown keys when it saves, so do not put
  groups there. A new job with no entry shows under "Other".
- A maintenance job is report-only and uses no `gate:`. The scheduler runs a
  gate outside the sandbox, so a gate must start with `~/bin/run-agent`.
  The job files and their install script are in
  `docs/dev/project-management/discovery/maintenance-automations/`.
- `herdr-automations put` takes the name of a job that exists only with
  `--original <name>`. Without it, the answer is `{"problem": "... already
  exists"}` with exit 0, and nothing is written. Read the answer of each `put`:
  on 2026-12-29 an install threw it away and printed "ok" for six jobs that the
  scheduler had refused. `install.sh` does both now
  (`tests/maintenance-install.test.mjs`). After an install, compare
  `herdr-automations list --json` with the job files.
- A run has nobody to answer. Try each new job once with `trial.sh <job>` in
  that folder before the install. Four traps stopped trials on 2026-12-28:
  - warden asks about a command that it does not know (`postup`), and the run
    waits at the question. Only the person allows a command.
  - Claude Code asks "Trust this folder?" in a folder that it never opened.
    Start the job in `~/.claude` and give the other folder in the prompt.
  - A nested `claude -p` cannot refresh its login in the sandbox. A job that
    needs one cannot run (`distil-memory`, `postup enrich`).
  - `warrant list` is closed to agents. No job can count pending approvals.
- A job that needs postup data sets `BUVIS_POSTUP_OUT_DIR` to
  `~/.local/state/postup`: the sandbox refuses the default folder.
- The Claude checkup is one job, `agents-checkup`: it runs the orchestrator
  `claude-checkup:audit-claude-config`, which runs each audit, prints the
  dashboard and builds the remediation plan. Do not make a job for a single
  audit of claude-checkup (the person corrected that split on 2026-12-29).
  The orchestrator leaves out `audit-prefix` and `audit-references`: the job
  runs them after it, when the installed plugin has them.
- sysup and `gita pull` already run each day, from
  `~/.config/shell-hooks/tasks.yaml`. Do not make jobs for them.

## Clones of shipped mods

Shipped mods are replaced on each start. Edit the `my-*` clone, never the
shipped mod.

| Clone | Of | Why it exists |
|---|---|---|
| `my-space-folders` | `spaces` | Spaces in folders, with their agents: the one list of the sidebar (see "The sidebar") |
| `my-agents` | `agents` | Runs unseen (`inbox` prop, 0 px block): only the decision inbox and its dialog. Its agents list is not shown |
| `my-tabs` | `tabs` | Panel buttons and per-space panel restore, `+` beside the last tab, hidden-tab counts (`‹ n` / `n ›`, 2026-12-08, as 0.1.21 `tabs`) |
| `my-pane` | `pane` | Pane header: unfocused headers fade, right-click opens `my-menu` |
| `my-menu`, `my-new-menu` | `menu`, `new-menu` | Open `my-worktree`; skip agents with an empty `run` |
| `my-worktree` | `worktree` 0.1.20 | Direct checkout opening, issue branch and agent handoff, the open dialog also creates (a "New worktree" row, 2026-12-23). The ring is from `buvis-lib.js` (an import line and one call); rebase local edits on each release and keep `buvis-lib.js` |
| `my-status`, `my-toast` | `workspace-status`, `toast` | Notification log (below) |

Who opens whom (2026-11-29): `my-tabs`, `my-pane`, `my-space-folders`
and `ship-it` open `my-menu`; `my-tabs` opens `my-new-menu`;
`my-menu`, `my-new-menu`, `runway` and `ship-it-issues` open `my-worktree`;
`runway`, `ship-it-issues`, `ship-it-prs` and `tab-notes` open `roster`, the
agent popup (2026-12-25). Keep this chain when
you rename or replace one of them.

## The sidebar

One list since 2026-12-11. The person asked for it: two half-height lists
left no room, the priority list jumped between projects, and the spaces list
led to agents that were still at work.

- `my-space-folders` shows the agents in the spaces tree. The one agent of a
  space is on the row of the space. More agents get a row each. A row has the
  name that the tab bar gives its tab.
- Worktrees whose main checkout no space is in show under a heading with the
  repo's name (`gatherOrphans` in `space-focus.js`; asked 2026-12-23). A space
  counts for the folder of its first terminal, so a checkout space that moves to
  another repo leaves them without a parent. The folders file's `repos` keeps
  each repo's last folder (`remember`): the heading's group goes there. Drag
  the heading or one of its worktrees to a folder to change it.
- Two spaces on this computer that show the same name are twins (`twins.js`;
  asked 2026-12-25, two rows `mkdocs-zettelkasten`). It happens when the first
  terminal of a second space goes into a repo that has a space: neither has a
  name, so both show the repo's name. The later twin in Herdr's order has a
  merge button, always in view just before the focus column. Hover, filters
  and folds must not move the button. A click moves its terminals to
  the first twin, tab by tab (`mergeSpaces`: `terminal.park`, then `hc label`
  with `herdr.space` and a new `herdr.tab`). Herdr closes the empty space, and
  the moved tabs show (`closed` in `folder-actions.js` does not go to the
  neighbor of a merged space). A tab that holds a mod pane stays whole. A
  terminal that the first twin refuses goes back to its tab. Automation runs
  and spaces on other machines are no twins. Order and groups did not change,
  so wicket did not. If the mod reloads or the layout changes between the park
  and the label, the terminal runs without a pane: `hc ls` shows it, and
  `hc label <t> herdr.space=<space id> herdr.tab=<any id>` gives it a pane again.
- Twins merge by themselves, with no click (the person, 2026-12-25: "keep
  this automated, I will tell you if it causes any annoying issues"). `checkNew`
  calls `mergeSettled` (`tree.js`), which asks `nextMerge` (`twins.js`) once a
  second. A pair merges when all of this held for one minute (`SETTLE_MS`)
  without a break. One place: the first terminals of the two are in one
  checkout (else in one folder: `spot`), and every terminal of both is there
  (`allAt`: inside the checkout, or exactly in the folder when it is no
  checkout or git has not answered). Or one of the two has a given name: then
  every terminal of the other one is at its own place, and the first terminal
  of the named one is at that place, or in a folder above it that is in no
  repo (git said so). Above is any depth: a named space whose first terminal
  is in the home folder takes its twin from any checkout below it. A named
  space in a folder that is not above stays apart.
  Out of view: both, and the keyboard is in none of the terminals that move.
  Whole: each terminal of both is live in `terminals()` (before that an
  automation's run is not known as one), and a tab can move.
- The twin that moves: the one without a given name; else the one that has
  shown the name for the shorter time, as far as the sidebar saw it (`names`;
  an app start or a reload of the mod makes all names equally old); else the
  one with fewer terminals; else the later row. One try for a pair, and the
  sidebar does not forget it until it starts again (`tried`: pairs of ids; a
  space that went back after a failure is made again, comes last, and can be
  without its row or its name for a moment): a failure goes to the error log,
  and the button stays. If tabs moved before the failure, a toast says where
  they are (the log is not in view). The view does not change (`quiet`: no
  `pane.focus`), a toast leads to the moved tabs, and a quiet merge stops
  before the next tab when the person comes to one of the two (`stopped`).
- A look that finds a hold starts every wait again. The holds: a merge runs,
  the person drags a row or a folder (`pressed`, `moving`; `pressed` can stay
  set after a release outside the list, until the next click in the list),
  the window is out of sight (`window()?.visible === false`). A merge that is
  over within a second is seen by no look, so pairs that are due together
  merge a second or two apart (seen live). Why two twins are still two:
  `jq -r '.["twins.why"]' data/my-space-folders/store.json` (`tell`) gives
  the hold, or what each pair waits for. A look takes about 4 ms (measured
  with 46 spaces).
- Limits that a review found and that stay on purpose (2026-12-25; each is
  rare, or on the safe side: no merge, and the button stays). The wait is wall
  time: after a sleep of the computer, a pair that waited can merge at the
  first look. The holds are read when a merge starts: if the window goes out
  of sight during a merge, recall can list the moved tabs as closed, and a row
  drag that starts during a merge can drop on the next row. A later twin pairs
  with the first space of its name only: of three spaces with one name, the
  second and the third never merge with each other. A terminal folder that
  goes through a link never matches git's top, which is a real path: such a
  pair says "not one place" (none of 37 terminal folders here went through a
  link). A note that is left over goes to the first tab made from its tab's
  id; if that tab has another note, the note is not written and nothing says
  so (it needs a merge that a reload tore, or tab ids made by hand).
- The rule was "only a new space that never showed another name" for some
  hours (2026-12-25). Do not go back to it: it did not merge the person's own
  cases. `mkdocs-zettelkasten`: a space made elsewhere whose shell ran `cd`
  into the repo of another space. `cricut-projects`: a space named by hand
  with its first terminal in the folder above the checkout, and a shell in the
  checkout. Check a tighter rule against these two before you build on it.
- Do not drop "every terminal is there" either. Measured 2026-12-25: 22 of 33
  spaces here were made in one repo and went to another one (a new space
  starts in the folder of the focused terminal, and the person goes on from
  there). A space whose first shell passes through another repo shows that
  repo's name meanwhile. With the first terminal as the only test, a place of
  work with terminals in other folders went into the space of that repo.
- A merge gives each moved tab a new id (`merge-<old id>-<stamp>`): a tab closes
  with its last pane, so it cannot keep its id on the way. What a mod keeps by
  tab id stays behind. `mergeTwin` cures two cases. The Notes panel removes the
  note of a tab that is gone, so the merge reads each tab's note first and
  writes it at the new id as soon as the tab is there (`tabNotes`, `keepNote`,
  `keepNotes` for the rest; `noteFile` copies the path rule of
  `mods/tab-notes`). The gallery mod `recall` lists the moved tab as a
  closed tab, so the merge takes that row out of `recall.closed-tabs`
  (`uncloseMoved`). `move-pane` moves a pane the same way and cures neither.
- A test space that you make without a name in the folder of a repo that has a
  space is a twin of that space: after a minute the two merge. After a reload
  of the sidebar the smaller one moves, so the person's space can go into your
  test space: look at its tabs (`herdr-app ls`) before you close it. Make test
  spaces in a scratch folder, or give them a name of their own.
- A test space that you close leaves a row in recall's closed-tab list (40 rows
  at most, so it pushes out the person's oldest rows). Before you close test
  spaces, save the list: `jq '.["recall.closed-tabs"]' shared.json`. No command
  writes shared state: take your rows out with a one-time `setShared` in a
  live mod, then remove that code. Take them out before you close a second
  batch. On 2026-12-25 two batches pushed 12 rows of the person out, and they
  went back in from the saved list.
- The order rules are in `mods/my-space-folders/agents.js`. Their tests are in
  `tests/sidebar-agents.test.mjs`.
- Alt-Shift-Down (`my-space-folders.attend`) goes to the agent that waited
  longest. The project in front comes first. A project is completed before
  the next one starts. The header has no count for it (the person did not
  use the "N need you" chip, 2026-12-11).
- Code: `main.js` (init, render, header), `model.js` (folder files, rules,
  places, shared helpers), `tree.js` (folders, machines, space rows), `repos.js`
  (git state, icons), `attention.js` (filter, focus, waiting), `agent-rows.js`,
  `folder-actions.js`, `list.js` (flat list), `filters.js` (filter row),
  `look.js` (shared looks), `comfort.js` (age, fade and fit rules, no herdr
  imports), `agents.js`, `space-focus.js`, `twins.js` (spaces with one name and
  their merge, no herdr imports). The last lines of `main.js` attach
  the method files to the sidebar class. No new file imports `main.js`, and
  each has 800 lines or fewer (`tests/sidebar-files.test.mjs`).
- The header has two rows with two jobs (asked 2026-12-23; keep them apart).
  Row 1 changes the view: list or tree (the icon is the view a click goes to),
  youngest or oldest first (both views), the funnel. Row 2 filters. "Needs you"
  is oldest first by default, and follows that button once it is clicked (asked
  2026-12-27): `needs.age` holds its order, apart from `agents.age`.
- The funnel pauses and resumes the state, age and program filters with their
  settings intact. It is lit while filters apply. A right-click resets them.
  Pausing folds both rows. Resuming restores their previous visibility.
  The chevron can show unfiltered counts while paused. A chip edit starts a new filter.
- The same looks mean the same on every filter: normal is shown, dim is hidden,
  lit is "only this".
- Row 2 has a toggle for each state: blocked, done, idle, working, waiting. A
  right-click on a toggle leaves only that state on; again brings back the
  filter from before, also after right-clicks on other states. While only one
  state shows that way, a bar "Only <state> ... Back" shows. No Shift clicks
  (the person, 2026-12-23: too much to remember). The clock after the states
  works on agents older than 4 hours in ANY state: a click hides them, a
  right-click shows only them. While something is filtered, an x ends the row
  and resets the states and the clock. The choice is kept. The counts are of
  what focus and search leave in view. In focus, a bar under the row says
  "Focusing <name>"; a click on it shows all. At first, working and waiting are
  off: idle agents show, because they can take new work (asked 2026-12-12). With
  a toggle off, a space without an agent that shows does not show; the space and
  the agent in front stay. With all toggles on, everything shows.
- Row 3 of the filter row (`app-filter.js`, 2026-12-29): a chip for each agent program in view
  (`appOf` in `agents.js`). Click hides, right-click shows only it, middle click marks the agent
  unavailable (`~/.local/state/herdr-app/agents-off.json`, read by the plan runner and by
  drive-autopilot through `bin/agent-off.mjs list`). It hides like the state toggles (`hiddenApp`:
  the agent in front, a held one and a pinned one stay). The funnel's reset clears it.
- The filter row has no loops button. A ↻ button after the clock kept only
  autopilot loops (2026-12-24). The person had it removed on 2026-12-25, when
  the Loops block came ("what is the point of filter loop button now that we
  have loop folder", then "remove it"). Do not add a loops filter again.
  The search word `loop` finds the rows of loops, but
  only those that the state toggles and the clock leave in the list.
  A loop is a terminal with the label `buvis.loop`, set by `autoclaude` and
  `autocodex` in `~/.config/bash/plugins/development.plugin.bash`. Its row
  reads `↻ autoclaude`.
  A running loop whose terminal reports no status (old shell, detached tracon)
  still gets a `working` row in its space: `loops.js` reads
  `~/.claude/autopilot-loops/`, and the loop's `HC_TERMINAL_ID`. A terminal has
  one row. A loop with no row of its own is a line in the Loops block: no tab
  shows its terminal ("no tab"), or another program has that row ("shares a
  tab").
- The Loops block (`loopBlock` in `loops.js`, under "Needs you") lists each matching
  loop on one line, in each view but the rail (asked 2026-12-25: "loops deserve
  a special treatment like automations or needs you", all together). Its lines
  are the agent rows with a loop (`a.loop`; a helper's too, `tucked`) and the
  loops with no row (`unlisted`). The state toggles filter all lines by their
  displayed state before counting, even in focus (asked 2026-12-28). The clock,
  search and space focus do not apply. Blocked first, then done, then at work.
  A click goes to the pane. For a stopped loop with no tab, a click removes
  the line (`dropMark`). The heading folds
  the block (localStorage `loops.folded`). The block shows 8 lines and counts
  the rest ("+N more"). A click on the count shows all lines, and "Show fewer"
  goes back (localStorage `loops.all`).
- The Loops block looks as a folder of the tree does, and Automations is the
  model (asked 2026-12-25: "styling should correspond to automations"; the
  first build was a framed card like "Needs you", and the person found it not
  consistent). The head has the measures of `folderHead` (a tile with ↻, the
  bold name), a line those of `runRows` (a step in), at each sidebar size, and
  a thin line ends the block as between two folders. A line follows a run's
  row: the name has the color of `nameInk`, the line of the loop you are on is
  lit, and the state at the end is the tree's `stateSlot`, so it fades with
  age. The head shows one badge, even folded. It counts only loops in the
  first row's state (blocked, done, working, idle, waiting, in that order).
  Keep launcher names in the tooltip and distinct tab names on the line.
  A loop that you put to wait (the hourglass) goes after
  all others, the idle too, with the hourglass as its state after its age
  (`stateSlot`, as in the tree). The hourglass says what the loop waits for;
  the row in the tree ends the wait. In a narrow sidebar the
  label gives way before the name. The name's least width (48) leaves room for
  the age and the state at 160 px, the narrowest open sidebar: a test does the
  sum. Keep the 8 px at each side: head, names and states line up with the
  list's.
- A loop that stops keeps a row, `done` or `blocked` (asked 2026-12-25: stopped
  loops vanished). A current shell with the loop in front reports the state
  itself and holds the terminal at "press Enter" (`_loop_hold`); after your own
  Ctrl-C it says nothing, on purpose. For the rest, `loops.js` is the witness.
  It keeps the loops of the last read in localStorage `loops.log` (`seen`), and
  one that is gone leaves a mark `{terminal, root, state, at, seen}` (`ended`),
  also over a restart. `done` needs a last session row with `signal: "done"`
  (the newer of `loop-metrics.jsonl` and `autocodex-metrics.jsonl`, not older
  than the loop; the `review_converged` row that follows it does not count)
  and no `paused-by-operator`. All else is `blocked`, also a clean one-shot run
  (`--once`): the exit code is not known.
- Which stop gets a mark (`shellSpeaks` in `agents.js`). A loop is `silent`
  once a read finds it on a terminal that reports no status (old shell, tracon
  left with q, no terminal), and it stays silent. "Reports" is the status word
  in `terminals()` (`reporting`), not `agents()`: a terminal with no pane
  (parked, or moved by a merge) reports on, and `agents()` leaves it out.
  While the window is hidden no read runs, so the tick asks Herdr alone
  (`latchLoops`, `leftLoops`): a loop turns silent when its terminal wears the
  `buvis.loop` label and reports no more. That is tracon left with q. At your
  Ctrl-C and at your Enter the shell takes the label off before the status
  goes, so the label tells the two apart. (`caffeinate` does not die of
  Ctrl-C: it waits for the loop and passes its exit code on, so bash keeps the
  shell function and `_loop_hold` runs. Probed 2026-12-25. A function that
  bash drops some other way leaves the label, and reads as q.) A silent loop
  always gets a mark. A loop whose shell reports gets one only where no row
  can show that shell: its terminal ended with it or has no pane, or the
  sidebar did not run when it stopped. With none of this computer's terminals
  listed (Herdr's list is
  empty until the core answers), a loop on a terminal waits for the next
  read, for 30 s at most. Limits: no mark for a loop that stops in the 10 s
  after a tracon detach, none when another program starts to report on its
  terminal in those 10 s, and none when a core crash replaces its terminal
  while the window stays open. A label of its own that the shell sets at a
  detach (say `buvis.loop.left`), read when the loop stops, would close the
  first two (shell plugin, not done). Never make the shell take `buvis.loop`
  off at a detach: `leftLoops` reads that label.
- The row of a loop that reports nothing takes its pin from the terminal's
  label `herdr.pinned` (`PIN`): `terminal.pin` works on any terminal, and
  `agents()` gives `pinned` only for a terminal that reports.
- A mark goes when the person has been on its terminal and left it (the window
  in front and visible), or when a loop starts on its terminal or in its repo.
  A loop that ran there already takes nothing. A mark whose terminal no tab
  shows stays as a line until a click: the pane was closed (the ddb loop of
  2026-12-25 vanished this way), or the loop began outside Herdr.
- The registry is read at the start, every 10 s while the window shows, and
  when its folder changes (`watchLoops`: a folder watch, so an event and not a
  poll). The rule "polls stop while the window is hidden" holds, and a loop
  that starts and stops behind another window still leaves its mark. The
  first read that finds the registry starts the watch (the read at the start,
  as a rule). Each tick (`loopTick`) starts it again when it is over, also
  while the window is hidden, and reads nothing there: a loop that starts
  while no watch runs and stops before the window shows leaves no mark. A
  watch that Herdr refuses goes to the error log, once for each reason. A
  killed loop leaves its entry and makes no event: the first read with the
  window in view finds it. A loop counts as stopped only on a clear answer:
  its entry is gone, or `ps` exits 1 with no output. A read that gives no
  answer (the folder, an entry, `ps`, a program that does not start) changes
  nothing and goes to the error log, once for each reason. `loops.log` is read
  at each use, never kept: a build that a reload replaced can still write it.
  Rules: `agents.js` from `loopAgents` to `lookAtMarks`. Tests:
  `tests/sidebar-loops.test.mjs`, the loop tests in
  `tests/sidebar-agents.test.mjs`, the last three in `tests/mod-ports.test.mjs`
  (the timers, the block in `render`, its measures against a folder's head and
  a run's row), and `tests/window-hidden.test.mjs`.
- To test loops in the live app without a real loop: `hc run --bg --no-parent
  -- sleep 900`, then a registry entry `{pid, root, ap_dir, started_at}` with
  the pid that `hc get <t>` gives (write it under a name without `.json`, then
  rename it to `<pid>.json`). Use a scratch folder as `root`. Wait a few
  seconds after a save of the mod: the read at the start begins the watch. The
  loop shows with "no tab". Take the entry away, and watch `loops.log` in
  `data/my-space-folders/store.json`. Give `started_at` a date far in the
  future, and the session row in `loop-metrics.jsonl` a later `ts_end`: a real
  loop that gets a usage warning waits for the reset when another entry with
  a live pid is older (`_yield_at_warning` in autopilot's `loop_decision.py`),
  and a probe must never be that entry. The mark of a probe goes with a click
  on its line, or when a second probe starts in the same `root`. Run the
  second one from a process of your own terminal: that terminal reports, so
  the probe leaves no mark. Remove the entries and `hc rm` the terminals
  after the test.
- Every agent row has a state mark and an age (the person, 2026-12-23: a missing
  status is worse than many marks). Reduce noise by fading, never by hiding:
  idle is faint, an unread done fades in steps (`fade` in `comfort.js`).
- A finished agent you are on stays `done` in the sidebar until you leave it;
  a new prompt makes it `working` (asked 2026-12-23). Herdr itself turns it
  `idle` at once, so the tab bar and pane header differ.
- The flat list groups by state, with headings and lines like the folders.
  Each row keeps two lines beside the program icon. The space in its color
  sits above the session in JetBrains Mono. Long names keep both ends.
- The session card opens only from the `i` on a hovered row (a card on hover
  covered the rows below).
- Every session row has an icon (`sessionIcon` in `look.js`; asked 2026-12-29), also loops, the plan runner and shells.
- Rejected by the person: one merged row for a space with one agent; condensed
  fonts.
- Something is always lit for where you are. In a shell pane, both views light
  the agent of that tab. A tab with no agent lights its space row in the tree.
- A right-click on an agent row pins it: Herdr's own pin, `terminal.pin`. A pinned agent stays in view with
  its state off. A pin moves nothing to the top.
- The search box in the header shows only what has all typed words. Ctrl-Q
  `/` puts the keyboard there (asked 2026-12-12; the help stays on Ctrl-Q
  `?`): the popup shows the sidebar when it is hidden, and the command
  `my-space-folders.search` unfolds it from the rail. A space matches by its
  name, repo, branch, machine and folder. An agent matches by its names and
  by its state as a word: `idle`, `working`, `blocked`, `done`, `waiting`,
  `pinned`. Enter goes to the first row. Escape empties the box.
- A blocked helper of a working agent does not make it "need you" for 5
  minutes (fewest interruptions, 2026-12-28); its row shows and stays unfolded.
  Not for the plan runner, which cannot answer its sessions.
- A kept helper that finished and is not looked at makes its parent "need
  you", as a blocked helper does. The walk then goes to the pane of that
  helper.
- The hourglass on a row marks an agent that waits for something else. It is
  the state, in the state column, and the age stays (the person, 2026-12-27). The
  mark is the terminal label `buvis.waiting=<note>`. Such an agent does not
  count as "needs you". The mark goes when the agent works again.
- Finished sessions close by themselves (decided by the person 2026-12-27).
  The Plan panel, wicket and runner tell each worker to run `/close` before
  reporting (`mods/tab-notes/step-task.js`, asked 2026-12-30). The reaper
  (`lib/finished-sessions.mjs`) checks marked tabs (`☰`) after a completion
  report, a tick in the original plan (`buvis.plan-root`), a finished PRD
  or a handoff. A runner can start an independent successor for the same
  step. Leave active workers and pending groups alone. Require no request
  for the person, 10 minutes quiet, no
  background command, subagent or wake-up. Herdr asks the session to run
  `/close` read-only. Only a fresh checker call, matching tool result, receipt
  label and final answer for this question allow the tab to close. A plain yes
  keeps it open. The plan runner never kills a session. A
  space never closes. Every session gets the question once for each state
  (label `buvis.close-asked`). The `reaper` mod runs
  `bin/close-finished.mjs --close` every 5 minutes and keeps the last result in
  shared `reaper.finished` (the agents' sandbox refuses `ps`, so a run from an
  agent finds nothing ready). A verified end-of-step `--request-close` starts
  the same read-only review without the quiet period, after the runner releases
  the tab and it is out of view. Reaper checks these requests every five seconds.
  A standalone `$close` or `/close` from the person (approved 2026-12-30)
  requests the same review for the current tab, even while it is in view.
  Verify the person's command in the transcript. A new message cancels the request.
  For local Kiro V3, match its live process and session lease to exactly one
  saved conversation in the checkout. Verify the checker result and observed
  turn end. Recall opens the saved conversation by ID.
  A report with a `Waiting:` line gets the question too, so a session that handed its
  work on can say yes. A successor in its own tab that does not end with its parent
  is no helper that holds the tab, and Claude's own git watcher is no work
  (2026-12-28). A session that handed its work on closes also with its step or
  PRD open, and without a `Required` line beside `Waiting:` (decided by the
  person 2026-12-29). The proof is an agent session that it started, that does
  not end with it and has started work. For a direct handoff with no completion
  report, the report must say `Waiting:`. The session still answers the question.
  Automation runs stay open. Other tabs without `☰` are eligible only after the
  person's standalone close command.
  A session that still asks stays, with `?` on its row (terminal label
  `buvis.asks=<question>`). `☰` marks a session that works on a step of a plan
  (`☰ step-7`, `☰ 00183-review`). The plan runner and the play icon of
  a step set it, Recall drops it when the person reopens a tab. Agent's notes:
  set it on each tab that you open for a step or PRD of a plan, never on a
  session of the person; from the sandbox give `hc run` the label
  `buvis.step=step-7` and the reaper names the tab; every doubt keeps a session open; close
  the tab, not the agent (`/exit` removes the record that Recall needs to
  bring it back).
- A folder has the same focus button as a space, on hover, in one column just
  left of the fold arrow, which ends each heading (asked 2026-12-14, 2026-12-27).
  In a heading it takes the place of the badge, which ends where the ages of the
  agents end. The `+` of a folder shows just before it, on hover too, as on a
  space (2026-12-27). It shows that folder, open, and nothing else; the
  focus bar (or the button again) shows all. State: `focusFolder`
  (`{machine, id}`), exclusive with `focusSpace`. Spaces that another
  machine's folder takes in do not show in a focused folder.
- The Needs you heading folds the list and keeps its count (`needs.folded`).
  Its bell, label, badge and fold arrow line up with Loops and Automations.
  The badge shows ! for blocked agents or ? for Decisions alone.
- The Automations heading stays above the scrolling list (2026-12-27).
  Earlier decision (2026-12-28): "I'm still not convinced we should have the
  automation sessions in the left sidebar... we have a dedicated panel".
  Since `7541cebc`, a click folds or shows the runs in the tree. Right-click for
  **Open Automations panel**. Its badge is the count of the panel's
  Needs you (failed or missed runs and reports to review). The sidebar reads
  the list with node from `mods/automations/needs-you.mjs`, shows those items
  above the open sessions, and opens the inbox from each item. With no item
  that needs you, the badge counts working runs. The heading
  shows with a run open, or with a count. The panel's SESSIONS fold lists
  open sessions and can close them.
- A folded folder counts its spaces in the most urgent state, and a folded
  helper group counts its helpers by the same rule. Hover for all counts.
- On the macOS rail (76 px) the header has the `+` and a button that unfolds
  the sidebar. The rail has no other way back: the toggle of `workspace-chrome`
  is hidden there because the window buttons fill its row.
- A folder's icon is an emoji or a picture path (`~` or `/` start, ending
  `.png .svg .ico .jpg .jpeg .gif .webp .bmp`), set in Edit folder (field or
  the **Image…** picker; asked 2026-12-14). `loadPic` copies it to
  `.icon-cache/` (`.ico` and `.bmp` become png through `sips`) because
  `image()` reads only under this folder. An emoji sits on a light tint tile
  (`#ffffff24`) so that dark emoji show on solarized dark.
- Do not show the `my-agents` list beside it: the two mods would each set the
  agent order. The priority sort and the "Pinned" group stayed in `my-agents`.

## Worktree plans

Decided by the person 2026-12-11: the plan of open work lives in the worktree,
not in a tab note, so that every tab, every agent and the phone see it.

- The file is `docs/dev/project-management/plans/next-<branch>.md` in the
  checkout (`/` in the branch becomes `-`; no branch: `next.md`). It is a
  Markdown list of steps. A step is done when its box is ticked (`- [x]`) or
  it has `DONE <date>`. `>>>` starts the line of the current step; without
  `>>>`, the first open step is the current one. The rule for agents is in
  `~/.claude/AGENTS.md`, "Worktree plan". The full format and the duties of
  an agent are in `docs/worktree-plan.md`; `mods/tab-notes/plan.test.mjs`
  runs its examples through the parser, so change the two together.
- The format is strict since 2026-12-13 (the person: `2. >>> text` cannot
  work, agents must write `>>> 2. text`). A `>>>` behind the marker is text,
  not the pointer. `lint` in `plan.js` returns one sentence for each line
  that breaks the format. The panel shows them as the chip "N format
  problems" (tooltip: the lines) with `Ask agent`. The pager reports the count.
  `Fix` in the panel puts a `>>>` from behind the marker before it
  (`repair`). Such a `>>>` is drawn as written: Markdown made three quote
  bars of it (the person, 2026-12-13: "I saw verticals").
- The panel scrolls to the current step when it shows the plan of another
  checkout (asked 2026-12-13). A reload of the same plan moves nothing.
- `mods/tab-notes` (the Notes panel) shows the plan of the focused pane's
  checkout: PRD counts, how many commits came after the plan last changed,
  and one row for each step. The person asked for this on 2026-12-11: a box
  to tick, an arrow at the current step, numbers for the order, and an edit
  of one step at a time (pencil: text, Up, Down, Delete), so the structure
  cannot break. The field below adds a step. The pencil in the header opens the whole file for
  headings and notes. The lines indented below a step are its details, for
  example the prompt for its session (asked 2026-12-11): the overview hides
  them, the page icon of the step shows them, the pencil edits them as one
  text, and the copy icon copies the step with its details. Buttons in an
  edit are icons. Text that the person typed in an edit must not get lost:
  a switch to another file and a close write it, an agent's newer file gets
  the edit at the line of the step, and an edit that cannot be written goes
  to the alert log. Each change commits the plan file alone
  (`docs(plan): update worktree plan`, with `--no-verify`, because a
  pre-commit run stashes the tree under working agents). No commit on a
  detached HEAD or when the checkout changed its branch. Outside a project, a
  tab keeps its note in `tab-notes/`.
- The play icon of an open step starts a new agent session on that step
  (asked 2026-12-24: "I need agents selection. Do not reinvent that"). It
  opens the agent popup (`roster`) with no reply key, so the popup starts the
  agent: a new tab in the space of the checkout, else a new space. The task
  is the step as the copy icon gives it, under one line that names the plan
  file and the step. Do not build a second agent list for the panel. Tests:
  `mods/tab-notes/run.test.mjs`; `plan_step_opens_roster` gives the real popup
  what the panel sends.
- `mods/pager` adds the current step to each completion notification.
  Settings > Look > Plan reminders (`plan_reminders` in `layouts/buvis.json`)
  adds plan status to that same notice. It goes to the desktop or phone
  and needs no response. Only the panel's `Ask agent` button sends a prompt.
- `mods/tab-notes/plan.js` is copied byte for byte to `mods/pager/plan.js`,
  because a mod cannot import from another mod's folder. Edit the first, then
  copy it. `mods/tab-notes/plan.test.mjs` compares them.
- A step that waits (asked 2026-12-25: a wait must say what it waits for and
  hold a command that verifies it, clearly in the panel). The line of the step
  ends with `(waiting for <who or what>)`, and its details hold one line
  `Wait check: <command>`. Exit 0: the wait is over. Anything else: the step
  still waits. `ask: <instructions>`: a person makes the check (`false` is the
  older form, with no instructions). `lint` reports a wait without a
  check, so a plan from before that day shows format problems until its
  session adds the checks. The panel draws a clock line below the step (who or
  what, the command, a check icon) and the chip "N steps wait". A check that
  passes ends the wait (the person, 2026-12-27). A manual check is a check too
  (the person, 2026-12-27: "instead of running a command, you will run
  instructions to human operator and they confirm whether succeeded or not. It
  is that simple"): `Wait check: ask: <instructions>` has the same icon, the
  same result line and the same end; its answers are "Succeeded" and "Not yet".
  Give it no look or words of its own ("Ends by hand" was refused). `End wait`
  stays only for a plan fault: no check line, or a command that never runs.
  The icon runs the command on a click only, through `~/bin/run-agent` from
  `/var/empty` with `GIT_DIR=/dev/null` (`probe` in `plan.js`). Agents write
  plans and a mod runs outside the sandbox: never run a check without the
  launcher, and never on a timer. `probe` gives the check a clean environment
  (the `KEEP` list: no login token passes) and refuses a check that a person
  cannot read (`unfit`: more than 300 characters, or a character that is not
  printable ASCII; an allowlist on purpose, because a list of hidden
  characters is never complete). A check gets no controlling terminal: the
  shell line of `probe` stops when `/dev/tty` opens. So `plan.mjs` starts each command in a
  session of its own (`detached`), wicket starts `pocket.mjs` in one, and the
  stand-in for `exec` in a test needs `detached: true` (without it the checks
  refuse in the terminal of a person who runs the tests). `plan.mjs waits`
  and the phone ask `bin/sandbox.mjs` where a check runs: here when the
  process is in the agent sandbox (the home folder
  and `~/bin` both refuse a write with EPERM), else through the launcher, else
  not at all. To try the launcher line from a sandboxed session, start it in
  the session's own project folder: from any other folder a nested launch
  fails with exit 71 (measured 2026-12-25).
  Rules for agents: `docs/worktree-plan.md`, "A step that waits" and duty 8.
- Parallel worktree sessions (asked 2026-12-29) are a Herdr extension until
  migration. Read `docs/worktree-plan.md` before grouping independent steps.
  Keep the shared `run:` and `check:` syntax. Only the runner opens and
  retires a group's trees. The plan checkout is the coordinator. A worker
  commits locally on its own branch and leaves the plan alone. Never group
  work in this home (no Git branch). Check `state.batch` even after Stop.
  Recovery and tests are in `docs/plan-runner.md`, "Parallel groups".
- The plan runner (asked 2026-12-27: runner, judge and panel, "in herdr for
  now and will migrate to ovcaq once it is ready") works through the open steps,
  one agent session for each. It is interim until OVCAQ PRD 00071: keep its
  `run:` and `check:` lines the same as there, and add no capability here that
  belongs there. One exception that the person asked for (2026-12-27): at a
  usage limit a step starts again on the next open agent, at the same level
  (`docs/plan-runner.md`, "A usage limit"). The agents are claude, codex, kiro,
  copilot and pi ("you forgot we also have copilot, kiro and pi", 2026-12-27):
  count all five in a failover design. Pi takes local models or OpenRouter,
  never the usage of GitHub Copilot ("why Pi would take from Copilot usage?
  Let Pi use either local models or my openrouter sub", 2026-12-27). A model of
  this machine goes first for a task that it is likely to finish, and OpenRouter
  is the last route ("Local models use is unrestricted and preferred in case the
  task is likely to be completed by a local model without issues ... it saves my
  money. Openrouter access is a fallback when we need to use a model otherwise
  not available due to limits being reached", 2026-12-28): the level `local` of
  the runner. No agent is the default ("I'm noticing Claude being selected in
  all the cases. You seem biased", 2026-12-28): a step that names no agent
  goes to the next agent of `turns` in the settings, and code decides that,
  not Dredd. Never write "claude by default" in a routing rule. OVCAQ PRD
  00072 carries that rule:
  retire this runner only when its PRDs 00071 and 00072 are done. How it works:
  `docs/plan-runner.md`; settings:
  `plan-runner.json`. It changes the rule "never on a timer" above for itself
  only: while it runs, it runs wait checks and `check:` lines without a click.
  So it must stay in the agent sandbox (`route().direct`, else it refuses). The
  panel still runs a check on a click only. Keep these too: it never answers a
  permission prompt, a step that an agent added waits for Accept, and what
  cannot be undone goes to the decision inbox. In a live trial, give
  the steps `agent: codex` lines: Claude asks for trust in each new folder,
  also below a trusted one (measured 2026-12-27). "Needs you" must lead to the place
  where the person acts (the person, 2026-12-27: a click went to the runner, "it wasn't
  obvious what is needed from me"): each line that waits names the button or the tab.
  The person need not start a check during a run (asked 2026-12-27): a command runs
  again every 5 minutes and its end closes an open question about it, and a manual
  check (`ask:`) raises "Needs you" at once. Keep both, and never let Dredd end
  or wait out a manual check.
  The judge is called Dredd (the person, 2026-12-27) in each text that the person
  reads. The keys `judge` and `judge_calls` stay, because other tools read them.
- Agent's note, 2026-12-11. A save of a mod file reloads the mod while the
  person uses it, possibly with the panel's editor open. Leaving an edit
  never removes a file (`mods/tab-notes/save.test.mjs`); keep that.

## Updates

- `settings.json` has `"updates": "notify"` (2026-12-08): Herdr offers a download, the person decides. Keep it; the person follows changes through these notices.

## Keys

- `keys.json` is edited, so Herdr adds no new default keys. Add them by hand.
- Ctrl-Q opens `mods/prefix` (a tmux-style popup). Its key table is in
  `mods/prefix/main.js`. `m` opens the mods list, `:` the command palette,
  `r` resize mode.
- Ctrl-Q `f` is focus mode (asked 2026-12-14; the person wants it without
  Shift). It hides `sidebar`, `ship-it`, `status-row` and `panel`, and a
  second press shows them again. A block that was hidden before stays hidden.
  The tab bar stays: it keeps the window buttons clear. The saved list is the
  shared key `focus.hidden`. Ctrl-Q `F` toggles the right panel.
- Space switching, as Alt-Tab (asked and confirmed working 2026-12-23,
  `mods/space-switch`; see "Switching spaces").
- The mods list (`MOD_ITEMS`) is mirrored in `mods/prefix/mod.json`
  `palette`. `node --test mods/prefix/palette.test.mjs` fails when they drift.
- Agent's note, 2026-11-24. `keys.json` holds no direct shortcut that opens a
  mod. A new mod gets a Ctrl-Q `m` entry and its palette mirror, not the
  global key that it ships (walkthrough: Ctrl-Q `m` `w`, not cmd-shift-k).

## Switching spaces

`mods/space-switch`, our own mod (not from the gallery). Herdr keeps no
history of visited spaces, so the mod records it.

| Keys | Palette | What happens |
|---|---|---|
| Ctrl-Q Tab | Previous space | Goes to the space used before. Again: comes back |
| Ctrl-Q Shift-Tab | Recent spaces | Cards of the last ten spaces |

- A card shows the state, name, machine (`here` for the shown space), tab,
  branch, agents and the last 5 lines of one terminal: an agent of the shown
  tab, else its first terminal. An agent's input box and footer are cut off
  (`tailOf` in `mru.js`). The text has no colors and is read once, at open.
- The cards open with the previous space selected. `h j k l`, arrows, Tab and
  Shift-Tab move; Enter or a click goes; Esc closes.
- Spaces that were never visited follow the visited ones, in their own order.
  A closed space drops out.
- An empty floating block `space-switch` in `layouts/buvis.json` (and
  `buvis-preview.json`) records the shown space every 300 ms in the shared key
  `space-switch.mru`, which survives restarts. It also answers
  `space-switch.back`. Without the block, a layout has no history and Ctrl-Q
  Tab does nothing.
- The keys are in `mods/prefix/main.js`. Tests:
  `node --test mods/space-switch/mru.test.mjs`.

## The phone

The person connects from an iPhone with Moshi, and asked on 2026-12-23 for two
things: find the right agent, and open a terminal for a new session or for
`warrant`. Moshi's own Herdr view follows the window's selected terminal and
does not have our order, filters or keys.

- `~/bin/wicket` is the phone's list (Python and fzf, about 51 columns). Tests:
  `~/bin/tests/test_wicket.py`. It opens a terminal with `hc attach`, which
  does not follow the window, so it causes no resize on tab switches.
- It has the sidebar's folders, order, filters, focus and pins (asked
  2026-12-24). It copies the rules of `mods/my-space-folders` (`agents.js`,
  `model.js`, `space-focus.js`, `tree.js`) in Python and reads
  `~/.config/herdr-space-folders.json`. Change a rule there: change it in
  wicket too. It reads `.git` files itself and never runs `git`, because a
  repo's config can run commands and wicket is outside the sandbox. Its filter
  is its own (`~/.local/state/wicket.json`), pins are Herdr's.
- Under a folder it groups by project: a checkout space with its worktrees
  (asked 2026-12-24). A new session starts at the top of the checkout or
  worktree, so that the person need not `cd` on the phone.
- On a phone login it swaps fzf's wheel direction (the person, 2026-12-24:
  reversed). A row's search words (project, folder, state) are past the right
  edge of the screen.
- On a phone login Ctrl-Q leaves an agent, not Ctrl-\ (the person, 2026-12-24:
  Ctrl-\ did nothing on the iPhone). wicket gives `hc attach` its own settings
  for that, `~/.config/wicket/herdr-core/config.toml` (`detach_key`). A desktop
  keeps Ctrl-\, because Ctrl-Q opens `mods/prefix` there.
- It must work without taps: Moshi's docs say a tap does nothing by default.
  Moshi's key bar has Ctrl, Esc, Tab and the arrows.
- The last block of `~/.bash_profile` starts it (`--if-phone`) for a login over
  SSH with fewer than 70 columns, or with `MOSHI_CLIENT` set. The width is the
  main sign: this Mac's sshd accepts only `LANG` and `LC_*` from a client.
- It stands in front of the warrant PIN. Keep it in `~/bin`, which agents cannot
  write. It must load no code or commands from this folder.
- "Needs you" is Herdr's rule: the label `herdr.seen` is lower than `turn`.
  After an attach, wicket sets the label, so the window shows the agent as seen.
- Its agent commands copy `programs.json`. Change both together.
- It has the right bar's Plan, Runway and Ship (asked 2026-12-24, in this order).
  `bin/pocket.mjs` makes their screens as data, one JSON request and answer per
  run; its header has the format. It imports the panels' own modules (`tab-notes`,
  `runway`, `ship-it`) with a stand-in for `herdr`, so a changed rule there also
  changes the phone. `LENT` names the functions that a panel does not export:
  rename one, and `node --test bin/pocket.test.mjs` fails.
- wicket runs `pocket.mjs` through `~/bin/run-agent`, because agents can write it,
  and takes only text back. It starts it in `/var/empty` and sends the project's
  folder as a word: run-agent makes its current folder writable, and an agent can
  swap a project folder for a link to `~/bin`. Never start it in a project folder.
  Only Herdr's own folder is an exception (`ask_pocket` says why).
- wicket starts agents and closes a space itself, after the person confirms. A new
  view or row needs no change in wicket; a new kind of effect does. Never let `pocket.mjs` give wicket a command to run.

## Guide

`mods/guide` is the in-app help (asked 2026-12-23): the **?** button in
`my-tabs`, Cmd-/ and Ctrl-Q `?`. The cheatsheet reads `keys.json` and the
Ctrl-Q table at open. The guides are `mods/guide/docs/*.md`.

- **Update the help after every change** (the person, 2026-12-23). This covers
  any change that the person can see or use: a mod, a key, a command, a layout,
  a setting, a script, or how one of them behaves. Update the guide in the same
  change, before you report it done. A new key also goes in the guide's "Quick
  reference". If no guide text changes, say so in the report.
- `node --test tests/guide.test.mjs` fails for a mod that no `covers` line names.
- Do not name a guide `agents.md`: macOS reads it as `AGENTS.md`.

## Rules and decisions of the person

- **Looks are in `docs/ui-design.md`** (the person, 2026-12-27: "maybe we should
  document UI/UX design choices"): colors by meaning, buttons and icons, headings,
  dialogs, waits, the busy ring. Write a new choice about looks there, not here.
- **Errors go to the log.** Call `notify({level: "error"})`; do not draw a
  banner in the mod. `my-toast` records errors and warnings in shared
  `alerts.log`; the status bar count opens it. When you report after an
  `await`, pass `action: {name: "pane.focus", args: {terminal}}` that you
  captured at the start, so "Go to terminal" leads back. `my-status` removes
  the agent alerts of closed sessions (`prune.js`, asked 2026-12-23).
- **No prebuilt binaries from GitHub.** Before you add a mod, search it for
  `curl`, `releases/download`, `.tar.gz`, `fetch(` and installer scripts.
  Cloning source and copying JavaScript mods is accepted.
- **Gemini CLI is retired and uninstalled** (2026-11-28; Google moved its
  users to Antigravity). Gemini models stay reachable through Copilot
  (`copilot --model gemini-...`). Agent's note, checked the same day:
  `"run": []` in `programs.json` no longer hides an agent (`knownAgents()`
  gives the built-in `run` back). To hide an agent, uninstall its program.
- **Autopilot loops stay in the sandbox.** The agent popup's `No sandbox`
  switch does not apply to `autocodex` (the row shows `sandbox only`). The
  unbound starts are for sessions that the person watches. Do not add a
  bypass to `autocodex` or its driver. Decided 2026-11-28.
- **Polls stop while the window is hidden.** A timer that runs a program
  checks `window()?.visible === false` first
  (`node --test tests/window-hidden.test.mjs`). `pager` is the exception: it
  must alert while the window is hidden. Decided 2026-11-24.

## The live window

After every live test, restore the person's view and release mouse and keyboard
control. Submit the completion summary and reset the computer-use session.
If the control indicator persists, flag it immediately and stop sending input.

This is an agent's note, not a rule from the person. The window is the
person's display, and they work in it while agents run. A space or tab
switch, or a dialog, takes their keyboard: their next keys go to the wrong
place. Look with `herdr-app shot`. To see a state that is not on screen,
use a tab of your own and keep the switch as short as you can.

Agent's note, checked 2026-11-25. A Claude session cannot click in the
window: `osascript` has no assistive access (error -1719), and no Herdr
command clicks a mod control. For a native click check, set up the state
(a space of your own, `layout.select`/`layout.show`, test data), then ask
the person to click. The side panel is remembered per space: restore the
panel in each space you touched.

## Traps that `herdr-app check` does not catch

- `h_flex()` centers its children vertically. A `flex_1` child with
  `size_full()` content gets height 0. Add `.items_stretch()` to the row or
  `.h_full()` to the child.
- Rows of `v_virtual_list` may not register handlers; such rows do not draw.
  Use `on_item_click` on the list, or a plain scrolling `v_flex`.
- Write `mod.json` before `main.js`. Herdr docks a folder without `mod.json`
  into the shown layout as a 320 px column. After you delete a mod, remove
  its block from the layouts.
- A hot reload leaves the old `nextCommand()` loop waiting: the first
  `<mod>.<command>` after a save is lost. Send a throwaway command first.
- An `async` method that uses a click's `cx` after an `await` throws
  "cx is no longer valid". Wrap it: `on_click((_e, cx) => cx.spawn(async (cx) => ...))`.
- `exec(cmd, args, {cwd})` rejects with an empty reason when `cwd` is gone.
  Give error text a fallback.
- `fs/promises` reads inside the home folder only. For a path outside it,
  `readFile` throws at once ("outside every granted read root"): it does not
  reject, so a `.catch()` never runs. Read in a `try` with `await`, or through
  `exec` (`tail`, `test -e`: `readOutcome` in the sidebar's `loops.js`). A task
  (`cx.spawn`) that throws ends without a word, also in `herdr-app status`:
  catch in the task and `notify` (`refreshLoops` in the sidebar's `loops.js`).
- `focus()` inside `render` throws. Call it from a timer, a task or a handler.
- Tab and Shift-Tab never reach `on_key_down`: Herdr's focus traversal takes
  them. Bind them with `cx.bind_keys` and handle them with `on_action` in a
  `key_context` (`mods/space-switch`, `mods/prefix`).
- A `"focusable": true` mod gets `"focus"` only from `pane.go`, not when its
  tab opens. `mods/sudoku` (`takeKeyboard`) shows the way to handle that.
- `overlay.close` does not close an `openOverlay({kind: "window"})`. Give a
  window mod its own close command.
- Herdr's JavaScript engine is about 12 times slower than node for compute,
  and long synchronous work is interrupted. Precompute in node or split the
  work across timer ticks.
- One piece of script work in a task or a callback is stopped after about
  0.5 s (measured 2026-12-27: alive at 500 ms, gone before 600 ms). There is
  no error: no throw, no `catch`, no `finally`, nothing in `herdr-app status`.
  The view keeps its last frame. The copy lives on: its timers run and a new
  task runs. Pieces of 250 ms with an awaited command between them all ran.
  The engine parses and hashes a diff at about 75 ms for each MB, so a 7.4 MB
  pull request ended the walkthrough's read. `mods/walkthrough/lib/local-pieces.js`
  shows the split, and `local-start.js` shows a timer that reports a task
  that does not come back.
- `exec` does not obey its timeout while a child of the command holds its
  output open: `sh -c 'sleep 40 & echo started'` with a 5 s timeout answered
  after 40 s.
- A view that waits for commands when it opens names the step that runs and
  gives it a time limit (the walkthrough: 40 s, then an error with Try again).
  On 2026-12-27 the walkthrough's first commands (`git rev-parse`,
  `claude --version`, `defaults read`) got no answer in three of three dialogs
  that the Ship dialog opened in the click that closed it, with two folders,
  before and after the local edits. The cause inside Herdr is not found.
  Measured the same day, all with an answer in less than 0.1 s: the same
  commands in the same folders from a float mod, at the same second as a
  stalled dialog; the walkthrough opened as a window by a float mod (3 times);
  a window opened by a window that closed itself in the same callback (close
  first, and open first). Not measured: a dialog that a closing dialog opens
  (an agent cannot click, and a dialog takes the keyboard). Do not open a
  dialog in the callback that closes another one: ship-it closes the Ship
  dialog and opens the walkthrough 250 ms later from a timer. With that, the
  person's Ship, Read walkthrough worked at 15:36 the same day (the run began
  1.7 s after the dialog opened, with no warning). Which of the two changes
  was necessary is not known. A silent first step runs once more by itself.
  If it happens again, the warning "Walkthrough: the first try got no answer"
  names the command.
- A window (`kind: "window"`) that a float mod with no size opens is not
  drawn (3 shots, 2026-12-27), but its view runs: `init`, timers, `exec` and
  `localStorage`. An overlay gets a new `localStorage` store on each open
  (the overlay id is in its props): read a probe's notes from
  `data/<mod>/store-*.json`, and do not keep state there across opens.
- `herdr-app check` says nothing about a start that returns early under
  `checking()` (the walkthrough's does).
- To run mod code hidden in the live app, copy the sources into a sub-folder
  of a float mod that draws nothing (`mods/last-pane`) and import them from
  its `main.js`. Write the log with `writeTextFile` and pass the text written
  last as `expected` (`null` only creates a file): a log written through
  `exec` is empty when commands do not run. Do not call `handle.focus()` in
  the copy: it takes the person's keyboard. Remove the folder and the import
  afterwards.
- A save does not always load at once. On 2026-12-27 a save of a float mod's
  `main.js` showed no effect for minutes, and the next save of a file in its
  sub-folder loaded both (once it was the other way round). Prove the load
  with an effect before you read a silent log as a result.
- The app stops a render that runs for about 50 ms (measured 2026-12-25: a
  render that spins for 60 ms fails with "interrupted", in `herdr-app check`
  and in the window; one of 50 ms passes; the first render after a reload ran
  100 ms). A stopped render shows "This view could not be re-rendered" over
  the last good frame. The next render that fits clears it. `herdr-app status`
  does not list it: look at a picture (`herdr-app shot`). The sidebar
  (`my-space-folders`) needs about 22 ms for a render with 46 spaces and 41
  agents, and about 0.6 ms more for each space. On 2026-12-25 it stood still
  under that banner for some minutes while test spaces and test runs loaded
  the machine (cause not proven; three tries to repeat it failed). To measure,
  wrap `this.render` of the live copy from a timer, count the renders that
  start and the renders that end (a stopped render runs no `finally`), and
  write the counts to `localStorage`.
- `exec` from a mod uses a non-interactive login shell: tools come from the
  mise shims that `~/.profile` puts on PATH. herdr-core keeps the PATH it
  started with, so in `hc run` use `/bin/sh -lc`.
- After a check passes, look at the mod in the app (`herdr-app shot`). The
  check renders once, without layout.

## Shared code

A mod cannot import from outside its folder, so shared code is copied
(PRD 00009, 2026-12-24).

- Sources: `lib/buvis-lib.js` (copied to `mods/<mod>/buvis-lib.js` in runway,
  ship-it, ship-it-file, ship-it-prs, ship-it-review, ship-it-issues,
  bim-projects, folio, sudoku, roster, tab-notes, and the clones my-worktree, my-space-folders and
  my-pane, which take only `ring`) and `mods/ship-it/data.js` (copied to
  ship-it-prs and ship-it-review).
- Line 1 of a copy is `// sync-lib: copy of <source> sha256:<hash>. ...`.
  **Never edit a copy.** Edit the source, then run `bin/sync-lib`. It updates
  one mod at a time, by one rename per file, and refuses a mod that has an
  edited copy. `bin/sync-lib status` lists every copy; `bin/sync-lib add
  <source> <mod>...` makes a new one.
- A managed source imports no other managed source, so each copy is whole.
- `node bin/local-edits.mjs <mod>` lists a mod's local lines; save a snapshot before a refactoring and verify after
  (`--save <path> <mod>...`, `--verify <path>`; PRD 00013, 2026-12-29). A clone's baseline is its shipped mod,
  a fork's or hmod mod's is the recorded commit in the cache. It never fetches.
- States: `current`, `stale` (source changed, or body right but header hash
  old: sync rewrites it), `edited` (body differs from its header hash, or the
  header is damaged), `orphan` (source gone or path not inside the home).
  After `hmod-merge` touches a copy it is `edited`: delete that file, then
  `bin/sync-lib add <source> <mod>`.
- A side panel draws its frame, header, buttons, badges, chips and rows with
  the kit (PRD 00011, 2026-12-27): `panelFrame`, `panelHeader`, `button`,
  `badge`, `chip`, `listRow`, `statusDot`, `stepRing`, `tint`. Change a look
  in `lib/buvis-lib.js`, then sync: Runway, Issues, PRs and Projects all
  follow. Plan and Automations also share text buttons and the icon builders
  in `lib/panel-icons.js`. Run `bin/sync-lib` after changing either source.
  Which color and which part to take: `docs/ui-design.md`.
- The agent popup is `mods/roster` (PRD 00010, 2026-12-25). Open it with
  `openRoster` of the lib. With `reply`, the choice goes back in that shared
  key as `{ key, unbound, at }`: give each caller its own key
  (`roster.pick.issues`, `roster.pick.prs`), because hidden panels stay alive
  and would all act on one key. Without `reply`, the popup starts the agent.
  Tests: `mods/roster/roster.test.mjs`.
- **An agent picker lists installed agents only** (the person, 2026-12-29:
  "agents not installed shouldn't be shown in any agent selector"). No
  "not installed" rows. A mod with the lib uses `installedAgents(on)`; any
  other filters `knownAgents()` on `a.installed && a.run?.length`. A list
  of programs that Herdr does not know (walkthrough's backends) probes
  each program and keeps the ones that start. The chosen one stays listed.
  This one-line filter is not centralized on purpose: shipped mods are
  replaced on start, forks merge upstream, and `installedAgents` puts
  Claude first, which would reorder `my-new-menu` (decided 2026-12-29).
- `node --test tests/lib-local.test.mjs` fails when a copy drifts. sysup runs
  it after `hmod-merge --auto`. Tests of the tool and the lib:
  `tests/sync-lib.test.mjs`, `tests/lib.test.mjs`.
- Tests load mods through `tests/harness.mjs` (`installHost()`: one loader,
  one fake element tree). Do not add a `registerHooks` call to a test.
  `tests/harness.test.mjs` tests the harness. The host's `when(cond, fn)`
  has no else branch and drops a third argument without a word: the harness
  throws on one. Write two `when` calls.

## Gallery mods

- Update lanes: `bin/hmod` (unedited), `bin/hmod-merge <mod>` (edited, 3-way
  merge), `forks.json` (rewritten here: the ship-it family, reviewer,
  on-screen; merge by hand). `bin/hmod-merge status` shows all lanes.
- Never run `hmod update --force` on an edited mod: it replaces the edits.
- An edit to a gallery mod costs a merge on each upstream release. Prefer the
  mod's own settings or shared state. Keep edits away from lines that
  upstream changes each release (version constants).
- `mods/ship-it/data.js` is the source of the copies in `ship-it-prs` and
  `ship-it-review`: see "Shared code".
- Agent's note, checked 2026-11-24. A mod that starts `claude` itself does
  not go through `run-agent`, so it gets no setup token, and the OAuth login
  it would use expires. Make it start `bin/run-claude-pat` in place of
  `claude` (walkthrough does): the wrapper sets `CLAUDE_CODE_OAUTH_TOKEN`
  from `~/.local/secrets/claude-setup-token` and passes all arguments on.
  Inside an agent session, a nested `claude -p` with the inherited
  environment failed to authenticate; from a clean environment it works.
- Agent's note, checked 2026-11-24. The agent sandbox cannot write `~/.herdr`
  (`sandbox-exec` with the profile: "Operation not permitted"). A Claude hook
  of a mod that keeps its state there does nothing in agent sessions, and
  shows no message. `~/.local/state` is writable.
- Agent's note, 2026-11-25. The rules for the local edits to a gallery mod
  go in `tests/<mod>-local.test.mjs`. sysup runs `tests/*-local.test.mjs`
  after `hmod-merge --auto`, so an unattended merge that breaks an edit fails
  the step. A mod's own update prompt goes around the merge lanes: turn its
  check off (walkthrough: `check: false` in `view.js`).
- Agent's note, 2026-12-01. Core 0.1.23 automatically restarts kept programs
  that support OSC 7577 (Pi does); Claude/Codex recovery still needs Revive's
  `revive.*` labels. After the reboot, most Claude/Codex terminals had none.
  To recover: each terminal's `herdr.context` label starts with its last
  Claude session id (`claude --resume <id>`). Codex tabs: match
  `~/.codex/sessions` rollouts by cwd and first message (`codex resume <id>`).
  Then run `revive.mjs adopt` to record running Claude sessions. Codex only
  records after its hooks are trusted ("Hooks need review" at start).
  Safety net: the `muster` mod (hidden float in `layouts/buvis.json`) runs
  `revive.mjs adopt` every 10 minutes while the window shows, so a Claude
  session the hook missed is recorded soon after it starts. Each catch posts
  a warning ("Muster recorded sessions Revive missed") to `alerts.log`.
  Kiro has no Revive support.

- Agent's note, 2026-12-29 (PRD 00014). The merge lane is revive, file-picker,
  filetree, worktreeinclude, file-icons, walkthrough, agent-summary,
  jig-keep-awake, obsidian and recall (GALLERY.md). A lib import in a gallery mod
  (`import { ring } from "./buvis-lib.js";`) is a new line after the last import:
  never edit an upstream import line. `revive` was 91 upstream commits behind and
  its merge conflicts in five places (Codex teardown, two buttons, imports): it
  stays on the old baseline until someone merges it by hand.

## Tests

Run from this folder with `node --test <file>`:
`tests/*.test.mjs`, `mods/my-worktree/remove.test.mjs`,
`mods/prefix/*.test.mjs`, `mods/folio/*.test.mjs`, `mods/beeline/link.test.mjs`,
`mods/tab-notes/*.test.mjs`, `mods/pager/step.test.mjs`,
`mods/runway/*.test.mjs`, `mods/space-switch/mru.test.mjs`. They load the real
mod code against stand-ins for `herdr`, `gpui-kit` and `gpui-base`. The plan runner:
`lib/plan-runner/*.test.mjs` and `bin/plan-run.test.mjs`.
