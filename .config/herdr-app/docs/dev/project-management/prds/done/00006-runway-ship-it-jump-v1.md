---
default_model: sonnet
model_tier_rationale: transcription - exact lines given for both gallery mods, one pure function with named tests; premise checks stop a wrong edit
design: skip
eligibility: test -f mods/runway/model.js
---

# Runway ship-it jump: issue and PR chips open the ship-it panels

Source: `docs/dev/project-management/discovery/00002-prd-spec-panel.md` (PRD C of four).
Builds on PRD 00002 (`docs/dev/project-management/prds/done/00002-runway-panel-v1.md`).

## Overview

### Problem Statement
A Runway card's issue and PR chips open the browser. The same item is one panel
away in Herdr: `ship-it-issues` and `ship-it-prs` list the focused repo's open
issues and pull requests and can expand one. Nothing connects the chip to them.

### Target Users
The owner of this Herdr setup, who clicks an issue or PR chip and wants it
expanded in the side panel, with the browser one Cmd-click away.

### Success Metrics
- `node --test --test-name-pattern "jump_" mods/runway/test.mjs` passes the four tests named below.
- `herdr-app check mods/runway`, `herdr-app check mods/ship-it-prs` and `herdr-app check mods/ship-it-issues` exit 0.

## Functional Decomposition

### Capability: Jump
From a chip to the ship-it panel that shows it.

#### Feature: Decide the jump
- **Description**: Panel or browser, as a pure rule.
- **Inputs**: `jumpFor(chip, scope, modifiers)`; `chip` from PRD 00002's `scanRefs`; `scope` is `"repo"` or `"all"`; `modifiers` is the click event's `modifiers` or undefined.
- **Outputs**: `{ panel: "ship-it-prs" | "ship-it-issues", kind: "pr" | "issue", number }` or `"browser"`.
- **Behavior**: `"browser"` when `modifiers.platform` or `modifiers.control` is true, when `scope` is `"all"`, when `chip.type` is `ref`, or when `chip.value` is not all digits (a URL). Else `pr` → `ship-it-prs`, `issue` → `ship-it-issues`, `number` as a Number.

#### Feature: Ask the panel
- **Description**: Runway's chip click, when `jumpFor` names a panel.
- **Inputs**: the jump.
- **Outputs**: The side panel on that ship-it panel with the item expanded.
- **Behavior**: `setShared("runway.show", { kind, number, at: Date.now() })`, then `run("layout.select", { stack: "panel-body", child: panel })` and `run("layout.show", { id: "panel" })`. `"browser"` keeps PRD 00002's behavior.

#### Feature: Answer in the ship-it panels
- **Description**: Each panel expands the item it is asked for.
- **Inputs**: `shared("runway.show")`.
- **Outputs**: `this.expanded` set to the number.
- **Behavior**: At the start of `render(cx)`, read `shared("runway.show")`. Accept a request for the panel's kind if its timestamp differs from `showSeen` and is less than five seconds old. Record the timestamp in `showSeen` and set `expanded` to the requested number. When the PR panel accepts a request in All spaces, switch to This space, invalidate any in-flight queue request and refresh the repo list.

#### Feature: Record the local edit
- **Description**: Gallery mods lose local edits on a forced update.
- **Inputs**: `GALLERY.md`.
- **Outputs**: A note in the ship-it section of the gallery ledger.
- **Behavior**: Record the jump handlers and the PR panel's switch to This space in `GALLERY.md`.

## Structural Decomposition

### Repository Structure

```
mods/
├── runway/
│   ├── model.js          # Maps to: Decide the jump (existing file, edited)
│   ├── test.mjs          # Tests for jumpFor (existing file, edited)
│   └── main.js           # Maps to: Ask the panel (existing file, edited)
├── ship-it-prs/
│   └── main.js           # Maps to: Answer in the ship-it panels (existing file, edited)
└── ship-it-issues/
    └── main.js           # Maps to: Answer in the ship-it panels (existing file, edited)
GALLERY.md                # Maps to: Record the local edit (existing file, edited)
```

### Module: runway
- **Location**: `mods/runway/model.js`, `mods/runway/test.mjs`, `mods/runway/main.js`
- **Maps to capability**: Jump
- **Responsibility**: Decide the jump and publish the request.
- **Exports**:
  - `jumpFor(chip, scope, modifiers)` - panel or browser
- New symbols: `jumpFor`, `runway.show`, `showSeen`, `jump_typed_number_chip_goes_to_its_panel`, `jump_cmd_click_goes_to_browser`, `jump_all_repos_scope_goes_to_browser`, `jump_ref_and_url_chips_go_to_browser`
- New symbols: `chip.type`, `chip.value`, `modifiers.platform`, `modifiers.control`, `this.showSeen`, `show.at`, `show.number`, `scanRefs`
- `scanRefs` is created by PRD 00002, not here; it is listed because it does not exist until that PRD is built.

### Module: ship-it panels
- **Location**: `mods/ship-it-prs/main.js`, `mods/ship-it-issues/main.js`, `GALLERY.md`
- **Maps to capability**: Jump
- **Responsibility**: Expand the requested item; keep the ledger true.
- **Exports**: unchanged

## Dependency Graph

### Foundation Layer (Phase 0)
No dependencies - built first.

- **runway**: `jumpFor` and its tests

### Core Layer (Phase 1)
- **ship-it panels**: Depends on [runway] (the shared key's shape)

### Integration Layer (Phase 2)
- **runway**: the click handler. Depends on [ship-it panels]

## Implementation Phases

### Phase 0: Foundation
**Goal**: The tested rule.

**Tasks**:
- [ ] Edit `mods/runway/model.js` and `mods/runway/test.mjs`: add `jumpFor` and four tests (no deps). Premise: PRD 00002 is built, so `mods/runway/model.js` exports `scanRefs`; re-check at execution, and if it does not hold, skip and report, never force. Do not change or remove an existing test: `rg -c "^test\(" mods/runway/test.mjs` must print a number 4 higher after the edit than before it - Acceptance: `node --test --test-name-pattern "jump_" mods/runway/test.mjs` passes `jump_typed_number_chip_goes_to_its_panel`, `jump_cmd_click_goes_to_browser`, `jump_all_repos_scope_goes_to_browser`, `jump_ref_and_url_chips_go_to_browser`

**Exit Criteria**: The four named tests pass.

### Phase 1: Core
**Goal**: Both panels answer.

**Tasks**:
- [ ] Handle `runway.show` at the top of `render(cx)` in both ship-it panels (depends on: Phase 0). A fresh PR request switches the panel from All spaces to This space. Acceptance: the Runway UI tests and both ship-it mod checks pass.
- [ ] Edit `GALLERY.md`: append the sentence (depends on: the two edits). Premise: `rg -c "Copy branch name the same day" GALLERY.md` prints 1; if not, append the sentence as a new paragraph at the end of the file and report - Acceptance: `rg -c "PRD 00006" GALLERY.md` prints 1

**Exit Criteria**: Both checks exit 0.

### Phase 2: Integration
**Goal**: The chip click.

**Tasks**:
- [ ] Edit `mods/runway/main.js`: issue and PR chip clicks call `jumpFor` with the click event's `modifiers` (depends on: Phase 1) - Acceptance: `rg -c "jumpFor" mods/runway/main.js` prints 1 or more, `rg -c "runway.show" mods/runway/main.js` prints 1, and `herdr-app check mods/runway` exits 0

**Exit Criteria**: `node --test mods/runway/test.mjs`, `herdr-app check mods/runway`, `herdr-app check mods/ship-it-prs` and `herdr-app check mods/ship-it-issues` all exit 0.

## Test Strategy

### Critical Scenarios
- **Happy path**: chip `{ type: "pr", value: "7" }`, scope `"repo"`, no modifiers → Expected: `{ panel: "ship-it-prs", kind: "pr", number: 7 }`.
- **Edge case**: the same chip with `modifiers.platform` true → Expected: `"browser"`.
- **Edge case**: scope `"all"` → Expected: `"browser"` (the ship-it panels show the focused repo only).
- **Error case**: chip `{ type: "ref", value: "33" }` or a `pr` chip whose value is a URL → Expected: `"browser"`.

## Risks

- **The item is not in the panel's open list** (closed, merged or past the first page): the panel opens and nothing expands. Mitigation: Cmd-click opens the browser. A Mine / To review / Assigned to me filter is no longer a cause: since the 2026-11-26 follow-up, a jump resets it to All.
- **A forced hmod update drops the two edits**: Mitigation: the `GALLERY.md` sentence; the chip then only switches the panel.
- **`hmod` or the app reloads ship-it mods on save**: the first command after a save can be lost, but this path uses shared state, not commands.
- **Runway's focused repo and the ship-it panel's can differ for a moment after a focus change**: both follow the focused pane; the next render agrees.
