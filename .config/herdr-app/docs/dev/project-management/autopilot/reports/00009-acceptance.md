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
| 1. Open the Runway panel. The cards of this repository show. | not run |
| 2. Click a card's step button (for example `Build`). The agent popup lists the installed agents. Press Escape. | not run |
| 3. Open Issues, open one issue, click `Solve`. The same popup shows. Press Escape. | not run |
| 4. Open PRs, open a PR with no worktree, click `Create worktree`. A space opens under `~/git/src/worktrees`. | not run |
| 5. Hide the Herdr window for one minute, then show it. Runway refreshes to the current cards. | not run |
| 6. Open Projects. The ring shows while it reads the notes. | not run |
| 7. Add a comment line to `lib/buvis-lib.js`, run `bin/sync-lib`, then `herdr-app status`. No mod error. | not run |
| 8. Remove the comment line, run `bin/sync-lib`. `bin/sync-lib status` exits 0. | not run |

## Follow-ups (not done here)

- `mods/ship-it-issues/main.js` `takePick` and `mods/runway/main.js` line ~379 still build the unbound argv inline; `agentArgv(..., {unbound:true})` has no caller yet. Fold in with PRD 00010 (tab-notes is a fourth caller).
- Harness: no raw-kids option or style accessor (`mod-ports` keeps local `plain()`/`style()`).
- `agentArgv` puts `run-agent` first on remote machines in the PRs panel. Whether remote machines have `run-agent` is unverified.
- `lib-local` import-rule regex misses dynamic and single-quoted imports.
- `sync-lib` has no lock and no rollback after a partial rename.
