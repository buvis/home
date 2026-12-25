# PRD 00009 shared-mod-lib: acceptance

Built attended, 2026-12-24 (no autopilot loop in this home). Reviews: Alice, Blake, Bob, all lenses ran.

## Result of the build

- Full suite: 672 pass, 0 fail. `bin/sync-lib status` exits 0 (11 copies, all current). `rg -l registerHooks mods tests` prints `tests/harness.mjs` only.
- `herdr-app check` passes for runway, ship-it, ship-it-file, ship-it-prs, ship-it-review, ship-it-issues, bim-projects, folio, sudoku.

## Premise drift (scan of 2026-11-29 was stale)

- 27 test files had their own `registerHooks`, not 13. All migrated.
- Test counts differ (mod-ports 96 `test(` sites, runway ui 25, others see the files). Other sessions added tests.
- `worktreeDirectory` was no longer in `issues.js`. The Issues panel opens the `my-worktree` dialog, so Issues uses `agentArgv(agent, {prompt:true})` and no `openIn`. The "machine: ''" change does not apply to Issues.
- **Bug 1 was already fixed before this PRD.** `prs.js` already read `worktrees.directory`. `pr_worktree_uses_configured_directory` passes on the old code, so it cannot fail first. The lookup moved into `worktreeDirectory`; a second test covers the fallback and `~` expansion.
- Bug 2 (Runway refresh while hidden) test failed on the old code and passes now.
- `tests/toast-timeouts.test.mjs`: one list entry removed (`ship-it-issues/data.js` was deleted). One test fewer.
- A body equal to the source with an old header hash is `stale`, not `current` (the next sync repairs the header).

## Review fixes

Header `scripts/install.sh` comments corrected. `sync-lib`: `add` refuses a source or a copy as its source; a damaged header counts as `edited`; a header path outside the home is `orphan`; the run guard works through a symlink. Three tests added. `openIn` omits an empty tab name.

## Screenshots

| Panel | Before | After |
|---|---|---|
| Runway | `00009/runway-before.png` | `00009/runway-after.png` |
| Issues | `00009/issues-before.png` | `00009/issues-after.png` |
| PRs | `00009/prs-before.png` | `00009/prs-after.png` |
| Projects | `00009/projects-before.png` | `00009/projects-after.png` |

All four panels draw after the change. I cannot click in the window.

## Click list (the person runs it)

| Step | Result |
|---|---|
| 1. Open the Runway panel. The cards of this repository show. | ok (Claude, 2026-12-25, screenshot) |
| 2. Click a card's step button (for example `Build`). The agent popup lists the installed agents. Press Escape. | ok (person, 2026-12-25) |
| 3. Open Issues, open one issue, click `Solve`. The same popup shows. Press Escape. | ok (person, 2026-12-25). Build adds a column for `autopilot` or `direct`; PRD 00010 moves both into one popup |
| 4. Open PRs, open a PR with no worktree, click `Create worktree`. A space opens under `~/git/src/worktrees`. | ok (person, 2026-12-25), and `Remove worktree` worked |
| 5. Hide the Herdr window for one minute, then show it. Runway refreshes to the current cards. | ok (person, 2026-12-25) |
| 6. Open Projects. The ring shows while it reads the notes. | defect fixed, repeat (see Click list defects). Repeated 2026-12-25 about 01:15: the notes load with no error; the ring was not seen. ok (person, 2026-12-25) |
| 7. Add a comment line to `lib/buvis-lib.js`, run `bin/sync-lib`, then `herdr-app status`. No mod error. | ok (Claude, 2026-12-25) |
| 8. Remove the comment line, run `bin/sync-lib`. `bin/sync-lib status` exits 0. | ok (Claude, 2026-12-25) |

## Click list defects

- Row 6, seen by another session 2026-12-25 about 00:40, just after two `bin/sync-lib` runs: the Projects panel showed "exceeded the per-runtime outstanding host task limit of 1024". `bim-projects/main.js` started one read per note (991 notes). The likely trigger is a reload that overlapped a load (not reproduced in the window). Fixed: it reads in batches of 100. Test: `tests/bim-projects-local.test.mjs` (failed with 1100 reads outstanding before the fix, passes now). Committed in `0f5817a9`. The line is older than PRD 00009.
- Seen by the person 2026-12-25, fixed in `f058bd27`. PRs showed "0 open" until a later visit: a load that landed after a space switch was dropped and not asked again (Issues had the same lines). Switching spaces closed the PRs, Issues or Review panel: `my-tabs` did not restore them. Test: `tests/panel-switch-local.test.mjs`.
- Asked by the person 2026-12-25, done in `fdb065b1`: the worktree create, remove and open dialogs and harpoon have buttons in place of key hints. Test: `tests/dialog-buttons-local.test.mjs`.

## Follow-ups (not done here)

- `mods/ship-it-issues/main.js` `takePick` and `mods/runway/main.js` line ~379 still build the unbound argv inline; `agentArgv(..., {unbound:true})` has no caller yet. Fold in with PRD 00010 (tab-notes is a fourth caller).
- Harness: no raw-kids option or style accessor (`mod-ports` keeps local `plain()`/`style()`).
- `agentArgv` puts `run-agent` first on remote machines in the PRs panel. Whether remote machines have `run-agent` is unverified.
- `lib-local` import-rule regex misses dynamic and single-quoted imports.
- `sync-lib` has no lock and no rollback after a partial rename.
