---
default_model: opus
model_tier_rationale: edits to mods that an unattended merge rewrites; judgment on which local line repeats a lib export; a wrong edit fails sysup later, not a test now
eligibility: ls docs/dev/project-management/prds/done/00013-*
---

# The gallery mods and two forks use the lib where they already differ (E)

Source: `docs/dev/project-management/intake/processed/00009-shared-mod-code/discovery.md`.
Sequence: E of six, the last. Builds on PRD 00009 (`lib/buvis-lib.js`, `bin/sync-lib`, `tests/lib-local.test.mjs`) and PRD 00013 (`bin/local-edits.mjs`). The `eligibility:` line holds this PRD until 00013 is in `done/`.
Build in an attended session: this home is not a git repository (`AGENTS.local.md`). Commit per mod to `~/.buvis`.

## Overview

### Problem Statement
Gallery mods with local edits are merged with upstream by `bin/hmod-merge`, unattended in sysup once past their first update. Two forks (`reviewer`, `on-screen`) are merged by hand. Several of their local edits repeat shared code: six of them define the busy ring again. The discovery puts these mods in scope, with a strict rule: lib code replaces only lines that are already a local edit, and edits stay small and away from lines that upstream changes.

Decisions on the discovery's open question about mod classes (measured 2026-11-29 against the commits in `sources.json` and `forks.json`):
- `obsidian` and `recall` hold local code edits, so they are in the merge lane. `GALLERY.md` lists seven merge-lane mods and omits them; this PRD corrects the list.
- `markdown-panel` has no code edit. It stays in the unedited lane and out of scope.
- `tab-notes` has no upstream. It is an own mod (PRD 00011 covers it).

Local lines that repeat a lib export, by the same measurement:

| Mod | Lane | Site |
|---|---|---|
| `revive` | merge | `busyLabel` in `mods/revive/main.js` |
| `filetree` | merge | `busyNote` in `mods/filetree/main.js` |
| `worktreeinclude` | merge | `spinner` in `mods/worktreeinclude/main.js` (size 11; it sets no color today) |
| `ciupaga` | merge | the Run button in `mods/ciupaga/ui.js` |
| `walkthrough` | merge | the local `ring` helper in `mods/walkthrough/view.js` |
| `reviewer` | fork | the local `spinner` helper in `mods/reviewer/main.js` (size 13) |
| `file-icons`, `obsidian`, `recall`, `on-screen` | merge, fork | none: their `notify` calls are plain notices, and `recall` looks up one launcher, not the installed list |
| `file-picker` | merge | its error toast repeats `backTo`, but the folder is not in dotfiles (no upstream license; `GALLERY.md`). A lib import there would not survive a reinstall. Out of this PRD. |

### Target Users
The owner of this Herdr setup, and sysup, which merges these mods unattended.

### Success Metrics
- `node --test tests/revive-local.test.mjs tests/filetree-local.test.mjs tests/worktreeinclude-local.test.mjs tests/ciupaga-local.test.mjs tests/walkthrough-local.test.mjs tests/reviewer-local.test.mjs tests/lib-local.test.mjs` passes.
- `bun test bin/hmod-merge.test.ts` passes, including `merge_keeps_the_lib_copy_and_its_import_line`.
- `node bin/local-edits.mjs --verify docs/dev/project-management/autopilot/reports/00014-local-edits-before.json` exits 0.
- `bin/hmod-merge status` prints no line for the six touched mods, or each printed mod was merged in Phase 2.
- `herdr-app check` exits 0 for the six touched mods.
- The user completes the click list in Phase 3.

## Functional Decomposition

### Capability: Adoption in merged mods

#### Feature: Rings come from the lib
- **Description**: The six ring sites call `ring`.
- **Inputs**: The six files of the table; the lib copy in each folder.
- **Outputs**: Per mod: `bin/sync-lib add lib/buvis-lib.js <mod>`; one new import line `import { ring } from "./buvis-lib.js";` on its own line after the last existing import of the file; the ring expression replaced by `ring(t)` or `ring(t, <its size>)`.
- **Behavior**:
  - Premise per mod: the ring line is a local edit. Re-check with `node bin/local-edits.mjs <mod>` at execution; a ring line that matches the baseline is skipped and reported.
  - `walkthrough`: delete the local `ring` helper; the import gives the same name, so the call sites do not change. `reviewer`: delete the local `spinner` helper and call `ring(t, 13)` at its call sites, or keep the name with `import { ring as spinner }` when its calls pass no size other than the default; choose the form that changes fewer lines, and record it.
  - `ciupaga`: `ring(theme())` in place of the inline expression. `worktreeinclude`: `ring(t, 11)`; this adds the `working` color that the other rings have.
  - An existing import line of upstream is never edited: the lib import is a new line.
  - Re-scan rule: run the tool for every mod in `forks.json` and `sources.json`. A local line that is the same expression as a lib export's body is replaced the same way. Any other finding is reported, not changed. A mod with no such line gets no lib copy.

#### Feature: Local-edit tests for sysup
- **Description**: Each touched mod has a test that an unattended merge cannot pass with a lost edit.
- **Inputs**: `tests/<mod>-local.test.mjs`. sysup runs `tests/*-local.test.mjs` after `hmod-merge --auto`.
- **Outputs**: Per touched mod a test `<mod>_ring_comes_from_the_lib`: the edited file imports `ring` from `./buvis-lib.js` and does not hold `workspace-chrome/spinner.svg`. New files for `revive`, `filetree`, `worktreeinclude`, `ciupaga`, `reviewer`; `tests/walkthrough-local.test.mjs` is extended.
- **Behavior**: In `tests/walkthrough-local.test.mjs` the test "walkthrough shows the shared ring for busy states, never braille frames" keeps its rule; only its check of where `ring` is defined changes to the import. Premise: `rg -c "^test\(" tests/walkthrough-local.test.mjs` gives 8 before the edit and 9 after.

### Capability: Merge safety

#### Feature: A merge keeps the lib copy
- **Description**: Prove that `bin/hmod-merge` keeps a local file and a local import line.
- **Inputs**: `bin/hmod-merge.test.ts`, which builds a throwaway upstream.
- **Outputs**: The test `merge_keeps_the_lib_copy_and_its_import_line`: a mod with a `buvis-lib.js` that upstream lacks and one added import line; upstream changes another line; after the merge both are present and `herdr-app check` is not broken by them.
- **Behavior**: A second case in the same test: upstream changes the line directly above the added import. The merge either succeeds with the import kept, or stops as a conflict that changes nothing. Both outcomes pass; a merge that drops the import fails.

#### Feature: Close on current upstream
- **Description**: The PRD closes with every touched mod merged with its current upstream.
- **Inputs**: `bin/hmod-merge status` (it fetches from GitHub).
- **Outputs**: For each touched mod that is behind: `bin/hmod-merge <mod>`, run in this attended session.
- **Behavior**: A conflict changes nothing; resolve it in the work folder that the tool names, or keep the local version, and record the choice. `reviewer` is a fork and is always merged by hand. Never run `hmod update --force`.

#### Feature: Ledger
- **Description**: The ledgers say what is true after this PRD.
- **Inputs**: `GALLERY.md`, `AGENTS.local.md`.
- **Outputs**: `GALLERY.md` "Keeping mods current": the merge lane names `obsidian` and `recall` too; each touched mod's row or note says "ring from `buvis-lib.js`, kept by `tests/<mod>-local.test.mjs`". `AGENTS.local.md` "Gallery mods": the merge-lane list matches, and one line says that a lib import in a gallery mod is a new line after the last import.
- **Behavior**: Read each file again right before the edit.

## Structural Decomposition

### Repository Structure

```
mods/revive/buvis-lib.js                 # new managed copy
mods/revive/main.js                      # Maps to: Rings come from the lib
mods/filetree/buvis-lib.js               # new managed copy
mods/filetree/main.js
mods/worktreeinclude/buvis-lib.js        # new managed copy
mods/worktreeinclude/main.js
mods/ciupaga/buvis-lib.js                # new managed copy
mods/ciupaga/ui.js
mods/walkthrough/buvis-lib.js            # new managed copy
mods/walkthrough/view.js
mods/reviewer/buvis-lib.js               # new managed copy
mods/reviewer/main.js
tests/revive-local.test.mjs              # Maps to: Local-edit tests for sysup
tests/filetree-local.test.mjs
tests/worktreeinclude-local.test.mjs
tests/ciupaga-local.test.mjs
tests/reviewer-local.test.mjs
tests/walkthrough-local.test.mjs
bin/hmod-merge.test.ts                   # Maps to: A merge keeps the lib copy
GALLERY.md
AGENTS.local.md
docs/dev/project-management/autopilot/reports/00014-local-edits-before.json
docs/dev/project-management/autopilot/reports/00014-acceptance.md
```

### Module: Merged mods
- **Maps to capability**: Adoption in merged mods
- **Responsibility**: The ring through the lib, inside lines that are already local.
- **Location**: `mods/revive/main.js`, `mods/filetree/main.js`, `mods/worktreeinclude/main.js`, `mods/ciupaga/ui.js`, `mods/walkthrough/view.js`, `mods/reviewer/main.js`
- **Exports**: none new.
New symbols: `revive_ring_comes_from_the_lib`, `filetree_ring_comes_from_the_lib`, `worktreeinclude_ring_comes_from_the_lib`, `ciupaga_ring_comes_from_the_lib`, `walkthrough_ring_comes_from_the_lib`, `reviewer_ring_comes_from_the_lib`, `revive-local.test.mjs`, `filetree-local.test.mjs`, `worktreeinclude-local.test.mjs`, `ciupaga-local.test.mjs`, `reviewer-local.test.mjs`

### Module: Merge safety
- **Maps to capability**: Merge safety
- **Responsibility**: The merge test, the closing merges, the ledgers.
- **Location**: `bin/hmod-merge.test.ts`, `GALLERY.md`, `AGENTS.local.md`
- **Exports**: none.
New symbols: `merge_keeps_the_lib_copy_and_its_import_line`

## Dependency Graph

### Foundation Layer (Phase 0)
PRD 00013 is done (checked by `eligibility:`).
- **Merge safety (test)**: no dependency inside this PRD. It runs first: if a merge drops a local file, this PRD stops.

### Core Layer (Phase 1)
- **Merged mods**: Depends on [Merge safety (test)].

### Integration Layer (Phase 2)
- **Merge safety (closing merges, ledgers)**: Depends on [Merged mods].

## Implementation Phases

### Phase 0: Foundation
**Goal**: The merge engine is proven safe for a lib copy, and the before state is saved.

**Tasks**:
- [ ] Add `merge_keeps_the_lib_copy_and_its_import_line` to `bin/hmod-merge.test.ts`. Premise: `bin/hmod-merge.ts` copies every local file into the merge (`hashTree(s.dir)` in `merge`). If the test shows that a local file or the import line is lost, stop this PRD and report; do not change `bin/hmod-merge.ts` here. (no deps) - Acceptance: `bun test bin/hmod-merge.test.ts` passes.
- [ ] Run `node bin/local-edits.mjs` for every mod in `forks.json` and `sources.json`; record in `docs/dev/project-management/autopilot/reports/00014-acceptance.md` each local line that repeats a lib export, with "replace" or "report only" and the reason. Then save the snapshot with `--save docs/dev/project-management/autopilot/reports/00014-local-edits-before.json`. (no deps) - Acceptance: the JSON file exists; the report covers every mod of the table in this PRD.
- [ ] Save the before screenshots of the six mods' busy views where one can be shown, and of each mod's normal view otherwise (`herdr-app shot`). Follow "The live window" in `AGENTS.local.md`. (no deps) - Acceptance: 6 PNG files exist under `docs/dev/project-management/autopilot/reports/`.

**Exit Criteria**: The merge test passes and the before state is on disk.

### Phase 1: Core
**Goal**: The six mods take the ring from the lib, each guarded by a test.

**Tasks**:
- [ ] `revive`: copy, import line, `busyLabel` uses `ring(t)`; `tests/revive-local.test.mjs`. (depends on: Phase 0) - Acceptance: `node --test tests/revive-local.test.mjs` passes; `herdr-app check mods/revive` exits 0.
- [ ] `filetree`: copy, import line, `busyNote` uses `ring(t)`; `tests/filetree-local.test.mjs`. (depends on: Phase 0) - Acceptance: `node --test tests/filetree-local.test.mjs` passes; `herdr-app check mods/filetree` exits 0.
- [ ] `worktreeinclude`: copy, import line, `ring(t, 11)`; `tests/worktreeinclude-local.test.mjs`. (depends on: Phase 0) - Acceptance: `node --test tests/worktreeinclude-local.test.mjs` passes; `herdr-app check mods/worktreeinclude` exits 0.
- [ ] `ciupaga`: copy, import line in `mods/ciupaga/ui.js`, `ring(theme())`; `tests/ciupaga-local.test.mjs`. (depends on: Phase 0) - Acceptance: `node --test tests/ciupaga-local.test.mjs` passes; `herdr-app check mods/ciupaga` exits 0.
- [ ] `walkthrough`: copy, import line, delete the local helper; extend `tests/walkthrough-local.test.mjs` with its premise. (depends on: Phase 0) - Acceptance: `node --test tests/walkthrough-local.test.mjs` passes with 9 tests; `herdr-app check mods/walkthrough` exits 0.
- [ ] `reviewer`: copy, import line, the helper replaced; `tests/reviewer-local.test.mjs`. (depends on: Phase 0) - Acceptance: `node --test tests/reviewer-local.test.mjs tests/window-hidden.test.mjs` passes; `herdr-app check mods/reviewer` exits 0.
- [ ] Verify the scope. (depends on: the six tasks) - Acceptance: `node bin/local-edits.mjs --verify docs/dev/project-management/autopilot/reports/00014-local-edits-before.json` exits 0.

**Exit Criteria**: No line that matched upstream changed.

### Phase 2: Integration
**Goal**: The touched mods are current with upstream, and the ledgers are true.

**Tasks**:
- [ ] Run `bin/hmod-merge status`. For each touched mod that it names, run `bin/hmod-merge <mod>` and record the outcome in the report. (depends on: Phase 1) - Acceptance: a second `bin/hmod-merge status` prints no line for the six mods; the six `-local` tests still pass.
- [ ] The ledger edits of "Feature: Ledger". (depends on: Phase 1) - Acceptance: `rg -c "obsidian" GALLERY.md` and `rg -c "buvis-lib" GALLERY.md AGENTS.local.md` find the files; the merge-lane sentence in `GALLERY.md` names nine mods.

**Exit Criteria**: Once, after the last task: `node --test tests/*.test.mjs mods/*/*.test.mjs mods/runway/test.mjs` passes, `bun test bin/hmod-merge.test.ts` passes and `bin/sync-lib status` exits 0.

### Phase 3: Attended acceptance
**Goal**: The user confirms the six mods in the live window.

**Tasks**:
- [ ] Save the after screenshots of the same six views and link the pairs in the report. (depends on: Phase 2) - Acceptance: the report names 12 PNG files that exist.
- [ ] Hand this click list to the user, and record each result in the report. (depends on: Phase 2) - Acceptance: the report has a result for each step.
  1. Press Ctrl-Q `m` `r` (Revive). Its dialog opens, and its loading line shows the ring.
  2. Open the Files panel in a large repository. The ring shows while the tree loads.
  3. Press Ctrl-Q `m` `i` (Worktreeinclude). A busy action shows the ring in the `working` color.
  4. Press Ctrl-Q `m` `t` (Ciupaga) and run a task. The Run button shows the ring beside `Cancel`.
  5. Press Ctrl-Q `m` `w` (Walkthrough) and click Generate on a small diff. Each busy state shows the ring.
  6. Open the Changes panel (reviewer) and click its refresh. The ring shows.
  7. Run `herdr-app status` in a terminal. It reports no mod error.
  8. Run `bin/hmod-merge status`. It prints nothing for these six mods.

**Exit Criteria**: Every step has the result "ok", or a defect is fixed and its step repeated.

## Test Strategy

### Critical Scenarios
- **Happy path** (`merge_keeps_the_lib_copy_and_its_import_line`): upstream changes an unrelated line → the merged mod holds `buvis-lib.js`, the import line and the upstream change.
- **Edge case** (same test, second case): upstream changes the line above the import → the import survives, or the merge stops as a conflict and the mod folder is unchanged.
- **Happy path** (`walkthrough_ring_comes_from_the_lib` and the five like it): the file imports `ring` from `./buvis-lib.js` and holds no `workspace-chrome/spinner.svg`.
- **Error case**: a merge that restores upstream's own busy mark removes the import or the call → the mod's `-local` test fails, and sysup's step fails with it.
- **Scope**: `--verify` exits 1 when a line that matched upstream was changed.

## Risks

- **Small gain for a real cost**: in five of the six mods the lib replaces one line, and each mod gains a copied file and one import line near upstream's imports. This follows the user's decision to cover every edited mod. The final report names the cost so the user can narrow the set; a mod left out keeps its own ring line.
- **An unattended sysup merge conflicts on the import line**: the import is a new line, not an edit of upstream's. A conflict changes nothing and fails the sysup step with the command to run. Phase 0 tests both cases.
- **Upstream adds its own `buvis-lib.js`**: the name is local to this setup; a clash would stop the merge as a conflict, not overwrite the copy.
- **`hmod` shows these mods as edited**: they already are. `hmod update --force` on them stays forbidden (`AGENTS.local.md`).
- **A lib change later touches six more folders**: `bin/sync-lib` writes them, and `tests/lib-local.test.mjs` fails on a missed one.
- **The scan ages**: Phase 0 runs the tool again; a new finding is recorded with a decision before any edit.
- **Small features met during the build**: none is listed, so none is built. Record a proposal in the report.
