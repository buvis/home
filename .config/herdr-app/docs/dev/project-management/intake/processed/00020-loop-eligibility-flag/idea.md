# Flag a repo or worktree that can take a loop

Status: processed, specced as PRD 00020. Recorded 2026-12-25.

## Outcome (2027-01-02)

Put passive, read-only loop-candidate and restriction hints in Runway (`mods/runway/`), not in the sidebar Loops block (`mods/my-space-folders/loops.js`). PRD 00020 (`docs/dev/project-management/prds/backlog/00020-runway-loop-candidate-hints-v1.md`) specs the change. Plan step 38 runs it.

### Live comparison on this Mac (measured 2027-01-02)

44 repositories are listed in `~/.config/gita/repos.csv` and 25 linked worktrees live under `~/git/src/worktrees/*/*`. `~/.claude/autopilot-loops/` held 0 active loop files and `loops.log` held 0 unseen stopped loops.

1. **Free checkout** (`tbouska/bobiste` on `master`: 0 `wip`, 6 `backlog` starting with `00001-restore-deploy-quality-gate-v1.md`, no `eligibility:` line, no `plans/next*.md`, no space or terminal; `tbouska/playground` on `master`: 1 `wip` `00009-format-interop-wokwi-geometry-v1.md`, 9 `backlog`, no plan, no active terminal; `buvis/claude-agoge` on `master`: 0 `wip`, 8 `backlog` starting with `00072`, idle shell `t3rp`, `state.json` still pointing at completed `done/00071-*`, and open `plans/next-master.md` steps 11-18; `buvis/engram` on `master`: 0 `wip`, 1 `backlog` `00028` with a four-call `gh api` `eligibility:` command and open `plans/next-master.md`):
   - **Runway** (`mods/runway/main.js:460-482,755-768`): `All repos` already scans all 44 `repos.csv` roots and their linked worktrees (shipped 2026-11-15 in `a8bbc58b`, superseding Option D's "Runway reads one repo today" objection). It draws `Implement` on `bobiste`, `playground`, `claude-agoge` and `engram` alike, with no candidate badge, no warning that `claude-agoge` is governed by `next-master.md`, and no header distinction that `engram` `00028` has an unverified `eligibility:` command (`blockedIn` in `main.js:133-136` skips only `waits` and `held`).
   - **Loops** (`mods/my-space-folders/loops.js:296-301`): `loopBlock()` returns `null` when no loop runs or stopped unseen. It never reads `repos.csv`, checkouts without a space (`bobiste`), or `prds/`.
2. **Busy checkout** (`buvis/claude-plugins`: active `plan-runner` `t3hv` `working` + child `t3m2`, 1 `backlog` `00009`; `buvis/agent-skills`: two Codex sessions `t3sc` `blocked` and `t3sy` `working`, 5 `backlog`; `buvis/claude-checkup`: 1 `wip` `00042`, active `kiro-cli` `t3n0` `working` + `plan-runner` `t3t5` `blocked`; linked worktree `~/git/src/worktrees/claude-strunk/compat-coverage`: 1 `wip` `00032`, active `kiro-cli` `t3sx` `working`):
   - **Runway**: does not read `~/.claude/autopilot-loops/`, `terminals()` or `agents()`. It still draws an enabled `Implement` button on `claude-plugins`, `agent-skills` and `claude-checkup`, inviting a loop launch on top of active sessions, and ignores linked worktrees in `renderRepoHeader` (`card.main` only, `main.js:757-758`) and `.git/.../autopilot-scope` (`openLane` in `lane.js:37-65`).
   - **Loops**: shows only registered `autoclaude`/`autocodex` loops (capped at `SHOWN = 8`, `loops.js:97`). None of `claude-plugins`, `agent-skills`, `claude-checkup` or `compat-coverage` appears there.
3. **Attended-only home and restricted repositories** (`~/.config/herdr-app` and `~/.claude`: `snap.git === false`, bare-tracked in `~/.buvis`, `~/.config/herdr-app` has 6 `backlog` and active `plan-runner` `t3t0` + `t3t1`, `~/.claude` has 1 `wip` `00193` and 15 held `backlog`; `buvis/claude-autopilot`: listed in `plan-runner.json` `refuse_repos`, frozen; `buvis/container-images`: `master` is PR-only, loops run in worktrees only):
   - **Runway**: omits non-git folders from `All repos`; in `This repo`, `snap.git === false` hides `Implement` (`main.js:757`) and disables `/autopilot:run-autopilot` in Roster (`"autopilot needs a git repository; use direct"`, `start.js:89-95`), but shows no `attended only` badge and does not enforce `refuse_repos` (`claude-autopilot`) or `worktree_only_repos` (`container-images` on `master`).
   - **Loops**: shows nothing.

### What a read-only poll can and cannot prove

A poll must never run `autopilot select` (runs `eligibility:` shell commands and mutates `state.json`), must never execute an `eligibility:` command, and must not run `git status` across polled repositories.

- **Provable read-only in Runway's refresh** (only while `panelShown("runway")` and `window()?.visible !== false`, 30s in `This repo`, 120s in `All repos`):
  - **Locality and git root**: `snap.on === null` and `snap.git` (`mods/runway/read.js:52-56`).
  - **Repo policy**: `refuse_repos` (`["claude-autopilot"]`) and optional `worktree_only_repos` (`["container-images"]` on `checkout.main`) in `${appHome()}/plan-runner.json` (`lib/plan-runner/settings.mjs:21`).
  - **Live occupancy**: active loop files in `~/.claude/autopilot-loops/*.json` verified with `kill -0 <pid>` (matched by `root` or checkout path), local `terminals()` carrying label `buvis.loop`, `plan-runner` terminals, and local `agents()`/`terminals()` with `cwd` at or inside the checkout whose status is `working` or `blocked`.
  - **Autopilot pause and halt files**: marker files (`pause-requested`, `paused-by-operator`, `park-requested`, `state-write-failed`, `.review-gate-failed`) and `state.json` when `state.prd` is not already in `buckets.done` (`claude-agoge` proved `state.json` keeps the last completed PRD name until the next run) and `phase === "paused"`, `next_phase === "paused"`, `pause_reason`, `cap_pause_reason`, or `stall_reason.stalled` in `{"subagent_prompt_overrun", "escalation_exhausted"}`.
  - **Git checkout state and lane scope**: `branch === null` (detached HEAD from `git worktree list --porcelain`), `.git` in-progress markers (`MERGE_HEAD`, `CHERRY_PICK_HEAD`, `REVERT_HEAD`, `BISECT_LOG`, `rebase-merge`, `rebase-apply`), `.git/.../autopilot-scope` (`mods/runway/lane.js:63`), and linked-worktree ambiguity (`!checkout.main && !autopilotScope && buckets.wip.length > 1`, matching `agent-plugins` PRD 00085). A linked worktree with `0 wip` and no `autopilot-scope` holds inherited `backlog/` copies owned by `main` (`ownPrd` in `model.js:62-75`) and is not a separate loop lane.
  - **Branch plan**: open outer steps in `docs/dev/project-management/plans/next-<branch-with-dashes>.md` (or `plans/next.md` when `git === false`), parsed read-only with the step grammar of `mods/tab-notes/plan.js:8-18`.
  - **Static PRD pick and static `eligibility:`**: `wip/` first (filtered by `autopilot-scope`, never gated by `eligibility:`), else lowest `NNNNN-*.md` in `backlog/` (filtered by `autopilot-scope` and excluding PRDs owned by another checkout) where `conditionOf` + `lookWait` (`mods/runway/model.js:158-246`, `main.js:126-162`) is absent or proven satisfied by file checks (`test -f`, `done/` check). `false` is `held`; unsatisfied file checks are `waits`.
- **Not provable in a read-only poll (stay unknown until explicit start)**:
  - Shell `eligibility:` commands (`wait.kind === "check"`, such as `engram` `00028` calling `gh api`), unless the user already clicked `checked at Build` in the current session.
  - Dirty tracked/untracked files outside `docs/dev/project-management/` and `docs/dev/tmp/` (checked by `autopilot enter` and `autocodex` when a loop starts).
  - Machine memory (`vm_pressure_level`), shared five-hour usage windows and held provider routes (`bin/agent-off.mjs`), plugin drift against source, folder trust prompts (PRD 00021), and processes started outside Herdr and `~/.claude/autopilot-loops/`.

### How restrictions, unknowns and candidates appear

Runway renders one passive status badge per checkout lane (main checkout in `renderRepoHeader`, plus any linked worktree that owns `autopilot-scope` or `wip/` PRDs). Precedence is **restriction > unknown/caution > candidate > none**:

1. **Restrictions** (hide `Implement` on that checkout; for `refuse_repos` and `worktree_only_repos` on `main`, also disable the loop row in `openRoster` with the same reason):
   - `attended only` (`snap.git === false`, e.g. `~/.config/herdr-app`, `~/.claude`)
   - `loops disabled` (`refuse_repos`, e.g. `claude-autopilot`)
   - `worktree only` (`worktree_only_repos` on `main`, e.g. `container-images`)
   - `loop running · <driver>` (live entry in `~/.claude/autopilot-loops/` or `buvis.loop`)
   - `busy · <program>` (`plan-runner` or `working`/`blocked` agent terminal in checkout)
   - `paused · <reason>` / `halted · <reason>` (autopilot marker file or `state.json` pause/halt)
   - `git <op>` / `detached HEAD` / `needs scope` (open git operation, detached HEAD, or linked worktree with 2+ `wip/` PRDs and no `autopilot-scope`)
2. **Unknowns and cautions** (never called `loop candidate`; `Implement` remains human-callable where local git allows, and `pickDriver` repeats the caution below the driver rows):
   - `remote` (`snap.on !== null`: local loops only, `Implement` hidden)
   - `status unknown` (read error on loop registry, settings, or malformed `state.json`)
   - `plan open · <NNNNN>` (matching `plans/next-<branch>.md` has an open step, e.g. `claude-agoge`, `gems`)
   - `check needed · <NNNNN>` (next `backlog/` pick has an unverified `wait.kind === "check"` command, e.g. `engram` `00028`)
   - `branch <name> · <NNNNN>` (`main` checkout is not on `master` or `main`)
3. **Candidate**:
   - `loop candidate · <NNNNN>` (or `loop candidate · wip <NNNNN>` when resuming `wip/`, e.g. `bobiste` `00001`, `playground` `00009`). Hover tooltip states what passed and what runs only at start (dirty tree, memory/quota, plugin checks).

### Non-authority rule and answers to open questions

- **No authority to start**: a candidate badge is passive, non-clickable text for the person only. Neither Runway's poll, `plan-runner`, nor any agent may start `autoclaude`, `autocodex`, or `/autopilot:run-autopilot` because a checkout shows `loop candidate`. Starting still requires the person's click on `Implement` or `Build` and passes through Roster and the loop's own startup gates.
- **Open questions settled**:
  1. Checkouts: all local `repos.csv` roots and their linked worktrees in `All repos`, plus the focused folder (including non-git PM homes) in `This repo`.
  2. Click behavior: the badge itself does nothing; `Implement` opens the existing Claude (`autoclaude`) / Codex (`autocodex`) picker with no silent default.
  3. Repo rules: `refuse_repos` and `worktree_only_repos` live in `plan-runner.json` so Runway and `plan-runner` share one local policy table.
  4. Attended-only and worktree-only checkouts: shown explicitly as `attended only` and `worktree only`.
  5. Machine room: left to the person and the sidebar's running-loop count / usage-window blocks; the poll runs no quota or memory probes.
  6. Remote machines: local checkouts only (`remote` badge when `snap.on !== null`).
  7. Vocabulary: use `loop candidate` (never `ready` or `queued`), keeping Loops strictly for active and unseen-stopped loops until any future port verb (`intake 00003`) unifies Flight Board status.

- Decided: Put read-only loop-candidate and restriction badges in Runway (`Option D` + `plan-runner.json` repo rules from `C`), not in `loops.js` (`Option A`). Why: Runway already scans `repos.csv` in `All repos`, owns `pickOf`/`conditionOf`/`Implement`, and avoids a third copy of selection rules while keeping sidebar Loops focused on running and stopped loops. Undo: revert PRD 00020 or move its pure `checkoutHint` model to a shared command once `agent-plugins` ships a status verb (`intake 00003`).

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
