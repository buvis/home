---
default_model: opus
model_tier_rationale: new service mod with an invented props and reply contract that four callers consume; keyboard focus in a popup; edits to existing picker tests
eligibility: ls docs/dev/project-management/prds/done/00009-*
---

# Roster: the agent popup as its own mod, with keyboard (B)

Source: `docs/dev/project-management/intake/processed/00009-shared-mod-code/discovery.md`.
Sequence: B of six. Builds on PRD 00009 (`lib/buvis-lib.js`, `bin/sync-lib`, `tests/harness.mjs`). The `eligibility:` line holds this PRD until 00009 is in `done/`.
Build in an attended session: this home is not a git repository (`AGENTS.local.md`). Commit per mod to `~/.buvis`.

## Overview

### Problem Statement
The agent popup is a mode of the Runway mod (`props.picker`, drawn by `renderPicker` in `mods/runway/main.js`). The Issues panel opens Runway to show it. The PRs panel does not use it: an open PR row draws one button per installed agent from a list that it reads once. The popup has no keyboard. A change to the popup is a change to Runway, and each caller repeats the code that opens it.

Decisions on the discovery's open questions (made 2026-11-29):
- **The key `s` flips the `No sandbox` switch.**
- **One shared-state key is renamed**: the Issues reply key `ship-it.pick` becomes `roster.pick.issues`. The PRs panel gets `roster.pick.prs`. Each caller has its own key, because both panels stay alive while hidden and would both act on one key. No other key changes.
- **Callers still list the agents** (`installedAgents`, at each click) and pass them as choices. A popup needs its height when it opens.
- **No Ctrl-Q entry.** `roster` is opened by other mods with props. Opened without props it has nothing to show.

### Target Users
The owner of this Herdr setup, who starts agents from Runway, Issues and PRs.

### Success Metrics
- `node --test mods/roster/roster.test.mjs` passes, including every test named in this PRD.
- `node --test --test-name-pattern "review" tests/ship-it-prs-local.test.mjs` passes.
- `node --test mods/runway/ui.test.mjs mods/runway/housekeeping.test.mjs mods/runway/housekeeping-actions.test.mjs mods/runway/housekeeping-guards.test.mjs tests/ship-it-issues-local.test.mjs` passes.
- `rg -c "renderPicker|pickerHeight|ship-it\.pick" mods` finds nothing.
- `herdr-app check` exits 0 for `mods/roster`, `mods/runway`, `mods/ship-it-issues`, `mods/ship-it-prs`, `mods/tab-notes`.
- `node --test mods/tab-notes/run.test.mjs` passes.
- The user completes the click list in Phase 3.

## Functional Decomposition

### Capability: Roster mod

#### Feature: Draw the choices and start one
- **Description**: A popup that lists agents and starts the chosen one, or answers its opener.
- **Inputs**: `props()`: `{ title, tips, choices, reply, folder, on, paths, overlay }`. A choice is `{ key, name, icon, tint, via, disabled, tip, name_tab, argv, task }`; a caller that uses `reply` sends `key`, `name`, `icon`, `tint` and `via` only.
- **Outputs**: With `reply`: `setShared(reply, { key, unbound, at: Date.now() })`. Without: `openIn({ folder, on, paths, name: c.name_tab, task: c.task, argv })`, where `argv` is `c.argv`, or `[c.argv[0], "--no-sandbox", ...c.argv.slice(1)]` when the switch is on.
- **Behavior**:
  - The drawing is `renderPicker` of `mods/runway/main.js`, moved: title, one row of 31 px per choice (icon, name, `via` text), the tips, a divider, the `No sandbox` row. With no choice: "No agents available". Root id `roster`.
  - The switch is off each time the popup opens.
  - A row is off when `c.disabled`, or when the switch is on and `c.argv` is given and `c.argv[0]` does not match `/(^|[/\\])run-agent$/`. Such a row shows `sandbox only` and is drawn at half opacity. This keeps `autocodex` in the sandbox (decided 2026-11-28, `AGENTS.local.md`).
  - Choosing a row closes the popup first (`closeOverlay(props().overlay)`), then answers or starts.
  - New in the drawing: each of the first nine rows shows its digit, dim, left of the icon; the `No sandbox` row shows `s` at its right; the highlighted row has the `selected` background.

#### Feature: Keyboard
- **Description**: The popup works without the mouse.
- **Inputs**: Key events on the root. The key is read as `mods/prefix/main.js:114` reads `key_char`.
- **Outputs**: The same actions as the clicks.
- **Behavior**:
  - Focus: take a `focus_handle` when the view starts, focus it there and again from a 600 ms timer, as `mods/prefix/main.js:100-102` does. The root has `.track_focus(this.handle)`.
  - The highlight starts on the first row that is not off. With no such row there is no highlight.
  - `1` to `9`: choose that row. A row that is off, or a digit above the row count, does nothing.
  - `down` and `up`: move the highlight to the next or previous row that is not off, wrapping.
  - `enter`: choose the highlighted row. Without a highlight it does nothing.
  - `s`: flip the switch. If the highlighted row is now off, the highlight moves to the first row that is not off.
  - Escape closes the popup (Herdr does this). Nothing starts and no reply is written.
  - Each handled key calls `cx.stop_propagation()` and `cx.notify()`.

#### Feature: Open helper
- **Description**: One function that opens the popup, in the lib.
- **Inputs**: `openRoster({ title, choices, tips, reply = null, folder = null, on = null, paths = [] })`. `tips` defaults to the distinct `tip` values of the choices.
- **Outputs**: The overlay id of `openOverlay({ mod: "roster", kind: "popup", width: 280, height: rosterHeight(choices, tips), props: { title, tips, choices, reply, folder, on, paths } })`.
- **Behavior**: `rosterHeight(choices, tips)` is `40 + Math.max(1, choices.length) * 31 + tips.length * 34 + 38`, the value of `pickerHeight` with the switch shown.

### Capability: Callers

#### Feature: Runway opens roster
- **Description**: Runway's start and action buttons open `roster`; the picker mode goes.
- **Inputs**: `pickAgent` in `mods/runway/main.js`.
- **Outputs**: `openRoster({ title, tips, choices, folder: card.checkout, on: snap.on, paths })` with the choices built as today.
- **Behavior**: Delete `renderPicker`, `pickerHeight`, the `this.picker` lines of `init` and `render`, and the imports that only they used (`image`, `closeOverlay`).

#### Feature: Issues opens roster
- **Description**: `Solve` opens `roster` and reads its own reply key.
- **Inputs**: `askAgent` and `takePick` in `mods/ship-it-issues/main.js`.
- **Outputs**: `PICK` is `"roster.pick.issues"`; `askAgent` calls `openRoster({ title, reply: PICK, choices })`.
- **Behavior**: `takePick` keeps its rules (an answer is used once, only within 5000 ms, only while its issue is listed). It builds the agent's run with `agentArgv(found, { unbound: pick.unbound })`.

#### Feature: PRs opens roster from one Review action
- **Description**: An open PR row has one `Review` button in place of one button per agent.
- **Inputs**: `details`, `worktree` and `refresh` in `mods/ship-it-prs/main.js`.
- **Outputs**: `Review` lists the agents now, opens `roster` with `reply: "roster.pick.prs"`, and on the answer starts the agent in the PR's checkout.
- **Behavior**:
  - `askAgent(pr, cx)`: do nothing while `this.opening` or `this.asking` is set. Set `this.asking = pr.number`, list with `installedAgents(this.on)`, keep the list, set `pickingFor` to the PR number, call `openRoster({ title: "Review #<n> with", reply: PICK, choices })` with `key`, `name`, `icon`, `tint`, `via: ""` per agent. A failed listing posts `notify({ title: "Couldn't list agents", level: "error", ...back })` with `back = backTo()` taken before the first await. Clear `this.asking` in `finally`.
  - `takePick(cx)`, first line of `render`: as in Issues. Use the answer once; start only when it is younger than 5000 ms, `pickingFor` names a PR that is still in `this.prs`, and the key is in the kept list. Then `cx.spawn(async (cx) => this.worktree(pr, cx, agent, pick.unbound))`.
  - `worktree(pr, cx, agent, unbound)` starts the agent with `agentArgv(agent, { unbound, prompt: true })`, the task `reviewTask(pr)`, the tab name `#<n> <agent name>`, through `openIn`.
  - The agent listing in `refresh` and `this.agents` go. A row click, a filter change and a scope change clear `pickingFor`.
  - The action labels are one word: `Review`; the worktree button `Space` (a space shows the checkout), `Open` (a checkout without a space) or `Worktree` (no checkout), absent on this branch's PR; the forge name from `forgeOf`; `Copy`. A busy button shows the ring beside the same word. The labels come from `main.js`; `treeLook` in `mods/ship-it-prs/prs.js` is upstream text and stays.
  - No installed agent: the popup shows "No agents available". The button "No agent installed" goes.

#### Feature: Plan panel opens roster
Added 2026-12-24. The play icon of a plan step was built after this PRD was reviewed. It opens Runway's picker mode, which this PRD deletes.
- **Description**: The play icon of an open step in the Notes panel opens `roster`.
- **Inputs**: `launch` in `mods/tab-notes/main.js`.
- **Outputs**: `openOverlay({ mod: "roster", kind: "popup", width: 280, height: 78 + Math.max(1, list.length) * 31, props: { title, tips: [], choices, reply: null, folder: plan.root, on: plan.on, paths } })`, with the title and the choices as today.
- **Behavior**:
  - Only the overlay spec changes: its `mod`, the fields of `props.picker` move to `props`, and `paths` (next line). The height is the value of `rosterHeight(choices, [])`.
  - `paths` (added 2026-12-24, from the review of the play icon): the `worktree` paths of `git worktree list --porcelain`, run in `plan.root` on `plan.on` beside the agent check, when `plan.git` is set; else `[]`. Today the panel sends `[]`, so a space in a checkout nested below the plan's checkout can take the new tab (the agent still starts in `plan.root`). The `strunk:` comment in `launch` that names this limit goes.
  - The mod has no lib copy before PRD 00011, so it does not call `openRoster`. It keeps `argvOf` and its agent filter until then.
  - `mods/tab-notes/run.test.mjs`: the test that reads `mods/runway/main.js` for the picker mode goes. A new test (`plan_step_opens_roster`) loads `mods/roster/main.js` with the spec's props, chooses the first row, and expects `tab.new` or `space.new` with that choice's `argv`, `task` and `name_tab`. A second new test (`plan_step_sends_checkout_paths`) holds the rule of `paths`. The assertions on the spec change with the spec. No other assertion changes.

## Structural Decomposition

### Repository Structure

```
mods/roster/mod.json                     # {"place":"none"}; write it before main.js
mods/roster/main.js                      # Maps to: Draw the choices, Keyboard
mods/roster/buvis-lib.js                 # managed copy
mods/roster/roster.test.mjs
lib/buvis-lib.js                         # Maps to: Open helper
mods/runway/main.js                      # Maps to: Runway opens roster
mods/runway/ui.test.mjs                  # the popup helper loads mods/roster/main.js
mods/runway/housekeeping-harness.mjs     # the popup helper loads mods/roster/main.js
mods/ship-it-issues/main.js              # Maps to: Issues opens roster
tests/ship-it-issues-local.test.mjs
mods/ship-it-prs/main.js                 # Maps to: PRs opens roster
tests/ship-it-prs-local.test.mjs
mods/tab-notes/main.js                   # Maps to: Plan panel opens roster
mods/tab-notes/run.test.mjs
mods/runway/buvis-lib.js                 # re-synced
mods/ship-it-issues/buvis-lib.js         # re-synced
mods/ship-it-prs/buvis-lib.js            # re-synced
mods/ship-it-review/buvis-lib.js         # re-synced
mods/ship-it/buvis-lib.js                # re-synced
mods/ship-it-file/buvis-lib.js           # re-synced
mods/bim-projects/buvis-lib.js           # re-synced
mods/folio/buvis-lib.js                  # re-synced
mods/sudoku/buvis-lib.js                 # re-synced
AGENTS.local.md
GALLERY.md
docs/dev/project-management/autopilot/reports/00010-acceptance.md
```

### Module: Roster
- **Maps to capability**: Roster mod
- **Responsibility**: Draw the choices, take keys and clicks, answer or start.
- **Location**: `mods/roster/main.js`, `mods/roster/mod.json`
- **Exports**: `default class Roster extends View`
New symbols: `Roster`, `roster`, `roster.test.mjs`, `digit_starts_that_row`, `off_row_ignores_digit_enter_and_click`, `arrows_skip_off_rows_and_wrap`, `enter_starts_the_highlighted_row`, `s_flips_no_sandbox_and_it_is_off_on_open`, `autocodex_stays_sandboxed`, `reply_mode_answers_through_shared_state`, `direct_mode_adds_no_sandbox_after_run_agent`, `escape_starts_nothing`

### Module: Lib
- **Maps to capability**: Roster mod
- **Responsibility**: The open helper and the popup height.
- **Location**: `lib/buvis-lib.js`
- **Exports**: `openRoster(spec)`, `rosterHeight(choices, tips)`
New symbols: `openRoster`, `rosterHeight`, `open_roster_sends_height_and_props`

### Module: Callers
- **Maps to capability**: Callers
- **Responsibility**: Open the popup and act on its answer.
- **Location**: `mods/runway/main.js`, `mods/ship-it-issues/main.js`, `mods/ship-it-prs/main.js`, `mods/tab-notes/main.js`
- **Exports**: none new.
New symbols: `roster.pick.issues`, `roster.pick.prs`, `pickingFor`, `asking`, `review_opens_roster_with_a_fresh_agent_list`, `review_reply_starts_the_agent_in_the_pr_checkout`, `review_reply_is_used_once_and_only_while_fresh`, `issues_reply_does_not_start_a_review`, `runway_start_opens_roster`, `plan_step_opens_roster`, `plan_step_sends_checkout_paths`

## Dependency Graph

### Foundation Layer (Phase 0)
PRD 00009 is done (checked by `eligibility:`).
- **Lib**: `openRoster`, `rosterHeight`.

### Core Layer (Phase 1)
- **Roster**: Depends on [Lib].

### Integration Layer (Phase 2)
- **Callers**: Depends on [Roster, Lib].

## Implementation Phases

### Phase 0: Foundation
**Goal**: The lib can open the popup.

**Tasks**:
- [ ] Add `openRoster` and `rosterHeight` to `lib/buvis-lib.js` with a test in `tests/lib.test.mjs` (`open_roster_sends_height_and_props`). Do not sync yet. (no deps) - Acceptance: `node --test --test-name-pattern "open_roster" tests/lib.test.mjs` passes.

**Exit Criteria**: The helper is tested.

### Phase 1: Core
**Goal**: The `roster` mod exists and passes its tests.

**Tasks**:
- [ ] Write `mods/roster/mod.json`, then run `bin/sync-lib add lib/buvis-lib.js roster`, then write `mods/roster/main.js` and `mods/roster/roster.test.mjs` with the nine tests named in Module: Roster. (depends on: Phase 0) - Acceptance: `node --test mods/roster/roster.test.mjs` passes; `herdr-app check mods/roster` exits 0; `rg -c "roster" layouts/buvis.json` finds nothing (the mod is not docked).

**Exit Criteria**: The popup works in tests, by click and by key.

### Phase 2: Integration
**Goal**: The three callers open `roster`.

**Tasks**:
- [ ] Run `bin/sync-lib` so every copy has `openRoster`. (depends on: Phase 1) - Acceptance: `bin/sync-lib status` exits 0.
- [ ] Runway: use `openRoster`, delete the picker mode. In `mods/runway/ui.test.mjs` and `mods/runway/housekeeping-harness.mjs` the popup helper loads `mods/roster/main.js` with the spec's props, and asserts `spec.mod === "roster"` (`runway_start_opens_roster`). Premise: `rg -c "^test\(" mods/runway/ui.test.mjs` gives the count that PRD 00009 left; keep it plus the one new test. No other assertion changes. (depends on: sync) - Acceptance: `node --test mods/runway/ui.test.mjs mods/runway/housekeeping.test.mjs mods/runway/housekeeping-actions.test.mjs mods/runway/housekeeping-guards.test.mjs` passes; `rg -c "renderPicker|pickerHeight" mods/runway` finds nothing.
- [ ] Issues: `PICK`, `askAgent`, `takePick` as specified; change the key string in the tests that name it. (depends on: sync) - Acceptance: `node --test tests/ship-it-issues-local.test.mjs mods/runway/ui.test.mjs` passes; `rg -c "ship-it\.pick" mods tests` finds nothing.
- [ ] PRs: `askAgent`, `takePick`, `worktree`, the one-word buttons; add the four PRs tests named in Module: Callers to `tests/ship-it-prs-local.test.mjs`. (depends on: sync) - Acceptance: `node --test tests/ship-it-prs-local.test.mjs` passes; `rg -c "Review with|No agent installed" mods/ship-it-prs/main.js` finds nothing.
- [ ] Plan panel: change the overlay spec of `launch` in `mods/tab-notes/main.js` as specified, with the checkout paths; in `mods/tab-notes/run.test.mjs` replace the picker-mode test with `plan_step_opens_roster` and add `plan_step_sends_checkout_paths`. (depends on: Phase 1) - Acceptance: `node --test mods/tab-notes/run.test.mjs` passes; `rg -c "picker|strunk: no .paths" mods/tab-notes/main.js` finds nothing; `herdr-app check mods/tab-notes` exits 0.
- [ ] Ledgers: `GALLERY.md` (the paragraph "The agent picker is one popup..." names `roster`, the two keys and the PRs `Review` action); `AGENTS.local.md` ("Who opens whom": `runway`, `ship-it-issues`, `ship-it-prs` and `tab-notes` open `roster`; the play icon bullet of "Worktree plans" names `roster`). Read each file again right before the edit. (depends on: the tasks above) - Acceptance: `rg -c "roster" GALLERY.md AGENTS.local.md` finds both files.

**Exit Criteria**: Once, after the last task: `node --test tests/*.test.mjs mods/*/*.test.mjs mods/runway/test.mjs` passes.

### Phase 3: Attended acceptance
**Goal**: The user confirms each launch path in the live window.

**Tasks**:
- [ ] Save a before and an after screenshot of the popup opened from Runway, of the Issues panel with an open issue, and of the PRs panel with an open PR (`herdr-app shot`); link them in `docs/dev/project-management/autopilot/reports/00010-acceptance.md`. Take the before shots before Phase 2. Follow "The live window" in `AGENTS.local.md`. (depends on: Phase 2) - Acceptance: the report names 6 PNG files that exist.
- [ ] Hand this click list to the user, and record each result in the report. (depends on: Phase 2) - Acceptance: the report has a result for each step.
  1. In Runway, click a card's step button. The popup lists the agents, each with a digit. Press Down and Up: the highlight moves. Press Escape: the popup closes and nothing starts.
  2. Click the button again and press the digit of Claude. A tab named `<number> Claude` opens in the checkout's space and runs that card's workflow.
  3. In Runway, click `Implement` in the header of a local repository. Do not use a card's step button here: its rows can leave the sandbox, so after `s` a digit starts an agent without the sandbox. Press `s`: `No sandbox` is checked, both rows are dim and show `sandbox only`, and no row is highlighted. Press `1`, then `2`: nothing starts. Press `s` again, then Escape.
  4. In Issues, open an issue and click `Solve`. Press Enter. The panel asks for a branch name or uses the issue's worktree, and the highlighted agent starts there with the issue as its task.
  5. In PRs, open a PR. There is one `Review` button and no button per agent. The other buttons are one word each.
  6. Click `Review` and press a digit. A tab named `#<n> <agent>` opens in the PR's checkout, and the agent gets the review task for that PR.
  7. Click `Solve` in Issues, do not choose, press Escape, then open the PRs panel. Nothing starts.
  8. In the Notes panel of a project with a plan, click the play icon of an open step and press a digit. A tab named `Step <n> <agent>` opens in the checkout's space, and the agent gets that step as its task.

**Exit Criteria**: Every step has the result "ok", or a defect is fixed and its step repeated.

## Test Strategy

### Critical Scenarios
- **Happy path** (`digit_starts_that_row`): three choices, key `2`, direct mode → `tab.new` or `space.new` with the second choice's `argv`, `task` and `name_tab`; the overlay is closed first.
- **Reply** (`reply_mode_answers_through_shared_state`): `reply: "roster.pick.prs"`, switch on, Enter → `setShared("roster.pick.prs", { key, unbound: true, at })`, and no `run` call.
- **Sandbox** (`autocodex_stays_sandboxed`): a choice with `argv: ["autocodex", "--once"]`, key `s` → that row is off; its digit, Enter on it and a click start nothing; the highlight is on another row.
- **Edge case** (`arrows_skip_off_rows_and_wrap`): rows on, off, on; Down from row 1 → row 3; Down again → row 1.
- **Edge case** (`escape_starts_nothing`): no `run` and no `setShared` call when the popup closes without a choice.
- **PRs** (`review_reply_starts_the_agent_in_the_pr_checkout`): reply `{ key: "codex", unbound: false }` for PR 7 → argv `["run-agent", "codex", "--no-daemon"]`, folder the PR's checkout, task from `reviewTask`, tab `#7 Codex`.
- **Error case** (`review_reply_is_used_once_and_only_while_fresh`): the same answer on a second render, or an answer older than 5000 ms, starts nothing.
- **Error case** (`issues_reply_does_not_start_a_review`): a write to `roster.pick.issues` leaves the PRs panel idle.
- **Plan panel** (`plan_step_opens_roster`): the spec that the play icon of step 2 sends, loaded into `roster`, first row chosen → `tab.new` or `space.new` in the plan's checkout with the argv `["run-agent", "claude"]`, the task of that step and the tab `Step 2 Claude`.
- **Plan panel, checkout paths** (`plan_step_sends_checkout_paths`): `git worktree list --porcelain` answers with `/repo` and `/repo/.claude/worktrees/x` → the spec has `paths: ["/repo", "/repo/.claude/worktrees/x"]`, and git ran in `/repo` on the plan's machine. A plan outside git (`plan.git` not set) → no git call and `paths: []`.

## Risks

- **The popup does not get the keyboard**: it takes focus as `mods/prefix` does; click step 1 checks it live.
- **Two hidden panels act on one answer**: each caller has its own reply key; `issues_reply_does_not_start_a_review` pins it.
- **A folder without `mod.json` docks into the layout**: `mod.json` is written first; the acceptance checks `layouts/buvis.json`.
- **A hot reload eats the first command or leaves an old Runway popup open**: close open popups before the Runway edit; the click list runs after a Herdr restart.
- **`mods/ship-it-prs/main.js` is a fork**: the edits stay in lines that are already local (the agent buttons, `worktree`, the listing). `bin/hmod-merge status` after the build shows whether upstream moved.
- **Small features met during the build**: none is listed, so none is built. Record a proposal in the report.
