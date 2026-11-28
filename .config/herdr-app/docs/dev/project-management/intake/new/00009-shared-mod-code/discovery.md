# Discovery: shared behavior and components for the Herdr mods

## Classification
Depth: comprehensive | Date: 2026-11-29

Source: `idea.md` beside this file.

Clarity medium (what and why were stated, how was open), scope high (about 36 mods), codebase impact high, complexity medium.

## Problem

The mods in `~/.config/herdr-app/mods/` repeat the same behavior and the same UI pieces, and each copy is kept by hand. On 2026-11-28 one change to the agent picker had to be made in Runway and then again in the Issues panel, four times in one session. Copies drift: a scan found two bugs that exist only because one copy was changed and the other was not. Herdr does not let a mod import code from outside its own folder, so the usual fix (one module, many importers) is not available. Without a way to share, each new panel adds more copies, and each change to a shared behavior costs one edit per mod.

## Requirements

### Must have
- One source folder for shared code (`lib/`), with helpers and UI builders.
- A sync tool (`bin/sync-lib`) that copies the lib files a mod needs into that mod's folder.
- A drift test that fails when a copy in a mod differs from its lib source.
- A shared test harness: one stand-in loader for `herdr`, `gpui-kit` and `gpui-base`, and one fake element tree, in place of the 13 loaders and 5 trees of today.
- The two drift bugs are fixed: the PRs panel obeys `worktrees.directory`; Runway's `panelShown` has the hidden-window check.
- The agent popup is its own service mod named `roster`. Runway, Issues and PRs open it. It keeps the fresh agent list, the icons and the `No sandbox` switch.
- Keyboard in `roster`: digits 1 to 9 pick an agent, arrows move, Enter starts, one key flips the `No sandbox` switch.
- The PRs panel opens `roster` in place of its inline agent start, and its action buttons are one word.
- One UI kit in the lib: button, badge, chip, panel header, list row, status dot, progress bars. Runway's look of 2026-11-28 is the base.
- The side panels that are own or forked (Runway, Issues, PRs, Projects, Notes) use the kit.
- Status signals on PRs and Issues: a colored status dot per row, progress bars where a state has steps, a hold badge for blocked items.
- The PRs panel and the Issues panel stand on one list-panel skeleton (refresh, filters, load more, expand a row).
- In a mod that merges from upstream (`my-*` clones, gallery mods in the merge lane), lib code replaces only lines that are already a local edit.
- Each PRD is done only when: all node tests pass, the drift test passes, `herdr-app check` passes for every touched mod, a before and after screenshot of each touched panel is in the report, and the user completes a click list of 5 to 10 steps that the PRD writes.

### Nice to have
- Small features that the builder meets during the work. Each one is listed in its PRD first, and the user approves the list.
- Shared-state keys may be renamed where that makes the contract clearer (for example the picker's reply key `ship-it.pick`, when the popup moves to `roster`).

### Out of scope
- Mods that Herdr ships (replaced on each start) and gallery mods without local edits (replaced by `bin/hmod`).
- Restyling lines of an upstream-merged mod that still match upstream.
- A bundler or any build step between a saved file and the live window.
- A sandbox bypass for `autocodex` (decided 2026-11-28, recorded in `AGENTS.local.md`).

## Constraints
- A mod cannot import from outside its folder. Checked 2026-11-28: a relative import (`../x.js`) and a symlink into the folder both fail in `herdr-app check` with "resolves outside the application directory".
- A save reloads a mod at once. The sync tool must not leave a mod half written.
- Several agent sessions edit this folder at the same time. The tool and the PRDs must not revert a change they did not make.
- This folder is not a git repository. Commits go to `~/.buvis` through `~/bin/warrant`; `/run-autopilot` cannot run here, so each PRD is built in an attended session.
- Edited gallery mods are merged unattended by sysup (`bin/hmod-merge --auto`), which then runs `tests/*-local.test.mjs`. A failed merge fails the sysup step.
- The rule in `AGENTS.local.md` stays: keep edits to gallery mods small and away from lines that upstream changes.
- Standing rules of the person apply to the kit: one busy indicator (the shared ring), errors go to the log through `notify`, polls stop while the window is hidden, one-word action buttons.

## Codebase Context

Scanned 2026-11-28. Line numbers are from that day.

- **Relevant code**:
  - `mods/ship-it/data.js` (291 lines) is byte-identical in `ship-it`, `ship-it-prs`, `ship-it-review` and `ship-it-issues`. `tests/window-hidden.test.mjs:152` fails when they differ. Its header names `scripts/install.sh`, which does not exist here.
  - Exact copies outside `data.js`: `location`, `findNode`, `READ`, `GH` in `mods/runway/read.js`; `places` and `spaceAt` in `mods/runway/read.js`, `mods/ship-it-issues/issues.js` and `mods/ship-it-prs/prs.js`; `installedAgents` in `mods/runway/read.js` and `mods/ship-it-issues/issues.js`.
  - Near copies: the run-agent argv rules (`mods/runway/main.js` `argvFor`, `mods/ship-it-issues/issues.js` `openWorktree`, inline in `mods/ship-it-prs/main.js`); "select the space or make one, then `tab.new`" in 6 places; the `worktrees.directory` lookup in 4 places; 5 parsers of `git worktree list`; the error toast with the way back (`backTo` in `data.js`, 6 inline forms); the panel `button` and `icon` builders of `ship-it-prs` and `ship-it-issues`.
  - The busy ring `svg("mods/workspace-chrome/spinner.svg")...spin(900)`: 33 call sites in 25 files, in every ownership class.
  - Drift bugs, both confirmed by hand: `mods/ship-it-prs/prs.js:58` builds the worktree path from a fixed `~/.herdr/worktrees`; `mods/runway/read.js:119` `panelShown` lacks the `windowHidden()` check that `mods/ship-it/data.js:129` has.
  - Tests: 13 loaders with their own `registerHooks` resolve hook, 5 fake element trees. `mods/runway/ui.test.mjs` and `mods/runway/housekeeping-harness.mjs` are near-identical for 90 lines.
- **Ownership classes** (they decide the merge cost of each edit):
  - Shipped by Herdr, read-only: 21 mods.
  - `my-*` clones of shipped mods: 10 (`my-agents`, `my-menu`, `my-new-menu`, `my-pane`, `my-space-folders`, `my-spaces`, `my-status`, `my-tabs`, `my-toast`, `my-worktree`).
  - Gallery, unedited: 7.
  - Gallery, edited, merge lane: 7 (`revive`, `file-picker`, `filetree`, `file-icons`, `worktreeinclude`, `ciupaga`, `walkthrough`).
  - Forks in `forks.json`: 6 (`ship-it`, `ship-it-file`, `ship-it-prs`, `ship-it-review`, `reviewer`, `on-screen`).
  - Own: 13 (`runway`, `ship-it-issues`, `bim-projects`, `folio`, `tab-notes`, `sudoku`, `prefix`, `move-pane`, `pager`, `launcher`, `nav`, `reaper`, `beeline`).
- **Conventions**: tests run with `node --test` against stand-ins for the host modules; local-edit rules for a gallery mod go in `tests/<mod>-local.test.mjs`; errors use `notify({level: "error"})` with the way back; a new mod writes `mod.json` before `main.js`.
- **Integration points**: `bin/hmod-merge.ts` and `forks.json` (merge lanes); `tests/window-hidden.test.mjs` (today's drift test for `data.js`); `layouts/buvis.json` (the blocks that load each panel); `GALLERY.md` and `AGENTS.local.md` (the ledgers each change must update); `mods/prefix/main.js` and its `mod.json` palette (a new mod gets an entry there).
- **Similar implementations**:
  - Copy kept in step by a test: `data.js` in the ship-it family.
  - Service mod opened with props: `my-worktree`, `my-menu`, `my-new-menu`, `move-pane`, and Runway's picker mode (`props.picker`, reply key `ship-it.pick`, answer `{key, unbound, at}`).
  - Read-once shared request: `runway.show` and `ship-it.pick` (`at` compared with a stored "seen" value, valid for 5 seconds).

## Approach
- **Chosen**: copies plus service mods. Helpers and UI builders live in `lib/`; `bin/sync-lib` copies them into each mod; a test fails on drift. UI with its own surface (the agent popup) is a service mod that others open with props and that answers through shared state.
- **Why**: it is the only form that covers both kinds of sharing under Herdr's import rule. A copied file is a new file in the mod, so an upstream merge touches only the import lines and call sites. The two drift bugs were in helper code, which a service mod cannot hold.
- **Rejected alternatives**:
  - Copies only: UI that needs its own window cannot be a copied function, so Runway would keep serving other mods.
  - Service mods only: helpers such as `spaceAt`, the argv rules and the worktree parsers cannot be a service, so their copies and their drift would stay.
  - Bundle each mod from a `src/` tree: the files Herdr runs would be generated, the merge lanes would merge generated code, and a build step would sit between a save and the live window.

## Proposed sequence

Five PRDs, each builds on the one before. PRD A starts after PRD 00007 (`runway-lane-autopilot-scope`) is built, because both edit Runway.

| PRD | Content |
|---|---|
| A | `lib/`, `bin/sync-lib`, the drift test, the shared test harness. Own mods and the ship-it family use the lib helpers. The two drift bugs are fixed. |
| B | The `roster` mod with keyboard. Runway, Issues and PRs open it. Runway's picker mode is removed. |
| C | The UI kit. Runway, Issues, PRs, Projects and Notes use it. Status signals on PRs and Issues. PRs and Issues on one list-panel skeleton. |
| D | The `my-*` clones, only where they already differ from the shipped mod. |
| E | The gallery mods in the merge lane and the forks `reviewer` and `on-screen`, only where they already differ from upstream. |

## Success Criteria
- Each helper named under Codebase Context has one source in `lib/`, and the drift test covers every copy.
- `node --test` passes for `mods/*/` and `tests/`, with one harness in use.
- The PRs panel creates a worktree under the configured `worktrees.directory`; a test fails against the old code.
- Runway does not refresh while the window is hidden; a test fails against the old code.
- `roster` opens from Runway, Issues and PRs, works by keyboard alone, and starts the same commands as today's picker.
- The five side panels draw their buttons, badges, chips and headers through the kit.
- After PRD D and PRD E, `bin/hmod-merge status` shows no more differing lines against upstream than before, apart from import lines.
- The user completes the click list of each PRD.

## Risks
- **A copy is edited by mistake and lost at the next sync**: the sync tool refuses to overwrite a copy that differs from the last synced version, and each copied file starts with a line that names its source.
- **Hot reload sees a half-written mod during a sync**: the tool writes each file whole (temporary file, then rename) and syncs one mod at a time.
- **Another session edits a mod while a PRD refactors it**: each PRD reads a file again right before it edits, and commits per mod.
- **An unattended sysup merge fails after PRD E**: PRD E adds or extends `tests/<mod>-local.test.mjs` for each touched gallery mod, and runs `bin/hmod-merge` against the current upstream before it closes.
- **The kit freezes a look that the user then wants to change**: PRD C starts with Runway's look as the base and shows the before and after screenshots of all five panels before the click list.
- **PRD 00008 (`docket-jira-queues`) adds a new side panel in parallel**: it is built on today's structure or on the kit, depending on the order; see Open Questions.
- **The scan ages**: line numbers and counts are from 2026-11-28; each PRD repeats the part of the scan that it needs.

## Open Questions
- Which lib files exist, and which helper goes into which file? The Q3 preview showed `spaces.js`, `agents.js`, `ui.js`, `git.js` as an example only.
- Does `bin/sync-lib` copy a fixed list per mod (a manifest), or does it read each mod's imports?
- Is the `data.js` of the ship-it family split into lib files, or does it stay one file that the tool copies?
- Which key flips the `No sandbox` switch in `roster`?
- Which states of a PR and of an issue get progress bars, and what is "on hold" for each?
- Which shared-state keys are renamed, if any?
- Does PRD 00008 (`docket-jira-queues`) come before or after PRD C? It adds a side panel that should use the kit.
- `tab-notes` has no known upstream, and `obsidian`, `recall` and `markdown-panel` may hold local edits that hmod does not see. Which class are they in?

## Discovery Log

### Q1 (inferred, not asked): What triggers this need?
**Answer**: A pain point hit on 2026-11-28. The agent picker, the one-word labels, the fresh agent list and the `No sandbox` switch each had to be built or copied in two mods (Runway, Issues).

### Q2: Which mods should the refactoring cover?
Options: own mods + ship-it (recommended); also `my-*` clones; every edited mod; own mods only.
**Answer**: Every edited mod: the own mods, the ship-it family and the other forks, the `my-*` clones, and the gallery mods with local edits. Chosen over the recommendation, with the stated cost of more merge work on each Herdr and gallery release.

### Q3: How should shared code reach each mod?
Options: copies + service mods (recommended); copies only; service mods only; bundle each mod.
**Answer**: Copies + service mods. The chosen preview showed the agent popup as its own service mod.

### Q4 (inferred, not asked): Does the agent popup stay in Runway or move to its own mod?
**Answer**: Its own mod, from the preview chosen in Q3.

### Q5: One PRD or several?
Options: sequenced PRDs (recommended); two PRDs; one PRD.
**Answer**: Sequenced PRDs. The preview had four; Q8 and Q11 added work, so the sequence above has five. The user saw the five in Q13.

### Q6 (contradiction check): How deep in mods that merge from upstream?
The answer to Q2 pulled against the rule in `AGENTS.local.md` on small gallery edits.
Options: only where they already differ (recommended); every duplicated helper; look and feel only.
**Answer**: Only where they already differ. The rule stays.

### Q7 (inferred, then overruled by Q8): Must behavior stay the same?
**Answer**: I inferred yes. Q8 overruled it: visible changes are in scope.

### Q8: Which of these stay out of scope?
Offered: merging the PRs and Issues panels; any visual redesign; changing shared-state keys; new features. I proposed all four as out of scope.
**Answer**: "all 4 are in scope".

### Q9: Name of the agent popup mod?
Options: roster (recommended); dispatch; muster; crew.
**Answer**: `roster`.

### Q10: What should the visual redesign reach?
Options: one kit, side panels first (recommended); one kit, every in-scope mod; design first, then decide.
**Answer**: One kit, side panels first (Runway, Issues, PRs, Projects, Notes). This agrees with Q6.

### Q11: Which new features belong to this work?
Offered (multi-select): keyboard in the roster popup; PRs panel uses the roster; status signals on PRs and Issues; small ones found on the way.
**Answer**: All four.

### Q12: How should each PRD prove that it works?
Options: tests + check + your click list (recommended); tests + check + screenshots only; add a measured target.
**Answer**: Tests + check + the user's click list.

### Q13: When should PRD A land?
Options: after PRD 00007 (recommended); before PRD 00007; no rush.
**Answer**: After PRD 00007.

### Contradiction review
- Q2 (every edited mod) against the gallery rule: resolved by Q6.
- Q7 (behavior stays) against Q8 (redesign and features in scope): Q8 wins.
- Q10 (side panels first) against Q2 (every edited mod): no conflict. Q2 sets which mods share code; Q10 sets which mods change their look.
