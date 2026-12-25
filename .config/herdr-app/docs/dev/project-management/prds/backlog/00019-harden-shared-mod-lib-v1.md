---
default_model: opus
model_tier_rationale: concurrency (lock, rollback) and one signature changed across several independent mods
eligibility: ls docs/dev/project-management/prds/done/00010-*
---

# Harden the shared mod lib

Source: `docs/dev/project-management/intake/processed/00019-harden-shared-mod-lib/discovery.md`
Scope: repo

Build in an attended session: this home is not a git repository (`AGENTS.local.md`); commits go through warrant. Start after PRD 00010 is in `prds/done/`: it edits the same callers (`eligibility:` holds this PRD until then).

## Overview

### Problem Statement
PRD 00009 made `lib/buvis-lib.js`, `bin/sync-lib` and `tests/harness.mjs` the base of every mod. Its review left four known gaps.

1. `agentArgv` puts `run-agent` first on every machine. The machine `hall` has no `run-agent` (`hc exec --on hall sh -lc 'command -v run-agent'` finds nothing, measured 2026-12-25). Before PRD 00009 the PRs panel ran `agent.run` directly, so "Review with <agent>" worked there. Now it fails.
2. `tests/mod-ports.test.mjs` keeps its own `plain()` and `style()` helpers because `tests/harness.mjs` has neither.
3. The import rule in `tests/lib-local.test.mjs` misses `import("./x")` and single-quoted imports.
4. `bin/sync-lib` has no lock between two runs and no rollback when a rename fails after the first one.

### Target Users
The person who edits mods in this home, and the agents that build them. They need the lib to be right on every machine and the tools that guard it to fail loudly.

### Success Metrics
- `node --test tests/lib.test.mjs` passes the new `agent_argv_skips_the_launcher_on_a_remote_machine` and `agent_argv_keeps_the_copilot_prompt_flag_on_a_remote_machine`.
- `node --test tests/sync-lib.test.mjs` passes `second_run_refuses_while_locked`, `stale_lock_of_a_dead_process_is_ignored` and `partial_rename_is_rolled_back`.
- `node --test tests/lib-local.test.mjs` passes `import_rule_sees_dynamic_and_single_quoted_imports`.
- `node --test tests/mod-ports.test.mjs` passes with no assertion removed, and `rg -c "^(function|const) (plain|style)\b" tests/mod-ports.test.mjs` finds nothing.
- `bin/sync-lib status` exits 0 after the last task.

## Functional Decomposition

### Capability: Launch agents on the right machine
`agentArgv` and its callers know where the agent runs.

#### Feature: Remote argv
- **Description**: `agentArgv` takes `on` and builds a bare argv for a remote machine.
- **Inputs**: `agent`, `{ argv, unbound, prompt, on }`. `on` is the machine name from `spaces()[i].machine`, null or absent for this computer.
- **Outputs**: With `on` unset: the argv of today, unchanged. With `on` set: `[...argv]` with no `run-agent` and no `--no-sandbox` (`unbound` is ignored), plus `-i` last when `prompt` is true and `agent.key` is `copilot` and `-i` is not there yet. (guess) A remote Codex gets no `--no-daemon` here, because Herdr's own launcher adds it to `agent.run`.
- **Behavior**: The local steps 1 to 5 of PRD 00009 stay as written. The new rule applies before them.

#### Feature: Callers pass the machine
- **Description**: Each caller that starts an agent for a space passes that space's machine.
- **Inputs**: `this.on` of the PRs and Issues panels.
- **Outputs**: The PRs `worktree` and `startFix` call `agentArgv(agent, { prompt: true, on })`. Issues `issueStart(issue, agent, on)` calls `agentArgv(agent, { prompt: true, on })`; `on` defaults to null, so the existing tests still pass. The Issues panel passes `this.on`.
- **Behavior**: Premise: Runway lanes start on this computer only (`openLaneFor` calls `worktreeDirectory(null)`), so Runway needs no change. Re-check at execution: if `rg -c "worktreeDirectory\(null\)" mods/runway/main.js` finds nothing, skip Runway and report.

### Capability: Guard the lib
The tests and the tool that keep the copies whole.

#### Feature: Shared style and plain helpers
- **Description**: `tests/harness.mjs` exports `plain` and `style`.
- **Inputs**: The bodies of the local `plain()` and `style()` in `tests/mod-ports.test.mjs`.
- **Outputs**: The two functions, moved without a change in behavior. `tests/mod-ports.test.mjs` imports them. `tests/harness.test.mjs` gets one test each.
- **Behavior**: Premise: only `tests/mod-ports.test.mjs` defines them (`rg -n "function (plain|style)\b|const (plain|style) =" tests mods`). Re-check at execution: another definition means move that file too, or skip it and report.

#### Feature: Complete import rule
- **Description**: `tests/lib-local.test.mjs` finds every import form.
- **Inputs**: The source text of each managed source.
- **Outputs**: The pattern also matches `import("./x")` and `from './x'` and `import './x'`.
- **Behavior**: A temp source for each form must fail the rule `managed_sources_do_not_import_each_other`.

#### Feature: Safe sync
- **Description**: `bin/sync-lib` takes a lock per run and rolls back a failed mod.
- **Inputs**: The app home.
- **Outputs**: A lock file `.sync-lib.lock` in the app home holding the process id, created with the `wx` flag and removed when the run ends, also on an error. A second run finds it, checks the process id with `process.kill(pid, 0)`, and refuses with exit 1 and the message `another sync-lib run holds the lock` when the process lives. A lock of a dead process (error code `ESRCH`, a Node errno) is removed and the run goes on. (unverified library claim) `replaceAll` reads the old bytes of every copy before its first rename. When a later rename throws, each copy already renamed gets its old bytes back through a temp file and a rename. If a restore fails too, the error lists the copies left changed.
- **Behavior**: `status` takes no lock. `add` and the bare run take it.

## Structural Decomposition

### Repository Structure

```
lib/
└── buvis-lib.js            # Maps to: Remote argv
bin/
└── sync-lib.mjs            # Maps to: Safe sync
tests/
├── harness.mjs             # Maps to: Shared style and plain helpers
├── harness.test.mjs        # tests for the two helpers
├── lib.test.mjs            # tests for Remote argv
├── lib-local.test.mjs      # Maps to: Complete import rule
├── mod-ports.test.mjs      # uses the shared helpers
├── ship-it-issues-local.test.mjs  # Issues passes the machine
├── ship-it-prs-local.test.mjs     # PRs passes the machine
└── sync-lib.test.mjs       # tests for Safe sync
mods/
├── ship-it-prs/main.js     # Maps to: Callers pass the machine
├── ship-it-issues/issues.js
├── ship-it-issues/main.js
└── <nine managed copies of lib/buvis-lib.js, written by bin/sync-lib>:
    bim-projects, folio, runway, ship-it, ship-it-file, ship-it-issues,
    ship-it-prs, ship-it-review, sudoku  (each as buvis-lib.js)
```

### Module: Lib argv
- **Maps to capability**: Launch agents on the right machine
- **Responsibility**: Build the argv of an agent for a given machine.
- **Exports**:
  - `agentArgv(agent, { argv, unbound, prompt, on })` - as above.
- **New symbols**: `agent_argv_skips_the_launcher_on_a_remote_machine`, `agent_argv_keeps_the_copilot_prompt_flag_on_a_remote_machine`, `review_on_a_remote_machine_runs_the_agent_without_the_launcher`, `issue_start_on_a_remote_machine_has_no_launcher`

### Module: Sync tool
- **Maps to capability**: Guard the lib
- **Responsibility**: Keep copies whole under concurrent runs and failures.
- **Exports**: `syncAll`, `addCopy`, `scanCopies` (unchanged names).
- **New symbols**: `.sync-lib.lock`, `second_run_refuses_while_locked`, `stale_lock_of_a_dead_process_is_ignored`, `partial_rename_is_rolled_back`

### Module: Test support
- **Maps to capability**: Guard the lib
- **Responsibility**: One home for the element helpers and the import rule.
- **Exports**:
  - `plain(node)`, `style(node)` in `tests/harness.mjs`.
- **New symbols**: `plain`, `style`, `import_rule_sees_dynamic_and_single_quoted_imports`

## Dependency Graph

### Foundation Layer (Phase 0)
- **Sync tool**: lock and rollback. No dependency; built first, because the next phases run `bin/sync-lib`.
- **Test support**: `plain`, `style`, import rule. No dependency.

### Core Layer (Phase 1)
- **Lib argv**: Depends on [Sync tool] (it changes the lib, then copies it).

### Integration Layer (Phase 2)
- **Callers**: PRs and Issues pass `on`. Depends on [Lib argv].

## Implementation Phases

### Phase 0: Foundation
**Goal**: The tools are safe before the lib changes.

**Tasks**:
- [ ] Add the lock and the rollback to `bin/sync-lib.mjs` (no deps) - Acceptance: `node --test tests/sync-lib.test.mjs` passes, including `second_run_refuses_while_locked`, `stale_lock_of_a_dead_process_is_ignored` and `partial_rename_is_rolled_back`.
- [ ] Move `plain` and `style` into `tests/harness.mjs` and use them in `tests/mod-ports.test.mjs` (no deps) - Acceptance: `node --test tests/harness.test.mjs tests/mod-ports.test.mjs` passes; `rg -c "^(function|const) (plain|style)\b" tests/mod-ports.test.mjs` finds nothing. Premise: they are defined only there; a failed premise means skip that file and report.
- [ ] Widen the import rule in `tests/lib-local.test.mjs` (no deps) - Acceptance: `node --test tests/lib-local.test.mjs` passes `import_rule_sees_dynamic_and_single_quoted_imports`.

**Exit Criteria**: `bin/sync-lib status` exits 0.

### Phase 1: Core
**Goal**: The lib builds a bare argv for a remote machine.

**Tasks**:
- [ ] Add `on` to `agentArgv` in `lib/buvis-lib.js`, run `bin/sync-lib`, and add the two tests to `tests/lib.test.mjs` (depends on: Phase 0) - Acceptance: `node --test tests/lib.test.mjs tests/lib-local.test.mjs` passes; `bin/sync-lib status` exits 0.

**Exit Criteria**: `bin/sync-lib status` exits 0.

### Phase 2: Integration
**Goal**: The panels pass the machine.

**Tasks**:
- [ ] PRs: pass `on` in `worktree` and `startFix` in `mods/ship-it-prs/main.js`; add `review_on_a_remote_machine_runs_the_agent_without_the_launcher` to `tests/ship-it-prs-local.test.mjs` (depends on: Phase 1) - Acceptance: `node --test tests/ship-it-prs-local.test.mjs tests/ship-it-pr-actions-local.test.mjs` passes; `herdr-app check mods/ship-it-prs` exits 0.
- [ ] Issues: add `on` to `issueStart` in `mods/ship-it-issues/issues.js` and pass `this.on` in `mods/ship-it-issues/main.js`; add `issue_start_on_a_remote_machine_has_no_launcher` to `tests/ship-it-issues-local.test.mjs` (depends on: Phase 1) - Acceptance: `node --test tests/ship-it-issues-local.test.mjs` passes; `herdr-app check mods/ship-it-issues` exits 0.

**Exit Criteria**: Once, after the last task: `node --test tests/*.test.mjs mods/*/*.test.mjs mods/runway/test.mjs` passes and `bin/sync-lib status` exits 0.

## Test Strategy

### Critical Scenarios
- **Happy path**: `agentArgv({ key: "copilot", run: ["copilot"] }, { prompt: true, on: "hall" })` → `["copilot", "-i"]`.
- **Edge case**: the same call with `on` unset → `["run-agent", "copilot", "-i"]` (today's result).
- **Error case**: a second `bin/sync-lib` while the lock names a live process → exit 1 and the message `another sync-lib run holds the lock`; the lock of a dead process → the run goes on.
- **Error case**: a `renameSync` that throws on the second of two copies → the first copy has its old bytes again, no temp file stays.

## Risks

- **PRD 00010 edits the same callers**: `eligibility:` holds this PRD until 00010 is in `done/`.
- **A lock left by a crash blocks later runs**: the lock holds a process id, and a dead process is ignored. A reused process id is a residual case: the message names the lock file so the person can delete it.
- **Remote Codex without `--no-daemon`**: marked `(guess)` above; Herdr's launcher adds the flag for the menu. Re-check at build with `knownAgents()` output for a remote machine; a different result changes one line and one test.
