---
prd: docs/dev/project-management/prds/hold/00011-mod-ui-kit-v1.md
review: 1
date: 2026-12-28
head_sha: 4f3edad702f07bf4c4d50c45873d8393a95a11e4
codex_thread_id: 01a2b9bd-1717-7a52-8463-ba90193509d3
reviewers: alice,blake,bob
agents:
  alice: available
  blake: available
  bob: available
  carl: unavailable
---

# Review: 00011-mod-ui-kit-v1

Diff range: `4f3edad702f07bf4c4d50c45873d8393a95a11e4` plus the uncommitted patch `docs/dev/tmp/prd-00011/prd-00011.patch` (31 files, buvis bare repo)

codex_rung_guard: not fired

## Review Summary

The kit does what the PRD asks, and the five panels use it. No finding is critical or high. Four findings stay after the check against the code: two medium, two low.

Mode: standalone, attended. Nothing was fixed, committed or moved, and no task was created. The findings are reported here only.

`autopilot verify` cannot certify this home (no repository, `$HOME` is never clean). The checks below were run by hand.

| Check | Result |
|---|---|
| Full suite, live tree, run again right before this file was written | 1122 tests, 1122 pass, 0 fail, 0 skipped. The live tree also holds work of other sessions. |
| Full suite, clean HEAD plus the patch | 1063 tests, 1045 pass, 18 fail |
| Full suite, clean HEAD | 1046 tests, 1028 pass, the same 18 fail. The patch adds 17 tests and breaks none. |
| New and rewritten tests against the old code | 15 of 18 fail, as they should. 3 pass: two guard behavior that must not change, one tests the harness itself. |
| `herdr-app check` for the five panels | 5 of 5 pass |
| `bin/sync-lib status` | 13 copies, all current |
| Live files against the reviewed copy | The five `main.js`, `lib/buvis-lib.js` and the tests of the patch are the same |
| Before and after pictures | Match the acceptance report. No visible defect. |
| Mutation of the new behavior | See F2 and F4 for the mutants that no test caught |

HEAD moved during the review, to `baf41879`. Three new commits change `AGENTS.local.md`, `GALLERY.md` and `docs/ui-design.md`, which the patch changes too. `git apply --check` passes on the new HEAD (three hunks of `AGENTS.local.md` shift by 6 lines).

### Staging notes

- Bare-repo fallback path: no `review-stage`, prompts rendered by hand.
- pack: skipped (no git worktree)
- Mechanical facts and tautological-test check: the changed code is JavaScript, so both scripts skip it. The replay of the new tests against the old code was done by hand.
- Consolidation: `consolidate_findings.py`, no ledger (cycle 1). It joined two pairs of different findings only because their lines are close (the fix chips with the three rings, `stepRing` with the icon size). They are separate below.

## Consolidated Findings

| Ref | Consensus | Severity | Issue | File | Found By |
|-----|-----------|----------|-------|------|----------|
| F1 | [3/3] | 🟡 Medium | The `Solve` button of an open issue changes its label to a busy word | mods/ship-it-issues/main.js:196 | Alice, Blake, Bob |
| F2 | [1/3] | 🟡 Medium | No test can fail when the new "Load more" behavior of Issues breaks | tests/ship-it-issues-local.test.mjs:82 | Bob |
| F3 | [2/3] | ⚪ Low | The sample buttons in the Runway help look clickable and do nothing | mods/runway/help.js:32 | Alice, Bob |
| F4 | [1/3] | ⚪ Low | No test holds the `selected`, `open` and `dim` looks of `listRow` | lib/buvis-lib.js:240 | Alice |

### F1. Medium: the `Solve` button changes its label to a busy word

- **Where:** `mods/ship-it-issues/main.js:196`; the words are set at lines 88 and 135.
- **Failure:** A click on `Solve` turns the button into "Listing agents…". A click on `Worktree` turns `Solve`, not the clicked button, into "Checking worktree…" with the ring.
- **Evidence:** The PRD says of the kit button: "`busy` draws `ring(t)` beside the label. The label does not change to a busy word." Line 196 passes `busy ? this.busy.step : "Solve"` as the label. A render after a click on `Worktree` shows `Checking worktree…` with the ring on `issue-send-to-agent`, and `Worktree` without a ring. The label swap is older than the patch (the same expression is at HEAD), but the PRD makes the rule and this line was rewritten for the kit.

### F2. Medium: the new "Load more" behavior of Issues has no test that can fail

- **Where:** `tests/ship-it-issues-local.test.mjs:82`; the code is `mods/ship-it-issues/main.js:70` and `:244`.
- **Failure:** The patch adds two things to Issues: the ring on "Load more", and a guard that drops the late answer of an older refresh. Either can be removed and every test stays green. Without the guard, a late refresh puts the short list back after the next page loaded.
- **Evidence:** Two mutants survive the full suite: the guard at line 70 without `this.limit !== limit`, and the button at line 244 without `busy`. The test replaces `panel.refresh` with a counter and never renders the button. The same two mutants in the PRs panel are caught by `pr_load_more_shows_the_ring_for_its_own_load_only_and_works_during_a_refresh`.

### F3. Low: the sample buttons in the Runway help look clickable

- **Where:** `mods/runway/help.js:32`, through `lib/buvis-lib.js:204`.
- **Failure:** The six sample buttons in the `?` dialog show the pointer and the hover color, and a click does nothing.
- **Evidence:** The samples call `kit.button` without `onClick`. The kit adds the pointer and the hover to each button that is not `disabled`, with or without an action. A render shows both on all six, and a click only stops the event. The old samples had no pointer and no hover. The kit `chip` already does this right: it adds both only with an `onClick`.

### F4. Low: no test holds the `selected`, `open` and `dim` looks of `listRow`

- **Where:** `lib/buvis-lib.js:240` and `:241`.
- **Failure:** A change in the kit can drop the mark of the selected project, the ground of an open row or the dimming of a parked Runway card, and no test reports it.
- **Evidence:** The only direct test of `listRow` checks its click (`tests/lib.test.mjs:144`). Mutants that drop each of the three looks fail only `every_managed_copy_matches_its_source`, which compares the copies and passes again after `bin/sync-lib`. Three more mutants survive the tests of their panels: `selected` in Projects, `selected` for the PR of this branch, and `dim` in Runway.

## Rejected findings

Known or decided (review task, acceptance report):

- `bars` is `stepRing` (Blake): Runway had the ring before this PRD, and a test forbids the bars.
- `statusDot` has no user yet (Blake): exported and tested for PRD 00012.
- Notes keeps its own `chip` and `button` (Blake): Notes takes only the frame, the header and the agent start.
- The kit has options that the PRD table does not list (Blake): `color`, `middle` and `right` are decided; `icon` and `tip` of `chip` carry what the Runway chip already showed.
- Icons are 11 px, not 12 (Blake, Bob): decided, the size that Runway had.
- `Implement` is a little lighter and the "on hold" badge is 1 px wider at each side (Bob): true, and the acceptance report says so.
- The fix chips make a fourth group in an open PR row (Blake): true, but older than the patch and kept on purpose. The decision is in the acceptance report of PRD 00010, not in PRD 00010 as this acceptance report says. Step 4 of the click list does not name the chips.
- The user's click list is not done (Blake): open on purpose. The acceptance report exists, and Blake could not read it.

Older than the patch, and not made worse by it:

- The Projects search field gets only half of the free header room (Blake): the old header had the same spacer and the same field.
- Two rings while the next page loads (Bob): the header and the button both showed the load before.
- Three rings while a PR worktree opens (Bob): the old row had the same three.
- `openObsidian` drops launch errors (Bob): not part of this PRD.
- Runway is over the size limits (Alice, Bob): 837 lines now, 866 before; `renderCard` and `renderControls` are shorter too.

Not shown, or no defect:

- A late Issues refresh with no forge clears the list (Bob): that branch needs a repository without an `origin` remote, which has no "Load more" button. The branch is older than the patch.
- The PR button test picks ids with a pattern and can miss an extra button (Bob): `pr_details_keep_worktree_forge_and_copy_actions` reads the row itself and expects exactly the four ids.
- Two preservation tests pass on the old code (Bob): the PRD asks for them, and that is their purpose.
- The Runway pictures need a comparison (Bob): done in this review. They look the same.

## Lenses

| Lens | Backend | Model | Result |
|---|---|---|---|
| Consensus (Alice) | Claude subagent `autopilot:alice` | `claude-sonnet-5-6`, effort high | ran |
| Blind, PRD only (Blake) | Claude subagent `autopilot:blake` | `claude-sonnet-5-6`, effort high | ran |
| Doubt and de-slop (Bob) | Native Codex CLI 0.179.0, read-only sandbox | `gpt-6.3-astra`, effort high | ran. The first try through Copilot (`gpt-6.1-sol`) failed: monthly quota used up. |
| Design (Carl, optional) | Copilot | `gemini-3.8-flash` | did not run: Copilot answers that the model is not available, and there is no native `gemini` CLI |
| Second doubt voice (Eve, optional) | none | none | not active: the doubt reviewer is `codex`, and the guard did not fire |

## Alice

4 findings: F1, F3 and F4 are confirmed. The size limits are rejected.

R1: fail, R2: pass, R3: pass, R4: pass, R6: pass, R7: pass, R8: pass, R9: fail, R10: pass, R11: pass, R12: fail, R13: fail

## Blake

9 findings: F1 is confirmed. The other eight are rejected: six are known or decided differences from the PRD, one is older than the patch, and one is the open click list.

B1: fail, B3: fail, B7: fail, B17: fail. The other 15 rules (B2 to B19) pass.

## Bob

13 findings: F1, F2 and F3 are confirmed. The other ten are rejected.

R1: fail, R2: fail, R3: pass, R4: fail, R6: pass, R7: pass, R8: pass, R9: fail, R10: fail, R11: pass, R12: fail, R13: fail

D1: pass
D2: pass
D3: pass
D4: pass
D5: pass

## Carl

Carl: permanently unavailable (backend Copilot, `Model "gemini-3.8-flash" is not available`). No design lens ran. The pictures were compared by the review session.

Verdict: 4 findings
Tests: 1122 passed, 0 failed, 0 skipped (live tree, suite run this cycle)

REVIEW 00011: 0 critical, 0 high, 2 medium, 2 low
