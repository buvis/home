---
default_model: opus
model_tier_rationale: invented contracts (sync tool header and states, harness exports, lib signatures) that PRDs 00010 to 00014 consume; edits to 13 existing test loaders
eligibility: ls docs/dev/project-management/prds/done/00007-*
---

# Shared mod library: lib, sync tool, drift test, test harness (A)

Source: `docs/dev/project-management/intake/processed/00009-shared-mod-code/discovery.md`.
Sequence: A of six (A 00009, B 00010, C1 00011, C2 00012, D 00013, E 00014). Prerequisite: PRD 00007 (`docs/dev/project-management/prds/backlog/00007-runway-lane-autopilot-scope-v1.md`) is built first, because both edit `mods/runway/main.js`. The `eligibility:` line holds this PRD until 00007 is in `done/`.
Build in an attended session: this home is not a git repository (`AGENTS.local.md`). Commit per mod to `~/.buvis`.

## Overview

### Problem Statement
The mods repeat the same helpers, and each copy is kept by hand. A mod cannot import from outside its folder (`herdr-app check`: "resolves outside the application directory"), so shared code must be copied. Copies drift, in two places:
- `mods/ship-it-prs/prs.js:58` builds the worktree path with `slug` under a fixed `~/.herdr/worktrees`.
- Runway's `panelShown` (`mods/runway/read.js:119`) lacks the hidden-window check that `mods/ship-it/data.js:129` has.

The tests repeat too: 13 files register their own stand-in loader, and 5 build their own fake element tree.

Decisions on the discovery's open questions (made 2026-11-29 from the code scan):
- **One lib file.** All shared code is `lib/buvis-lib.js`, copied to `mods/<mod>/buvis-lib.js`. One file per mod makes each update one atomic rename. The name is flat because `mods/recall/lib/` is an upstream folder.
- **No manifest.** A managed copy is a file whose first line is the sync header. The tool finds copies by that line.
- **`data.js` stays one file.** `mods/ship-it/data.js` is the source; the tool copies it to `mods/ship-it-prs/data.js` and `mods/ship-it-review/data.js`. It does not import the lib. `mods/ship-it-issues` stops carrying it.
- **No shared worktree parser.** The five parsers of `git worktree list` return three different shapes, and two are upstream code. They stay.

### Target Users
The owner of this Herdr setup, and each agent session that edits a mod.

### Success Metrics
- `node --test tests/sync-lib.test.mjs tests/lib.test.mjs tests/lib-local.test.mjs tests/harness.test.mjs` passes.
- `node --test --test-name-pattern "pr_worktree_uses_configured_directory" tests/ship-it-prs-local.test.mjs` passes, and fails against the code before this PRD.
- `node --test --test-name-pattern "refresh while the window is hidden" tests/window-hidden.test.mjs` passes, and fails against the code before this PRD.
- `rg -l registerHooks mods tests` prints `tests/harness.mjs` only.
- `bin/sync-lib status` exits 0.
- The user completes the click list in Phase 3.

## Functional Decomposition

### Capability: Shared source

#### Feature: Lib module
- **Description**: One module with the helpers that the own mods and the ship-it family repeat.
- **Inputs**: The host modules `herdr` and `gpui-kit` only. It imports no other file.
- **Outputs**: These exports. "From" names the copy whose text is taken as is.

| Export | From | Notes |
|---|---|---|
| `READ` | `mods/ship-it/data.js:59` | |
| `tilde(path)` | `mods/ship-it/data.js:61` | |
| `ago(iso)` | `mods/ship-it/data.js:255` | |
| `Recent` | `mods/ship-it/data.js:83` | |
| `backTo(f)` | `mods/ship-it/data.js:11` | |
| `location(last)` | `mods/ship-it/data.js:68` | |
| `shownTab()`, `modShown(mod)`, `panelShown(id)` | `mods/ship-it/data.js:110-133` | with `windowHidden` |
| `places(on)`, `spaceAt(path, where, paths)` | `mods/runway/read.js:124`, `:153` | |
| `installedAgents(on)` | `mods/runway/read.js:132` | |
| `worktreeDirectory(on)` | `mods/ship-it-issues/issues.js:119` | `on` null: use `home()`, run no program |
| `openIn(target)` | `launch` in `mods/runway/main.js:50` | see Behavior |
| `agentArgv(agent, options)` | new | see Behavior |
| `ring(t, size)` | `mods/runway/main.js:12` | `size` default 12 |

- **Behavior**:
  - `openIn({ folder, on, paths, name, argv, task })`: `s = spaceAt(folder, places(on), paths)`. With a space: `run("space.select", { id: s.id })`, then, only when `argv` is given, `run("tab.new", { space: s.id, folder, name, argv, ...(task ? { task } : {}) })`. Without a space: `run("space.new", { folder, machine: on ?? "", ...(name ? { tab: name } : {}), ...(argv ? { argv } : {}), ...(task ? { task } : {}) })`. `machine: ""` is this computer; an omitted machine would follow the focused space.
  - `agentArgv(agent, { argv = agent.run, unbound = false, prompt = false } = {})` returns a new array, in this order: (1) copy `argv`; (2) if `argv[0]` does not match `/(^|[/\\])run-agent$/`, put `"run-agent"` first; (3) if `unbound` and item 1 is not `"--no-sandbox"`, insert `"--no-sandbox"` at index 1; (4) if `agent.key === "codex"` and `"--no-daemon"` is absent, insert it at index 3 when item 1 is `"--no-sandbox"`, else at index 2; (5) if `prompt` and `agent.key === "copilot"` and `"-i"` is absent, append `"-i"`.

#### Feature: Sync tool
- **Description**: Copies a source file into mod folders and keeps the copies current.
- **Inputs**: The app home (the parent of `bin/`, or `HERDR_APP_HOME`). Sources are home-relative paths: `lib/buvis-lib.js`, `mods/ship-it/data.js`.
- **Outputs**: Copies at `mods/<mod>/<basename of source>`. Exit 0 when all is current, 1 when a copy was refused or is not current, 2 on a usage error.
- **Behavior**:
  - Header, line 1 of each copy: `// sync-lib: copy of <source> sha256:<64 hex>. Edit the source, then run bin/sync-lib.` The hash is of the body (all bytes after line 1) at the last sync.
  - State of a copy: `current` (body equals the source), `stale` (body hash equals the header hash, body differs from the source), `edited` (body hash differs from the header hash), `orphan` (the source is gone).
  - `bin/sync-lib` (no argument) scans the top-level `.js` files of each `mods/*/` for the header. It works one mod at a time. If a mod has an `edited` or `orphan` copy, it changes nothing in that mod, names the copy on stderr and exits 1 at the end. Otherwise it writes the new text of each stale copy to `mods/<mod>/.<name>.sync-tmp` (hidden: Herdr does not reload on it), reads each back and compares. A failed write or compare removes that mod's temp files and leaves the mod unchanged. Only then it renames each temp file over its copy.
  - `bin/sync-lib add <source> <mod>...` creates a copy. An existing target is accepted only when its text equals the source exactly, or it is a `current` or `stale` copy of the same source.
  - `bin/sync-lib status` prints `<state> <copy> <- <source>` per copy and exits 1 unless every copy is `current`.
  - Complete-set rule: a managed source imports no other managed source, so each rename is a complete update of one unit. A mod with one stale copy gets one atomic rename. The drift test enforces the import rule.

#### Feature: Drift test
- **Description**: Fails when a managed copy is not `current`.
- **Inputs**: `scanCopies` on the real home.
- **Outputs**: `tests/lib-local.test.mjs`. The name matches `tests/*-local.test.mjs`, so sysup runs it after `hmod-merge --auto`.
- **Behavior**: Tests `every_managed_copy_matches_its_source` and `managed_sources_do_not_import_each_other`. It replaces the test "the four ship-it folders carry the same data.js" in `tests/window-hidden.test.mjs`.

### Capability: Test harness

#### Feature: Host stand-ins and element tree
- **Description**: One loader and one fake element tree for all mod tests.
- **Inputs**: The import lists of `mods/*/*.js`, scanned into `names` as `tests/window-hidden.test.mjs:18-25` does.
- **Outputs**: `tests/harness.mjs` exports `installHost()`, `element`, `NODE`, `makeCx`, `TASK_ERRORS`, `expand`, `textOf`, `walk`, `norm`, `settle`, `hasSpinner`.
- **Behavior**: `installHost()` registers one resolve hook. `herdr` exports every scanned name and forwards each call to `globalThis.__herdr[name]`. `gpui-kit` and `gpui-base` export every scanned name as `globalThis.__kit[name]`, else an `element` factory; `View` is a class. The element tree, `makeCx`, `expand`, `textOf` and `walk` are the ones in `mods/runway/ui.test.mjs:33-94`. The `?case=` rule in the `registerHooks` call of `mods/runway/ui.test.mjs:18-31` stays, so a test can load a fresh module. Each of the 13 files drops its own `registerHooks` call and its own tree. Assertions do not change.

### Capability: Adoption

#### Feature: Own mods use the lib
- **Description**: Runway, the Issues panel and three more own mods import the lib copy.
- **Inputs**: `mods/<mod>/buvis-lib.js`.
- **Outputs**: No own definition of a lib export is left in these mods.
- **Behavior**:
  - `mods/runway/read.js`: delete `READ`, `location`, `findNode`, `panelShown`, `places`, `installedAgents`, `spaceAt`. Add `import { READ } from "./buvis-lib.js";` and `export { location, panelShown, places, spaceAt, installedAgents } from "./buvis-lib.js";`. This fixes the hidden-window bug.
  - `mods/runway/main.js`: `ring` and `launch` come from the lib (`openIn`). `argvFor` keeps its `direct` rule and returns `direct ? agentArgv(agent, { argv: start.argv }) : [...start.argv]`. `openLaneFor` takes its directory from `worktreeDirectory(null)`. `openRef` uses `backTo()`.
  - `mods/ship-it-issues/issues.js` and `mods/ship-it-issues/main.js`: every name they took from `./data.js` comes from the lib. `places`, `spaceAt`, `worktreeDirectory` and `installedAgents` are deleted from `issues.js`. `openWorktree` uses `agentArgv(agent, { prompt: true })` and `openIn`. Delete `mods/ship-it-issues/data.js`.
  - `mods/bim-projects/main.js` (2 sites), `mods/folio/main.js`, `mods/sudoku/main.js`: the busy ring is `ring(t, size)`.
  - Known change: a local space made by Issues passes `machine: ""` where it passed none. A test that pins the omitted `machine` changes to `machine: ""`; no other assertion changes.

#### Feature: The ship-it family uses the lib inside its local edits
- **Description**: The forks import the lib only where a line is already a local edit.
- **Inputs**: Local edits measured 2026-11-29 against the commits in `forks.json`.
- **Outputs**: `ring` in `mods/ship-it/main.js`, `mods/ship-it-file/main.js`, `mods/ship-it-review/main.js`, `mods/ship-it-prs/main.js`. In `mods/ship-it-prs/main.js` also `installedAgents` (lines 114 to 121), and `agentArgv(agent, { prompt: true })` with `openIn` (lines 228 to 230).
- **Behavior**: Premise: the named lines are local edits. Re-check each with `git --git-dir ~/.cache/hmod-merge/ashrodan__ship-it.git show <commit>:<path>` before the edit; a line that matches upstream is skipped and reported. `mods/ship-it-prs/prs.js` is upstream text: only the bug fix below touches it. Known change: an agent started from the PRs panel now runs through `run-agent`, as in Runway and Issues.

#### Feature: Fix the two drift bugs
- **Description**: The PRs panel obeys `worktrees.directory`; Runway does not load while the window is hidden.
- **Inputs**: `settings.json` `worktrees.directory`; `window()?.visible`.
- **Outputs**: `addWorktree` in `mods/ship-it-prs/prs.js` builds `` `${await worktreeDirectory(on)}/${main.split("/").pop()}/${slug(branch)}` ``. Its `home` lookup (lines 56 and 57) goes.
- **Behavior**: Each fix ships with a test that fails on the old code: `pr_worktree_uses_configured_directory` in `tests/ship-it-prs-local.test.mjs`, and "runway: a refresh while the window is hidden only marks the panel stale" in `tests/window-hidden.test.mjs`.

## Structural Decomposition

### Repository Structure

```
lib/buvis-lib.js                         # Maps to: Lib module
bin/sync-lib                             # sh shim: exec node "$(dirname "$0")/sync-lib.mjs" "$@"
bin/sync-lib.mjs                         # Maps to: Sync tool
tests/harness.mjs                        # Maps to: Host stand-ins and element tree
tests/harness.test.mjs
tests/lib.test.mjs
tests/sync-lib.test.mjs
tests/lib-local.test.mjs                 # Maps to: Drift test
tests/ship-it-prs-local.test.mjs         # new: the PRs bug test
tests/window-hidden.test.mjs             # harness; Runway bug test; data.js test removed
tests/mod-ports.test.mjs                 # harness
tests/walkthrough-local.test.mjs         # harness
tests/ship-it-issues-local.test.mjs      # harness
mods/runway/buvis-lib.js                 # managed copy
mods/runway/read.js
mods/runway/main.js
mods/runway/read.test.mjs                # harness
mods/runway/ui.test.mjs                  # harness
mods/runway/housekeeping-harness.mjs     # harness
mods/ship-it-issues/buvis-lib.js         # managed copy
mods/ship-it-issues/issues.js
mods/ship-it-issues/main.js
mods/ship-it-issues/data.js              # deleted
mods/ship-it-prs/buvis-lib.js            # managed copy
mods/ship-it-prs/data.js                 # managed copy of mods/ship-it/data.js (header added)
mods/ship-it-prs/prs.js
mods/ship-it-prs/main.js
mods/ship-it-review/buvis-lib.js         # managed copy
mods/ship-it-review/data.js              # managed copy (header added)
mods/ship-it-review/main.js
mods/ship-it/buvis-lib.js                # managed copy
mods/ship-it/main.js
mods/ship-it-file/buvis-lib.js           # managed copy
mods/ship-it-file/main.js
mods/bim-projects/buvis-lib.js           # managed copy
mods/bim-projects/main.js
mods/folio/buvis-lib.js                  # managed copy
mods/folio/main.js
mods/folio/lifecycle.test.mjs            # harness
mods/sudoku/buvis-lib.js                 # managed copy
mods/sudoku/main.js
mods/tab-notes/colors.test.mjs           # harness
mods/beeline/link.test.mjs               # harness
mods/prefix/palette.test.mjs             # harness
mods/prefix/panes.test.mjs               # harness
mods/my-worktree/remove.test.mjs         # harness
AGENTS.local.md
GALLERY.md
docs/dev/project-management/autopilot/reports/00009-acceptance.md
```

### Module: Lib
- **Maps to capability**: Shared source
- **Responsibility**: The one source of the shared helpers.
- **Location**: `lib/buvis-lib.js`
- **Exports**: the table in "Lib module".
New symbols: `openIn`, `agentArgv`, `worktreeDirectory`, `ring`, `buvis-lib.js`

### Module: Sync tool
- **Maps to capability**: Shared source
- **Responsibility**: Create, update and report managed copies.
- **Location**: `bin/sync-lib.mjs`, `bin/sync-lib`
- **Exports**:
  - `scanCopies(root)` - `[{ copy, source, state }]`
  - `syncAll(root)` - `{ written: [copy], refused: [{ copy, state }] }`
  - `addCopy(root, source, mod)` - writes one copy, throws on a refused target
New symbols: `scanCopies`, `syncAll`, `addCopy`, `sync-lib`, `sync-lib.mjs`

### Module: Harness
- **Maps to capability**: Test harness
- **Responsibility**: The stand-in loader and the fake element tree.
- **Location**: `tests/harness.mjs`
- **Exports**: `installHost()`, `element`, `NODE`, `makeCx`, `TASK_ERRORS`, `expand`, `textOf`, `walk`, `norm`, `settle`, `hasSpinner`
New symbols: `installHost`, `harness.mjs`

### Module: Tests
- **Maps to capability**: Shared source, Adoption
- **Responsibility**: The drift test, the tool and lib tests, the two bug tests.
- **Location**: `tests/lib-local.test.mjs`, `tests/sync-lib.test.mjs`, `tests/lib.test.mjs`, `tests/harness.test.mjs`, `tests/ship-it-prs-local.test.mjs`, `tests/window-hidden.test.mjs`
- **Exports**: none.
New symbols: `every_managed_copy_matches_its_source`, `managed_sources_do_not_import_each_other`, `pr_worktree_uses_configured_directory`, `edited_copy_is_refused_and_mod_left_unchanged`, `failed_write_leaves_mod_unchanged`, `stale_copy_is_replaced_by_one_rename`, `add_accepts_identical_text_only`, `agent_argv_orders_sandbox_daemon_and_prompt_flags`, `open_in_selects_space_or_makes_one`, `local_worktree_directory_runs_no_program`

## Dependency Graph

### Foundation Layer (Phase 0)
PRD 00007 is done (checked by `eligibility:`).
- **Harness**: no dependency.
- **Lib**: tested through the Harness.
- **Sync tool**: no dependency.

### Core Layer (Phase 1)
- **Loader migration**: Depends on [Harness]. It comes before adoption: a test with a fixed list of `herdr` names breaks when its mod imports the lib.

### Integration Layer (Phase 2)
- **Adoption and bug fixes**: Depends on [Lib, Sync tool, Loader migration].
- **Tests (drift)**: Depends on [Sync tool, Adoption].

## Implementation Phases

### Phase 0: Foundation
**Goal**: The harness, the lib and the tool exist and are tested. No mod changes.

**Tasks**:
- [ ] Write `tests/harness.mjs` and `tests/harness.test.mjs`. (no deps) - Acceptance: `node --test tests/harness.test.mjs` passes; it loads `mods/runway/main.js` and `mods/ship-it-prs/main.js` through `installHost()` and renders each once.
- [ ] Write `lib/buvis-lib.js` and `tests/lib.test.mjs` with `agent_argv_orders_sandbox_daemon_and_prompt_flags`, `open_in_selects_space_or_makes_one`, `local_worktree_directory_runs_no_program` and a hidden-window test of `panelShown`. (depends on: harness) - Acceptance: `node --test tests/lib.test.mjs` passes.
- [ ] Write `bin/sync-lib.mjs`, the shim `bin/sync-lib` (mode 755) and `tests/sync-lib.test.mjs` with `edited_copy_is_refused_and_mod_left_unchanged`, `failed_write_leaves_mod_unchanged`, `stale_copy_is_replaced_by_one_rename`, `add_accepts_identical_text_only`. The tests use a temp folder as the home. (no deps) - Acceptance: `node --test tests/sync-lib.test.mjs` passes.

**Exit Criteria**: The three test files pass.

### Phase 1: Core
**Goal**: All mod tests load through the harness.

**Tasks**:
- [ ] Move the 13 files that call `registerHooks` to `tests/harness.mjs`: `tests/window-hidden.test.mjs`, `tests/mod-ports.test.mjs`, `tests/walkthrough-local.test.mjs`, `tests/ship-it-issues-local.test.mjs`, `mods/runway/read.test.mjs`, `mods/runway/ui.test.mjs`, `mods/runway/housekeeping-harness.mjs`, `mods/folio/lifecycle.test.mjs`, `mods/tab-notes/colors.test.mjs`, `mods/beeline/link.test.mjs`, `mods/prefix/palette.test.mjs`, `mods/prefix/panes.test.mjs`, `mods/my-worktree/remove.test.mjs`. Premise: the `test(` counts of 2026-11-29 (in this order: 8, 24, 8, 5, 10, 18, 0, 1, 1, 4, 2, 5, 6); re-count with `rg -c "^\s*test\(" <file>` before the edit (no match means 0), and keep each count. A count that differs before the edit is reported and that number is kept. (depends on: Phase 0) - Acceptance: `node --test` passes for each of the 13 files and for `mods/runway/housekeeping.test.mjs`, `mods/runway/housekeeping-actions.test.mjs`, `mods/runway/housekeeping-guards.test.mjs`; `rg -l registerHooks mods tests` prints `tests/harness.mjs` only.

**Exit Criteria**: One loader and one element tree are left.

### Phase 2: Integration
**Goal**: The mods use the lib, the copies are managed, the two bugs are fixed.

**Tasks**:
- [ ] Add the two bug tests and watch each fail. (depends on: Phase 1) - Acceptance: both named tests fail before the next two tasks.
- [ ] Runway: `bin/sync-lib add lib/buvis-lib.js runway`, then the `read.js` and `main.js` edits. (depends on: Phase 1) - Acceptance: `node --test mods/runway/read.test.mjs mods/runway/ui.test.mjs mods/runway/housekeeping.test.mjs mods/runway/housekeeping-actions.test.mjs mods/runway/housekeeping-guards.test.mjs mods/runway/lane.test.mjs` passes; `herdr-app check mods/runway` exits 0.
- [ ] Issues: add the copy, edit `issues.js` and `main.js`, delete `mods/ship-it-issues/data.js`. (depends on: Phase 1) - Acceptance: `node --test tests/ship-it-issues-local.test.mjs` passes; `rg -c "data.js" mods/ship-it-issues` finds nothing; `herdr-app check mods/ship-it-issues` exits 0.
- [ ] PRs: add the copy, fix `addWorktree`, edit the three local-edit sites of `main.js`. (depends on: Phase 1) - Acceptance: `node --test tests/ship-it-prs-local.test.mjs` passes; `herdr-app check mods/ship-it-prs` exits 0.
- [ ] `data.js`: `bin/sync-lib add mods/ship-it/data.js ship-it-prs ship-it-review`; write `tests/lib-local.test.mjs`; remove the old `data.js` test and the `PANELS` constant from `tests/window-hidden.test.mjs`. (depends on: Issues task) - Acceptance: `node --test tests/lib-local.test.mjs tests/window-hidden.test.mjs` passes.
- [ ] Ring: add the copy to `ship-it`, `ship-it-file`, `ship-it-review`, `bim-projects`, `folio`, `sudoku` and use `ring`. Premise for the three forks: the ring line is a local edit; else skip and report. (depends on: Phase 1) - Acceptance: `herdr-app check` exits 0 for each of the six; `rg -c "workspace-chrome/spinner.svg" <mod>/main.js` finds nothing in the edited files.
- [ ] Ledgers: in `AGENTS.local.md` add a section "Shared code" (source, tool, header rule, "never edit a copy") and the new tests; in `GALLERY.md` replace "data.js is copied to all four ship-it folders" with the sync rule. Read each file again right before the edit. (depends on: the tasks above) - Acceptance: `rg -c "sync-lib" AGENTS.local.md GALLERY.md` finds both files.

**Exit Criteria**: `bin/sync-lib status` exits 0. Once, after the last task: `node --test tests/*.test.mjs mods/*/*.test.mjs mods/runway/test.mjs` passes.

### Phase 3: Attended acceptance
**Goal**: The user confirms the panels work in the live window.

**Tasks**:
- [ ] Save a before and an after screenshot of each touched panel (Runway, Issues, PRs, Projects) with `herdr-app shot` and link them in `docs/dev/project-management/autopilot/reports/00009-acceptance.md`. Take the before shots at the start of Phase 2. Follow "The live window" in `AGENTS.local.md`. (depends on: Phase 2) - Acceptance: the report names 8 PNG files that exist.
- [ ] Hand this click list to the user, and record each result in the report. (depends on: Phase 2) - Acceptance: the report has a result for each step.
  1. Open the Runway panel. The cards of this repository show.
  2. Click a card's step button (for example `Build`). The agent popup lists the installed agents. Press Escape.
  3. Open the Issues panel and open one issue. Click `Solve`. The same popup shows. Press Escape.
  4. Open the PRs panel and open a PR that has no worktree. Click `Create worktree`. A space opens on a folder under `~/git/src/worktrees` (the value of `worktrees.directory`).
  5. Hide the Herdr window for one minute, then show it. Runway shows the ring for a moment and then the current cards.
  6. Open the Projects panel. The ring shows while it reads the notes.
  7. In a terminal, add a comment line to `lib/buvis-lib.js` and run `bin/sync-lib`. Then run `herdr-app status`. It reports no mod error, and the panels still draw.
  8. Remove the comment line and run `bin/sync-lib` again. `bin/sync-lib status` exits 0.

**Exit Criteria**: Every step has the result "ok", or a defect is fixed and its step repeated.

## Test Strategy

### Critical Scenarios
- **Happy path** (`stale_copy_is_replaced_by_one_rename`): the source changes, the copy is clean → one rename, new header hash, state `current`.
- **Edge case** (`add_accepts_identical_text_only`): a target with the same text as the source gets the header; a target with other text is refused.
- **Error case** (`edited_copy_is_refused_and_mod_left_unchanged`): one copy of a mod is edited, another is stale → no file of that mod changes, exit 1.
- **Error case** (`failed_write_leaves_mod_unchanged`): the temp write fails → no rename, no temp file left.
- **Argv** (`agent_argv_orders_sandbox_daemon_and_prompt_flags`): `{ key: "codex", run: ["codex"] }` with `unbound` → `["run-agent", "--no-sandbox", "codex", "--no-daemon"]`; `{ key: "copilot", run: ["/bin/run-agent", "copilot"] }` with `prompt` → `["/bin/run-agent", "copilot", "-i"]`.
- **Bug 1** (`pr_worktree_uses_configured_directory`): `worktrees.directory` is `/wt`, repo `repo`, branch `feature/x` → `git worktree add` gets `/wt/repo/feature-x`.
- **Bug 2**: Runway shown, window hidden, `refresh(cx)` → `loading` false, `stale` true.

## Risks

- **A copy is edited by mistake**: the tool refuses it, the drift test fails, and line 1 of the copy names the source.
- **A reload lands between two renames of one mod** (`data.js` and `buvis-lib.js` in `ship-it-prs` or `ship-it-review`): the two sources do not import each other, so each mix is a working set. Click step 7 checks a live sync.
- **Another session edits a mod during the build**: read each file again right before the edit; commit per mod.
- **A harness move weakens a test**: the `test(` counts are pinned, and no assertion changes.
- **The scan ages**: line numbers are from 2026-11-29. Each task re-reads its lines; a named line that is gone is reported, not guessed.
- **Small features met during the build**: none is listed, so none is built. Record a proposal in the report.
