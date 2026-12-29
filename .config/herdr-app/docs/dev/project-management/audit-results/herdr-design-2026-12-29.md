# Herdr design rules, 29 December 2026

The main gap was enforcement. A generic button defaults to the foreground color
(`lib/buvis-lib.js:201`). A mod could use that button for Run, pass the old
checklist and still draw a gray arrow. Plan and Automations already shared a
green play control at the start of this audit (`aea7c0fe`). The revised
[rules](../../ui-design.md) require a test of the rendered action in each panel.

## Assessment before fixes

Observed the live buvis layout on macOS, Solarized Dark, zoom 1, 20:04-20:13 CET.
The scores cover Plan, Automations and the spaces sidebar. I also compared the
rules with the code for Runway, Pull requests, Issues and the Ship dialog.
Line numbers refer to the local files after the fixes.

| Area | Score | Evidence and disposition |
|---|---:|---|
| Theme colors | 8/10 | Green starts work in `lib/panel-icons.js:13` and `mods/ship-it-issues/main.js:145`. Worktree navigation uses cyan in `mods/runway/main.js:653`. Kept neutral secondary buttons on forge cards. The red scan in `tests/red-controls.test.mjs:13` matches three tokens. It cannot prove the color of a rendered control. |
| Type hierarchy | 8/10 | The 13 px panel base, semibold title and 11 px actions in `lib/buvis-lib.js:183-204` separate titles, rows and metadata. The 15 px dialog title in `mods/ship-confirm/main.js:51` serves a different purpose. Recorded the panel scale. |
| Spacing | 8/10 | `lib/panel-icons.js:7-12` gives a 12 px row icon an 18 px target. A 13 px header icon gets a 26 by 22 px frame. Documented both measurements and the shared 8 px right inset for Play in `mods/automations/main.js:608-614` and `mods/tab-notes/main.js:688`. |
| Component consistency | 6/10 | The rules rejected tree icons and described a popup. The later session icon decision in `AGENTS.local.md:433` and the fold action in `mods/my-space-folders/tree.js:158` contradicted them. Corrected the rules and help. Click folds runs. Right-click opens the menu with **Open Automations panel** (`mods/my-space-folders/folder-actions.js:213`). |
| Narrow layouts | 5/10 | At 160 px the add buttons, clock and reset could disappear. Let the header and filters wrap, keep at least 72 px for search and 34 px for each state in `mods/my-space-folders/main.js:376,399` and `mods/my-space-folders/filters.js:100,106`. Verified in the live window. The separate title bar has a limit below. |
| States | 6/10 | Two finished agents in one space gave a folder count of two. In `mods/my-space-folders/tree.js:173-182` each ordinary space now contributes its most urgent state once. The tooltip uses the same totals. Automations still counts failures and reviews first, then working runs. Kept red hold badges in `lib/buvis-lib.js:272,292`. A hold describes an item, not the action to release it. |
| Accessibility | 5/10 | The shared icon buttons had tooltips alone. Added a button role and the same accessible name in `lib/panel-icons.js:9,11`, per `gpui-kit.d.ts:986,1023`. Unified section headings in `mods/automations/main.js:495`. Use muted text on the panel, foreground on raised counts, and red when a second click terminates sessions. |

## Visual checks

| Surface | Hierarchy | Spacing | Depth and selection | Meaning |
|---|---|---|---|---|
| Plan | Title, step, supporting text | Aligned trailing actions | Active tools retain their tint | Green runs a step, yellow edits it |
| Automations | Title, section, job | Common heading inset and Play column | Raised counts and a selected filter | Green runs a job even after a red failure |
| Spaces | Folder, space, session | Fixed icon column and wrapping controls | Highlighted row and outlined filters | Marks and counts distinguish blocked, working and done |

For the colors in `themes/solarized-dark.json:2-20`, the section label contrast
rose from 2.79:1 to 4.75:1 on the panel. Count contrast rose from 2.42:1 to
4.86:1 on the raised background. These are ratios calculated from the theme's
opaque sRGB values. They exclude blending, disabled controls and text smoothing.

## Verification and limits

- The old checklist passed 171 of 172 tests. The folded count failed. New cases
  reproduced the count, wrapping, missing accessible name and dim heading problems
  before their fixes. The expanded run passed 513 tests with zero skips. It used
  the checklist in `docs/ui-design.md:238` plus sync-lib, sidebar-loops,
  sidebar-agents, sidebar-files and comfort. All 26 managed copies matched.
- Herdr loaded my-space-folders, automations, tab-notes and guide. The checker
  fell back to in-process checks and warned about sandbox storage and background
  tasks. Live captures covered 280 and 420 px panels, the 76 px rail and 160,
  225 and 310 px open sidebars. Restored the original view. Hover and click
  behavior used the test harness. No live jobs started for this check.
- At 160 px the shipped `mods/workspace-chrome/main.js:49-54` still clips
  title-bar controls. Widening the sidebar restores them. A custom version
  would need to hide the logo and title before the search and sidebar buttons
  and reserve space for macOS window controls. Left the shipped mod intact.
- This was a targeted audit. Paper, VoiceOver, keyboard traversal and live
  pointer hover were not tested. At 20:13 CET the working copy included a
  separate program filter. Commit `4b0ec470` imports `app-filter.js` in the
  sidebar but lacks that file. Results apply to the live installation.
