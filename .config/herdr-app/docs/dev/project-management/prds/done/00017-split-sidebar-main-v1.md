---
design: skip
catchup: skip
default_model: sonnet
model_tier_rationale: pure moves with named methods per file; existing tests fail on a lost import
---
# Split the sidebar's main.js

Source: docs/dev/project-management/intake/processed/00017-split-sidebar-main/discovery.md
Scope: repo

## Problem

`mods/my-space-folders/main.js` has about 2,080 lines, over the user's limit of 800 per file.
Every change to the sidebar loads and risks the whole file, and several sessions edit it at once.

## Solution

Move code into new files of the same mod, one file per commit. Methods go into an exported
object, and the last lines of `main.js` attach it to the class, as they do for `list.js` and
`filters.js`. Module-level helpers that the moved methods use go into `model.js`, so that no
new file imports `main.js`.

## Requirements

### Must have
- Every `.js` file in `mods/my-space-folders/` has 800 lines or fewer.
- A pure move: no change in behavior or look, no renames.
- After each task the mod loads. The app reloads it on every save, so write a new file
  before `main.js` imports it.
- `main.js` still exports `rule`, `glyph`, `tone` and the default class.
- No assertion in `tests/` changes.

### Nice to have
- Every new file has 400 lines or fewer.

## Implementation

The sections of `main.js` to move are named by method, because line numbers shift.

### Module: model
- **Location**: `mods/my-space-folders/model.js`
- **Responsibility**: the module-level constants and helpers above the class (folder files,
  folder rules, places, status glyph and tone, dialog controls)
- **Exports**: what `main.js` and the new files use

### Module: repos
- **Location**: `mods/my-space-folders/repos.js`
- **Responsibility**: git state, watching and icons: the methods from `checkNew` to
  `findFolderIcon`
- **New symbols:** `repoState`

### Module: attention
- **Location**: `mods/my-space-folders/attention.js`
- **Responsibility**: agent state, filtering and waiting: the methods from `agentState` to
  `wait`, with `saveWait` and `waitView`
- **New symbols:** `attention`

### Module: agent rows
- **Location**: `mods/my-space-folders/agent-rows.js`
- **Responsibility**: the rows of agents, runs and helpers: the methods from `hover` to
  `helperRow`
- **New symbols:** `agentRowViews`

### Module: folder actions
- **Location**: `mods/my-space-folders/folder-actions.js`
- **Responsibility**: making, moving and editing folders: the methods from `loadFolders` to
  `choose`, and the views `folderMenuView` and `editView`
- **New symbols:** `folderActions`

### Module: tree
- **Location**: `mods/my-space-folders/tree.js`
- **Responsibility**: the tree: the methods from `foldered` to `compact`, without
  `folderMenuView` and `editView`
- **New symbols:** `treeViews`

### Module: main
- **Location**: `mods/my-space-folders/main.js`
- **Responsibility**: `init`, `render`, the small toggles and the lines that attach the parts

### Dependencies
- model: no dependencies (foundation)
- repos, attention, agent rows, folder actions, tree: depend on [model]
- main: depends on all of them

## Tasks

Work runs attended in this folder. It has no git checkout: the files are tracked in the
`~/.buvis` bare repo, and commits go through warrant. After each task run
`herdr-app check mods/my-space-folders` and
`node --test tests/mod-ports.test.mjs tests/sidebar-*.test.mjs tests/window-hidden.test.mjs`.

### Phase 0: Foundation
- [ ] Move the helpers above the class into `mods/my-space-folders/model.js` - the mod check
  and the tests pass

### Phase 1: Core
- [ ] Move the tree into `mods/my-space-folders/tree.js` (depends on: Phase 0) - the mod check
  and the tests pass
- [ ] Move the repo methods into `mods/my-space-folders/repos.js` (depends on: Phase 0) - the
  mod check and the tests pass
- [ ] Move the attention methods into `mods/my-space-folders/attention.js` (depends on:
  Phase 0) - the mod check and the tests pass
- [ ] Move the agent row methods into `mods/my-space-folders/agent-rows.js` (depends on:
  Phase 0) - the mod check and the tests pass
- [ ] Move the folder methods into `mods/my-space-folders/folder-actions.js` (depends on:
  Phase 0) - the mod check and the tests pass

### Phase 2: Close
- [ ] Add `tests/sidebar-files.test.mjs`: each `.js` file of the mod has 800 lines or fewer
  (depends on: Phase 1) - `node --test tests/sidebar-files.test.mjs` passes
- [ ] Name the new files in the "Code:" bullet of `AGENTS.local.md` (depends on: Phase 1) -
  `rg -c "model.js|tree.js|repos.js|attention.js|agent-rows.js|folder-actions.js" AGENTS.local.md`
  is at least 1

## Success Criteria

- `herdr-app check mods/my-space-folders` passes and `herdr-app status` shows no errors.
- `node --test tests/*.test.mjs` passes.
