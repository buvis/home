---
prd: docs/dev/project-management/prds/wip/00012-panel-status-signals-v1.md
review: 1
date: 2026-12-29
head_sha: faca6fa439a642b281342ad47c56c3d0966ef168
codex_thread_id: 01a2c170-7728-71d0-b207-1d071c937c72
reviewers: alice,blake,bob
agents:
  alice: available
  blake: available
  bob: available
  carl: unavailable
---

# Review: 00012-panel-status-signals-v1

Standalone review. The change is not committed. It was reviewed as `docs/dev/tmp/prd-00012/prd-00012.patch` on the live files.

Diff range: `faca6fa439a642b281342ad47c56c3d0966ef168..worktree`

codex_rung_guard: not fired

## Run notes

- Bob: codex backend, configured model `gpt-6.3-astra`, effort high, inlined prompt.
- Carl: unavailable (one-off exit 1, retried once). `copilot` answered `Model "gemini-3.8-flash" is not available`. No frontend specialist reviewed this change. The pin in `use-gemini/scripts/gemini-run.sh` looks retired.
- pack: skipped (no git worktree).
- Fail-first replay: skipped (no git worktree). Alice ran `tests/list-panel.test.mjs` on the base panels: 12/12 pass.
- `autopilot verify` cannot run here, so `last-verification.json` is missing.
- Diff given to reviewers left out the 11 generated `mods/*/buvis-lib.js` hunks (identical by hash, `bin/sync-lib status` exit 0).
- `herdr-app check` passed for `mods/ship-it-prs` and `mods/ship-it-issues` (in-process fallback, launchd submission failed).
- The PRD's suite command gives 1126/1126. It skips `bin/` and `lib/` tests. The wider set gives 1363/1363, 0 skipped. The acceptance report says 1335; a bare `node --test` here also counts 1335 but includes a failing `bin/hmod-merge.test.ts` (`bun:` import, not part of this change).
- Consolidation by script. Two duplicate pairs were then merged by hand (two-view test; acceptance).

## Consolidated Findings

| Ref | Consensus | Severity | Issue | File | Found By |
|-----|-----------|----------|-------|------|----------|
| R1 | [3/3] | 🟡 Medium | `status_issue_assigned_has_no_progress_bar` checks only the key names of `issueStatus`, not that the row holds no meter (the row test does cover it) | tests/lib.test.mjs:296 | Alice, Blake, Bob |
| R2 | [3/3] | 🟡 Medium | `status_pr_same_facts_same_status_in_both_views` passes with `labels` or `isDraft` removed from `QUEUE_FIELDS` | tests/ship-it-prs-local.test.mjs:434 | Alice, Blake, Bob |
| R3 | [2/3] | 🟠 High | A load that throws after a filter change is not dropped: the old filter's error lands on the new one (same as the base code) | lib/buvis-lib.js:367 | Blake, Bob |
| R4 | [2/3] | 🟡 Medium | `PullRequests.pick` restores the old `total` after `refresh` ran, so another repository can keep the old count and publish it (new in this change, reproduced) | mods/ship-it-prs/main.js:107 | Alice, Bob |
| R5 | [2/3] | 🟠 High | Phase 3 is not complete: the This space and Issues "after" pictures are missing, and steps that could be run are recorded as "not available" | docs/dev/project-management/autopilot/reports/00012-acceptance.md:26 | Alice, Bob |
| R6 | [1/3] | 🟡 Medium | No test covers the hold badge or progress bar of an All spaces queue row (removing both keeps the tests green) | mods/ship-it-prs/main.js:189 | Alice |
| R7 | [1/3] | 🟡 Medium | `FAILED` in the lib repeats the conclusion list in `checkState` | mods/ship-it-prs/prs.js:17 | Alice |
| R8 | [1/3] | 🟡 Medium | `ListPanel` has no defaults for `clear`, `publish`, `away`, `takePick`, and `load` takes an extra `current` | lib/buvis-lib.js:427 | Blake |
| R9 | [1/3] | 🟡 Medium | Missing issue labels would throw at `issue.labels.length` | mods/ship-it-issues/main.js:118 | Bob |
| R10 | [1/3] | 🟡 Medium | `refresh_loads_rows_and_ends_loading` starts two loads and answers only the second | tests/list-panel.test.mjs:55 | Bob |
| R11 | [1/3] | 🟡 Medium | The queue test helper fills `asked` and never reads it | tests/ship-it-prs-local.test.mjs:412 | Bob |
| R12 | [1/3] | 🟡 Medium | `bars(...).filter(Boolean)` is empty with or without a meter, so the assertion cannot fail | tests/ship-it-prs-local.test.mjs:400 | Bob |
| R13 | [1/3] | ⚪ Low | Two loads with the same folder, filter and limit are not ordered (the PRD asks for no guard) | lib/buvis-lib.js:358 | Blake |
| R14 | [1/3] | ⚪ Low | The GALLERY note points to `prds/done/`, and the PRD is still in `wip/` | GALLERY.md:151 | Blake |
| R15 | [1/3] | ⚪ Low | Bitbucket rows in This space would show `+undefined` and `−undefined` (older than this change) | mods/ship-it-prs/main.js:325 | Blake |
| R16 | [1/3] | ⚪ Low | Blind lens could not evaluate screenshots or click results | N/A | Blake |

## Dispositions (orchestrator, nothing was changed)

Worth fixing:

- R4: real and new. Fix: `const { total, context } = this; super.pick(filter, cx); if (this.context === context) this.total ??= total;` plus a test.
- R2 with R6: one queue row test with a hold label, a draft and a running check closes both.
- R3: real by reading. The PRD says an old filter's answer is dropped. Fix: check `filter` and `limit` in the `catch` too. It predates this change.
- R5: open attended work, not a code defect. Bob's "report is absent" is wrong: the report exists and was outside the diff. 4 of 6 pictures exist (two "before" reused from 00011). Steps 5, 7, 8 and 9 read "not available" but were not run. The All spaces pictures are under `docs/dev/tmp/`, which gets purged; the PRD asks for `autopilot/reports/`.
- R12, R11: small test cleanups.

Rejected:

- R9: `issues.js:44` and `issues.js:60` always give an array.

Dropped (no real harm now): R1, R7, R8, R10, R13, R16. R14 resolves when the PRD moves to `done/`. R15 is older than this PRD (`bin/ghx` `pr_list` builds rows with `full=False`).

## Alice

Findings: R1, R2, R4, R5, R6, R7.

R1: fail
R2: fail
R3: pass
R4: pass
R6: pass
R7: pass
R8: pass
R9: fail
R10: pass
R11: pass
R12: pass
R13: pass

## Blake

Findings: R1, R2, R3, R8, R13, R14, R15, R16. No Critical or High in his own lines. B15 and B17 are "fail" only because he may not read the reports.

B1: fail
B2: pass
B3: fail
B4: pass
B5: fail
B6: pass
B7: fail
B8: pass
B9: pass
B10: pass
B11: pass
B12: pass
B13: pass
B14: pass
B15: fail
B16: pass
B17: fail
B18: pass
B19: pass

## Bob

Findings: R1, R2, R3, R4, R5, R9, R10, R11, R12.

R1: fail
R2: fail
R3: pass
R4: fail
R6: pass
R7: pass
R8: pass
R9: fail
R10: fail
R11: pass
R12: pass
R13: pass
D1: pass
D2: pass
D3: pass
D4: pass
D5: pass

Verdict: 16 findings
Tests: 1363 passed, 0 failed (suite run this cycle)
