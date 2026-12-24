---
default_model: opus
model_tier_rationale: async ordering with poll timeouts and partial-failure recovery decides correctness
---

# Move pane to tab

Source: `docs/dev/project-management/spikes/move-pane/RESULTS.md` (spike of 2026-11-10,
Herdr app 0.1.14, core 0.1.19). The throwaway reproducer `docs/dev/project-management/spikes/move-pane/spike.mjs`
stays as reference only; nothing in it ships.

## Overview

### Problem Statement
Herdr has no command that moves a running terminal from one tab to another. The
only way to regroup work is to close the pane and start the program again, which
loses the process and its history. The spike proved a move is possible by
chaining `terminal.park`, `tab.select` and `terminal.keep`, with the terminal
address, process and history intact. That chain is not atomic: a failure after
the park leaves the terminal running with no pane and with core keep off.

### Target Users
The owner of this Herdr setup, who right-clicks a terminal pane and wants it in
another tab of the same space without restarting what runs in it.

### Success Metrics
- `node --test mods/move-pane/move.test.mjs` passes.
- `herdr-app check mods/move-pane` and `herdr-app check mods/my-menu` exit 0.
- No path through `movePane` ends with the terminal lacking a pane unless the
  error text names the terminal address and the recovery command.

### Scope decisions (spike open questions, resolved)
- Terminal panes only. Mod panes are rejected: park/keep was never shown to move one.
- Destination is an existing tab of the **same space**. Cross-space and remote
  moves were not tested by the spike and are out of scope. No "new tab" target.
- Observed behavior is kept as is: the destination tab becomes selected, the
  moved pane takes focus, the pane id changes, and a source tab left empty disappears.
- No key binding. The pane context menu is the only entry point.

## Functional Decomposition

### Capability: Move sequencing
Runs the park, select, keep chain with completion checks and recovery. Pure
logic with injected I/O so Node can test it without the app.

#### Feature: Validate the move
- **Description**: Refuse a move that cannot work before anything changes.
- **Inputs**: `{ terminal, tab }` (terminal address, destination tab id) and `io`:
  `{ run(name, args), panes(), spaces(), focused(), sleep(ms) }`, the same shapes
  as the `herdr` module's `run`, `panes`, `spaces`, `focused` and `cx.sleep`.
- **Outputs**: Throws `Error` with one of the exact messages below, or continues.
- **Behavior**:
  - A move is in flight (module-level flag): `A move is already running`.
  - No entry in `io.panes()` has `terminal` equal to the address: `Not a terminal pane`.
  - The destination equals the pane's current tab, or the space that holds the
    current tab (found through `io.spaces()[i].tabs[j].id`) does not hold the
    destination: `Pick another tab in the same space`.
  - The flag is set after validation and cleared in a `finally`.

#### Feature: Park, select, keep
- **Description**: Move the terminal and confirm each step completed.
- **Inputs**: A validated `{ terminal, tab }` and `io`.
- **Outputs**: Resolves `{ pane, tab }`: the new pane id and the destination tab id.
- **Behavior**: `pending: true` from park and keep is not completion, so each
  step polls. `POLL_MS = 100`, `TIMEOUT_MS = 5000`; elapsed time is the sum of
  `io.sleep(POLL_MS)` calls, never a clock read, so tests are deterministic.
  1. `io.run("terminal.park", { terminal })`. Poll until no pane shows the
     terminal. On timeout throw `Terminal did not leave its tab; nothing moved`
     (the pane is still there, so no recovery runs).
  2. `io.run("tab.select", { id: tab })`. If `io.focused()?.tab !== tab`, go to recovery.
  3. `io.run("terminal.keep", { terminal, place: "right" })`. Poll until a pane
     shows the terminal. On timeout go to recovery.
  4. If that pane's `tab` is not the destination, throw
     `Terminal landed in another tab` (it has a pane; no recovery runs).

#### Feature: Recover a parked terminal
- **Description**: Never leave the terminal without a pane silently.
- **Inputs**: The terminal address, after a failure in step 2 or 3.
- **Outputs**: Always throws; the message says where the terminal is now.
- **Behavior**: `io.run("terminal.keep", { terminal })` (no `place`: a new tab,
  which does not depend on focus). Poll as above. Pane appears: throw
  `Could not place the terminal in that tab; it is in a new tab`. Timeout: throw
  `Terminal <address> runs without a pane. Run: herdr-app do terminal.keep --terminal <address>`
  with the real address substituted.

### Capability: Move UI
Lets the person pick the destination and see the result.

#### Feature: Destination dialog
- **Description**: A dialog mod that lists the other tabs of the terminal's space.
- **Inputs**: `props()` = `{ terminal, overlay }`.
- **Outputs**: Calls `movePane`, then closes itself. On a thrown error posts
  `notify({ title: "Move pane", body: error.message, level: "error" })`, then closes.
- **Behavior**: Rows are the tabs of the space holding the terminal's pane,
  minus the pane's current tab, each showing `tab.name`. With no rows it shows
  `No other tab in this space`. Up/Down move the highlight, Enter or a click
  starts the move, Escape closes. While the move runs the dialog shows `Moving…`,
  ignores keys and clicks, and stays open: closing an overlay cancels its tasks,
  which would strand a parked terminal. The move runs inside `cx.spawn` and
  passes `(ms) => cx.sleep(ms)` as `io.sleep`. Colors come from `theme()`.
  Keep works with the dialog open is not proven by the spike (guess); the
  recovery feature covers the case where it does not.

#### Feature: Menu entry
- **Description**: `Move to tab…` in the pane context menu.
- **Inputs**: The right-clicked pane's `target.terminal`.
- **Outputs**: Opens the dialog for that terminal.
- **Behavior**: In `mods/my-menu/main.js`, the `"pane"` case of `items` gains
  `["Move to tab…", "move-pane", { terminal: term.address }]` inside the existing
  `term ? [...]` group, so mod panes do not get it. `choose` opens it like the
  worktree item: `openOverlay({ mod: "move-pane", kind: "dialog", modal: true, width: 360, height: 320, props: it[2] })`.

## Structural Decomposition

### Repository Structure

```
mods/
├── move-pane/           # Maps to: Move sequencing, Move UI
│   ├── move.js          # Maps to: Validate the move; Park, select, keep; Recover a parked terminal
│   ├── move.test.mjs    # Node tests for move.js
│   ├── main.js          # Maps to: Destination dialog
│   └── mod.json         # { "place": "none" }
└── my-menu/
    └── main.js          # Maps to: Menu entry (existing file, edited)
```

### Module: move-pane sequencer
- **Location**: `mods/move-pane/move.js`, `mods/move-pane/move.test.mjs`
- **Maps to capability**: Move sequencing
- **Responsibility**: The move chain, its checks and its recovery. Imports nothing, so Node loads it.
- **Exports**:
  - `movePane({ terminal, tab }, io)` - async; resolves `{ pane, tab }` or throws an `Error` with one of the listed messages
  - `POLL_MS`, `TIMEOUT_MS` - the poll constants
- New symbols: `movePane`, `POLL_MS`, `TIMEOUT_MS`, `mods/move-pane/move.js`, `mods/move-pane/move.test.mjs`, `moves_terminal_to_destination_tab`, `rejects_mod_pane`, `rejects_same_tab`, `rejects_tab_in_other_space`, `rejects_second_move_while_one_runs`, `leaves_pane_when_park_times_out`, `recovers_to_new_tab_when_destination_not_selected`, `recovers_to_new_tab_when_keep_times_out`, `names_stranded_terminal_when_recovery_fails`, `clears_busy_flag_after_failure`

### Module: move-pane dialog
- **Location**: `mods/move-pane/main.js`, `mods/move-pane/mod.json`
- **Maps to capability**: Move UI
- **Responsibility**: Pick a destination tab, run `movePane` with the real `herdr` functions, report failure.
- **Exports**:
  - `default class MovePane extends View`
- New symbols: `MovePane`, `mods/move-pane/main.js`, `mods/move-pane/mod.json`

### Module: my-menu
- **Location**: `mods/my-menu/main.js`
- **Maps to capability**: Move UI
- **Responsibility**: Offer the entry on terminal panes and open the dialog.
- **Exports**: unchanged (`default class Menu`)

## Dependency Graph

### Foundation Layer (Phase 0)
No dependencies - built first.

- **move-pane sequencer**: `movePane` and its tests

### Core Layer (Phase 1)
- **move-pane dialog**: Depends on [move-pane sequencer]

### Integration Layer (Phase 2)
- **my-menu**: Depends on [move-pane dialog]

## Implementation Phases

### Phase 0: Foundation
**Goal**: A tested sequencer that never strands a terminal silently.

**Tasks**:
- [ ] Write `mods/move-pane/move.js` and `mods/move-pane/move.test.mjs` with a fake `io` whose `run` mutates an in-memory pane list (no deps) - Acceptance: `node --test mods/move-pane/move.test.mjs` passes with these tests: `moves_terminal_to_destination_tab`, `rejects_mod_pane`, `rejects_same_tab`, `rejects_tab_in_other_space`, `rejects_second_move_while_one_runs`, `leaves_pane_when_park_times_out`, `recovers_to_new_tab_when_destination_not_selected`, `recovers_to_new_tab_when_keep_times_out`, `names_stranded_terminal_when_recovery_fails`, `clears_busy_flag_after_failure`

**Exit Criteria**: The ten named tests pass.

### Phase 1: Core
**Goal**: A dialog that drives the sequencer.

**Tasks**:
- [ ] Write `mods/move-pane/mod.json` and `mods/move-pane/main.js` (depends on: Phase 0) - Acceptance: `herdr-app check mods/move-pane` exits 0, and `rg -c "setTimeout|setInterval" mods/move-pane/main.js` finds nothing

**Exit Criteria**: The mod loads and renders once without error.

### Phase 2: Integration
**Goal**: The entry point in the pane menu.

**Tasks**:
- [ ] Edit `mods/my-menu/main.js`: add the item and the `choose` branch (depends on: Phase 1). Premise: `mods/my-menu/main.js` is the user's clone of the shipped `menu` mod and its `items` function still has a `case "pane"` with a `term ? [...]` group; re-check at execution, and if it does not hold, skip and report, never force - Acceptance: `rg -c "move-pane" mods/my-menu/main.js` prints 2 or more and `herdr-app check mods/my-menu` exits 0

**Exit Criteria**: `node --test mods/move-pane/move.test.mjs`, `herdr-app check mods/move-pane` and `herdr-app check mods/my-menu` all exit 0, and `herdr-app status` reports no mod errors.

## Test Strategy

### Critical Scenarios
- **Happy path**: terminal in tab A with a sibling, destination tab B in the same space → Expected: `run` calls are park, select, keep-right in that order; resolves `{ pane, tab: B }`.
- **Edge case**: the pane is a mod pane, the destination is the current tab, or the destination is in another space → Expected: throws before any `run` call.
- **Edge case**: a second `movePane` starts while the first awaits → Expected: the second throws `A move is already running`; the first completes.
- **Error case**: park never removes the pane → Expected: `Terminal did not leave its tab; nothing moved`, no keep call.
- **Error case**: the destination is not selected after `tab.select`, or keep-right times out → Expected: one `terminal.keep` without `place`, then `Could not place the terminal in that tab; it is in a new tab`.
- **Error case**: recovery keep also times out → Expected: the message contains the terminal address and `herdr-app do terminal.keep --terminal`.

## Risks

- **Not atomic**: park and keep are two commands; a focus change between select and keep can redirect the pane. Mitigation: the step 2 focus check, the step 4 tab check, and recovery to a new tab. A native atomic move command in Herdr would replace this mod.
- **Keep under an open dialog is unproven**: the spike ran with no overlay. Mitigation: a failed keep-right falls back to a new tab and says so.
- **No headless test of the live window**: `herdr-app check` renders once and cannot press keys. Mitigation: the spike proved the command chain on real terminals; the Node tests bind the sequencing; the dialog holds no logic beyond listing tabs.
- **Hot reload during a move**: saving a file in `mods/move-pane/` stops the old build's tasks mid-move. Mitigation: none in code; the terminal keeps running and `terminal.keep` restores its pane.
- **App crash mid-move**: a parked terminal has core keep off. Mitigation: none in code; `hc ls` still lists it while it runs.
