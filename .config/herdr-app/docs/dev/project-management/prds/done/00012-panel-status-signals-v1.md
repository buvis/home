---
default_model: opus
model_tier_rationale: status predicates with a fixed priority order; an invented base class that two panels move onto while their existing tests must keep passing
eligibility: ls docs/dev/project-management/prds/done/00011-*
---

# Status signals on PRs and Issues, and one list skeleton (C2)

Source: `docs/dev/project-management/intake/processed/00009-shared-mod-code/discovery.md`, section "C2 status rules". The two tables below are that section's tables, as written.
Sequence: C2 of six. Builds on PRD 00011 (the kit: status dot, badge, chip, button, panel frame, panel header, list row). The `eligibility:` line holds this PRD until 00011 is in `done/`.
Build in an attended session: this home is not a git repository (`AGENTS.local.md`). Commit per mod to `~/.buvis`.

## Overview

### Problem Statement
A PR row tells its state through three separate marks: a state icon, a check icon with a tooltip, and a review word. An issue row tells nothing about who has it. No row shows an explicit hold, and a running batch of checks shows no progress. The PRs panel and the Issues panel also hold the same list machinery twice (refresh guards, filters, load more, open a row, the last list per folder, the Runway jump): `refresh`, `recall`, `pick` and `loadMore` in `mods/ship-it-prs/main.js` and in `mods/ship-it-issues/main.js` differ only in names.

### Target Users
The owner of this Herdr setup, who scans these lists to decide what needs attention.

### Success Metrics
- `node --test --test-name-pattern "status_|progress_|hold_" tests/lib.test.mjs` passes, including every test named in this PRD.
- `node --test tests/list-panel.test.mjs` passes for both panels.
- `node --test tests/ship-it-prs-local.test.mjs tests/ship-it-issues-local.test.mjs tests/window-hidden.test.mjs mods/runway/ui.test.mjs` passes.
- `herdr-app check` exits 0 for `mods/ship-it-prs` and `mods/ship-it-issues`.
- The user completes the click list in Phase 3.

## Functional Decomposition

### Capability: Status rules

Read each table from the top and use the first matching row. Use the theme colors in the table and make the status text available on every dot.

An explicit hold is a forge label named `blocked`, `on hold`, or `on-hold`, after trimming spaces and ignoring case. Match the whole name. The current Bitbucket adapter supplies no workflow labels for these panels, so its rows have no hold badge.

#### Feature: PR status
- **Description**: One status per PR row, from the facts its list request already holds.
- **Inputs**: `prStatus({ labels, checks, checksFailed, reviewDecision, isDraft })`. `labels` is a list of label names. `checks` is the row's `statusCheckRollup` or absent. `checksFailed` is true when the Bitbucket "Failing checks" view found a failed check.
- **Outputs**: `{ text, color, hold }`. `color` is a theme color name.
- **Behavior**:

| Source state, in priority order | Status text | Theme color | Hold badge |
|---|---|---|---|
| Explicit hold label | On hold | `blocked` | Yes |
| Any known failed check | Checks failing | `ansi1` | No |
| Review decision is `CHANGES_REQUESTED` | Changes requested | `ansi1` | No |
| Any known queued or running check | Checks running | `ansi3` | No |
| Draft | Draft | `muted` | No |
| Review decision is `REVIEW_REQUIRED` | Review required | `ansi3` | No |
| Review decision is `APPROVED` | Approved | `ansi2` | No |
| The check list is nonempty and every check passed | Checks passed | `ansi2` | No |
| No rule above matches | Open | `muted` | No |

  - `checkKind(check)` names one check. Let `v` be `(check.conclusion || check.state || "")` in upper case. In this order: a `status` that is present and not `COMPLETED`, or `v` of `PENDING` or `EXPECTED`, is `pending`; `v` of `FAILURE`, `ERROR`, `TIMED_OUT`, `ACTION_REQUIRED` or `STARTUP_FAILURE` is `fail` (the list of `checkState` in `mods/ship-it-prs/prs.js:16`); `SUCCESS` is `pass`; `SKIPPED` or `NEUTRAL` is `skip`; `CANCELLED` is `cancel`; anything else is `unknown`.
  - "Any known failed check": `checksFailed === true`, or a check of kind `fail`.
  - "Every check passed": at least one check is of kind `pass`, and each other check is `pass` or `skip`. A skipped or neutral check did not fail and did not run, so it does not block this row; the forge shows such a PR as passed too (decided 2026-11-29). A check of kind `cancel` or `unknown` blocks it. Missing or unrecognized check results never count as passed.
  - Apply the same rules in `This space` and `All spaces` using the facts their list results provide. Status display adds no per-row requests.

#### Feature: Check progress
- **Description**: A progress bar for a running batch of checks.
- **Inputs**: `checkProgress(checks)`.
- **Outputs**: `{ finished, total }` or null.
- **Behavior**: Show the progress bar while a check is queued or running and every listed check has a known completion state. Show `finished / total checks`. Passed, failed, canceled, and skipped checks count as finished. Queued and running checks count only in the total. The bar measures check completion. For three running and five passed, show `5 / 8 checks`. Hide the bar for empty, missing, or incomplete check data and once all checks have finished. So `checkProgress` is null when the list is empty or absent, when a check is `unknown`, or when no check is `pending`. A failure flag alone (`checksFailed`) cannot supply progress counts.

#### Feature: Issue status
- **Description**: One status per issue row.
- **Inputs**: `issueStatus({ labels, assignees })`.
- **Outputs**: `{ text, color, hold }`.
- **Behavior**:

| Source state, in priority order | Status text | Theme color | Progress bar | Hold badge |
|---|---|---|---|---|
| Explicit hold label | On hold | `blocked` | No | Yes |
| At least one known assignee | Assigned | `accent` | No | No |
| Otherwise, including missing labels or assignees | Open | `muted` | No | No |

  The Issues list supplies labels and assignees. Assignment, a local worktree, and an active agent provide no count of completed issue steps.

### Capability: Status display

#### Feature: Rows show the status
- **Description**: Each row has a status dot with a readable label; a hold has a badge; running checks have a bar.
- **Inputs**: The status functions; the kit.
- **Outputs**: In a PR row, a queue row and an issue row: `statusDot(t, t[status.color], status.text)` on the row's second line. With `hold`: `badge(t, "On hold", t.blocked)` on the title line. With a non-null `checkProgress`: `meter(t, id, finished, total, t.ansi3)` and the text `<finished> / <total> checks` under the second line.
- **Behavior**:
  - `meter` is a new kit export: a 3 px track in `tint(t.foreground, "40")` with a fill whose width is `finished / total` of the track.
  - The PR row's check icon (`pr-check-<n>`) and its inline review word go: the dot says both. The leading state icon stays. The open row's check and review lines stay.
  - All spaces: `QUEUE_FIELDS` in `mods/ship-it-prs/main.js` gains `isDraft`, `reviewDecision` and `labels` (`bin/ghx` supplies all three for Bitbucket, with an empty label list). `readQueue` in `mods/ship-it-prs/pr-queue.js` adds `checksFailed: true` to a row whose `byPr` entry is true.
  - Issue rows never show a bar.

### Capability: List skeleton

#### Feature: One base class for both panels
- **Description**: The shared list machinery is one class in the lib.
- **Inputs**: A subclass gives: `panelId`, `title`, `page`, `interval` (ms), `filters` (`[[id, label]]`), `showKind` (`"pr"` or `"issue"`), `async load({ cwd, on, filter, limit })` that resolves to `{ root, rows, more, error, extra }`, `rowKey(item)`, `row(item, t, where)`, `countLabel()`, `emptyText()`.
- **Outputs**: `class ListPanel extends View` with the state `rows`, `filter`, `limit`, `expanded`, `loading`, `stale`, `error`, `more`, `context`, `last`, `memo`, and the methods `key()`, `shown()`, `refresh(cx, force, rendering)`, `recall()`, `pick(filter, cx)`, `loadMore(cx)`, `toggle(key, cx)`, `command(name, cx)`, `takeShow()`, `takeBump(cx)`, `renderPanel(t, body)`.
- **Behavior**:
  - Each method is today's code of the two panels, with the names made common. The guards stay: a hidden panel only sets `stale`; a load that did not come back blocks for 30000 ms at most; an answer for an old `key()` or an old `filter` is dropped; shared state is written only when it changes; `refresh` from `render` does not call `cx.notify()`.
  - `extra` is assigned onto the view (PRs: `on`, `branch`, `trees`, `total`; Issues: `on`, `forge`, `trees`, `links`) and is kept in `memo` with the rows.
  - `takeShow()` is the `runway.show` jump of both panels: a request of `showKind` younger than 5000 ms, seen once, resets the filter to `all` and sets `expanded`.
  - `renderPanel` draws the frame, the header with count and refresh button, the filter chips, the rows, "Load <page> more" and the empty text, all with the kit.
  - PRs keeps `prs` and Issues keeps `issues` as accessors of `rows`. The fields that tests and other code read (`filter`, `limit`, `expanded`, `stale`, `loading`, `context`, `scope`, `queueRequest`, `queueRows`) keep their names.
  - The All spaces queue stays in the PRs panel: it passes its own `body` to `renderPanel` and keeps `refreshQueue`.
  - Commands keep their names: `ship-it-prs.more`, `.refresh`, `.all`, `.mine`, `.review`, `.all-spaces`, `.this-space`, `.worktree-<n>`, `.details-<n>`; `ship-it-issues.more`, `.refresh`, `.all`, `.mine`.

## Structural Decomposition

### Repository Structure

```
lib/buvis-lib.js                         # Maps to: Status rules, meter, ListPanel
tests/lib.test.mjs                       # status, progress and hold tests
tests/list-panel.test.mjs                # the skeleton, through both panels
mods/ship-it-prs/main.js                 # Maps to: Rows show the status; extends ListPanel
mods/ship-it-prs/pr-queue.js             # checksFailed on a queue row
mods/ship-it-issues/main.js              # Maps to: Rows show the status; extends ListPanel
tests/ship-it-prs-local.test.mjs
tests/ship-it-issues-local.test.mjs
mods/runway/buvis-lib.js                 # re-synced
mods/roster/buvis-lib.js                 # re-synced
mods/ship-it-issues/buvis-lib.js         # re-synced
mods/ship-it-prs/buvis-lib.js            # re-synced
mods/ship-it-review/buvis-lib.js         # re-synced
mods/ship-it/buvis-lib.js                # re-synced
mods/ship-it-file/buvis-lib.js           # re-synced
mods/bim-projects/buvis-lib.js           # re-synced
mods/tab-notes/buvis-lib.js              # re-synced
mods/folio/buvis-lib.js                  # re-synced
mods/sudoku/buvis-lib.js                 # re-synced
GALLERY.md
docs/dev/project-management/autopilot/reports/00012-acceptance.md
```

### Module: Status
- **Maps to capability**: Status rules, Status display
- **Responsibility**: The rules as pure functions, and the bar.
- **Location**: `lib/buvis-lib.js`
- **Exports**: `isHold(labels)`, `checkKind(check)`, `prStatus(facts)`, `checkProgress(checks)`, `issueStatus(facts)`, `meter(t, id, finished, total, color)`
New symbols: `isHold`, `checkKind`, `prStatus`, `checkProgress`, `issueStatus`, `meter`, `checksFailed`, `SUCCESS`, `NEUTRAL`, `CANCELLED`, `hold_label_matches_whole_name_ignoring_case_and_spaces`, `status_pr_each_table_row`, `status_pr_hold_beats_failing_checks`, `status_pr_failing_beats_changes_requested_and_running`, `status_pr_running_beats_draft_and_review`, `status_pr_draft_beats_review_required_and_approved`, `status_pr_unknown_or_canceled_check_is_not_passed`, `status_pr_skipped_check_does_not_block_passed`, `status_pr_missing_fields_give_open`, `status_pr_bitbucket_failure_flag_gives_failing_without_progress`, `status_pr_same_facts_same_status_in_both_views`, `progress_counts_failed_skipped_and_canceled_as_finished`, `progress_is_hidden_when_empty_unknown_or_all_finished`, `status_issue_each_table_row`, `status_issue_assigned_has_no_progress_bar`

### Module: List skeleton
- **Maps to capability**: List skeleton
- **Responsibility**: Refresh, filters, load more, open a row, the Runway jump, the panel drawing.
- **Location**: `lib/buvis-lib.js`
- **Exports**: `ListPanel`
New symbols: `ListPanel`, `panelId`, `showKind`, `renderPanel`, `takeShow`, `takeBump`, `emptyText`, `countLabel`, `list-panel.test.mjs`, `refresh_loads_rows_and_ends_loading`, `filter_pick_resets_the_page_and_reloads`, `load_more_raises_the_limit_by_one_page`, `row_click_opens_and_closes_the_details`, `hidden_panel_only_marks_stale`, `old_answer_is_dropped`

### Module: Panels
- **Maps to capability**: Status display, List skeleton
- **Responsibility**: Subclass `ListPanel`; draw the status in each row.
- **Location**: `mods/ship-it-prs/main.js`, `mods/ship-it-prs/pr-queue.js`, `mods/ship-it-issues/main.js`
- **Exports**: `default class PullRequests extends ListPanel`, `default class Issues extends ListPanel`
New symbols: `queue_row_carries_the_bitbucket_failure_flag`, `pr_row_shows_dot_badge_and_bar`, `issue_row_shows_dot_and_hold_badge`

## Dependency Graph

### Foundation Layer (Phase 0)
PRD 00011 is done (checked by `eligibility:`).
- **Status**: no dependency inside this PRD.

### Core Layer (Phase 1)
- **Panels (status display)**: Depends on [Status].

### Integration Layer (Phase 2)
- **List skeleton**: Depends on [Panels (status display)]. The move comes last, so the status tests guard it.

## Implementation Phases

### Phase 0: Foundation
**Goal**: The rules exist as tested functions. No panel changes.

**Tasks**:
- [ ] Add `isHold`, `checkKind`, `prStatus`, `checkProgress`, `issueStatus` and `meter` to `lib/buvis-lib.js`, with the fifteen hold, status and progress tests named in Module: Status in `tests/lib.test.mjs`. `status_pr_each_table_row` and `status_issue_each_table_row` hold one case per table row, with the text, the color and the hold flag. Do not sync yet. (no deps) - Acceptance: `node --test --test-name-pattern "status_|progress_|hold_" tests/lib.test.mjs` passes.

**Exit Criteria**: Every table row, the overlaps and the missing-field cases are pinned.

### Phase 1: Core
**Goal**: The rows show the status.

**Tasks**:
- [ ] Save the before screenshots of the PRs panel (This space, All spaces) and the Issues panel (`herdr-app shot`). Follow "The live window" in `AGENTS.local.md`. (no deps) - Acceptance: 3 PNG files exist under `docs/dev/project-management/autopilot/reports/`.
- [ ] Run `bin/sync-lib`. PRs: the dot, the hold badge and the bar in `row` and in the queue rows; remove the check icon and the inline review word; extend `QUEUE_FIELDS`; `checksFailed` in `mods/ship-it-prs/pr-queue.js`. Tests `pr_row_shows_dot_badge_and_bar`, `queue_row_carries_the_bitbucket_failure_flag` and `status_pr_same_facts_same_status_in_both_views` in `tests/ship-it-prs-local.test.mjs`. (depends on: Phase 0) - Acceptance: `node --test tests/ship-it-prs-local.test.mjs tests/window-hidden.test.mjs` passes; `herdr-app check mods/ship-it-prs` exits 0.
- [ ] Issues: the dot and the hold badge in `row`. Test `issue_row_shows_dot_and_hold_badge` in `tests/ship-it-issues-local.test.mjs`. (depends on: Phase 0) - Acceptance: `node --test tests/ship-it-issues-local.test.mjs` passes; `herdr-app check mods/ship-it-issues` exits 0.

**Exit Criteria**: Both panels show a dot with text on every row.

### Phase 2: Integration
**Goal**: Both panels stand on `ListPanel`.

**Tasks**:
- [ ] Write `tests/list-panel.test.mjs` with the six tests named in Module: List skeleton, each run for `mods/ship-it-prs/main.js` and for `mods/ship-it-issues/main.js`, against the panels as they are. (depends on: Phase 1) - Acceptance: `node --test tests/list-panel.test.mjs` passes before the move.
- [ ] Add `ListPanel` to `lib/buvis-lib.js`, run `bin/sync-lib`, and move both panels onto it. Premise: `rg -c "^test\(" mods/runway/ui.test.mjs tests/window-hidden.test.mjs tests/ship-it-prs-local.test.mjs tests/ship-it-issues-local.test.mjs` gives the counts of before this task; no test in these files is edited or removed. (depends on: the test task) - Acceptance: `node --test tests/list-panel.test.mjs tests/ship-it-prs-local.test.mjs tests/ship-it-issues-local.test.mjs tests/window-hidden.test.mjs mods/runway/ui.test.mjs` passes; `rg -c "recall\(\) \{|loadMore\(cx\) \{" mods/ship-it-prs/main.js mods/ship-it-issues/main.js` finds nothing; `herdr-app check` exits 0 for both mods.
- [ ] `GALLERY.md`: add to the ship-it notes the status rules (one line that points to this PRD), the removed check icon, and that both panels extend `ListPanel`. Read the file again right before the edit. (depends on: the move) - Acceptance: `rg -c "ListPanel" GALLERY.md` finds the file.

**Exit Criteria**: Once, after the last task: `node --test tests/*.test.mjs mods/*/*.test.mjs mods/runway/test.mjs` passes and `bin/sync-lib status` exits 0.

### Phase 3: Attended acceptance
**Goal**: The user confirms the signals and the lists in the live window.

**Tasks**:
- [ ] Save the after screenshots of the same three views and write `docs/dev/project-management/autopilot/reports/00012-acceptance.md` with the pairs. (depends on: Phase 2) - Acceptance: the report names 6 PNG files that exist.
- [ ] Hand this click list to the user, and record each result in the report. A step whose source state does not exist that day (no running check, no Bitbucket repository) is recorded as "not available", with the test that covers it. (depends on: Phase 2) - Acceptance: the report has a result for each step.
  1. Open the PRs panel. Every row has a colored dot with a status text beside it.
  2. Find a PR whose checks run. Its text is `Checks running`, and a bar with `<finished> / <total> checks` shows under it. When the checks end, refresh: the bar is gone.
  3. Find a PR with a failed check. Its text is `Checks failing`, in red.
  4. Add the label `on hold` to a PR on the forge and click Refresh. The row shows the `On hold` badge and the text `On hold`. Remove the label.
  5. Switch to `All spaces`. The same PR shows the same status as in `This space`.
  6. With a Bitbucket repository open in a space: in `All spaces`, click `Failing checks`. A listed PR shows `Checks failing` and no bar.
  7. Open the Issues panel. An issue with an assignee shows `Assigned`; one without shows `Open`. No issue row has a bar.
  8. In both panels: click Refresh, click each filter, click "Load more" where it shows, and open and close a row. Each works as before.
  9. In Runway, click a PR chip and an issue chip. The panel opens that row.

**Exit Criteria**: Every step has the result "ok" or "not available", or a defect is fixed and its step repeated.

## Test Strategy

### Critical Scenarios
- **Happy path** (`status_pr_each_table_row`): nine cases, one per row, each returning the row's text, color and hold flag.
- **Priority** (`status_pr_hold_beats_failing_checks`, `status_pr_failing_beats_changes_requested_and_running`, `status_pr_running_beats_draft_and_review`, `status_pr_draft_beats_review_required_and_approved`): overlapping states return the higher row.
- **Edge case** (`hold_label_matches_whole_name_ignoring_case_and_spaces`): `" On Hold "`, `BLOCKED` and `on-hold` match; `blocked-by-design` and `hold` do not.
- **Edge case** (`status_pr_unknown_or_canceled_check_is_not_passed`): checks `[SUCCESS, CANCELLED]` or `[SUCCESS, STALE]` with no review decision → `Open`, not `Checks passed`.
- **Edge case** (`status_pr_skipped_check_does_not_block_passed`): `[SUCCESS, SKIPPED, NEUTRAL]` → `Checks passed`; `[SKIPPED]` alone → `Open`.
- **Edge case** (`status_pr_missing_fields_give_open`): `prStatus({})` → `Open`, `muted`, no hold.
- **Progress** (`progress_counts_failed_skipped_and_canceled_as_finished`): three running and five passed → `{ finished: 5, total: 8 }`; one failed, one skipped, one canceled, one running → `{ finished: 3, total: 4 }`.
- **Progress** (`progress_is_hidden_when_empty_unknown_or_all_finished`): `[]`, absent, a list with an unknown check, and a list with no running check → null.
- **Bitbucket** (`status_pr_bitbucket_failure_flag_gives_failing_without_progress`): `{ checksFailed: true }` → `Checks failing`, and `checkProgress(undefined)` is null.
- **Both views** (`status_pr_same_facts_same_status_in_both_views`): one PR's facts through the `FIELDS` row and through the `QUEUE_FIELDS` row → the same status.
- **Issues** (`status_issue_assigned_has_no_progress_bar`): an assigned issue's row holds no `meter`.
- **Error case** (`old_answer_is_dropped`): the folder changes while `load` runs → the old answer does not replace `rows`.

## Risks

- **"Every check passed" is read with skipped checks allowed**: the table text is unchanged; only the reading of "passed" is set, in "PR status". Two tests pin both sides (skipped passes, canceled and unknown do not).
- **The move onto `ListPanel` changes a guard**: `tests/list-panel.test.mjs` is written against the old panels first and must pass unchanged after the move; the existing Runway jump and hidden-window tests stay untouched.
- **`ghx` or `gh` rejects a new queue field**: `isDraft`, `reviewDecision` and `labels` are already in `FIELDS` for the same commands; `queue_row_carries_the_bitbucket_failure_flag` and click steps 5 and 6 check the queue live.
- **`mods/ship-it-prs/main.js` moves further from upstream**: accepted in PRD 00011's scope decision; `forks.json` keeps it out of unattended merges.
- **A source state is absent on the acceptance day**: the step is recorded as "not available" with its test; no state is faked on a real PR without the user.
- **Small features met during the build**: none is listed, so none is built. Record a proposal in the report.
