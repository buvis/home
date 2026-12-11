# Backlog review - home/.config/herdr-app - 2026-12-10

Verdict: GO (0 Blocking open in `backlog/`, after the decision walk of 2026-12-10). 00008 is the only PRD in `backlog/`. 00009 to 00014 are on HOLD for attended builds, with 11 Blocking findings to fix before those builds (the HOLD closes the attended-phase finding).

Mode: report-only (steps 1-7). No PRD was edited. Reviewed tree: the clone at
`~/git/src/github.com/buvis/home/.config/herdr-app` (HEAD `cea82a4a`, clean).
The live home `~/.config/herdr-app` was read for context only.

## Map

| # | PRD | template | lines | subsystems | depends on | verdict |
|---|---|---|---|---|---|---|
| 00008 | docket-jira-queues-v1 | standard | 223 | new `mods/docket`, `my-tabs`, `prefix`, layout | none stated; inferred: 00009-00011 (lib, roster, kit) | READY (fixed 2026-12-10) |
| 00009 | shared-mod-lib-v1 (A) | standard | 291 | `lib/`, `bin/sync-lib`, `tests/harness`, runway, ship-it family, 3 own mods, 13 test loaders | 00007 (`eligibility`) | HOLD (attended), moved to `hold/`; split candidate |
| 00010 | roster-agent-popup-v1 (B) | standard | 226 | new `mods/roster`, lib, runway, issues, PRs | 00009 | HOLD (attended), moved to `hold/` |
| 00011 | mod-ui-kit-v1 (C1) | standard | 220 | lib kit, 5 panels, PRD 00008 text | 00010 | HOLD (attended), moved to `hold/` |
| 00012 | panel-status-signals-v1 (C2) | standard | 239 | lib status + `ListPanel`, PRs, issues | 00011 | HOLD (attended), moved to `hold/` |
| 00013 | clone-mods-shared-lib-v1 (D) | standard | 164 | `bin/local-edits.mjs`, 2 clones | 00012 | HOLD (attended), moved to `hold/` |
| 00014 | gallery-mods-shared-lib-v1 (E) | standard | 214 | 6 gallery/fork mods, `bin/hmod-merge.test.ts` | 00013 | HOLD (attended), moved to `hold/` |

All seven use the `standard.md` headings in order. Frontmatter keys are all recognized.
No stray file in `backlog/`. Numbers are unique across `prds/`, `intake/` and `discovery/`
(PRD 00009 keeps the number of its intake item; 00008 explains why it left 00004).

## Findings

### Blocking

- [00009-00014] B executability: each PRD ends with "Attended acceptance" (`Hand this click list to the user`, Success Metric "The user completes the click list"), needs `herdr-app shot` of the live window, and says "Build in an attended session". 00011 adds "Show it to the user before the click list" and "The Runway after screenshot matches the before screenshot". -> fails as: unattended hang. Fix: HOLD all six for attended builds, or move each attended phase to a hand-off report that the loop writes and the user runs later (the discovery must-have "the user completes a click list" stays, outside the loop). Needs the author.
- [00009] inventory/citation: line 10 cites `docs/dev/project-management/prds/backlog/00007-runway-lane-autopilot-scope-v1.md`; the file was deleted from git in `bd8e16a6`. `eligibility: ls docs/dev/project-management/prds/done/00007-*` cannot pass in the tracked tree: `prds/done/` is not in git (it exists only in the live home). -> fails as: stall (dangling citation; 00009 is never eligible, so 00010-00014 never are). Fix: cite `prds/done/00007-runway-lane-autopilot-scope-v1.md` and track `prds/done/` in `~/.buvis`.
- [00009] D grounding (ground_prd `missing` x9): the "From" table and Problem Statement cite stale lines. -> fails as: stall / wrong-TDD lock-in. Fix: `mods/ship-it/data.js`: `READ` :99, `tilde` :101, `location` :108, `Recent` :123, `shownTab`/`modShown`/`panelShown` :150-175, `ago` :295 (`backTo` :11 is right); `mods/runway/read.js`: `panelShown` :120, `places` :125, `installedAgents` :133, `spaceAt` :154; `mods/runway/main.js`: `ring` :18, `launch` :75; `mods/ship-it-prs/prs.js:58` -> `:57`.
- [00009] D grounding, Phase 1 task: "Move the 13 files that call `registerHooks`" but 15 files call it today (new: `tests/ship-it-pr-actions-local.test.mjs` 6 tests, `tests/ship-it-create-pr-local.test.mjs` 5 tests). The acceptance "`rg -l registerHooks mods tests` prints `tests/harness.mjs` only" cannot pass with the listed 13. -> fails as: rework thrash. Fix: add both files to the task, the tree and the count list; "13" -> "15" in Problem Statement and Feature text. Current counts also differ for `tests/mod-ports.test.mjs` (35), `mods/runway/ui.test.mjs` (24), `mods/my-worktree/remove.test.mjs` (7).
- [00009] D grounding, "Fix the two drift bugs": `addWorktree` changed in `7bf08820`. It now takes `expectedHead`, reads `worktrees.directory` only when `expectedHead` is set (`prs.js:56-57`), validates the path (`:58-65`) and builds `leaf` (`:66-68`). "Its `home` lookup (lines 56 and 57) goes" and the pinned path expression with `slug(branch)` no longer match; the expression drops the `leaf` rule. -> fails as: wrong-TDD lock-in. Fix: Outputs becomes "in `addWorktree`, lines 56-65 (settings read, validation, home lookup) are replaced by `const directory = await worktreeDirectory(on);`; the `folder`, `leaf` and `path` lines stay. The test calls `addWorktree` without `expectedHead`."
- [00010] D grounding (ground_prd): `mods/prefix/main.js:114` -> `:120` (`key_char`); `mods/prefix/main.js:100-102` -> `:106-108` (`focus_handle`); `tips` is unresolved. -> fails as: stall. Fix: correct both citations; settle `tips` with the next finding.
- [00010] C coherence, "Open helper" vs "Draw the choices": the PRD says the drawing is `renderPicker` moved and that `rosterHeight` is "the value of `pickerHeight` with the switch shown", but it defines `tips.length * 34` over distinct tips and a `tips` prop. Today `renderPicker` draws each tip under its own row and `pickerHeight` counts `choices.filter((c) => c.tip).length * 34` (`mods/runway/main.js:71-72`, `:386`). Two rows with one tip (`pickDriver`, `:870-873`) get a popup 34 px too short. -> fails as: wrong-TDD lock-in. Fix: drop `tips` from the props, from `openRoster` and from the drawing list; `rosterHeight(choices)` = `40 + Math.max(1, choices.length) * 31 + choices.filter((c) => c.tip).length * 34 + 38`.
- [00010, 00011] D grounding / H goal: the PRs panel gained fix actions after these PRDs were written (`FIX_ACTIONS`, `fixMode`, `startFix`, `mods/ship-it-prs/pr-actions.js`; `main.js:237-277`, `:338-348`). 00010 "one `Review` button in place of one button per agent" with acceptance "`rg -c \"Review with|No agent installed\"` finds nothing", and 00011 "One action row: `Review`, the worktree button, the forge button, `Copy`" with "`rg -c \"scopeButton\"` finds nothing", leave no way to start a fix and remove the `pr-action-*` selector. -> fails as: goal reversal (the build deletes a shipped feature) or wrong-TDD lock-in (the implementer invents the fix flow). Fix: the author states how a fix action starts through `roster` (for example the action selector stays as kit chips and `Review` becomes the chosen action's button) and adds a test. Needs the author.
- [00011] D grounding, kit table: every `mods/runway/main.js` line is stale and two sources moved. `tint` is no longer in `main.js` line 19: it is `mods/runway/help.js:6`, imported at `main.js:9`. The bars are `ringOf` in `help.js:12`. Root in `render` is :926 (not 728), header :927, `button` in `renderControls` :720, kind badge :668, `renderChip` :632, `renderCard` :647. The Phase 1 task "delete its `tint`" has no target in `main.js`, and `help.js` (the help dialog) is not in the PRD. -> fails as: wrong-TDD lock-in. Fix: update the table; add `mods/runway/help.js` to the tree and say whether `help.js` imports `tint` and the bars from the lib. Needs the author for `help.js`.
- [00012] D grounding (ground_prd): `SKIPPED` unresolved (line 54). -> fails as: stall. Fix: add `SKIPPED` to the `New symbols:` line of Module: Status.
- [00008] D grounding (ground_prd): `indeterminate` unresolved (line 79). -> fails as: stall. Fix: add `indeterminate` to the second `New symbols:` line of Module: docket jira.
- [00008] D grounding, Phase 2 wiring task premise: "`rg -c \"panelButton\\(\" mods/my-tabs/main.js` is 3" is 1 today (only the Projects button, `:159`; the definition `const panelButton = (` does not match), and "`rg -c '\"j\"' mods/prefix/main.js` finds no existing `j`" returns 1 (the Panes focus row `[\"h\", \"j\", \"k\", \"l\"]`, `:41`). Both premises fail, and the task says "if not, skip and report". -> fails as: stall (Docket ships with no button and no key). Fix: premise becomes "`rg -c 'panelButton\\(\"' mods/my-tabs/main.js` is 1 and `rg -c '\\[\\[\"j\"\\]' mods/prefix/main.js` finds nothing"; "beside Projects and Notes" -> "beside Projects".
- [00008] B contract, "Start an agent": Inputs say "an agent from `knownAgents()`" but no feature says how the person chooses it (popup, buttons per agent, default), and no named test covers the choice. -> fails as: wrong-TDD lock-in. Fix: name the control; after PRD 00010 the fit is `openRoster({ reply: "roster.pick.docket", ... })`. Needs the author.
- [00014] D grounding: `mods/worktreeinclude/` is not tracked (absent from this tree; present only in the live home). The PRD drops `file-picker` for the same reason ("the folder is not in dotfiles ... would not survive a reinstall") but keeps `worktreeinclude`, and adds the tracked `tests/worktreeinclude-local.test.mjs`, which sysup runs. -> fails as: stall (the task's file does not exist in the repo; the test fails on a machine without the folder). Fix: treat `worktreeinclude` as `file-picker` (out), or track the folder first. Needs the author.
- [00014] B executability, "Close on current upstream": `bin/hmod-merge status` fetches from GitHub, and a conflict needs a choice ("resolve it ... or keep the local version, and record the choice"). -> fails as: unattended hang. Fix: keep this feature in the attended hand-off with the click list.

### Non-blocking

- [00008] line 11 and [AGENTS.local.md] "`/run-autopilot` and `autoclaude` cannot run here": the live home holds `docs/dev/project-management/autopilot/` with autocodex metrics and reports for PRDs 00004 and 00005. The statement looks stale. See Questions.
- [00008] Exit Criteria: `rg -il "atlassian.net" ~/.config/herdr-app/mods/docket` uses an absolute live-home path and will match a test fixture that copies the PRD's own example `https://x.atlassian.net`. Fix: use `mods/docket` and say fixtures use `https://example.test`.
- [00008] Phase 1 task: "tests ... matching `queues_`" lists four `tab_*` tests that the pattern does not select. Fix: pattern `queues_|tab_`.
- [00008] features "Open and copy", the picker of "Per-space queue pick", and the new-tab poll and `notify` of "Start an agent" have no named test.
- [00008] A fit: 223 lines, `design: skip` with invented contracts and timing. Suggest removing `design: skip`.
- [00009] F sizing: 291 lines, 4 phases, about 45 files in 10 mods. Split candidate (see Reshapes).
- [00009] B: "the shim `bin/sync-lib` (mode 755)" needs `chmod`; pre-authorize it if the PRD ever runs unattended.
- [00009] "Known change: an agent started from the PRs panel now runs through `run-agent`": `startFix` already does (`main.js:242`); only the Review path (`:229`) does not. Lines "114 to 121" and "228 to 230" of `mods/ship-it-prs/main.js` are stale.
- [00009] Ledger task: `AGENTS.local.md` lines 147-148 ("`data.js` is copied byte for byte to ... `ship-it-issues`") is not named and becomes false.
- [00009] "Fix the two drift bugs", bug 2: Runway's `onTick` already checks `window()?.visible` (`main.js:238`), and `tests/window-hidden.test.mjs:127` covers the poll. The new test must call `refresh(cx)` directly to fail on the old code. Not verified that it does.
- [00010] "Runway opens roster" names `pickAgent` only. The second opener `pickDriver` (`mods/runway/main.js:867-879`, "Implement the backlog") also uses `props.picker` and must move too.
- [00010] C path rule: `tests/lib.test.mjs` (Phase 0 task) is not in the tree or a Module Location.
- [00012] F mixed concerns: status signals and the `ListPanel` refactor in one PRD (the discovery set this). Split only if the build stalls.
- [00013] Phase 1 ledger task: the new `my-worktree` row "Only local edit: the ring" contradicts the current row ("Ring spinner and load errors in notification history", `worktree` 0.1.20).
- [00013] the clone baseline `mods/<cloned_from.name>/` (shipped mods) is not tracked; it exists only in the live home. The tool exits 2 anywhere else.
- [00014] Phase 2 ledger acceptance "`rg -c \"obsidian\" GALLERY.md`" passes before the edit (vacuous).
- [00009-00012] B prose tax: all are over 200 lines; the re-synced copy lists (9 to 11 lines each) repeat in every PRD.

### Questions

- Is this backlog meant for Autopilot at all? Every PRD says "attended session", but the live home has autopilot state and Runway has an "Implement the backlog" button. The answer decides HOLD versus hand-off phases.
- [00008] The discovery must-have says "honor its retry delay". The PRD replaces it with a fixed 60-300 s schedule on "(guess: the engine's `fetch` hides `Retry-After`)". Was the guess checked in the live engine? No mod in the tree reads response headers.
- [00008] Should Docket wait for 00009-00011, so that it uses the lib, `roster` and the kit from the start?
- [00010, 00011] How do the PR fix actions start after the `Review` rework?

## Reshapes

- Renumber or gate 00008 after 00011 (add `eligibility: ls docs/dev/project-management/prds/done/00011-*`). Reason: built first, Docket copies `installedAgents`, the argv rule, the ring and its own frame and buttons ("copy the behavior, do not import across mods"), which is the duplication 00009-00011 remove; 00011 then only files an intake item for it.
- Split 00009: A1 = harness and loader migration (test-only); A2 = lib, sync tool, adoption, the two bug fixes. Reason: over 200 lines, 4 phases, two loosely coupled halves.
- HOLD 00009-00014 for attended builds, or cut each "Attended acceptance" phase into a hand-off report.

## Gaps

- `prds/done/` (00001-00007) is not tracked in git; every `eligibility:` line and two citations depend on it.
- Docket kit adoption has no PRD when 00008 runs first (only an intake item from 00011).
- `file-picker` keeps its own `backTo` copy; no PRD or intake item records it.
- `mods/runway/help.js` (`tint`, `ringOf`, help buttons) is outside every PRD, so Runway keeps a second look source after 00011.
- Intake `00003` and `00016` are pending and unrelated; no action here.
- Strategic: the single `lib/buvis-lib.js` gains helpers, the kit, status rules and `ListPanel`, and is copied to about 17 mods that mostly need `ring`. Consider `/assess-evolution` after 00012.

## End state after this batch

With all seven built, shared helpers, the agent popup, the panel look, the status rules and the list skeleton each have one source, kept in step by `bin/sync-lib` and a drift test, and the test loaders use one harness. Left half-done: Docket's adoption of the kit (if 00008 runs first), `help.js`, `file-picker`, the PR fix actions (unspecified), and `AGENTS.local.md` lines about `data.js` and Autopilot.

## Frontmatter tuning

| PRD | suggestion | why |
|---|---|---|
| 00008 | remove `design: skip`; add `eligibility:` on 00011 | invented contracts and timing; build on the lib |
| 00009 | `rework_cap: 3` if not split | size |
| 00009-00014 | none while held | attended |

## Checks run and skipped

- `check_links.py`: run. Backlog rows: 2 real (00009 line 4 and line 10, PRD 00007); the rest are forward references to `autopilot/reports/` outputs that each PRD creates, and `eligibility:` globs.
- `ground_prd.py`: run on `backlog/` only (`wip/` does not exist; the two-directory form exits 2). 9 `missing` (00009), 2 `missing` + 1 `unresolved` (00010), 1 `unresolved` each (00008, 00012), 0 `unverified`.
- Lens D ran inline (7 PRDs, below the subagent threshold).
- Not verified: which ring lines are local edits against upstream baselines (00013, 00014); that the live-home PRDs equal this tree; the Herdr `fetch` header behavior; `mods/bim-projects/test.mjs` exists; per-task token estimates against the 150K budget (plan-tasks rules read, no estimate computed).

## Decisions applied

Applied 2026-12-10 by a fix pass. Scope: Blocking findings that need no author decision, in PRDs that are not on HOLD.

- [00008] `indeterminate` unresolved: applied. Added to the second `New symbols:` line of Module: docket jira. `ground_prd.py` on 00008 now gives 0 `missing`, 0 `unresolved` (103 `declared-new`, 55 `ok`).
- [00008] Phase 2 wiring task premise: applied. Verified first: `rg -c 'panelButton\("' mods/my-tabs/main.js` is 1 (`:159`), `rg -c '\[\["j"\]' mods/prefix/main.js` finds nothing (control `\[\["o"\]` hits), and `my-tabs` has no Notes button. Premise replaced; "beside Projects and Notes" -> "beside Projects".
- [00009] stale lines in the "From" table and Problem Statement: deferred. The PRD is on HOLD.
- [00009] 13 -> 15 `registerHooks` files and test counts: deferred. The PRD is on HOLD.
- [00009] "Fix the two drift bugs" Outputs: deferred. The PRD is on HOLD.
- [00010] `mods/prefix/main.js` citations and `tips`: deferred. The PRD is on HOLD.
- [00010] `rosterHeight(choices)` and the `tips` prop: deferred. The PRD is on HOLD.
- [00012] `SKIPPED` unresolved: deferred. The PRD is on HOLD.
- The 7 other Blocking findings need the author and were not touched.

### Decision walk 2026-12-10

The user made these decisions. An apply pass made the edits. Checks after the edits: `ground_prd.py` on `backlog/` gives 0 `missing` and 0 `unresolved` (108 `declared-new`, 96 `ok`); `check_links.py` gives no row in 00008, and the rows of the held PRDs are the same as before, at their `hold/` paths.

- H1, HOLD for attended builds: applied. `git mv` moved 00009, 00010, 00011, 00012, 00013 and 00014 from `prds/backlog/` to `prds/hold/`; their text is unchanged. Reason: each PRD ends with an attended phase (a click list for the user, screenshots of the live window), which an unattended loop cannot run.
- H2, 00008 "Start an agent" uses the Issues pattern: applied. Each row gets one `Solve` button (id `ticket-send-to-agent-<key>`) that opens Runway's agent popup with the reply key `docket.pick`; `takePick` starts the picked agent on the row that asked. The rules are copied from `mods/ship-it-issues/main.js` and cited by line (:19, :27, :83-97, :103, :227, :237-253): an answer is used once, only while it is fresh (5 s) and only while its row is still listed; "No sandbox" maps to `run-agent --no-sandbox`. New panel test `panel_solve_opens_runway_agent_popup_and_starts_the_chosen_agent_once` is in the task Acceptance and the tree. It follows the Issues test at `mods/runway/ui.test.mjs:710` and keeps the PRD's `panel_` prefix, so the `panel_` filter selects it. A second `- New symbols:` line in Module: docket panel names `docket.pick` and the test. The PRD had no open question on the agent choice; this closes the Blocking finding "[00008] B contract".

To do before an attended build (findings not fixed):

- [00009] The citation of PRD 00007 on line 10 points at a file that git deleted. The `eligibility:` check reads `prds/done/`, which is not tracked in git.
- [00010, 00011] The text would remove the shipped PR fix actions (`FIX_ACTIONS`, `fixMode`, `startFix`). This is a goal reversal. Design how a fix action starts before the build.
- [00011] The Runway citations are stale. `mods/runway/help.js` holds `tint` and `ringOf`.
- [00014] `mods/worktreeinclude` is not tracked in git. Its merge task needs a person.
- The six items that the fix pass deferred above (00009: three, 00010: two, 00012: one) also stay open.

Note for a later build:

- Docket (00008) copies the Issues Solve popup. When 00011 is built, Docket must migrate to the kit. So 00008 does not wait for 00011, and the reshape "gate 00008 after 00011" is not applied.
