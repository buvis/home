# The plan runner cannot type into its sessions

Status: new. Recorded 2026-12-27 by an agent, during the "Needs you" fix.

## Problem

The runner answers a session through `hc send` and `hc keys` (`reply` in
`lib/plan-runner/host.mjs`). The relay of the agent sandbox refuses both for a
kept terminal (`check_typing` in `~/bin/hc-relay`, PRD 00187, changed
2026-12-27). Herdr keeps each terminal that shows as a tab, and the runner
starts each session as a tab. So no text of the runner arrives.

Seen live 2026-12-27 in the run of `~/.claude`: from 16:09 on, 3 replies to step
11 were refused, and at 16:12 the runner ended that session.

Since 2026-12-28 the person pastes nothing: Decisions types their answer into the
tab, on their click, and the words of the judge are a question with Yes and No. A
refused reply never ends a session. What is left: at night such a session waits for
the person.

What stopped working:

- A reply of the judge, and the message that a `check:` failed. Each refused try
  counts as a reply. After 3 the runner ends the session and starts a new one,
  so the work in the context of the first one is lost.
- An answer in Decisions to a question of an open session. Since 2026-12-27 the
  runner sends the person to the tab of the session instead.

The refusal is on purpose: when the program of a kept terminal is lost, the core
puts a shell of the user in its place, and text would run there. Do not work
around it.

## Options

1. Resume with the words (recommended: tabs stay, and the relay stays as it is).
   The runner ends the session and starts it again as `claude --resume <id>
   "<words>"` or `codex resume <id> "<words>"`. The label `revive.session` has
   the id of a Claude session.
   - Good: the context of the session stays.
   - Bad: a new terminal for each reply, and a permission given for one session
     is asked again.
   - Ugly: it depends on the resume of each agent program.
2. Sessions with no tab: started without the `herdr.*` labels, they are helpers
   of the runner in the sidebar, and a click peeks at them.
   - Good: the relay lets the runner type.
   - Bad: a session is no tab any more, and "Needs you" must learn to peek.
   - Ugly: a helper is not brought back after a restart of the core.
3. No replies: the person pastes the words of the judge into the tab. (Built
   2026-12-27.)
   - Good: no new code path.
   - Bad: each unfinished session waits for the person.
   - Ugly: the runner is of little use at night.

## Also: Kiro's trust prompt (2026-12-28)

Kiro asks to trust each new folder, also with `--trust-all-tools`, and reports no
status at that prompt. The session of step 6 (gems backlog worktree) stood there
from 15:47 to 22:05, and Decisions cannot answer it. Seen twice (the trial folder
`turn-trial-kiro` too). To decide: how the runner tells this before the start, or
names it in its question. Do not trust a folder for the person.

Check: a live trial in a scratch folder where a `check:` fails once and the
session then gets the message and finishes the step.
