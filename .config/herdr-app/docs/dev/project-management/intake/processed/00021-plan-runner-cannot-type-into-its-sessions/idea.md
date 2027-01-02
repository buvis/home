# The plan runner cannot type into its sessions

Status: processed, specced as PRD 00021. Recorded 2026-12-27 by an agent, during the "Needs you" fix.

## Outcome (2027-01-02)

Two needs are still open. PRD 00021
(`prds/backlog/00021-runner-start-prompts-and-resume-replies-v1.md`) specs
both of them. Plan step 37 runs it.

Trial, 11:32 to 11:44 CET. Each plan had one step with a `check:` that fails
the first time and then tests for `greeting.txt`:

- **Session without a tab** (runner started with no space, Codex, a worktree
  that Codex trusts). The check failed at 11:37:29, and the runner typed the
  message (`replied`). The session finished, the check passed and the run
  finished at 11:38:02. Replies, the retry and completion work without a tab.
- **Session in a tab** (Codex, a trusted worktree). The check failed and the
  runner asked in Decisions ("Tell the session what Dredd proposes?") at
  11:37:37. `hc send` and `hc keys` to that terminal were refused by the relay
  ("t3sn is a kept terminal, and those get no text from the sandbox"). The
  session and the run stayed open, with one launch. The person answered 1 at
  11:41:59. The step was done at 11:42:26.
  The run logs of this Mac show the same path for 12 proposals since
  2026-12-28. All 12 were resolved (median 9.6 minutes), and 3 waited 170,
  693 and 1645 minutes. So a refused reply keeps the session. Unattended,
  each reply waits for the person.
- **Kiro in a new folder** (Kiro 3.14, `agent: kiro claude-sonnet-5.5 high`).
  Kiro showed "Trust this workspace?" with no status (`status: null`). The
  run said "starts" for 3 minutes. Then it ran the check at the prompt, and
  at 11:42:38 it asked about a failed check without a word about trust. The
  person trusted the folder in the tab (11:43). The session went on, the
  question closed itself, and the step was done at 11:43:39. Codex in a new
  scratch repository did the same ("Trust this folder?", asked at 11:36:02).
  The agent did not answer any trust prompt and typed nothing into one.
- **Session without a tab at a trust prompt** (not run, on purpose). After
  the start window, `say` would call `hc send` (paste, then Enter). The relay
  allows that for a terminal that is not kept. At the Codex prompt "1. Trust
  and continue" is selected, so Enter would trust the folder for the person.
  The runner was stopped before the window ended. Source: `say` and `reply`
  in `lib/plan-runner/watch.mjs` and `host.mjs`, and the screen of t3sh.

Still needed, in PRD 00021: (1) never type into a session that reports no
status, name the trust prompt in the question, and know Kiro's trust before
the start (`~/.kiro/workspace-roots/<sha256(cwd)[:16]>/permissions.yaml`);
(2) option 1 below, resume with the words, but only after a proposal has
stayed unanswered for 30 minutes. The relay refusal stays as it is, and trust
stays with the person.

Decided: option 1 (resume) over option 2 (sessions with no tab). Why: option
2 sessions are invisible (the trial's no-space session had no tab and no
sidebar entry), and they are the path that could trust a folder. Undo: drop
the resume part of PRD 00021.

The trial's trees, branches and sessions were removed. Kiro's trust record
for the removed worktree stays, as the person set it
(`~/.kiro/workspace-roots/38b247dddb8b2649`).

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
