---
design: skip
default_model: opus
model_tier_rationale: multi-source checkout classification rule and new checkoutHint contract across Runway and plan-runner settings
---

# Runway read-only loop candidate hints

Source: docs/dev/project-management/intake/processed/00020-loop-eligibility-flag/idea.md

## Overview

### Problem Statement

Runway (`loadAll` and `renderRepoHeader` in `mods/runway/main.js:460-482,755-768`) already scans every repository in `~/.config/gita/repos.csv` and its linked worktrees, while the sidebar Loops block (`loopBlock` in `mods/my-space-folders/loops.js:296-301`) shows only running and unseen-stopped loops. Neither panel tells the person which checkouts can take a loop, which are busy or restricted, and which have unknowns that a read-only poll cannot prove:

1. **Free checkouts look identical to governed or unverified ones.** On 2027-01-02, Runway drew the same Implement header on tbouska/bobiste (clean `master`, unconditional PRD 00001), buvis/claude-agoge (next-master.md owns PRDs 00072-00079), and buvis/engram (PRD 00028 has a network eligibility check), because `blockedIn` (`mods/runway/main.js:133-136`) skips only `waits` and `held`.
2. **Busy and paused checkouts still offer Implement.** Runway does not read `~/.claude/autopilot-loops/`, `terminals()`, `agents()`, or autopilot marker files, so buvis/claude-plugins, buvis/agent-skills, and buvis/claude-checkup keep an enabled Implement button while plan-runner or interactive agents work there. `renderRepoHeader` (`mods/runway/main.js:755-763`) also checks `card.main` only, ignoring linked worktrees and `.git` `"autopilot-scope"` files (`openLane` in `mods/runway/lane.js:37-65`).
3. **Attended-only folders and restricted repositories are unmarked.** In `This repo`, non-git project-management homes (`snap.git === false`, such as `~/.config/herdr-app`) hide Implement without naming attended-only status, and Runway ignores `refuse_repos` in `plan-runner.json` (claude-autopilot) and repositories whose loops belong in linked worktrees only (container-images on `master`).

### Target Users

The person choosing where to start `autoclaude` or `autocodex` (unverified library claim) from Runway without spending an agent session on an ad-hoc repository survey.

### Success Metrics

- Every local checkout lane in Runway renders a deterministic passive badge in precedence order (`restriction > unknown > candidate > none`) with zero calls to `autopilot select` (unverified library claim), zero eligibility command executions during polling, and zero `git status` calls.
- Implement is hidden on restricted, busy, and paused checkouts, `/autopilot:run-autopilot` is disabled in `startFor` for `refuse_repos` and `worktree_only_repos` on `main`, and `pickDriver` displays caution text when an open branch plan or unverified eligibility check exists.
- Candidate badges carry no click action and grant no authority to start a loop.
- `herdr-app check ~/.config/herdr-app/mods/runway` and `node --test mods/runway/test.mjs mods/runway/read.test.mjs mods/runway/start.test.mjs mods/runway/ui.test.mjs mods/runway/lane.test.mjs lib/plan-runner/settings.test.mjs tests/guide.test.mjs` pass.

## Functional Decomposition

### Capability: Read-only checkout facts

Collect deterministic checkout, loop-registry, terminal, and policy facts during Runway's existing refresh without mutating repository state or executing `eligibility:` commands.

#### Feature: Checkout git and marker facts
- **Description**: Extend `snapshot` in `mods/runway/read.js` to read git operation state, `autopilot-scope`, autopilot marker files, and the checkout's matching branch plan in the single per-checkout shell pass.
- **Inputs**: Checkout `path`, `branch`, `main`, and `git` from `gitTrees` (`mods/runway/read.js:51-62`).
- **Outputs**: Per-checkout fields `gitOp` (`"rebase" | "merge" | "cherry-pick" | "revert" | "bisect" | null`), `autopilotScope` (trimmed string or `null`), `markers` (array of present marker names from `pause-requested`, `paused-by-operator`, `park-requested`, `state-write-failed`, `.review-gate-failed`), `planFile` (`next-<branch-with-dashes>.md` or `next.md`), `planText` (file contents or `""`), and `stateError` (boolean when `state.json` exists on disk but fails `JSON.parse`).
- **Behavior**: Resolve `$gd` with `git rev-parse --git-dir` inside `SCRIPT` (`mods/runway/read.js:9-15`) when `git === true` (using `--no-optional-locks` from `READ`), inspect `$gd` files directly (`rebase-merge`, `rebase-apply`, `MERGE_HEAD`, `CHERRY_PICK_HEAD`, `REVERT_HEAD`, `BISECT_LOG`, `autopilot-scope`), check marker files under `docs/dev/project-management/autopilot/`, and read the matching branch plan file (`plans/next.md` when `git === false`, else `plans/next-${branch//\//-}.md` when `branch` is non-null). Never call `git status`, `autopilot select` (unverified library claim), or any PRD `eligibility:` command.

#### Feature: Local loop and session occupancy
- **Description**: Read active local loops and working or blocked Herdr terminals so Runway recognizes busy checkouts without polling while hidden.
- **Inputs**: `~/.claude/autopilot-loops/*.json` on the local machine (`on === null`), plus Herdr `terminals()` and `agents()` (`herdr.d.ts:124-156`).
- **Outputs**: `loopState` (`{ ok: true, loops: Array<{ root, cwd, driver, pid }> } | { ok: false }`) and `busyCheckouts` map (mapping checkout path to `{ kind: "loop" | "busy", who }`).
- **Behavior**: Read `~/.claude/autopilot-loops/*.json` and check live PIDs with `kill -0` in one shell call per refresh when `on === null`. Also inspect local `terminals()` and `agents()`: a terminal with label `buvis.loop` marks `kind: "loop"`, a live terminal running `bin/plan-run.mjs` at or inside a checkout marks `kind: "busy", who: "plan-runner"`, and an agent at or inside a checkout with `status` in `["working", "blocked"]` marks `kind: "busy", who: agent.program?.name || agent.app || "agent"`. Match paths by longest checkout prefix so a linked worktree session does not mark `main` busy.

#### Feature: Repository loop policy
- **Description**: Read `refuse_repos` and optional `worktree_only_repos` from `${appHome()}/plan-runner.json` and validate both in `checkSettings`.
- **Inputs**: `${appHome()}/plan-runner.json` read via `readTextFile` in Runway and validated by `checkSettings` in `lib/plan-runner/settings.mjs`.
- **Outputs**: `{ ok: true, refuseRepos: string[], worktreeOnlyRepos: string[] } | { ok: false }`.
- **Behavior**: `checkSettings` (`lib/plan-runner/settings.mjs:7-22`) accepts optional `worktree_only_repos` when it is an array of non-empty strings (default `[]` when omitted) and sets `"worktree_only_repos": ["container-images"]` in `plan-runner.json` alongside `"refuse_repos": ["claude-autopilot"]`. Missing `plan-runner.json` defaults to empty lists; invalid JSON returns `{ ok: false }` so Runway shows `status unknown` instead of guessing.

### Capability: Loop candidate and restriction hints

Classify each checkout lane from pure data and render passive badges and Implement guards in Runway.

#### Feature: Checkout hint classification
- **Description**: Pure `checkoutHint` function in `mods/runway/model.js` computes one verdict per checkout lane without I/O.
- **Inputs**: Checkout snapshot (`main`, `branch`, `gitOp`, `autopilotScope`, `markers`, `state`, `stateError`, `buckets`, `planFile`, `planText`), repo snapshot (`repo`, `on`, `git`), policy (`refuseRepos`, `worktreeOnlyRepos`, `ok`), occupancy (`loop`, `busy`, `loopsOk`), owned PRD cards for that checkout, and session-verified `checked` map (`mods/runway/main.js:163`).
- **Outputs**: `{ tier: "restricted" | "unknown" | "candidate" | "none", label: string | null, tip: string | null, pick: string | null, allowImplement: boolean, driverTip: string | null }` (or `null` when `tier === "none"`).
- **Behavior**:
  - Linked worktrees (`!checkout.main`) with `buckets.wip.length === 0` and `!checkout.autopilotScope` return `tier: "none"` unless occupied or paused (their `backlog/` copies belong to `main` per `ownPrd` in `mods/runway/model.js:62-75`).
  - Evaluate **restrictions** first (`tier: "restricted", allowImplement: false`):
    1. `!snap.git` -> `attended only` (`"Not a git checkout; run work attended or via plan-runner"`).
    2. `snap.on === null && refuseRepos.includes(snap.repo)` -> `loops disabled` (`"Listed in plan-runner.json refuse_repos"`).
    3. `snap.on === null && checkout.main && worktreeOnlyRepos.includes(snap.repo)` -> `worktree only` (`"Listed in plan-runner.json worktree_only_repos; start loops in a worktree"`).
    4. Active loop on checkout or repo root -> `loop running · <driver>`.
    5. Active plan-runner or `working`/`blocked` agent in checkout -> `busy · <who>`.
    6. Any `markers.length > 0` or `state` whose `state.prd` is not in `buckets.done` and has `phase === "paused"`, `next_phase === "paused"`, `pause_reason`, `cap_pause_reason`, or `stall_reason?.stalled` in `["subagent_prompt_overrun", "escalation_exhausted"]` -> `paused · <reason>` (or `halted · <reason>` for `state-write-failed`, `.review-gate-failed`, and `stall_reason`).
    7. Non-null `gitOp` -> `git <gitOp>`; `snap.git && !checkout.branch` -> `detached HEAD`; `!checkout.main && !checkout.autopilotScope && checkout.buckets.wip.length > 1` -> `needs scope`.
  - Next evaluate **unknowns and cautions** (`tier: "unknown"`):
    1. `snap.on !== null` -> `remote` (`allowImplement: false`, `"Loops start on this Mac only"`).
    2. `!policy.ok || !loopsOk || checkout.stateError` -> `status unknown` (`allowImplement: false`, `"Could not read loop registry, settings, or state.json"`).
    3. Compute `pick` for this checkout: `wip` first (matching `autopilotScope` prefix when set), else lowest `NNNNN-*.md` in `backlog` owned by this checkout (matching `autopilotScope` when set) whose static eligibility (`conditionOf` + `lookWait`) is not `held` and not an unsatisfied `waits` file check. If no `pick` exists, return `tier: "none"`.
    4. `hasOpenPlanStep(checkout.planText)` (outer step matching `PARTS` and `DONE` in `mods/tab-notes/plan.js:8-18` without `[x]`/`[X]` or trailing `DONE`) -> `plan open · <NNNNN>` (`allowImplement: true`, `driverTip` naming `planFile`).
    5. `pick` is in `backlog` with `wait.kind === "check"` not yet passed in `checked` -> `check needed · <NNNNN>` (`allowImplement: true`, `driverTip` stating eligibility was not run in the poll and runs at start).
    6. `checkout.main && !["master", "main"].includes(checkout.branch)` -> `branch <branch> · <NNNNN>` (`allowImplement: true`, `driverTip` keeping `pickDriver`'s non-default branch warning).
  - Otherwise return `tier: "candidate"`, `label: "loop candidate · " + (inWip ? "wip " : "") + <NNNNN>`, `allowImplement: true`, `driverTip: null`, and `tip` naming the checkout and noting that dirty-tree, memory/quota, and plugin gates still run at start.

#### Feature: Passive badges and Implement guard
- **Description**: Render passive checkout badges in `mods/runway/main.js`, wire Implement and Roster guards in `mods/runway/start.js`, and document the badges in `mods/runway/help.js` and `mods/guide/docs/runway.md`.
- **Inputs**: `checkoutHint` result per checkout lane on `snap`.
- **Outputs**: Non-clickable badge element in `renderRepoHeader` (and a compact lane row below it for any linked worktree whose `checkoutHint` has `tier !== "none"`), guarded Implement button, and Roster loop-row disablement on restricted checkouts.
- **Behavior**:
  - Badges use `div()` with `.tooltip(hint.tip)` and **no** `.on_click(...)`. Neither Runway's poll nor any caller auto-starts a loop from `tier === "candidate"`.
  - Implement renders on a checkout lane only when `hint.allowImplement === true` and `hint.pick !== null`. Clicking Implement passes that checkout (`main` or scoped linked worktree) and `driverTip` into `pickDriver`.
  - In `startFor` (`mods/runway/start.js:65-95`), disable the `/autopilot:run-autopilot` row when the card's checkout fails `refuse_repos` or `worktree_only_repos` on `main`, showing the restriction reason as `tip`.

## Structural Decomposition

### Repository Structure

```
mods/runway/
├── model.js             # Maps to: Checkout hint classification
├── read.js              # Maps to: Checkout git and marker facts, Local loop and session occupancy, Repository loop policy
├── start.js             # Maps to: Passive badges and Implement guard
├── main.js              # Maps to: Local loop and session occupancy, Passive badges and Implement guard
├── help.js              # Maps to: Passive badges and Implement guard
├── test.mjs             # Pure model tests for checkoutHint and hasOpenPlanStep
├── read.test.mjs        # Reader tests for gitOp, markers, autopilotScope, planText, loopState, loopPolicy
├── start.test.mjs       # Roster guard tests for refuse_repos and worktree_only_repos
└── ui.test.mjs          # Header badge, linked-worktree lane row, and non-clickable candidate tests
lib/plan-runner/
├── settings.mjs         # Maps to: Repository loop policy
└── settings.test.mjs    # Settings validation tests for worktree_only_repos
plan-runner.json         # worktree_only_repos policy entry
mods/guide/docs/
└── runway.md            # Maps to: Passive badges and Implement guard
tests/
└── guide.test.mjs       # Guide coverage verification
```

### Module: runway model
- **Location**: `mods/runway/model.js`, `mods/runway/test.mjs`
- **Maps to capability**: Loop candidate and restriction hints
- **Responsibility**: Parse checkout listing output, detect open branch-plan steps, and classify a checkout lane into `restricted`, `unknown`, `candidate`, or `none` with zero I/O.
- **Exports**:
  - `parseListing()` - parses `@gitop`, `@scope`, `@markers`, and `@plan` sections alongside PRD and intake buckets
  - `hasOpenPlanStep()` - returns true when branch-plan text has an open outer step
  - `checkoutHint()` - computes the deterministic checkout verdict and Implement guard
- **New symbols**: `hasOpenPlanStep`, `checkoutHint`, `driverTip`, `loopsOk`

### Module: runway read
- **Location**: `mods/runway/read.js`, `mods/runway/read.test.mjs`
- **Maps to capability**: Read-only checkout facts
- **Responsibility**: Read per-checkout git/marker/plan state, local `~/.claude/autopilot-loops` entries, Herdr terminal occupancy, and `plan-runner.json` loop policy without side effects.
- **Exports**:
  - `snapshot()` - includes `gitOp`, `autopilotScope`, `markers`, `planFile`, `planText`, and `stateError` on each checkout
  - `loopState()` - reads live local entries from `~/.claude/autopilot-loops`
  - `loopPolicy()` - reads `refuse_repos` and `worktree_only_repos` from `${appHome()}/plan-runner.json`
  - `busyCheckouts()` - maps checkouts to live loops, plan-runner, and `working`/`blocked` Herdr agents
- **New symbols**: `loopState`, `loopPolicy`, `busyCheckouts`, `gitOp`, `autopilotScope`, `planFile`, `stateError`, `refuseRepos`, `worktreeOnlyRepos`

### Module: runway ui
- **Location**: `mods/runway/main.js`, `mods/runway/start.js`, `mods/runway/help.js`, `mods/runway/start.test.mjs`, `mods/runway/ui.test.mjs`
- **Maps to capability**: Loop candidate and restriction hints
- **Responsibility**: Render passive checkout badges and scoped linked-worktree lane hints, guard Implement and Roster's loop row, and explain badge meanings in Runway help.
- **Exports**:
  - `startFor()` - disables `/autopilot:run-autopilot` on `refuse_repos` and `worktree_only_repos` main checkouts
  - `renderHelp()` - documents `loop candidate`, `check needed`, `plan open`, `attended only`, and restriction badges
  - `Runway` - renders passive badges and guarded Implement controls

### Module: plan-runner settings
- **Location**: `lib/plan-runner/settings.mjs`, `lib/plan-runner/settings.test.mjs`, `plan-runner.json`
- **Maps to capability**: Read-only checkout facts
- **Responsibility**: Validate optional `worktree_only_repos` in `plan-runner.json` and record `container-images`.
- **Exports**:
  - `checkSettings()` - validates `worktree_only_repos` when present
- **New symbols**: `worktree_only_repos`

### Module: runway docs
- **Location**: `mods/guide/docs/runway.md`, `tests/guide.test.mjs`
- **Maps to capability**: Loop candidate and restriction hints
- **Responsibility**: Document loop-candidate, unknown, and restriction badges and the non-authority rule in the user guide.
- **Exports**:
  - `mods/guide/docs/runway.md` - updated `## Implement` section

## Dependency Graph

### Foundation Layer (Phase 0)
No dependencies - built first.

- **plan-runner settings**: Validates `worktree_only_repos` and updates `plan-runner.json`.
- **runway model**: Pure `parseListing` extensions, `hasOpenPlanStep`, and `checkoutHint`.

### Core Layer (Phase 1)
- **runway read**: Depends on [runway model, plan-runner settings].

### Integration Layer (Phase 2)
- **runway ui**: Depends on [runway model, runway read].
- **runway docs**: Depends on [runway ui].

## Implementation Phases

### Phase 0: Foundation
**Goal**: Establish policy validation and pure checkout-hint classification with unit tests before touching host readers or UI.

**Tasks**:
- [ ] Extend `checkSettings` in `lib/plan-runner/settings.mjs` to validate optional `worktree_only_repos` as an array of non-empty strings, and add `"worktree_only_repos": ["container-images"]` to `plan-runner.json` (no deps) - Acceptance: `node --test lib/plan-runner/settings.test.mjs` passes with tests accepting omitted or valid `worktree_only_repos` and rejecting non-array or empty-string entries.
- [ ] Extend `parseListing` and add `hasOpenPlanStep` and `checkoutHint` in `mods/runway/model.js` covering all restriction, unknown/caution, candidate, `state.prd` in `buckets.done`, and linked-worktree `autopilotScope` rules (no deps) - Acceptance: `node --test mods/runway/test.mjs` passes with unit cases for free candidate (bobiste shape), stale completed `state.json` + open plan (claude-agoge shape), unverified `check` eligibility (engram shape), busy/loop/paused/marker/gitOp restrictions, attended-only non-git folder, `refuse_repos`, `worktree_only_repos` on `main` vs linked worktree, and read-error `status unknown`.

**Exit Criteria**: `node --test lib/plan-runner/settings.test.mjs mods/runway/test.mjs` passes.

### Phase 1: Core
**Goal**: Read git/marker/plan facts, local loop registry, Herdr occupancy, and `plan-runner.json` policy without side effects.

**Tasks**:
- [ ] Extend `SCRIPT`, `checkout`, and `snapshot` in `mods/runway/read.js` to populate `gitOp`, `autopilotScope`, `markers`, `planFile`, `planText`, and `stateError` without calling `git status` or running any eligibility command, and add `loopState`, `loopPolicy`, and `busyCheckouts` (depends on: Phase 0) - Acceptance: `node --test mods/runway/read.test.mjs` passes with fixture tests covering rebase/merge markers, `.git` worktree `"autopilot-scope"`, `state.json` parse failure (`stateError: true`), dead vs live loop PIDs, longest-prefix checkout matching for linked worktrees, and zero calls to `git status` or `autopilot select` (unverified library claim).

**Exit Criteria**: `node --test mods/runway/read.test.mjs` passes.

### Phase 2: Integration
**Goal**: Render passive hints and Implement / Roster guards in Runway and update help and guide docs.

**Tasks**:
- [ ] Update `startFor` in `mods/runway/start.js` so `/autopilot:run-autopilot` is disabled with a clear `tip` when the checkout matches `refuse_repos` or `worktree_only_repos` on `main` (depends on: Phase 1) - Acceptance: `node --test mods/runway/start.test.mjs` passes with cases for refused repos, worktree-only `main` vs linked worktrees, and normal git checkouts.
- [ ] Wire `loopState`, `loopPolicy`, `busyCheckouts`, and `checkoutHint` into `mods/runway/main.js` (`refresh`, `loadAll`, `renderRepoHeader`, and `pickDriver`) and update `mods/runway/help.js`: render non-clickable badges, show compact lane rows for scoped/active linked worktrees, hide Implement when `!hint.allowImplement`, and pass `driverTip` into `pickDriver` (depends on: Phase 1) - Acceptance: `node --test mods/runway/ui.test.mjs` passes verifying passive badges have no click handler, Implement hides on busy/restricted/paused checkouts, `plan open` and `check needed` cautions reach `pickDriver`, and scoped linked worktrees render their own lane hint.
- [ ] Document checkout badges, cautions, restrictions, and the non-authority rule in `mods/guide/docs/runway.md` (depends on: Phase 1) - Acceptance: `rg -n "loop candidate" mods/guide/docs/runway.md` matches and `node --test tests/guide.test.mjs` passes.

**Exit Criteria**: `herdr-app check ~/.config/herdr-app/mods/runway` exits 0 and `node --test mods/runway/test.mjs mods/runway/read.test.mjs mods/runway/start.test.mjs mods/runway/ui.test.mjs mods/runway/lane.test.mjs lib/plan-runner/settings.test.mjs tests/guide.test.mjs` passes.

## Test Strategy

### Critical Scenarios
- **Happy path**: Local git checkout on `master` with unconditional `00001` in `backlog/`, no open `next-master.md`, no active loop or working terminal, and `state.json` either absent or pointing at a PRD already in `done/` -> Expected: passive badge `loop candidate · 00001` with no `on_click`, and `Implement` enabled.
- **Edge case**: Checkout on `master` has `00072` in `backlog/` and an open step in `plans/next-master.md`, or `00028` with an unverified `eligibility:` command -> Expected: badge renders `plan open · 00072` or `check needed · 00028` (never `loop candidate`), zero `eligibility:` commands run during refresh, and `pickDriver` displays the caution below the driver choices.
- **Error case**: `~/.claude/autopilot-loops` or `plan-runner.json` fails to parse, or a checkout is non-git (`~/.config/herdr-app`), in `refuse_repos` (`claude-autopilot`), on `main` in `worktree_only_repos` (`container-images`), or has a `working` agent -> Expected: badge renders `status unknown`, `attended only`, `loops disabled`, `worktree only`, or `busy · <who>`, and `Implement` is not rendered.

## Risks

- **Selection rules can drift when `agent-plugins` changes autopilot's selector**: Keep all classification in pure `checkoutHint` (`mods/runway/model.js`) with a stable verdict object so a future read-only status verb from the `agent-plugins` port (`intake 00003`) can replace the reader without changing Runway's UI.
- **External processes outside Herdr and `~/.claude/autopilot-loops` are invisible to Runway**: Label positive hints `loop candidate` (never `ready`), state the unchecked gates in the badge tooltip, and rely on the loop's own startup checks (`_register` (unverified library claim), dirty-tree check, memory/plugin gates) as the authoritative guard.
