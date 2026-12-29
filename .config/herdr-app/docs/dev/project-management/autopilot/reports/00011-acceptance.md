# PRD 00011 mod-ui-kit: acceptance

Built attended, 2026-12-27 and 2026-12-28 (no autopilot loop in this home). The agent settled the rows that need no click in the window. The person ran the other rows and accepted the look.

## Result of the build

- Full suite on the live tree (`node --test tests/*.test.mjs mods/*/*.test.mjs mods/runway/test.mjs mods/bim-projects/test.mjs bin/*.test.mjs lib/plan-runner/*.test.mjs`): 1285 tests, 1285 pass, 0 fail, 0 skipped (2026-12-28, after the review fixes and the button changes of the person). The live tree also holds uncommitted work of other sessions. Before the build: 973 pass (without `bin/*.test.mjs`).
- On a clean checkout of HEAD `0181aae1`, 19 tests fail with and without the patch: the type file `gpui-kit.d.ts` and the gallery mods are not tracked. The patch adds 25 tests there, and all pass.
- `herdr-app check` passes for runway, ship-it-issues, ship-it-prs, bim-projects, tab-notes. `bin/sync-lib status` exits 0 (13 copies, all current).
- The old look is gone: the searches of the PRD for the frame, the 42 px header, `scopeButton` and `argvOf` find nothing. No hex color in `lib/buvis-lib.js`.

## Where the PRD did not match the code

- **`bars` is `stepRing`.** Runway replaced its four bars with a ring of four segments before this PRD, and a test forbids the bars. The kit holds the ring. Its test is `kit_step_ring_fills_up_to_the_level`.
- **`statusDot` has no user yet.** The stage in Runway is a word with no dot. The part is exported and tested for PRD 00012.
- **`tint` and the ring** stood in `mods/runway/help.js`, not in `main.js`. Both the cards and the help dialog use the kit now, so a sample looks like the thing.
- **`button` has a `color`** (the intent: start, worktree, change). `primary` is the filled `t.solid` button, for the main action of a dialog or a form. The main action of an opened row has the color of its click: `Review` and `Solve` green, `Fix` yellow (the person, 2026-12-28: "green"). Icons are 11 px, as in Runway, not 12.
- **`panelHeader` takes `middle` and `right`**: the Notes label and the forge name in Issues need them.
- **Runway** looks the same but for two details: the "on hold" badge is 1 px wider at each side, and the ground of `Implement` is a little lighter.
- **The fix chips in PRs are gone** (the person, 2026-12-28: "there are two review buttons"). `Review`, `Address comments` and `Fix checks` are three buttons in the action row, and each opens the agent popup at once. This replaces the decision of an agent in the report of PRD 00010. The ring is on the clicked button only.
- **A Runway card with its own worktree shows only `Go to worktree`** (the person, 2026-12-28: "worktree chip on Runway card feels redundant"). The chip and the gray folder name are gone, and the hover note of the button names the worktree. A branch that the text only mentions, and a branch with no worktree, keep their chip.
- **Notes** takes its frame, header and agent start from the lib. Its small buttons and icons stay its own.

## More than the PRD

- **Load more.** The button showed the busy ring on every background refresh. Now it shows only while the next page loads. A click during a refresh works, and the late answer of that refresh is dropped. Tests: `pr_load_more_shows_the_ring_for_its_own_load_only_and_works_during_a_refresh`, `issue_load_more_shows_the_ring_for_its_own_load_only_and_works_during_a_refresh`.
- **Test harness.** The host's `when(condition, branch)` drops a third argument without a word. The harness accepted one, so a wrong closed row passed the tests during the build. The harness throws on it now.
- **Gray wait in Runway** (the person, 2026-12-27: "waiting isn't an error"). Another session made it in the same files. It lands with this commit.

## Changed test assertions

- `review_opens_roster_with_a_fresh_agent_list` found the buttons of a PR by their height of 26 px. It finds them by id now. What it expects is the same.
- `harness_element_records_builders_and_branches` used an else branch. It now expects the error.
- The Runway test of `Solve` expected the label "Listing agents…". The PRD forbids a busy word as a label, so it expects `Solve` with the ring now.

## Review

A fresh session reviewed the patch on 2026-12-28 with all lenses (Alice, Blake, Bob): 0 critical, 0 high, 2 medium, 2 low. Result: `docs/dev/project-management/reviews/00011-mod-ui-kit-v1-review-01.md`. All four are fixed:

- F1: in Issues, the ring is on the button that was clicked, and `Solve` keeps its label. Test: `issue_busy_ring_is_on_the_clicked_button_and_keeps_every_label`.
- F2: the "Load more" test of Issues draws the button and answers two loads out of order.
- F3: a kit button with no action has no pointer and no hover, so the samples in the Runway help do not look clickable.
- F4: tests hold the looks of a chosen, an open and a parked row, in the kit and in Projects, PRs and Runway.

Ten mutants, among them each one that survived in the review, are all caught now. The review session then checked the four fixes with 12 mutants of its own: all caught. No second review with all lenses ran. The optional design lens (Carl) did not run: its model was not available.

## Screenshots

Taken in a space of its own on a clone of `buvis/gems`, cropped to the panel, because `buvis/home` is public. The times and the order of the PRs differ, because the PRs changed between the two sets.

| View | Before | After |
|---|---|---|
| Runway | ![](00011/runway-before.png) | ![](00011/runway-after.png) |
| PRs | ![](00011/prs-before.png) | ![](00011/prs-after.png) |
| PRs, one open | ![](00011/prs-open-before.png) | ![](00011/prs-open-after.png) |
| Issues | ![](00011/issues-before.png) | ![](00011/issues-after.png) |
| Issues, one open | ![](00011/issues-open-before.png) | ![](00011/issues-open-after.png) |
| Notes | ![](00011/notes-before.png) | ![](00011/notes-after.png) |
| Projects | `docs/dev/tmp/00011/projects-before.png` | `docs/dev/tmp/00011/projects-after.png` |

The two pictures of an open row (after) are older than the last button changes: they show `Review` and `Solve` with the white fill, and the fix chips above the action row. The Runway picture (after) still shows the worktree chips.

The two Projects pictures are not committed: they show titles of private notes. The colored icons in the Notes picture are the work of another session.

## Click list

| Step | Result |
|---|---|
| 1. Open Runway, Issues, PRs, Projects and Notes in turn. Each has the same frame and the same header height and title weight. | ok (agent, 2026-12-28): the pictures of the five panels |
| 2. In Runway, the cards, chips, stages and rings look as in the before screenshot. Click `Go to worktree`: it goes to the space of the card. | ok (the person: approved the commit after this step) |
| 3. In Issues, click each filter chip. The list changes and the chosen chip is marked. Open an issue: its title shows once. | ok (agent, 2026-12-28): picture `issues-open-after.png`; each filter asks the forge again and is marked, run on the live panel code in the test harness. Not clicked in the window |
| 4. In PRs, open a PR with a long title. The title shows once and wraps. Below it are the branch block, then the checks and review block, then the actions, with one button for each. | ok (agent, 2026-12-28): tests `pr_details_show_the_title_once`, `pr_details_group_checks_with_review` and `pr_details_have_one_button_for_each_action` |
| 5. In that row, click `Copy` (a toast names the link), the forge button (the browser opens the PR) and the worktree button (its space opens). | ok (the person: approved the commit after this step) |
| 6. In PRs, switch between `This space` and `All spaces`, then click each filter in both. Each list loads. | ok (agent, 2026-12-28): test `pr_scope_and_filters_still_switch`. Not clicked in the window |
| 7. In Projects, click a chip (the list filters), press `j` and `k` (the selection moves) and click `nvim` (the note opens). | ok (the person: approved the commit after this step) |
| 8. In Notes, type a line, change the tab and come back. The line is there. | ok (agent, 2026-12-28): the change does not touch the editor or the save; `save.test.mjs` writes the typed text when the tab changes. Not typed in the window |
| 9. Change the theme in Settings to a light one and back. All five panels follow. | ok (agent, 2026-12-28): a search finds no fixed color in the kit and the five panels (only the transparent one), so each color comes from `theme()`. No picture in a light theme |
