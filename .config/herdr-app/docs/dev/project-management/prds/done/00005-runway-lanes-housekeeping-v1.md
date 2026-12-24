---
default_model: opus
model_tier_rationale: moves PRD files between checkouts and creates worktrees outside this repo; step order and recovery decide whether a PRD is lost
eligibility: test -f mods/runway/start.js
---

# Runway lanes and housekeeping: loop, new worktree, un-park, intake start

Source: `docs/dev/project-management/discovery/00002-prd-spec-panel.md` (PRD B2 of four).
Builds on PRD 00002 (`docs/dev/project-management/prds/done/00002-runway-panel-v1.md`) and PRD 00004.
Wave and un-park facts were read on 2026-11-12 from the installed autopilot 0.10.0
(`cli/wave_launch.py`, `references/waves.md`, `references/state-schema.md`).

## Overview

### Problem Statement
After PRD 00004 a card can start one stage in the checkout that owns it. Four
jobs still need a terminal: running the unattended loop, giving one PRD its own
worktree without two checkouts owning it, returning a parked item to the queue,
and turning an intake idea into a spec or PRD.

### Target Users
The owner of this Herdr setup, who wants these four jobs as buttons on Runway cards.

### Success Metrics
- `node --test mods/runway/lane.test.mjs` passes.
- `node --test mods/runway/test.mjs` and `node --test mods/runway/start.test.mjs` still pass.
- `herdr-app check mods/runway` exits 0.

### Scope decisions (discovery open questions, resolved)
- Loop: `autoclaude` cannot be pinned to a PRD (it has no flags; it enters the lowest `wip/`, then the lowest `backlog/`). The button `Run loop (whole queue)` shows only on the pick card (`pickOf`, PRD 00004) in the main checkout on this computer.
- New worktree for a PRD follows `wave launch`: a plain file move, no `git mv`, no commit. The main checkout keeps an uncommitted deletion. The panel requires no clean tree.
- The moved PRD lands in the worktree's `prds/wip/`, which autopilot 0.10.0 checks before `backlog/`. A lane can inherit committed `wip/` PRDs. Autopilot 0.10.0 may pick one of them first. Scoped selection is tracked by agent-plugins PRD 00085 and Runway PRD 00007.
- Coming home is git's job: the branch carries the PRD to `done/` and the merge brings it. The panel never merges.
- `state.json` is gitignored by the plugin's own `.gitignore`, but some branches track it. A new worktree that has one is not started: the lane stops and says so.
- Un-park for a PRD is the documented manual move `hold/` to `backlog/`, done by the panel. A triage stub (frontmatter `ledger_key`) is never un-parked: a human promotes it by writing a PRD.
- Un-park for a spec is a Claude tab with `/specflow:spec-workflow Resume <spec name>`.
- Intake start: `Create a spec for <item name>` where the repo has `.agents/specflow.json`; else Claude with `/elicit-requirements <number>`.
- Spec cards get `New worktree` on branch `feature/specflow-<number>`; no file moves.

## Functional Decomposition

### Capability: Lane rules
Pure planning and a sequencer with injected I/O, so Node tests them without git.

#### Feature: Plan a lane
- **Description**: Names and paths for one item's worktree.
- **Inputs**: `planLane(card, repo, home)`; `repo` = `{ name, main, branches, worktrees }` from the PRD 00002 snapshot.
- **Outputs**: `{ branch, path, from, to, stale }` or `{ error }`.
- **Behavior**:
  - PRD: `branch` = `feature/<number>-<slug>`, `slug` = file name without number, without `-v<N>` and `.md`. Spec: `feature/specflow-<number>`.
  - `path` = `<home>/git/src/worktrees/<repo.name>/<branch with every run of characters outside [A-Za-z0-9._-] as one dash>`.
  - PRD only: `from` = `<repo.main>/docs/dev/project-management/prds/backlog/<file>`, `to` = `<path>/docs/dev/project-management/prds/wip/<file>`, `stale` = `<path>/docs/dev/project-management/prds/backlog/<file>`. link-ok: runtime paths in the target repo
  - Errors, first match: card is not in `backlog` of the main checkout (PRD) → `Only a backlog PRD in the main checkout can move`; `branch` is in `repo.branches` → `Branch <branch> exists; use its chip`; a worktree already has `path` → `Worktree <path> exists`.

#### Feature: Open a lane
- **Description**: Create the worktree, move the PRD, verify, in that order.
- **Inputs**: `openLane(plan, io)`; `io` = `{ git(args, cwd), exists(path), move(from, to), remove(path), mkdir(path) }`, each async; `git` resolves `{ code, stderr }`.
- **Outputs**: Resolves `{ path, branch }`. Throws `Error` with one of the messages below.
- **Behavior**:
  1. `io.exists(plan.from)` false (PRD only): throw `The PRD is no longer in the backlog; nothing changed`.
  2. `io.git(["worktree", "add", "-b", plan.branch, plan.path, "HEAD"], <main>)`. Non-zero: throw `Could not create the worktree: <last stderr line>; nothing changed`.
  3. `io.exists(<path>/docs/dev/project-management/autopilot/state.json)` true: throw `The new worktree has a tracked state.json. The PRD did not move. Worktree: <path>`. link-ok: runtime path in the target repo
  4. Spec: done. PRD: `io.mkdir` the `wip` folder, `io.move(plan.from, plan.to)`.
  5. Verify `io.exists(plan.to)` and not `io.exists(plan.from)`. Else throw `The PRD move did not complete. Check <from> and <to>`. Nothing is deleted on this path.
  6. `io.exists(plan.stale)`: `io.remove(plan.stale)` (the branch's own checked-out copy; with step 4 it reads as a rename on the branch).
  - A module flag refuses a second lane while one runs: `A lane is already opening`. It clears in a `finally`.

#### Feature: Decide the housekeeping action
- **Description**: The extra button a parked or idea card gets.
- **Inputs**: `actionFor(card, frontmatter, env)`; `env` = `{ specflow: boolean }` (the repo has `.agents/specflow.json`).
- **Outputs**: `{ label, kind: "move" | "agent", task?, disabled?, tip? }` or null.
- **Behavior**:
  - Parked PRD with `ledger_key` in frontmatter: `{ label: "Un-park", disabled: true, tip: "Triage stub: promote it by writing a PRD" }`.
  - Parked PRD: `{ label: "Un-park", kind: "move" }`.
  - Parked spec: `{ label: "Resume", kind: "agent", task: "/specflow:spec-workflow Resume <spec name>" }`.
  - Idea, `env.specflow` true: `{ label: "Create spec", kind: "agent", task: "/specflow:spec-workflow Create a spec for <item name>" }`.
  - Idea, else: `{ label: "Elicit", kind: "agent", task: "/elicit-requirements <number>" }`.
  - Any other card: null.

### Capability: Lane UI
The four buttons.

#### Feature: New worktree button
- **Description**: `New worktree` on backlog PRD cards owned by the main checkout and on spec cards owned by the main checkout; local repos only.
- **Inputs**: a click.
- **Outputs**: A new space in the worktree with Claude started there.
- **Behavior**: `planLane`; an `error` is a toast. Else `openLane` inside `cx.spawn` with `io` built on `exec` (`git`, `test -e`, `mv`, `rm`, `mkdir -p`). The card shows the busy ring until it settles. Success: `run("space.new", { folder: path, tab: "<number> Claude", argv: <claude run>, task })`, `task` = `startFor(card, claude, { pick: <card file name>, on: null, specflow }).task` from PRD 00004's `mods/runway/start.js` (`/autopilot:run-autopilot <file>` for a PRD, `/specflow:spec-workflow Continue spec <spec name>` for a spec), so command text stays in `mods/runway/start.js`; then reload. A thrown error: `notify({ title: "Runway", body: message, level: "error" })`. No Claude installed: the lane still opens, the space starts a shell, and a toast says `Claude is not installed; the worktree is ready`.

#### Feature: Loop button
- **Description**: `Run loop (whole queue)`.
- **Inputs**: a click on the pick card of a local main checkout.
- **Outputs**: `run("tab.new", { space?, folder: <checkout>, name: "autoclaude", argv: ["autoclaude"] })`, in the checkout's space when one exists (as PRD 00004 opens tabs).
- **Behavior**: Shown only when the checkout is the local main checkout and the card's file name equals `pickOf(checkout)`.

#### Feature: Un-park and intake buttons
- **Description**: Run `actionFor`'s result.
- **Inputs**: a click.
- **Outputs**: A file move or a Claude tab.
- **Behavior**: `move`: `exec("mv", [<checkout>/docs/dev/project-management/prds/hold/<file>, <checkout>/docs/dev/project-management/prds/backlog/<file>], { on })`, then `test -e` on the new path; a miss is the toast `Un-park did not complete for <file>`; then reload. `agent`: the PRD 00004 tab start with Claude and `task`; without Claude the button is disabled with tip `Needs Claude Code`. link-ok: runtime paths in the target repo

## Structural Decomposition

### Repository Structure

```
mods/
└── runway/
    ├── lane.js           # Maps to: Plan a lane; Open a lane; Decide the housekeeping action
    ├── lane.test.mjs     # Node tests for lane.js
    └── main.js           # Maps to: New worktree button; Loop button; Un-park and intake buttons (existing file, edited)
```

### Module: runway lane rules
- **Location**: `mods/runway/lane.js`, `mods/runway/lane.test.mjs`
- **Maps to capability**: Lane rules
- **Responsibility**: Lane names, the move sequence and its checks, housekeeping actions. Imports nothing.
- **Exports**:
  - `planLane(card, repo, home)` - names and paths, or an error
  - `openLane(plan, io)` - async; the sequence
  - `actionFor(card, frontmatter, env)` - the housekeeping button
- New symbols: `planLane`, `openLane`, `actionFor`, `mods/runway/lane.js`, `mods/runway/lane.test.mjs`, `plans_feature_branch_and_worktree_path_for_prd`, `plans_specflow_branch_for_spec`, `refuses_prd_outside_main_backlog`, `refuses_existing_branch`, `moves_prd_into_worktree_wip_and_removes_stale_copy`, `changes_nothing_when_worktree_add_fails`, `keeps_prd_in_main_when_worktree_has_state_json`, `reports_both_paths_when_move_is_incomplete`, `refuses_second_lane_while_one_opens`, `clears_busy_flag_after_failure`, `spec_lane_moves_no_file`, `triage_stub_cannot_be_unparked`, `parked_prd_unparks_by_move`, `parked_spec_resumes_through_specflow`, `idea_creates_spec_where_specflow_is_configured`, `idea_elicits_elsewhere`
- New symbols: `backlog`, `wip`, `ledger_key`, `autoclaude`, `env.specflow`, `plan.from`, `plan.to`, `plan.stale`, `plan.branch`, `plan.path`, `repo.branches`, `repo.name`, `repo.main`, `io.exists`, `io.git`, `io.move`, `io.remove`, `io.mkdir`, `slug`, `move`

### Module: runway panel
- **Location**: `mods/runway/main.js`
- **Maps to capability**: Lane UI
- **Responsibility**: Draw the buttons, build `io` on `exec`, report results.
- **Exports**: unchanged (`default class Runway`)

## Dependency Graph

### Foundation Layer (Phase 0)
No dependencies - built first.

- **runway lane rules**: `planLane`, `openLane`, `actionFor` and their tests

### Core Layer (Phase 1)
- **runway panel**: Depends on [runway lane rules, PRD 00004's `mods/runway/start.js`]

### Integration Layer (Phase 2)
- None. The panel is already in the layout.

## Implementation Phases

### Phase 0: Foundation
**Goal**: A tested lane sequence that never loses a PRD.

**Tasks**:
- [ ] Write `mods/runway/lane.js` and `mods/runway/lane.test.mjs` with a fake `io` over an in-memory file set (no deps). Premise: PRD 00004 is built, so `mods/runway/start.js` exports `pickOf`; re-check at execution, and if it does not hold, skip and report, never force - Acceptance: `node --test mods/runway/lane.test.mjs` passes `plans_feature_branch_and_worktree_path_for_prd`, `plans_specflow_branch_for_spec`, `refuses_prd_outside_main_backlog`, `refuses_existing_branch`, `moves_prd_into_worktree_wip_and_removes_stale_copy`, `changes_nothing_when_worktree_add_fails`, `keeps_prd_in_main_when_worktree_has_state_json`, `reports_both_paths_when_move_is_incomplete`, `refuses_second_lane_while_one_opens`, `clears_busy_flag_after_failure`, `spec_lane_moves_no_file`, `triage_stub_cannot_be_unparked`, `parked_prd_unparks_by_move`, `parked_spec_resumes_through_specflow`, `idea_creates_spec_where_specflow_is_configured`, `idea_elicits_elsewhere`

**Exit Criteria**: The 16 named tests pass and `rg -c "from \"herdr\"" mods/runway/lane.js` finds nothing.

### Phase 1: Core
**Goal**: The four buttons.

**Tasks**:
- [ ] Edit `mods/runway/main.js`: `New worktree`, `Run loop (whole queue)`, and the `actionFor` button (depends on: Phase 0) - Acceptance: `rg -c "openLane|planLane|actionFor" mods/runway/main.js` prints 3 or more, `rg -c "git\", \[\"(merge|push|commit)" mods/runway/main.js` finds nothing, `rg -c "run-autopilot|Continue spec" mods/runway/main.js` finds nothing, and `herdr-app check mods/runway` exits 0

**Exit Criteria**: `herdr-app check mods/runway` exits 0.

### Phase 2: Integration
**Goal**: Nothing new to wire.

**Tasks**:
- [ ] Run every runway test file together (depends on: Phase 1) - Acceptance: `node --test mods/runway/test.mjs mods/runway/start.test.mjs mods/runway/lane.test.mjs` exits 0

**Exit Criteria**: The three test files and `herdr-app check mods/runway` exit 0. No test and no task opens a real lane: the sequence runs against the fake `io` only.

## Test Strategy

### Critical Scenarios
- **Happy path**: backlog PRD `00067-engram-plugin-v1.md` in main → Expected: branch `feature/00067-engram-plugin`, path ends `worktrees/<repo>/feature-00067-engram-plugin`, calls in order: exists, worktree add, exists state, mkdir, move, exists to, exists from, exists stale, remove stale. link-ok: fixture name
- **Edge case**: the worktree checkout has no copy of the PRD (it was never committed) → Expected: no `remove` call.
- **Edge case**: spec card → Expected: worktree add only; no move.
- **Error case**: `worktree add` exits 128 → Expected: `Could not create the worktree: …; nothing changed`, no move.
- **Error case**: the new worktree has `state.json` → Expected: the PRD stays in main; the message names the worktree.
- **Error case**: after `move`, the source still exists → Expected: `The PRD move did not complete. Check <from> and <to>`, no `remove`.
- **Error case**: parked PRD with `ledger_key` → Expected: disabled button with the triage tip.

## Risks

- **The main checkout keeps an uncommitted deletion until the branch merges**: the same state `wave launch` leaves. Git may refuse the later merge until `git checkout -- <path>` restores the file (unverified). Mitigation: the success toast names the file; the PRD 00002 card shows the worktree as owner meanwhile.
- **Stale backlog copies in the new worktree**: it checks out every committed backlog PRD. Mitigation: the lane's PRD sits in `wip/`, which autopilot enters first; PRD 00002's ownership rule keeps the other cards with the main checkout. Never run the loop in a lane worktree: the loop button shows on the pick card, and the lane's Claude tab runs one session.
- **A failure after `worktree add` leaves an empty worktree**: Mitigation: the error names the path; the worktree chip and `my-worktree`'s remove action clear it. Nothing is deleted automatically.
- **Hot reload during a lane stops the task mid-sequence**: Mitigation: every step is checked by the next; the PRD is in exactly one of two named paths.
- **`autoclaude` is a bash function**: local only, in the interactive shell of the new tab.
- **Un-park commits nothing**: by design; autopilot's next handoff commits the store paths.
