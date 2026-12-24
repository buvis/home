---
default_model: opus
model_tier_rationale: invented predicates (which checkout owns a PRD, the reference scan) and a card contract that three later PRDs consume
---

# Runway panel: PRDs, specs and ideas waiting for work

Source: `docs/dev/project-management/discovery/00002-prd-spec-panel.md` (PRD A of four).
Stage start, lanes and the ship-it jump are later PRDs and are out of scope here.

## Overview

### Problem Statement
Herdr shows pull requests and issues as starting points for work. The real queue
is PRDs under `docs/dev/project-management/prds/` and specflow specs. To see what
waits and at which stage, the user reads bucket folders, a `state.json` and
specflow's status output by hand, in every checkout of the repo. Branches,
worktrees, issues and PRs tied to an item are named only in prose.

### Target Users
The owner of this Herdr setup, who wants one side panel that lists every PRD,
spec and intake idea not yet done, its stage, and the checkouts and tickets it
names.

### Success Metrics
- `node --test mods/runway/test.mjs` passes.
- `herdr-app check mods/runway` and `herdr-app check mods/my-tabs` exit 0.
- `jq -e '.. | objects | select(.id? == "runway") | .content.mod == "runway"' layouts/buvis.json` exits 0.

### Scope decisions (discovery open questions, resolved)
- Mod name: `runway` (user's choice, 2026-11-12).
- The open button lives in the tab bar, before Projects.
- "Every repo" is column 1 of `~/.config/gita/repos.csv`, local only.
- A card click opens the item's file in an nvim tab. No markdown-panel variant.
- The panel is read-only: no start buttons, no un-park, no file moves.
- Issue and PR chips open the browser.
- Nice-to-haves (remembered scope, filter chips, keyboard, shared counts) are not built.

## Functional Decomposition

### Capability: Queue model
Pure functions that turn file names, file text and status JSON into cards. No
Herdr imports, so Node tests them.

#### Feature: Parse raw reads
- **Description**: Turn command output into data.
- **Inputs**: stdout of `git worktree list --porcelain`; stdout of the listing script; a list of version folder names; PRD text.
- **Outputs**:
  - `parseWorktrees(stdout)` → `[{ path, branch, main }]`; `branch` is null when detached; `main` is true for the first block only.
  - `parseListing(stdout)` → `{ backlog, wip, hold, done, intake, specflow }`: five arrays of names and the text after `@specflow` (or null). A line `@<key>` starts a section.
  - `newestVersion(names)` → the highest `x.y.z` name by numeric compare, or null.
  - `parseFrontmatter(text)` → flat `{ key: value }` from a leading `---` block, split on the first colon; `{}` without one.
  - `titleOf(text, fallback)` → the first line starting `# `, without the marker; else `fallback`.
- **Behavior**: `.md` files only in the four PRD buckets; intake names must match `^\d{5}-`. Unknown lines before the first `@` are dropped.

#### Feature: Decide the owning checkout
- **Description**: A committed PRD exists in every checkout; exactly one owns it.
- **Inputs**: `checkouts`: `[{ path, branch, main, buckets: { backlog, wip, hold, done }, intake, state, wave, specs, specsDir }]` in `git worktree list` order. `state` is the parsed `autopilot/state.json` or null; `specs` is specflow's status document or null; `specsDir` is the `specsDir` value of the checkout's `.agents/specflow.json` or null.
- **Outputs**: `ownItems(checkouts)` → `[{ kind: "prd" | "idea" | "spec", name, bucket, checkout, spec? }]`; `checkout` is the owning checkout object from the input.
- **Behavior**:
  - PRD, per distinct file name, first rule that matches: (1) a checkout whose `state.prd` equals the name and holds it in `wip` or `hold`; (1b) stale: the main checkout holds it in `done`, or lacks it but holds another file with the same five-digit number (a rename), so it is dropped (added 2026-11-15 after the live panel showed old-branch copies as duplicate cards); (2) the first checkout holding it in `wip`; (3) the main checkout, in whatever bucket it holds it; (4) the first checkout holding it. An item whose owning bucket is `done` is dropped.
  - Idea: the main checkout when it lists the name, else the first checkout that does.
  - Spec: every entry of the main checkout's `specs.specs`. A checkout on branch `feature/specflow-<n>` replaces (or adds) the entry whose `spec` starts with `<n>-`, from its own status. Entries with `phase === "complete"` are dropped.

#### Feature: Build a card
- **Description**: Stage, next stage and reason for one owned item. The panel reads the stage and never decides it.
- **Inputs**: an owned item, its file text, and its checkout.
- **Outputs**: `toCard(item, text, checkout)` → `{ id, kind, number, title, group: "prd" | "spec" | "idea" | "parked", stage, detail, next, reason, checkout, file }`. `id` is `<kind>:<name>`; `number` is the leading five digits; `checkout` is the owning checkout's absolute `path` (a string); `file` is absolute.
- **Behavior**:
  - PRD in `backlog`: stage `backlog`, next `build`.
  - PRD in `wip`, `state.prd` differs or state is null: stage `wip`, detail `no state`, next `build`.
  - PRD in `wip`, state matches: stage is `state.phase`. Detail: `build` → `<tasks_completed>/<tasks_total> tasks` when `tasks_total > 0`; `review` → `cycle <cycle> of <rework_cap>`; `paused` → `pause_reason.detail` or empty. Next: empty when `next_phase` is empty or absent; `review, cycle <cycle>` when it is `review`; else `next_phase` as written.
  - PRD in `hold`: group `parked`, stage `parked`, next empty. Reason: the first `Detail: ` line of the text; else, when `state.prd` matches, `pause_reason.detail`, then `stall_reason.stalled`; else empty.
  - Spec: stage `spec.phase`; detail `state <state>` unless the state is `valid`; next `task <nextTask.id or nextTask.title>` when `nextTask` is set, else `<gate> gate` for the first of `design`, `tasks`, `implementation` not `open`, else empty. Title: the spec name after the number, dashes as spaces. File: `<checkout>/<specsDir>/<spec>/requirements.md`, `specsDir` from the checkout's `.agents/specflow.json`. `hold` set: group `parked`; reason is `hold` when a string, else `hold.reason` when a string, else `JSON.stringify(hold)` (guess: no held spec exists to observe).
  - Idea: stage `idea`, next empty. File: `<checkout>/docs/dev/project-management/intake/new/<name>/idea.md`. Title falls back to the name without its number.
  - PRD title falls back to the file name without number and `.md`.

#### Feature: Find references
- **Description**: Branches, worktrees, issues and PRs an item names.
- **Inputs**: `scanRefs(card, text, ctx)`; `ctx` = `{ branches: [name], worktrees: [{ path, branch, main }], lanes }`, `lanes` from `wave.lanes` or `[]`.
- **Outputs**: `[{ type: "branch" | "worktree" | "lane" | "pr" | "issue" | "ref", label, value, path? }]`, without duplicates of `type` plus `value`, in that type order.
- **Behavior**:
  - A branch that a worktree has checked out is one `branch` chip carrying that `path`. A detached worktree is a `worktree` chip: label is the folder name, value the path.
  - Frontmatter `branch:`, `issue:`, `pr:` (comma-separated, each item trimmed) are read first. A branch git does not have is dropped. An `issue:` or `pr:` item that is a URL follows the URL rule below; else a leading `#` is stripped and an all-digit rest gives that type with label `#<n>` and value `<n>`; any other item is dropped.
  - URLs matching `/(issues|pull|pull-requests|merge_requests)/<n>`: `issue` or `pr`, label `#<n>`, value the URL.
  - Outside URLs: `issue #<n>` → `issue`; `PR #<n>` or `pull request #<n>` → `pr` (case-insensitive, `#` optional); any other `#<n>` of 1 to 5 digits, not followed by a letter or digit and not preceded by a word character, `/` or `&` → `ref`. Value is the number as a string.
  - Each name in `ctx.branches`, except `master` and `main` and names under 4 characters, that occurs in the text with no `[A-Za-z0-9._/-]` on either side → `branch`.
  - Each branch, and each non-main worktree folder name, that contains the card's five-digit number with no digit on either side → chip. A name containing `specflow` matches spec cards only; a spec card matches only such names.
  - Each lane whose `prds` holds the card's file name: its branch when git has it, its worktree when git lists it; when neither, a `lane` chip `lane <name> (<status>)`.

### Capability: Repo reading
Gathers what the model needs, here or on the focused space's machine.

#### Feature: Snapshot a repo
- **Description**: One repo's checkouts with their bucket names, state and specs.
- **Inputs**: a folder inside a repo and `on` (machine name or null).
- **Outputs**: `snapshot(cwd, on)` → `{ root, repo, on, checkouts, branches, specflow: "ok" | "missing" | "none" }` or null outside a repo. `texts(items, on)` → `{ [file]: text }` for owned items.
- **Behavior**:
  - `exec("git", [...READ, "worktree", "list", "--porcelain"])` and `for-each-ref --format=%(refname:short) refs/heads`, `READ` as in `mods/ship-it-prs/data.js`.
  - Per checkout, one `exec("sh", ["-c", SCRIPT], { cwd: <checkout>, on })` that prints `@backlog`, `@wip`, `@hold`, `@done`, `@intake` (each followed by `ls -1` of that folder, errors silenced) and `@specflow` followed by `cat .agents/specflow.json`. A rejected exec (folder gone) skips that checkout.
  - `state.json` and `wave.json` come from `readTextFile(path, { on })`; a missing or unparsable file is null.
  - Specflow runs only in the main checkout and in checkouts on `feature/specflow-*`, and only where `@specflow` printed JSON: `exec("python3", [script, "status", "--json"], { cwd, on })`. stdout is parsed whatever the exit code (1 means problems, the JSON is still there).
  - `script`: the newest version folder under `~/.claude/plugins/cache/buvis-agent-plugins/specflow/`, then `skills/spec-workflow/scripts/validate_spec.py`; else `~/git/src/github.com/buvis/agent-plugins/plugins/specflow/skills/spec-workflow/scripts/validate_spec.py`; home is that machine's. Neither exists: `specflow: "missing"`.
  - A repo with no `docs/dev/project-management` folder in any checkout yields no cards.

#### Feature: List every repo
- **Description**: The local repo list for the all-repos scope.
- **Inputs**: `~/.config/gita/repos.csv`.
- **Outputs**: `repos()` → `[path]`, column 1 of each non-empty line.
- **Behavior**: A missing file gives `[]` and the panel says `No repo list at ~/.config/gita/repos.csv`. Repos are snapshotted six at a time.

### Capability: Panel
What the person sees and clicks.

#### Feature: Card list
- **Description**: Cards grouped as PRDs, Specs, Ideas, Parked.
- **Inputs**: cards and chips from the model.
- **Outputs**: A scrolling list in the side panel.
- **Behavior**:
  - Header: `Runway`, a count of non-parked cards, the busy ring (`mods/workspace-chrome/spinner.svg`, `.spin(900)`) while any load runs, and a chip that switches `This repo` / `All repos`.
  - `This repo` follows the focused pane's folder and machine (the `location()` logic of `mods/ship-it-prs/data.js`, copied). `All repos` puts a repo heading above each repo's groups and skips repos with no cards.
  - Card: kind (`PRD`, `Spec`, `Idea`), number, title; then stage, detail and `next: <next>` when set; the owning checkout's folder name (`main` for the main checkout); then chips.
  - Parked is collapsed, showing its count; a click expands it. Parked cards are dimmed and show their reason.
  - Empty states: `Not in a repository`, `Nothing waiting`, and under Specs `specflow not found` when `specflow` is `missing`. A failed load shows its message, with `Could not read the repository` when the message is empty.
  - Colors from `theme()` only. Plain `v_flex().overflow_y_scroll()` list, no virtual list.

#### Feature: Refresh
- **Description**: Keep the list current without work while hidden.
- **Inputs**: focus changes, file changes, a timer.
- **Outputs**: A reload; a second request during a load runs once after it.
- **Behavior**: Reload on first show, when the focused repo root or machine changes, on `watchFolder(<main checkout>/docs/dev/project-management)` (local only), and on `cx.timer.every(30000)`. Remote repos and `All repos` reload on every fourth tick. Nothing loads unless the `panel` node is shown with `panel-body` active on `runway`. Each scope keeps its last cards while a reload runs.

#### Feature: Open and jump
- **Description**: Go from a card to its file, checkout or ticket.
- **Inputs**: a click on a card or a chip.
- **Outputs**: A Herdr command or a browser tab.
- **Behavior**:
  - Card: `run("tab.new", { name: "<number> <kind>", folder: <checkout>, argv: ["nvim", <file relative to checkout>] })`.
  - `branch` chip with `path`, or `worktree` chip: select the space already inside that path (the `places` / `spaceAt` logic of `mods/ship-it-issues/issues.js`, copied); else `run("space.new", { folder: path, machine })`.
  - `branch` chip without `path`: `openOverlay({ mod: "my-worktree", kind: "dialog", width: 440, height: 260, props: { folder: <main checkout>, machine, branch } })`.
  - `issue`, `pr`, `ref` with a URL: `exec("open", [url])`. With a number: `exec(<appHome>/bin/ghx, ["browse", n, "--no-browser"], { cwd, on })`, then `exec("open", [stdout.trim()])`. A failure posts `notify({ title: "Runway", body, level: "error" })`, body `Could not open #<n>` when gh says nothing.
  - `lane` chip: no click.

#### Feature: Panel wiring
- **Description**: The block in the layout and its button.
- **Inputs**: `layouts/buvis.json`, `mods/my-tabs/main.js`.
- **Outputs**: A `Runway` button that opens the panel.
- **Behavior**:
  - `layouts/buvis.json`: `panel-body.children` gains `{ "id": "runway", "type": "block", "content": { "mod": "runway" } }` after `projects`.
  - `mods/my-tabs/main.js`: the `enabled` array gains `"runway"`; before the Projects button add `.child(panelButton("runway", "Runway", "mods/runway/runway.svg"))`.

## Structural Decomposition

### Repository Structure

```
mods/
├── runway/              # Maps to: Queue model, Repo reading, Panel
│   ├── model.js         # Maps to: Parse raw reads; Decide the owning checkout; Build a card; Find references
│   ├── test.mjs         # Node tests for model.js
│   ├── read.js          # Maps to: Snapshot a repo; List every repo
│   ├── main.js          # Maps to: Card list; Refresh; Open and jump
│   ├── mod.json         # { "place": "none" }
│   └── runway.svg       # tab bar icon, one color
└── my-tabs/
    └── main.js          # Maps to: Panel wiring (existing file, edited)
layouts/
└── buvis.json           # Maps to: Panel wiring (existing file, edited)
```

### Module: runway model
- **Location**: `mods/runway/model.js`, `mods/runway/test.mjs`
- **Maps to capability**: Queue model
- **Responsibility**: Every decision about stage, ownership and references. Imports nothing. Each test in `mods/runway/test.mjs` is a top-level `test("<name>", …)` call from `node:test` (PRD 00006 counts them with `rg -c "^test\("`).
- **Exports**:
  - `parseWorktrees(stdout)`, `parseListing(stdout)`, `newestVersion(names)`, `parseFrontmatter(text)`, `titleOf(text, fallback)` - parsing
  - `ownItems(checkouts)` - one owner per item
  - `toCard(item, text, checkout)` - the card
  - `scanRefs(card, text, ctx)` - the chips
- New symbols: `parseWorktrees`, `parseListing`, `newestVersion`, `parseFrontmatter`, `titleOf`, `ownItems`, `toCard`, `scanRefs`, `mods/runway/model.js`, `mods/runway/test.mjs`, `parses_worktree_list_porcelain`, `parses_listing_script_output`, `picks_newest_specflow_version`, `backlog_prd_shows_backlog_and_next_build`, `wip_prd_in_build_shows_task_progress`, `wip_prd_in_review_shows_cycle_of_cap`, `wip_prd_without_matching_state_shows_no_state`, `drained_state_has_no_next`, `hold_prd_is_parked_with_detail_reason`, `worktree_with_matching_state_owns_the_prd`, `prd_done_in_main_is_dropped`, `prd_absent_from_main_is_owned_by_first_checkout`, `unfinished_spec_shows_phase_and_next_gate`, `complete_spec_is_dropped`, `held_spec_is_parked`, `spec_branch_checkout_owns_its_spec`, `scan_finds_issue_pr_and_url_mentions`, `scan_drops_branch_git_does_not_have`, `scan_adds_branch_and_worktree_carrying_the_number`, `specflow_branch_matches_spec_cards_only`, `structured_fields_are_read_and_deduped`, `planned_wave_lane_adds_lane_chip`
- New symbols: `runway`, `wip`, `backlog`, `paused`, `state.prd`, `next_phase`, `pause_reason.detail`, `stall_reason.stalled`, `nextTask`, `specsDir`, `lanes`, `wave.lanes`, `prds`, `specflow`, `Spec`, `Idea`
- The second list holds names from autopilot's state and wave files and specflow's status JSON, plus labels. They are new to this repo and first written in `mods/runway/`.

### Module: runway reader
- **Location**: `mods/runway/read.js`
- **Maps to capability**: Repo reading
- **Responsibility**: Run git, the listing script and specflow; read state and item files; local or `on` a machine.
- **Exports**:
  - `snapshot(cwd, on)` - one repo's checkouts
  - `texts(items, on)` - file text of owned items
  - `repos()` - the gita repo list
  - `location(last)`, `panelShown(id)`, `places(on)`, `spaceAt(path, where, paths)` - copies of the ship-it helpers
- New symbols: `snapshot`, `texts`, `repos`, `mods/runway/read.js`

### Module: runway panel
- **Location**: `mods/runway/main.js`, `mods/runway/mod.json`, `mods/runway/runway.svg`
- **Maps to capability**: Panel
- **Responsibility**: Draw cards, refresh, handle clicks.
- **Exports**:
  - `default class Runway extends View`
- New symbols: `Runway`, `mods/runway/main.js`, `mods/runway/mod.json`, `mods/runway/runway.svg`

### Module: panel wiring
- **Location**: `layouts/buvis.json`, `mods/my-tabs/main.js`
- **Maps to capability**: Panel
- **Responsibility**: Place the block and its button.
- **Exports**: unchanged (`default class Tabs`)

## Dependency Graph

### Foundation Layer (Phase 0)
No dependencies - built first.

- **runway model**: parsing, ownership, cards, references, and their tests

### Core Layer (Phase 1)
- **runway reader**: Depends on [runway model]
- **runway panel**: Depends on [runway reader, runway model]

### Integration Layer (Phase 2)
- **panel wiring**: Depends on [runway panel]

## Implementation Phases

### Phase 0: Foundation
**Goal**: A tested model that reads the stage and never decides it.

**Tasks**:
- [ ] Write `mods/runway/model.js` parsing functions with tests in `mods/runway/test.mjs` (no deps) - Acceptance: `node --test --test-name-pattern "parses_|picks_newest" mods/runway/test.mjs` passes `parses_worktree_list_porcelain`, `parses_listing_script_output`, `picks_newest_specflow_version`
- [ ] Add `ownItems` and `toCard` with tests over in-memory checkout fixtures (depends on: parsing) - Acceptance: `node --test mods/runway/test.mjs` passes `backlog_prd_shows_backlog_and_next_build`, `wip_prd_in_build_shows_task_progress`, `wip_prd_in_review_shows_cycle_of_cap`, `wip_prd_without_matching_state_shows_no_state`, `drained_state_has_no_next`, `hold_prd_is_parked_with_detail_reason`, `worktree_with_matching_state_owns_the_prd`, `prd_done_in_main_is_dropped`, `prd_absent_from_main_is_owned_by_first_checkout`, `unfinished_spec_shows_phase_and_next_gate`, `complete_spec_is_dropped`, `held_spec_is_parked`, `spec_branch_checkout_owns_its_spec`
- [ ] Add `scanRefs` with tests (depends on: `toCard`) - Acceptance: `node --test mods/runway/test.mjs` passes `scan_finds_issue_pr_and_url_mentions`, `scan_drops_branch_git_does_not_have`, `scan_adds_branch_and_worktree_carrying_the_number`, `specflow_branch_matches_spec_cards_only`, `structured_fields_are_read_and_deduped`, `planned_wave_lane_adds_lane_chip`

**Exit Criteria**: The 22 named tests pass and `rg -c "from \"herdr\"|from \"gpui" mods/runway/model.js` finds nothing.

### Phase 1: Core
**Goal**: The panel renders real repos.

**Tasks**:
- [ ] Write `mods/runway/read.js` (depends on: Phase 0) - Acceptance: `rg -c "export (async )?function (snapshot|texts|repos)" mods/runway/read.js` prints 3
- [ ] Write `mods/runway/mod.json`, `mods/runway/runway.svg` (16 by 16 view box, `currentColor`, no other color) and `mods/runway/main.js` (depends on: `mods/runway/read.js`) - Acceptance: `herdr-app check mods/runway` exits 0; `rg -c "setTimeout|setInterval" mods/runway/main.js` finds nothing; `rg -c "spinner.svg" mods/runway/main.js` prints 1 or more

**Exit Criteria**: `herdr-app check mods/runway` exits 0.

### Phase 2: Integration
**Goal**: The panel opens from the tab bar.

**Tasks**:
- [ ] Edit `layouts/buvis.json`: add the `runway` block (depends on: Phase 1). Premise: `layouts/buvis.json` is the user's own layout and its `panel-body` stack still ends with the `projects` block; re-check at execution, and if it does not hold, skip and report, never force - Acceptance: the `jq -e` command in Success Metrics exits 0 and `test ! -e layouts/buvis.error`
- [ ] Edit `mods/my-tabs/main.js`: the `enabled` entry and the button (depends on: Phase 1). Premise: `mods/my-tabs/main.js` is the user's clone of the shipped `tabs` mod and still has the `enabled` array and a `panelButton("projects", ...)` call; re-check at execution, and if it does not hold, skip and report, never force - Acceptance: `rg -c "runway" mods/my-tabs/main.js` prints 2 or more and `herdr-app check mods/my-tabs` exits 0
- [ ] Show the panel in the live window and save a frame (depends on: both edits). Premise: Herdr runs (`herdr-app status` exits 0); if it does not, skip and report - Acceptance: after `herdr-app do layout.select --stack panel-body --child runway` and `herdr-app do layout.show --id panel`, `herdr-app shot docs/dev/tmp/runway.png` exits 0 and `herdr-app status` reports no mod error for `runway`

**Exit Criteria**: `node --test mods/runway/test.mjs`, `herdr-app check mods/runway` and `herdr-app check mods/my-tabs` all exit 0.

## Test Strategy

### Critical Scenarios
- **Happy path**: main checkout with one backlog PRD, one wip PRD whose state says `review`, cycle 2 of 2, `next_phase` `build` → Expected: two cards, stages `backlog` and `review`, detail `cycle 2 of 2`, next `build` for both.
- **Happy path**: specflow status with one `requirements` spec (design gate closed) and one `complete` spec → Expected: one card, next `design gate`.
- **Edge case**: the same PRD in `backlog` of main and `wip` of a worktree whose `state.prd` names it → Expected: one card, owned by the worktree.
- **Edge case**: a PRD in `done` of main and `backlog` or `wip` of a stale worktree with no state naming it → Expected: no card.
- **Edge case**: `00060-first.md` in a worktree, `00060-first-v2.md` on main, no state naming the old file → Expected: one card, the main file's.
- **Edge case**: text names `feature/gone` (not in git), `issue #12`, `PR #7`, `#33`, and a pull URL → Expected: no branch chip; `issue`, `pr`, `ref` and URL `pr` chips.
- **Edge case**: PRD `00009` and spec `00009` with branch `feature/specflow-00009` → Expected: the chip is on the spec card only.
- **Error case**: `state.json` missing or not JSON → Expected: wip card with detail `no state`; nothing throws.
- **Error case**: specflow config present, script absent → Expected: no spec cards and `specflow: "missing"`.

## Risks

- **A PRD finished on an unmerged branch shows as backlog**: the main checkout still holds it in `backlog/`. Mitigation: none here; the card names its checkout, and a matching `state.json` or `wip` copy wins over main.
- **The autopilot port changes state shape**: field names live in `toCard` only and the tests pin them. Revisit is intake item `docs/dev/project-management/intake/new/00003-revisit-prd-spec-panel-after-autopilot-port/idea.md`.
- **Specflow is unreleased and its cache path moves**: `newestVersion` picks the folder on every load; a miss shows `specflow not found`.
- **`#12` in prose may be no ticket**: `ref` chips resolve on click through `gh browse`, and a miss says so. `bin/ghx` on a Bitbucket repo may not answer `browse`; the same error toast covers it.
- **All-repos cost**: about 40 repos. Mitigation: six at a time, only while shown, every fourth tick, last cards kept.
- **`exec` rejects with an empty reason on a deleted checkout**: each checkout's read is caught on its own and error text has a fallback.
- **`herdr-app check` renders once**: layout collapse shows only live. Mitigation: the Phase 2 frame, and `.items_stretch()` on any `h_flex()` row that holds a `flex_1` child.
