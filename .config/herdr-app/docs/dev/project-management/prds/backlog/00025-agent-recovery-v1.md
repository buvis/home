---
default_model: opus
model_tier_rationale: Exclusive ownership, reset timing and equivalent recovery across hosts require judgment.
---
# Resume interrupted agent workflows safely

Source: User decision on 2026-12-30 and docs/dev/project-management/reviews/agent-launch-limits-2026-12-30.md.
Start after PRD 00024 in a fresh attended session. Review independently in a separate context.

## Overview

### Problem Statement
A batch coordinator can exhaust its host while another compatible host is available.
A provider reset can also exceed the six-hour default wait. Exiting then leaves the
workflow without a coordinator. Starting a second queue could repeat work or lose review evidence.

### Target Users
The operator leaving an approved PRD or batch unattended across session and quota boundaries.

### Success Metrics
- A compatible alternate resumes the same work once, without changing scope or resetting a budget.
- A long provider hold releases the running process within its configured cap. An eligible deferred run resumes once after reset.
- Paused, denied, expired, ambiguous and already owned work produces zero replacement launches.

## Functional Decomposition

### Capability: Preserve one workflow

#### Feature: Identify the next safe action
- **Description**: Establish which phase can continue and who owns it.
- **Inputs**: Checkout, branch, batch and PRD identity, current phase, scope, receipts, outstanding processes, existing guards and remaining budgets.
- **Outputs**: Verified continuation, completed work or a recorded reason to stop.
- **Behavior**: Use the installed state readers and phase gates. Reconcile an interrupted session before replay. Preserve uncommitted changes. A missing receipt never counts as success. Never restart a completed phase, start a second queue or broaden a one-shot request.

#### Feature: Choose an equivalent coordinator
- **Description**: Use the dispatch decision from PRD 00024 at a safe boundary.
- **Inputs**: Authorized hosts, role, tier, effort, caller restrictions, available routes and verified workflow state.
- **Outputs**: Current host, compatible alternate, a quota wait or a terminal stop.
- **Behavior**: Prefer the original host when available. Change hosts only when the target enforces every source and target guard. Preserve model diversity, review slots, sandbox, approvals, cost and wall limits. Explicit host constraints stay binding. A refusal of permission cannot trigger a switch.

### Capability: Resume after a quota wait

#### Feature: Defer and reclaim eligible work
- **Description**: Keep long quota waits out of live sessions.
- **Inputs**: Verified continuation, known reset, current owner, pause and stop state, configured limits.
- **Outputs**: One durable local wake-up or a clear stop reason.
- **Behavior**: Release slots and the live owner before waiting. Use the existing wait cap for the active wait. A deferred wake must honor all absolute deadlines and consumed budgets. Never turn a hard stop into a new allowance. Recheck holds, checkout, ownership and gates at wake. A longer hold moves the wake. Unknown resets and indefinite manual marks cannot authorize timed guesses.

#### Feature: Recover after interruption
- **Description**: Reconcile duplicate wakes and crashes around handoff.
- **Inputs**: Durable workflow state, pending wake, live session evidence and recorded attempt.
- **Outputs**: One owner and one fresh session, or a safe stop with evidence.
- **Behavior**: Use the normal launcher with the original placement and phase labels. Preserve the fresh build-to-review boundary, every required lens, rework limits and evidence. Keep independent work running. Suppress stale wake-ups after completion, cancellation or a change of scope.

## Structural Decomposition

### Repository Structure
Paths are relative to buvis/home. The installed Autopilot package is a read-only dependency.

```text
.config/autocodex/adapter.py
.config/autocodex/guard_loop.py
.config/autocodex/availability.py
.config/autocodex/driver.py
.config/autocodex/host.md
.config/autocodex/README.md
.config/autocodex/test_adapter.py
.config/autocodex/test_availability.py
.config/autocodex/test_integration.py
.config/autocodex/test_provider_routing.py
.config/bash/plugins/development.plugin.bash
.config/herdr-app/bin/plan-run.mjs
.config/herdr-app/lib/plan-runner/engine.mjs
.config/herdr-app/lib/plan-runner/engine.test.mjs
.config/herdr-app/mods/guide/docs/plans.md
```

### Module: Workflow ownership
- **Maps to capability**: Preserve one workflow
- **Responsibility**: Check state, owner, phase evidence and remaining limits before a change of host.
- **Exports**: Existing registration and state gates in ~/.config/autocodex/adapter.py:414-451. Recheck the installed loop's corresponding gates at implementation time.

### Module: Coordinator routing
- **Maps to capability**: Preserve one workflow
- **Responsibility**: Match constraints and reserve the right to continue at one safe boundary.
- **Exports**: The guarded launcher and coordinator adapter, using the shared decision from PRD 00024.

### Module: Deferred recovery
- **Maps to capability**: Resume after a quota wait
- **Responsibility**: Arrange one durable wake, reconcile state and pass the same work to the selected host.
- **Exports**: Existing loop entry points in ~/.config/bash/plugins/development.plugin.bash:391-479 and the planner's session handoff. Keep wake metadata machine-local.

## Dependency Graph

### Foundation Layer (Phase 0)
- **Workflow ownership**: Depends on the shared decision from PRD 00024. No local prerequisite.

### Core Layer (Phase 1)
- **Coordinator routing**: Depends on Workflow ownership.

### Integration Layer (Phase 2)
- **Deferred recovery**: Depends on Workflow ownership and Coordinator routing.

## Implementation Phases

### Phase 0: Foundation
**Goal**: Establish a single verified continuation.

**Tasks**:
- [ ] Recheck current entry points, state writers, budgets, locks and review gates (depends on: PRD 00024). Acceptance: Document the compatibility matrix in the host guide. Run `pytest -q test_adapter.py` in Autocodex with competing owners, changed state, stale evidence and completed work. Skip and report obsolete paths.
- [ ] Preserve the original invocation and consumed budgets (depends on: ownership checks). Acceptance: `pytest -q test_integration.py` round-trips batch, single review and scoped one-shot fixtures without widening scope. No prompt or credential enters wake metadata.

**Exit Criteria**: The same evidence gives the same next action on restart. Conflicting evidence blocks launch.

### Phase 1: Core
**Goal**: Resume on a compatible host at a verified boundary.

**Tasks**:
- [ ] Enforce the matrix in both directions (depends on: Phase 0). Acceptance: `pytest -q test_provider_routing.py` exercises both directions with explicit allowed and refused cases. At least one compatible transfer runs end to end using stub launchers. Assertions cover the exact model, effort, sandbox, permissions, remaining costs and time.
- [ ] Preserve the review handoff (depends on: matrix). Acceptance: `pytest -q test_integration.py` requires a fresh session, every selected review lens, correct provider receipts and no duplicate build. Denials, missing evidence and pause markers prevent dispatch.

**Exit Criteria**: A provider outage can move eligible work once. An incompatible handoff cannot run.

### Phase 2: Integration
**Goal**: Recover automatically when the next authorized host becomes available.

**Tasks**:
- [ ] Implement durable quota deferral and cancellation (depends on: Phase 1). Acceptance: `pytest -q test_availability.py test_integration.py` advances a fake clock through a hold longer than the active wait cap, restart, extension, expiry and duplicate wakes. Assert one resumed attempt, no occupied slot during deferral and no launch beyond a hard deadline.
- [ ] Verify planner ownership and document recovery (depends on: deferral). Acceptance: From the Herdr home, `node --test lib/plan-runner/engine.test.mjs` covers simultaneous planner and loop wake-ups, matching phase labels, cancellation and another checkout that stays runnable.

**Exit Criteria**: Run all adapter and planner tests and check the guide. Independently review crash recovery, permissions, cost and review evidence before rollout.

## Test Strategy

### Critical Scenarios
- **Happy path**: A held coordinator hands the same phase to an eligible host and keeps its original limits.
- **Edge case**: Kill the supervisor before and after ownership transfer. Deliver a duplicate wake. Verify one owner, one attempt and unchanged evidence.
- **Error case**: Change the active PRD, deny a tool, exhaust the budget or pause during a wait. Every case stops before a substitute starts.

## Risks
- **Repeated side effects**: Reconcile live attempts and receipts. Stop when prior effects cannot be established.
- **Policy drift**: Reject a host whose controls cannot be verified. Keep the frozen repository and installed cache unchanged.
- **Unbounded retries**: Preserve cumulative limits. Separate time spent waiting for quota from authorization to do more work.
