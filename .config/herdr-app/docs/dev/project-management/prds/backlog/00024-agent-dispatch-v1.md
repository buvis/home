---
default_model: opus
model_tier_rationale: Dispatch order, concurrent refusals and cross-host policy determine correctness.
---
# Check availability at every automated agent launch

Source: User decision on 2026-12-30 and docs/dev/project-management/reviews/agent-launch-limits-2026-12-30.md.
Run in a fresh attended session in the Herdr home. Use a separate context for independent review.

## Overview

### Problem Statement
The planner, loop adapters and scheduler use one quota log. Some helpers only check it.
A rejection can stay inside the tool that saw it. An agent can also queue work before another
checkout records a limit. Instructions alone cannot enforce the final launch decision.

### Target Users
The operator running several plans, reviews and scheduled jobs on one machine.

### Success Metrics
- In controlled races, zero launches use a hold visible at the final check.
- Two independent processes agree on each published reset, its scope and expiry.
- Every automated caller found in the launch audit has a tested enforcement point or a documented host limitation.

## Functional Decomposition

### Capability: Share provider evidence
Keep the existing machine-local store and CLI. Preserve manual marks independently.

#### Feature: Classify failures at their source
- **Description**: Record a quota rejection once its origin and scope are known.
- **Inputs**: Backend, explicit model, provider error event or verified failure output, clock.
- **Outputs**: Account, model or Pi provider hold and reset, or no change.
- **Behavior**: Prefer structured resets. Reuse existing provider rules for missing times. Keep stricter scheduled-job handling. Reject ordinary output, quoted notices, warnings and permission errors. Store no prompt, credentials, transcript or workspace path.

#### Feature: Read a consistent decision
- **Description**: Give all callers the same view of eligible routes.
- **Inputs**: Current holds, time and the caller's ordered, authorized choices.
- **Outputs**: First eligible route or the earliest time any candidate can run, including an explicit manual hold.
- **Behavior**: Respect overlapping holds, aliases and account boundaries. A shorter concurrent record cannot override a longer hold. Removing a mark leaves provider limits intact. A failed read must give an actionable error before launch.

### Capability: Enforce launch decisions

#### Feature: Recheck after delays
- **Description**: Apply the decision at the last controllable point before each automated start.
- **Inputs**: Initial launches, queued slots, checkout preparation, retries, reviews and fresh handoffs.
- **Outputs**: One permitted attempt or a deferral to the caller.
- **Behavior**: Recheck after blocking work. Preserve model family, effort, isolation, cost rules and evidence. Keep direct manual terminals usable. A helper with no authority to switch returns exit 75 on a hold. Publish a new refusal before selecting another route. Leave coordinator transfer to PRD 00025.

## Structural Decomposition

### Repository Structure
Paths belong to the named repository. Edit skills only in the canonical skills checkout.

```text
buvis/home
  .config/herdr-app/lib/agent-availability.mjs
  .config/herdr-app/lib/session-limits.mjs
  .config/herdr-app/lib/plan-runner/limits.mjs
  .config/herdr-app/bin/agent-off.mjs
  .config/herdr-app/lib/plan-runner/engine.mjs
  .config/herdr-app/lib/plan-runner/host.mjs
  .config/herdr-app/lib/plan-runner/watch.mjs
  .config/herdr-app/lib/briefings/recovery.mjs
  .config/herdr-app/bin/run-briefing.mjs
  .config/herdr-app/bin/start-maintenance.mjs
  .config/herdr-app/tests/agent-limits.test.mjs
  .config/herdr-app/lib/plan-runner/engine.test.mjs
  .config/herdr-app/tests/briefing-recovery.test.mjs
  .config/herdr-app/mods/guide/docs/plans.md
  .config/herdr-app/docs/dev/project-management/reviews/agent-launch-limits-2026-12-30.md
  .config/autocodex/availability.py
  .config/autocodex/guard_loop.py
  .config/autocodex/adapter.py
  .config/autocodex/driver.py
  .config/autocodex/test_availability.py
buvis/agent-skills
  skills/drive-autopilot/references/dispatch.md
  skills/use-codex/scripts/codex-run.sh
  skills/use-sonnet/scripts/sonnet-run.sh
  skills/use-gemini/scripts/gemini-run.sh
  tests/test_dispatch_limits.py
  CHANGELOG.md
```

### Module: Registry
- **Maps to capability**: Share provider evidence
- **Responsibility**: Own scope, expiry, merge rules and the command interface.
- **Exports**: Existing `readLimits`, `recordLimitUntil`, `lockedUntil` and agent-off commands.

### Module: Launch adapters
- **Maps to capability**: Enforce launch decisions
- **Responsibility**: Check the real candidate and report verified failures at each process boundary.
- **Exports**: Existing worker, judge, scheduler, loop and helper entry points.

### Module: Dispatch audit
- **Maps to capability**: Enforce launch decisions
- **Responsibility**: Match every automated caller to a tested adapter or an explicit host limitation.
- **Exports**: Launch inventory, regression tests and operator guide.

## Dependency Graph

### Foundation Layer (Phase 0)
- **Registry**: No dependencies. Read the current audit and verify the actual call sites first.

### Core Layer (Phase 1)
- **Launch adapters**: Depend on Registry.

### Integration Layer (Phase 2)
- **Dispatch audit**: Depends on Registry and Launch adapters.

## Implementation Phases

### Phase 0: Foundation
**Goal**: Use one decision across processes.

**Tasks**:
- [ ] Verify the inventory against installed entry points and tracked source (no deps). Acceptance: Each row names the caller, last blocking operation, check, refusal handler and matching test or host limitation. Skip and report obsolete paths.
- [ ] Cover concurrent writes, aliases and expiry in the registry (depends on: inventory). Acceptance: In the Herdr home, `node --test tests/agent-limits.test.mjs` exercises separate processes writing conflicting resets, independent model holds and a cleared manual mark.

**Exit Criteria**: The next process sees the correct hold without reading another checkout's state.

### Phase 1: Core
**Goal**: Enforce the decision immediately before a launch.

**Tasks**:
- [ ] Wire workers, judges and scheduled jobs (depends on: Phase 0). Acceptance: `node --test lib/plan-runner/engine.test.mjs tests/briefing-recovery.test.mjs` injects a refusal during preparation. The held command receives zero calls and a permitted substitute runs at most once.
- [ ] Wire loop adapters and helper scripts (depends on: Phase 0). Acceptance: Run `pytest -q test_availability.py` in Autocodex and `uv run pytest -q tests/test_dispatch_limits.py` in agent-skills. Stub each backend. Verify publication across processes and unchanged permission, recursion, output and exit contracts.

**Exit Criteria**: Every controllable start and retry reads the current decision. A denied tool stays denied.

### Phase 2: Integration
**Goal**: Verify handoffs between independent callers.

**Tasks**:
- [ ] Exercise simultaneous plans, a helper and a scheduled job against one isolated home (depends on: Phase 1). Acceptance: `node --test tests/agent-limits.test.mjs` asserts exact launch counts before and after reset. Check log contents for fixture secrets.
- [ ] Update the audit, dispatch instructions, guide and skills changelog (depends on: Phase 1). Acceptance: Verify the inventory against changed paths, run `node --test tests/guide.test.mjs` and `braid --check`.

**Exit Criteria**: Run the planner, scheduler, adapter and skill suites. Review the diff independently in a fresh context. Report uncovered host boundaries separately.

## Test Strategy

### Critical Scenarios
- **Happy path**: A helper records an account refusal. The next checkout uses a permitted alternative.
- **Edge case**: Two launches already in flight encounter different reset times. The later reset wins for that scope.
- **Error case**: A quoted refusal, a failed login or an unreadable registry cannot silently change provider or authorize work.

## Risks
- **Uncontrolled starts**: A host may expose no hook for native subagents. Enforce at the owning caller where possible and record any remaining gap.
- **Version drift**: Recheck the installed runtime before wiring it. Keep plugin caches and the frozen repository untouched.
- **Duplicate ownership**: Leave the independent OVCAQ runner to its PRD 00072. Keep this PRD limited to the launchers above.
