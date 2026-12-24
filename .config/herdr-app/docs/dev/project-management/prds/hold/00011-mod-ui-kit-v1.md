---
default_model: opus
model_tier_rationale: invented kit signatures that five panels and PRD 00012 consume; visual rework of the PR row where the look is the deliverable
eligibility: ls docs/dev/project-management/prds/done/00010-*
---

# One UI kit for the side panels, and the reworked PR row (C1)

Source: `docs/dev/project-management/intake/processed/00009-shared-mod-code/discovery.md`.
Sequence: C1 of six. Builds on PRD 00009 (lib, sync tool, harness) and PRD 00010 (the roster mod, the single `Review` action). The `eligibility:` line holds this PRD until 00010 is in `done/`.
Build in an attended session: this home is not a git repository (`AGENTS.local.md`). Commit per mod to `~/.buvis`.

## Overview

### Problem Statement
Five side panels (Runway, Issues, PRs, Projects, Notes) each draw their own frame, header, buttons, badges, chips and rows. The same button exists in three forms: `button` in `renderControls` of `mods/runway/main.js`, `button` in `details` of `mods/ship-it-prs/main.js` and of `mods/ship-it-issues/main.js`, and `button` of `mods/bim-projects/main.js`. A look change costs one edit per panel. The open PR row repeats the PR title that the row already shows, and mixes branch, checks and review lines without grouping.

Scope decision (2026-11-29): the discovery names PRs among the panels that use the kit, and it also excludes restyling of lines that match upstream. The must-have wins for `mods/ship-it-prs/main.js`: it is a fork that merges by hand (`forks.json`), and this PRD restyles it whole. The exclusion applies to PRDs 00013 and 00014.

### Target Users
The owner of this Herdr setup, who reads these panels all day.

### Success Metrics
- `node --test --test-name-pattern "kit_" tests/lib.test.mjs` passes.
- `node --test --test-name-pattern "pr_details|pr_scope" tests/ship-it-prs-local.test.mjs` passes.
- `rg -c "rounded\(10\)\.overflow_hidden\(\)|h\(42\)\.flex_none\(\)" mods/runway/main.js mods/ship-it-issues/main.js mods/ship-it-prs/main.js mods/bim-projects/main.js mods/tab-notes/main.js` finds nothing: frames and headers come from the kit.
- `herdr-app check` exits 0 for `mods/runway`, `mods/ship-it-issues`, `mods/ship-it-prs`, `mods/bim-projects`, `mods/tab-notes`.
- The user completes the click list in Phase 3, after seeing the before and after screenshots.

## Functional Decomposition

### Capability: UI kit

#### Feature: Kit builders
- **Description**: Element builders in the lib. Runway's look of 2026-11-28 is the base.
- **Inputs**: The theme `t` first, then an id where the element takes clicks, then content, then options. `onClick` is `(event, cx) => ...`.
- **Outputs**: gpui-kit elements. The table names the Runway lines that give each look.

| Export | Look from `mods/runway/main.js` | Options |
|---|---|---|
| `tint(color, alpha)` | `tint`, line 19 | `alpha` default `"26"` |
| `panelFrame(t, id)` | the root in `render`, line 728 | |
| `panelHeader(t, title, options)` | the header in `render`, lines 729 to 739 | `count` (text or null), `hot` (accent count badge), `busy` (ring), `right` (elements after the spacer) |
| `button(t, id, label, options)` | `button` in `renderControls`, lines 577 to 587 | `primary`, `disabled`, `busy` (ring beside the label), `icon` (svg path, 12 px, left of the label), `tip`, `onClick` |
| `badge(t, label, color)` | the kind badge in `renderCard`, line 550 | `color` default `t.muted` |
| `chip(t, id, label, options)` | `renderChip`, lines 522 to 532 | `color`, `selected`, `onClick` (none: not clickable) |
| `listRow(t, id, options)` | the card root in `renderCard`, lines 545 to 548 | `selected`, `open`, `dim`, `onClick` |
| `statusDot(t, color, label)` | the dot and stage text in `renderCard`, lines 556 and 557 | |
| `bars(t, id, level, color)` | the four rising bars in `renderCard`, lines 560 and 561 | |

- **Behavior**:
  - `button` and a clickable `chip` call `cx.stop_propagation()` before `onClick`, so a click inside a row does not fold the row. A `disabled` button is drawn at half opacity and does not call `onClick`.
  - `busy` draws `ring(t)` beside the label. The label does not change to a busy word.
  - `statusDot` always draws the label as text beside the 6 px dot, in the dot's color.
  - `chip` with `selected` uses the `selected` background and the `foreground` text; without `color` it uses `border` and `muted`.
  - Every color is a `theme()` value. No builder holds a hex color.
  - The lib gains imports of `div` from `gpui-kit` and of `v_flex` and `h_flex` from `gpui-base`.

### Capability: Panels use the kit

#### Feature: Five panels adopt the kit
- **Description**: Each panel draws its frame, header, buttons, badges, chips, rows, dots and bars through the kit.
- **Inputs**: The kit, in each mod's `buvis-lib.js`.
- **Outputs**: No local `button`, `chip`, `badge` or `scopeButton` builder is left in the five `main.js` files.
- **Behavior**:
  - Runway (`mods/runway/main.js`): frame, header with `count`, `hot` and `busy`, the scope chip, card rows, kind and "on hold" badges, chips, `statusDot`, `bars`, control buttons. The picture stays the same: compare the screenshots.
  - Issues (`mods/ship-it-issues/main.js`): frame, header, filter chips (`selected`), rows, the action buttons with their icons, "Load more" as a `button`.
  - PRs (`mods/ship-it-prs/main.js`): the same, and the scope and queue filter buttons (`scopeButton`) become chips.
  - Projects (`mods/bim-projects/main.js`): frame (it gains the rounded border of the others), header, `chip`, `badge`, `button`, rows. Its keys and its search field stay.
  - Notes (`mods/tab-notes/main.js`): frame and header only. It gets a lib copy. With the copy, `launch` (the play icon of a plan step, built 2026-12-24) takes `agentArgv(agent, { prompt: true })` and `installedAgents` from the lib: the local `argvOf`, the agent filter in `launch` and their `strunk:` comment go. If PRD 00010 is done, `launch` also calls `openRoster` in place of its own `openOverlay` spec.
  - Ids of clickable elements stay as they are, so key bindings and tests that find an element by id keep working.

#### Feature: Reworked open PR row
- **Description**: The open row shows the title once, groups its facts and keeps its actions in one row.
- **Inputs**: `row` and `details` in `mods/ship-it-prs/main.js`.
- **Outputs**: In this order, under the row's two lines:
  1. Branch block: the line `<head> → <base>`, then the worktree line ("Checked out here", the path with " · no space open" when no space shows it, or "No worktree yet").
  2. Checks and review block: the check counts (failed, running, passed, or "No checks"), then the review decision with the asked reviewers, then the labels when there are any.
  3. One action row: `Review`, the worktree button, the forge button, `Copy`. All are kit buttons; the row may wrap.
- **Behavior**:
  - The title line of `details` goes. While the row is open, the row's own title wraps (`whitespace_normal`) in place of `truncate`, so the full title is readable once.
  - The two blocks are 8 px apart; lines inside a block are 3 px apart.
  - The scope choices (`This space`, `All spaces`), the filters (`All`, `Mine`, `To review`) and the queue filters (`Open`, `To review`, `Failing checks`) keep their ids, commands and effect.
  - The open Issues row follows the same two rules (decided 2026-11-29): the title line of `details` in `mods/ship-it-issues/main.js` goes, and the row's own title wraps while the row is open. Its fact lines (author and assignees, labels, worktree) form one block, 8 px above the body text and the action row. Its buttons and its branch-name form stay. Test `issue_details_show_the_title_once` in `tests/ship-it-issues-local.test.mjs`.

### Capability: Follow-up for PRD 00008

#### Feature: Docket adoption rule
- **Description**: Apply the discovery's rule for the Docket panel.
- **Inputs**: Where `00008-docket-jira-queues-v1.md` is at execution: `prds/backlog/`, `prds/wip/` or `prds/done/`.
- **Outputs**: In `backlog/`: one line added to that PRD under its Overview: "Docket's panel draws its frame, header, buttons, chips and rows with the kit in `buvis-lib.js` (PRD 00011)." In `wip/` or `done/`: a new intake item `docs/dev/project-management/intake/new/<next number>-docket-kit-adoption/idea.md` with that request.
- **Behavior**: Premise: the PRD file is in one of the three folders; re-check at execution. If it is in none, skip and report.

## Structural Decomposition

### Repository Structure

```
lib/buvis-lib.js                         # Maps to: Kit builders
tests/lib.test.mjs                       # kit tests
mods/runway/main.js                      # Maps to: Five panels adopt the kit
mods/ship-it-issues/main.js
mods/ship-it-prs/main.js                 # also Maps to: Reworked open PR row
mods/bim-projects/main.js
mods/tab-notes/main.js
mods/tab-notes/buvis-lib.js              # new managed copy
tests/ship-it-prs-local.test.mjs         # PR row tests
tests/ship-it-issues-local.test.mjs      # Issues row test
mods/runway/buvis-lib.js                 # re-synced
mods/roster/buvis-lib.js                 # re-synced
mods/ship-it-issues/buvis-lib.js         # re-synced
mods/ship-it-prs/buvis-lib.js            # re-synced
mods/ship-it-review/buvis-lib.js         # re-synced
mods/ship-it/buvis-lib.js                # re-synced
mods/ship-it-file/buvis-lib.js           # re-synced
mods/bim-projects/buvis-lib.js           # re-synced
mods/folio/buvis-lib.js                  # re-synced
mods/sudoku/buvis-lib.js                 # re-synced
docs/dev/project-management/prds/backlog/00008-docket-jira-queues-v1.md   # one line, only if still in backlog
AGENTS.local.md
GALLERY.md
docs/dev/project-management/autopilot/reports/00011-acceptance.md
```

### Module: Kit
- **Maps to capability**: UI kit
- **Responsibility**: The one source of the panels' look.
- **Location**: `lib/buvis-lib.js`
- **Exports**: `tint`, `panelFrame`, `panelHeader`, `button`, `badge`, `chip`, `listRow`, `statusDot`, `bars`
New symbols: `panelFrame`, `panelHeader`, `listRow`, `statusDot`, `bars`, `kit_button_click_stops_propagation_then_acts`, `kit_disabled_button_does_not_act`, `kit_busy_button_shows_the_ring_and_keeps_its_label`, `kit_selected_chip_uses_the_selected_background`, `kit_status_dot_shows_its_label`, `kit_bars_fill_up_to_the_level`, `kit_header_shows_count_and_ring`

### Module: Panels
- **Maps to capability**: Panels use the kit
- **Responsibility**: Draw through the kit; the PR row layout.
- **Location**: `mods/runway/main.js`, `mods/ship-it-issues/main.js`, `mods/ship-it-prs/main.js`, `mods/bim-projects/main.js`, `mods/tab-notes/main.js`
- **Exports**: none new.
New symbols: `issue_details_show_the_title_once`, `pr_details_show_the_title_once`, `pr_details_group_checks_with_review`, `pr_details_keep_worktree_forge_and_copy_actions`, `pr_scope_and_filters_still_switch`

## Dependency Graph

### Foundation Layer (Phase 0)
PRD 00010 is done (checked by `eligibility:`).
- **Kit**: no dependency inside this PRD.

### Core Layer (Phase 1)
- **Panels (Runway)**: Depends on [Kit]. Runway goes first: its picture must not change, which proves the kit.

### Integration Layer (Phase 2)
- **Panels (Issues, PRs, Projects, Notes)**: Depends on [Kit, Panels (Runway)].
- **Docket adoption rule**: Depends on [Kit].

## Implementation Phases

### Phase 0: Foundation
**Goal**: The kit exists and is tested. No panel changes.

**Tasks**:
- [ ] Save the before screenshots: each of the five panels, the PRs panel with one PR open, and the Issues panel with one issue open (`herdr-app shot`, 7 PNG files under `docs/dev/project-management/autopilot/reports/`). Follow "The live window" in `AGENTS.local.md`. (no deps) - Acceptance: the 7 files exist.
- [ ] Add the nine kit exports to `lib/buvis-lib.js` and the seven kit tests named in Module: Kit to `tests/lib.test.mjs`. Do not sync yet. (no deps) - Acceptance: `node --test --test-name-pattern "kit_" tests/lib.test.mjs` passes; `rg -c "#[0-9a-fA-F]{6}" lib/buvis-lib.js` finds nothing.

**Exit Criteria**: The kit is tested against the fake element tree.

### Phase 1: Core
**Goal**: Runway draws through the kit with no change in its picture.

**Tasks**:
- [ ] Run `bin/sync-lib`. Then replace Runway's own frame, header, badges, chips, rows, dot, bars and buttons with the kit, and delete its `tint`. (depends on: Phase 0) - Acceptance: `node --test mods/runway/ui.test.mjs mods/runway/housekeeping.test.mjs mods/runway/housekeeping-actions.test.mjs mods/runway/housekeeping-guards.test.mjs` passes with no edit to a test; `herdr-app check mods/runway` exits 0.

**Exit Criteria**: The Runway after screenshot matches the before screenshot.

### Phase 2: Integration
**Goal**: The other four panels use the kit, and the PR row has its layout.

**Tasks**:
- [ ] Issues: frame, header, filter chips, rows, buttons; then the open row (title once, one fact block) with `issue_details_show_the_title_once`. (depends on: Phase 1) - Acceptance: `node --test tests/ship-it-issues-local.test.mjs mods/runway/ui.test.mjs` passes; `herdr-app check mods/ship-it-issues` exits 0.
- [ ] PRs: frame, header, scope and filter chips, rows, buttons; then the open row layout; add the four PR row tests named in Module: Panels. (depends on: Phase 1) - Acceptance: `node --test tests/ship-it-prs-local.test.mjs tests/window-hidden.test.mjs mods/runway/ui.test.mjs` passes; `rg -c "scopeButton" mods/ship-it-prs/main.js` finds nothing; `herdr-app check mods/ship-it-prs` exits 0.
- [ ] Projects: frame, header, chips, badges, buttons, rows. (depends on: Phase 1) - Acceptance: `node --test mods/bim-projects/test.mjs` passes; `herdr-app check mods/bim-projects` exits 0.
- [ ] Notes: `bin/sync-lib add lib/buvis-lib.js tab-notes`, then frame and header; then `launch` uses the lib (`agentArgv`, `installedAgents`, and `openRoster` if PRD 00010 is done). (depends on: Phase 1) - Acceptance: `node --test mods/tab-notes/colors.test.mjs mods/tab-notes/run.test.mjs` passes; `rg -c "argvOf" mods/tab-notes/main.js` finds nothing; `herdr-app check mods/tab-notes` exits 0.
- [ ] Docket adoption rule, with its premise. (depends on: Phase 0) - Acceptance: `rg -c "buvis-lib" docs/dev/project-management/prds/backlog/00008-docket-jira-queues-v1.md docs/dev/project-management/intake/new` finds one file, or the report records the skip.
- [ ] Ledgers: in `AGENTS.local.md` add to "Shared code" the kit rule ("a side panel draws its frame, header, buttons, badges, chips and rows with the kit; change a look in `lib/buvis-lib.js`"); in `GALLERY.md` add to the ship-it notes that `mods/ship-it-prs/main.js` is drawn with the kit and has the reworked open row. Read each file again right before the edit. (depends on: the tasks above) - Acceptance: `rg -c "the kit" AGENTS.local.md GALLERY.md` finds both files.

**Exit Criteria**: Once, after the last task: `node --test tests/*.test.mjs mods/*/*.test.mjs mods/runway/test.mjs mods/bim-projects/test.mjs` passes and `bin/sync-lib status` exits 0.

### Phase 3: Attended acceptance
**Goal**: The user accepts the look and confirms the panels work.

**Tasks**:
- [ ] Save the after screenshots of the same seven views and write `docs/dev/project-management/autopilot/reports/00011-acceptance.md` with each before and after pair side by side. Show it to the user before the click list. (depends on: Phase 2) - Acceptance: the report names 14 PNG files that exist.
- [ ] Hand this click list to the user, and record each result in the report. (depends on: the screenshots) - Acceptance: the report has a result for each step.
  1. Open Runway, Issues, PRs, Projects and Notes in turn. Each has the same frame and the same header height and title weight.
  2. In Runway, the cards, chips, stage dots and bars look as in the before screenshot. Click a branch chip: it goes to that space as before.
  3. In Issues, click each filter chip. The list changes and the chosen chip is marked. Open an issue: its title shows once.
  4. In PRs, open a PR with a long title. The title shows once and wraps. Below it are the branch block, then the checks and review block, then one row of actions.
  5. In that row, click `Copy` (a toast names the link), the forge button (the browser opens the PR) and the worktree button (its space opens).
  6. In PRs, switch between `This space` and `All spaces`, then click each filter in both. Each list loads.
  7. In Projects, click a chip (the list filters), press `j` and `k` (the selection moves) and click `nvim` (the note opens).
  8. In Notes, type a line, change the tab and come back. The line is there.
  9. Change the theme in Settings to a light one and back. All five panels follow.

**Exit Criteria**: Every step has the result "ok", or a defect is fixed and its step repeated. A look that the user wants different is changed in `lib/buvis-lib.js` and synced, then the screenshots are taken again.

## Test Strategy

### Critical Scenarios
- **Happy path** (`kit_button_click_stops_propagation_then_acts`): a click calls `stop_propagation`, then `onClick` once.
- **Edge case** (`kit_disabled_button_does_not_act`): `disabled` → no `onClick`, opacity 0.5.
- **Edge case** (`kit_busy_button_shows_the_ring_and_keeps_its_label`): `busy` → the tree holds `mods/workspace-chrome/spinner.svg` and the label text.
- **PR row** (`pr_details_show_the_title_once`): an open row's text holds the PR title exactly once.
- **PR row** (`pr_details_keep_worktree_forge_and_copy_actions`): the open row holds the elements with ids `pr-open-tree-<n>`, `pr-github-<n>` and `pr-copy-<n>`, and a click on each acts.
- **Error case** (`pr_scope_and_filters_still_switch`): after the rework, a click on `prs-all-spaces` sets `scope` to `all`, and a click on `prs-filter-mine` sets `filter` to `mine`.

## Risks

- **The kit freezes a look that the user wants to change**: Runway's look is the base, and the user sees all before and after pairs before the click list. One edit in the lib then changes all panels.
- **Runway's picture shifts by a pixel**: Runway is moved first and alone, and its screenshots are compared before the other panels start.
- **An id changes and a test or key binding stops finding its element**: ids stay; Runway's tests pass with no edit.
- **`mods/ship-it-prs/main.js` moves far from upstream**: accepted in the scope decision above; `forks.json` keeps it out of unattended merges, and `GALLERY.md` records the restyle.
- **PRD 00008 lands at the same time**: the Docket adoption rule covers both orders.
- **Small features met during the build**: none is listed, so none is built. Record a proposal in the report.
