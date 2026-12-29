---
default_model: opus
model_tier_rationale: an invented predicate (which line is a local edit, against three kinds of baseline) that guards edits to mods which merge from upstream; PRD 00014 consumes the tool
eligibility: ls docs/dev/project-management/prds/done/00012-*
---

# The my-* clones use the lib where they already differ (D)

Source: `docs/dev/project-management/intake/processed/00009-shared-mod-code/discovery.md`.
Sequence: D of six. Builds on PRD 00009 (`lib/buvis-lib.js`, `bin/sync-lib`). The `eligibility:` line holds this PRD until 00012 is in `done/`, so the lib is settled before clones copy it.
Build in an attended session: this home is not a git repository (`AGENTS.local.md`). Commit per mod to `~/.buvis`.

## Overview

### Problem Statement
The nine `my-*` mods are clones of mods that Herdr ships. On each Herdr release their local edits are carried onto the new shipped code by hand. An edit that repeats shared code (the busy ring) is one more line to redo, and nothing checks that a refactoring touched only lines that were already local. The discovery's rule for these mods is strict: lib code replaces only lines that are already a local edit.

Measured 2026-11-29 (a local line is a line whose text is not in the same file of the shipped mod named by `cloned_from` in `mod.json`):

| Clone | Local lines that repeat a lib export |
|---|---|
| `my-worktree` | the ring in `mods/my-worktree/main.js` (1 site) |
| `my-space-folders` | the ring in `mods/my-space-folders/tree.js` (2 sites: the folded folder, the machine loading row) |
| `my-agents`, `my-menu`, `my-new-menu`, `my-pane`, `my-status`, `my-tabs`, `my-toast` | none |

Not repeats, so they stay: `my-new-menu` lists agents with `knownAgents` but keeps agents that are not installed (`installedAgents` drops them); the `notify` calls of `my-menu` and `my-new-menu` are plain notices; `my-toast` reads the `pane.focus` action that `backTo` writes. The kit is not for these mods: the discovery limits the look change to the side panels.

### Target Users
The owner of this Herdr setup, and the agent session that carries the clones onto each Herdr release.

### Success Metrics
- `node --test tests/local-edits.test.mjs` passes.
- `node --test --test-name-pattern "clone_" tests/lib-local.test.mjs` passes.
- `node bin/local-edits.mjs --verify docs/dev/project-management/autopilot/reports/00013-local-edits-before.json` exits 0: no line that matched the shipped mod was changed.
- `herdr-app check` exits 0 for `mods/my-worktree` and `mods/my-space-folders`.
- The user completes the click list in Phase 2.

## Functional Decomposition

### Capability: Local-edit scope

#### Feature: Local-edit tool
- **Description**: Says which lines of a mod are local edits, and proves later that only those changed.
- **Inputs**: Mod names. The baseline of a mod, first match: (1) `cloned_from.name` in its `mod.json`: the folder `mods/<that name>/`; (2) an entry in `forks.json`: `git --git-dir ~/.cache/hmod-merge/<owner>__<repo>.git show <commit>:<path>/<file>`; (3) an entry in `~/.local/state/herdr-mod-updater/sources.json`: the same command with its `repo`, `commit` and `path`.
- **Outputs**:
  - `node bin/local-edits.mjs <mod>...` prints JSON: per mod the baseline and, per `.js` file, `local` (the texts of the lines that are not in the baseline file) and `kept` (the count of lines that are). A file that the baseline lacks is listed as `"local file"`.
  - `--save <path>` writes a snapshot: per mod and file, the baseline lines that the file holds, each with its count.
  - `--verify <path>` exits 0 when every line of the snapshot is still in its file at least as often; else it prints each lost line and exits 1.
  - Exit 2 for a mod without a baseline, or a missing cache or commit. It never fetches.
- **Behavior**: Lines are compared by exact text. Hidden files, `node_modules`, `*.d.ts`, `jsconfig.json` and files that are managed copies (the `sync-lib` header) are skipped. An added import line and a new file never fail `--verify`, because they are not in the snapshot.

### Capability: Adoption in clones

#### Feature: Rings come from the lib
- **Description**: The ring sites of two clones call `ring`.
- **Inputs**: `mods/my-worktree/main.js`, `mods/my-space-folders/tree.js`; the lib copy in each folder.
- **Outputs**: One new import line per file, `import { ring } from "./buvis-lib.js";`, placed after the last existing import. `my-worktree`: `ring(t)`. `my-space-folders`: `ring(t, 11)` on the folded folder and `ring(t)` on the machine loading row.
- **Behavior**:
  - Premise: each ring line is a local edit. Re-check with `node bin/local-edits.mjs my-worktree my-space-folders` at execution; a ring line that is in the shipped file is skipped and reported.
  - Re-scan rule: at execution, run the tool for all nine clones. A local line that is the same expression as a lib export's body (the ring, the `backTo` object, the `installedAgents` filter and sort, the `worktreeDirectory` lookup, the select-or-make pair of `openIn`) is replaced in the same way. Any other finding is reported, not changed.
  - No other line of a clone changes.

## Structural Decomposition

### Repository Structure

```
bin/local-edits.mjs                      # Maps to: Local-edit tool
tests/local-edits.test.mjs
tests/lib-local.test.mjs                 # clone tests added
mods/my-worktree/buvis-lib.js            # new managed copy
mods/my-worktree/main.js                 # Maps to: Rings come from the lib
mods/my-space-folders/buvis-lib.js       # new managed copy
mods/my-space-folders/tree.js
AGENTS.local.md
docs/dev/project-management/autopilot/reports/00013-local-edits-before.json
docs/dev/project-management/autopilot/reports/00013-acceptance.md
```

### Module: Local-edit tool
- **Maps to capability**: Local-edit scope
- **Responsibility**: Find local lines; snapshot and verify the lines that match the baseline.
- **Location**: `bin/local-edits.mjs`
- **Exports**:
  - `baselineOf(root, mod)` - `{ kind: "clone" | "fork" | "hmod", read(file) }`
  - `localEdits(root, mod)` - `{ baseline, files }`
  - `snapshot(root, mods)` and `verify(root, snapshot)` - `verify` returns the lost lines
New symbols: `local-edits.mjs`, `baselineOf`, `localEdits`, `verify`, `local-edits.test.mjs`, `clone_baseline_is_the_shipped_mod`, `fork_baseline_is_the_recorded_commit`, `added_import_line_passes_verify`, `changed_baseline_line_fails_verify`, `mod_without_baseline_exits_2`, `managed_copy_is_skipped`

### Module: Clones
- **Maps to capability**: Adoption in clones
- **Responsibility**: The ring through the lib.
- **Location**: `mods/my-worktree/main.js`, `mods/my-space-folders/tree.js`
- **Exports**: none new.
New symbols: `clone_rings_come_from_the_lib`

## Dependency Graph

### Foundation Layer (Phase 0)
PRD 00012 is done (checked by `eligibility:`).
- **Local-edit tool**: no dependency inside this PRD.

### Core Layer (Phase 1)
- **Clones**: Depends on [Local-edit tool].

### Integration Layer (Phase 2)
- **Attended acceptance**: Depends on [Clones].

## Implementation Phases

### Phase 0: Foundation
**Goal**: The tool exists, and the state before the edits is saved.

**Tasks**:
- [ ] Write `bin/local-edits.mjs` and `tests/local-edits.test.mjs` with the six tests named in Module: Local-edit tool. The tests use a temp folder as the home and a local bare repository as the cache. (no deps) - Acceptance: `node --test tests/local-edits.test.mjs` passes.
- [ ] Run `node bin/local-edits.mjs my-agents my-menu my-new-menu my-pane my-space-folders my-status my-tabs my-toast my-worktree` and put the list of local lines that repeat a lib export in `docs/dev/project-management/autopilot/reports/00013-acceptance.md`. Then run it with `--save docs/dev/project-management/autopilot/reports/00013-local-edits-before.json`. (depends on: the tool) - Acceptance: the JSON file exists and names nine mods; the report lists the findings, and each one that this PRD's table lacks has "replace" or "report only" with its reason.

**Exit Criteria**: The before state is on disk.

### Phase 1: Core
**Goal**: The two clones take the ring from the lib, and nothing else changed.

**Tasks**:
- [ ] `my-worktree`: `bin/sync-lib add lib/buvis-lib.js my-worktree`, the import line, `ring(t)`. (depends on: Phase 0) - Acceptance: `node --test mods/my-worktree/remove.test.mjs` passes; `herdr-app check mods/my-worktree` exits 0.
- [ ] `my-space-folders`: add the copy, the import line, the two ring calls. (depends on: Phase 0) - Acceptance: `node --test tests/window-hidden.test.mjs tests/mod-ports.test.mjs tests/sidebar-files.test.mjs` passes; `herdr-app check mods/my-space-folders` exits 0; the diff of `tree.js` shows the import line and the two ring calls only.
- [ ] Add `clone_rings_come_from_the_lib` to `tests/lib-local.test.mjs`: `my-worktree/main.js` and `my-space-folders/tree.js` hold no `workspace-chrome/spinner.svg`, and each imports `ring` from `./buvis-lib.js`. (depends on: the two tasks above) - Acceptance: `node --test --test-name-pattern "clone_" tests/lib-local.test.mjs` passes.
- [ ] Verify the scope. (depends on: the tasks above) - Acceptance: `node bin/local-edits.mjs --verify docs/dev/project-management/autopilot/reports/00013-local-edits-before.json` exits 0.
- [ ] `AGENTS.local.md`: in "Clones of shipped mods", the `my-worktree` row reads "Only local edit: the ring from `buvis-lib.js` (an import line and one call). Rebase it on each release; keep `buvis-lib.js`". Add to "Shared code": "`node bin/local-edits.mjs <mod>` lists a mod's local lines; save a snapshot before a refactoring and verify after." Read the file again right before the edit. (depends on: the tasks above) - Acceptance: `rg -c "local-edits" AGENTS.local.md` finds the file.

**Exit Criteria**: Once, after the last task: `node --test tests/*.test.mjs mods/*/*.test.mjs mods/runway/test.mjs` passes and `bin/sync-lib status` exits 0.

### Phase 2: Attended acceptance
**Goal**: The user confirms the sidebar and the worktree dialog in the live window.

**Tasks**:
- [ ] Save a before and an after screenshot of the spaces sidebar and of the New worktree dialog (`herdr-app shot`); link them in the report. Take the before shots in Phase 0. Follow "The live window" in `AGENTS.local.md`. (depends on: Phase 1) - Acceptance: the report names 4 PNG files that exist.
- [ ] Hand this click list to the user, and record each result in the report. (depends on: Phase 1) - Acceptance: the report has a result for each step.
  1. Look at the spaces sidebar. It looks as in the before screenshot.
  2. Fold a folder that holds a space with a working agent. The ring shows on the folded folder.
  3. Restart Herdr. While a machine's spaces load, its row shows the ring. No toast says that a mod was moved to `<name>-edited`.
  4. Open New worktree from the `+` menu, type a branch name and confirm. The ring shows in the dialog while git runs, and the new space opens.
  5. Open Remove worktree for that checkout and confirm. The ring shows, and the space closes.
  6. Run `herdr-app status` in a terminal. It reports no mod error.

**Exit Criteria**: Every step has the result "ok", or a defect is fixed and its step repeated.

## Test Strategy

### Critical Scenarios
- **Happy path** (`clone_baseline_is_the_shipped_mod`): a clone with one added line → `local` holds that line only.
- **Happy path** (`added_import_line_passes_verify`): snapshot, add an import line and a new file → `verify` returns no lost line.
- **Error case** (`changed_baseline_line_fails_verify`): snapshot, change one line that matched the baseline → `verify` returns that line; the CLI exits 1.
- **Edge case** (`fork_baseline_is_the_recorded_commit`): a mod in `forks.json` reads its baseline from the bare repository at the recorded commit, with no fetch.
- **Edge case** (`managed_copy_is_skipped`): `buvis-lib.js` with the sync header is not reported as a local file.
- **Error case** (`mod_without_baseline_exits_2`): an own mod (no `cloned_from`, no fork, no hmod entry) → exit 2 with its name.

## Risks

- **A shipped mod moved on since the clone was made** (`my-space-folders` is from `spaces` 0.1.10): more lines count as local than were edited by hand. The rule still holds in the safe direction: `--verify` protects every line that matches today's shipped file, and the ring sites are named.
- **The sidebar is split** (PRD 00017, 2026-12-23): the shipped `spaces` mod has `main.js` only, so the tool reports `tree.js` and the other new files as wholly local, and `--verify` protects no line in them. The `tree.js` diff is the proof for the ring edit.
- **Herdr replaces or renames a clone**: clones are the person's and are never updated by Herdr; click step 3 checks that no `-edited` move happened.
- **The next Herdr release rebase drops the lib import**: the `my-worktree` note in `AGENTS.local.md` names both lines, and `clone_rings_come_from_the_lib` fails if they are lost.
- **The scan ages**: Phase 0 runs the tool again and records each new finding with a decision.
- **Small features met during the build**: none is listed, so none is built. Record a proposal in the report.
