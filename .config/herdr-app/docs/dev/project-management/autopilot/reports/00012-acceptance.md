# PRD 00012 panel-status-signals: acceptance (2026-12-29)

## Pictures

| View | Before | After |
|---|---|---|
| Pull requests, This space | `00011/prs-after.png` (same code state) | `00012/prs-after.png` |
| Pull requests, All spaces | `docs/dev/tmp/00012/queue-before.png` | `docs/dev/tmp/00012/queue-after.png` |
| Issues | `00011/issues-after.png` (same code state) | `00012/issues-after.png` |

The All spaces pictures name private repositories. This repository is public, so they stay
uncommitted.

The "after" pictures of This space and Issues show the gems space. They were taken while the
user was away.

## Click list

"Test" is a test in `tests/`. "Picture" is an "after" picture.

| Step | Result | Evidence |
|---|---|---|
| 1. Each PR row has a dot with a text | ok | Pictures, This space and All spaces |
| 2. Running checks: `Checks running` and a bar | ok | Picture: #385, `35 / 37 checks`. The end of the bar: tests `progress_*` |
| 3. Failed check: `Checks failing` in red | ok | Picture |
| 4. Label `on hold`: badge and text | not available | No label added to a real PR. Tests `hold_label_matches_whole_name_ignoring_case_and_spaces`, `pr_row_shows_dot_badge_and_bar` |
| 5. Same status in both views | ok | Pictures: #367, #346 and #384 are `Checks failing` in both. Test `status_pr_same_facts_same_status_in_both_views` |
| 6. Bitbucket, `Failing checks`: no bar | not available | Test `queue_row_carries_the_bitbucket_failure_flag` |
| 7. Issues: `Assigned` or `Open`, no bar | ok | Picture: three `Open` rows, no bar. `Assigned`: tests `status_issue_*` |
| 8. Refresh, filters, Load more, rows | ok by test, not tried live | `tests/list-panel.test.mjs`, the same tests on the old and the new code |
| 9. Runway chips open the row | ok by test, not tried live | Tests in `mods/runway/ui.test.mjs` |

## Checks

- Full suite: 1341 tests, 1341 pass, 0 skipped.
- `herdr-app check`: passes for all 11 mods that carry the library copy.
- `bin/sync-lib status`: exit 0.

## Review

`reviews/00012-panel-status-signals-v1-review-01.md`: Alice, Blake, Bob. Gemini was not available.

- Fixed after the review, each with a test: R2, R3, R4, R6. Cleaned: R11, R12.
- R3 and R4 tests failed on the old code first.
- R9 is wrong (the labels are always a list). The other findings have no real harm now.
- The fixes had no second review.
