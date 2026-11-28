---
default_model: sonnet
model_tier_rationale: transcription - exact git argv, file text, call order and error message given; fake-io tests pin each step
design: skip
eligibility: ls docs/dev/project-management/prds/done/00005-* && ls "$HOME"/git/src/github.com/buvis/agent-plugins/docs/dev/project-management/prds/done/00085-*
---

# Runway lanes write the autopilot scope

Source: user decision 2026-11-24, recorded as finding R1 in `docs/dev/project-management/reviews/00005-runway-lanes-housekeeping-v1-review-01.md`.
Builds on PRD 00005 (`docs/dev/project-management/prds/wip/00005-runway-lanes-housekeeping-v1.md`), which adds New worktree (`openLane`).
Depends on buvis/agent-plugins PRD 00085 (`~/git/src/github.com/buvis/agent-plugins/docs/dev/project-management/prds/backlog/00085-autopilot-worktree-prd-scope-v1.md`), which defines the scope file and makes autopilot selection honour it. The `eligibility:` line keeps this PRD out of the queue until both are in `done/`.

## Overview

### Problem Statement
New worktree on a backlog PRD card creates a lane worktree and moves the PRD into its `wip/`. The worktree also inherits every PRD committed in `master`'s `wip/`. That is allowed, but an autopilot loop in the lane picks the lowest `wip/` number, which can be another PRD. After agent-plugins PRD 00085, a loop honours a per-worktree scope file, and a linked worktree with two or more `wip/` PRDs and no scope file refuses to start. Runway must write the scope file so the lane's loop runs the lane's PRD, and does not stop on the refusal.

### Target Users
The user, who opens lanes from Runway and runs a loop in each.

### Success Metrics
`node --test mods/runway/lane.test.mjs` passes, including `writes_autopilot_scope_after_prd_move`, `spec_lane_writes_no_scope` and `reports_worktree_when_scope_write_fails`.

## Functional Decomposition

### Capability: Lane scope

#### Feature: Write the scope on PRD lanes
- **Description**: A PRD lane's worktree gets a scope file that names the moved PRD.
- **Inputs**: The lane plan (`path`, `to`), the injected `io`.
- **Outputs**: The file at `git rev-parse --git-path autopilot-scope` in the new worktree, with text `<basename>\n`, where `<basename>` is the moved PRD's file name (the last segment of `plan.to`).
- **Behavior**:
  - Runs in `openLane` after the move check passes and before the stale copy is removed. Spec lanes (`plan.from` absent) write nothing.
  - Call `io.git(["rev-parse", "--git-path", "autopilot-scope"], path)`. A non-zero exit, or empty stdout after trim, throws `Could not find the autopilot scope path. Worktree: <path>`.
  - The trimmed stdout is relative to the worktree unless it starts with `/`; join a relative result to `path` with `/`.
  - Call `io.write(scopePath, "<basename>\n")`. A rejection throws `Could not write the autopilot scope (<message>). Worktree: <path>`. The worktree and the moved PRD stay, as with the other failures after `worktree add`.
  - The format is the public contract of agent-plugins PRD 00085: one PRD file name per line. Premise: re-read that PRD's "Scope file" feature at execution; if the path command or format differs from this text, stop and report instead of writing a different format.

## Structural Decomposition

### Repository Structure

```
mods/runway/
├── lane.js          # Maps to: Write the scope on PRD lanes (openLane)
├── main.js          # LANE_IO gains `write`
└── lane.test.mjs    # fakeIo gains `write`; new tests
```

### Module: Lane
- **Maps to capability**: Lane scope
- **Responsibility**: Write the scope file inside `openLane`.
- **Location**: `mods/runway/lane.js`
- **Exports**: `openLane()` - unchanged signature; now also writes the scope on PRD lanes.
New symbols: `writes_autopilot_scope_after_prd_move`, `spec_lane_writes_no_scope`, `reports_worktree_when_scope_write_fails`, `EEXIST`

### Module: Lane I/O
- **Maps to capability**: Lane scope
- **Responsibility**: The real `write` for lanes.
- **Location**: `mods/runway/main.js`
- **Exports**: `LANE_IO.write(path, text)` = `writeTextFile(path, text, null)` (creates the file and rejects if it already exists). Add `writeTextFile` to the existing `"herdr"` import.

## Dependency Graph

### Foundation Layer (Phase 0)
PRD 00005 and agent-plugins PRD 00085 are done (checked by `eligibility:`).
- **Lane I/O**: no dependency inside this PRD.

### Core Layer (Phase 1)
- **Lane**: Depends on [Lane I/O].

### Integration Layer (Phase 2)
None: Runway has no other consumer of the scope.

## Implementation Phases

### Phase 0: Foundation
**Goal**: Lanes can write a file through the injected I/O.

**Tasks**:
- [ ] Add `write: (path, text) => writeTextFile(path, text, null)` to `LANE_IO` in `mods/runway/main.js`, and `write` (records `["write", path, text]`) to `fakeIo` in `mods/runway/lane.test.mjs`. (no deps) - Acceptance: `herdr-app check ~/.config/herdr-app/mods/runway` exits 0.

**Exit Criteria**: `LANE_IO.write` exists and the fake records writes.

### Phase 1: Core
**Goal**: PRD lanes write the scope.

**Tasks**:
- [ ] In `openLane` (`mods/runway/lane.js`), after the move check and before the stale removal, resolve and write the scope as specified, and add the three named tests to `mods/runway/lane.test.mjs`. Premise: the agent-plugins PRD 00085 scope format matches this PRD; otherwise stop and report. (depends on: Phase 0) - Acceptance: `node --test --test-name-pattern "scope" mods/runway/lane.test.mjs` passes.

**Exit Criteria**: `node --test mods/runway/lane.test.mjs` passes once, after the last task.

## Test Strategy

### Critical Scenarios
- **Happy path** (`writes_autopilot_scope_after_prd_move`): git returns `../.git/worktrees/x/autopilot-scope\n` for rev-parse → one write to `<path>/../.git/worktrees/x/autopilot-scope` with `<basename>\n`, after the move and before `remove`.
- **Absolute path** (same test, second case): rev-parse returns `/repo/.git/worktrees/x/autopilot-scope` → the write uses it as is.
- **Spec lane** (`spec_lane_writes_no_scope`): no `rev-parse` call and no write.
- **Error case** (`reports_worktree_when_scope_write_fails`): `write` rejects with `EEXIST` → the error message contains `Worktree: <path>` and `EEXIST`; no `remove` call follows.

## Risks

- **Loops before the controller cutover ignore the file.** Until autopilot runs on the agent-plugins controller, the scope has no effect. The file does no harm in the meantime.
- **A lane opened before this PRD has no scope.** Its loop refuses with the fix command from PRD 00085 (`autopilot scope add <basename>`); Runway does not backfill old lanes.
