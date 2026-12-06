# Herdr 0.1.18 to 0.1.20 on the buvis layout

Reviewed 2026-12-06 on macOS. Both intervening releases shipped on December 3. Compared the three official tags with the installed defaults, personal layout, mods and key map. [Release notes](https://github.com/herdrdev/herdr-app/blob/v0.1.20/CHANGELOG.md) · [0.1.19 changes](https://github.com/herdrdev/herdr-app/compare/v0.1.18...v0.1.19) · [0.1.20 changes](https://github.com/herdrdev/herdr-app/compare/v0.1.19...v0.1.20)

## Applied locally

| Release | Where | Effect |
|---|---|---|
| 0.1.19 | my-new-menu, my-tabs | Starting an agent by click or number creates an unnamed tab. The tab shows the agent title or program, then the shell after exit. Explicit names take priority, including names saved by older launchers. Clear an old name to opt that tab in. |
| 0.1.19 | my-agents | The age and priority sort use the status change time from core. Looking at a completed agent keeps its age. Older remote cores can omit the time, so the sidebar retains its saved observation time as a fallback. |
| 0.1.20 | my-worktree | Repository and checkout discovery run independent Git reads together. A failed lookup closes the dialog and sends the Git error to notification history with a link to the originating terminal when available. An ordinary folder outside Git still gets the usual explanation. |

## Other release changes

- **Default layout.** The new stock sidebar, tabs and headers follow the running program's background and put agent counts in the sidebar. The personal layout already shows folder and branch in pane headers. It keeps grouped spaces, custom tabs and panels, the pane veil, status-row alert history, and pager.
- **Look options.** Space marks, initial helper folding, sidebar folding or hiding, and pane gaps are options of the new layout. The personal layout keeps its existing marks, folding behavior and 8 px gap. Herdr now supports layout-declared settings, per-corner rounding and bare Files/Changes panels. The personal panels use filetree and reviewer. The stock tab strip's compact controls and the stock menus' shortcut formatting are optional visual ports.
- **Keys and terminal APIs.** Neither release changed the shipped macOS bindings. The local Ctrl-Q map needs no additions. Terminal row reads, exact selection ranges, and sending a key in the program's keyboard mode are available. The on-screen menu also uses color information from a core observer. The row API supplies cells and wrapping but omits those colors.
- **Runtime.** The app handles the fixes to terminal padding, alternate-screen edges, Kitty image placement, single-line search results, light-theme dim text, tooltip dismissal, multi-window terminal arrangement, and recovery when setup cannot save settings. 0.1.20 corrects stretched edge rows in full-screen programs. RTL terminal text is opt-in. The WSL distro selector and WSL working-directory fix apply on Windows.

## Verification

- Six new regression cases failed on the old clones. They cover tab labels, both launch paths, core timestamps and three Git failure paths.
- All 359 Node tests in the 36 discovered mod and setup test files passed, zero skipped. Updated the terminal-menu test context to support its existing Tab key binding.
- Herdr 0.1.20 checked all four changed mods successfully using its in-process fallback after launchd rejected checker submission. The checker reported storage and async task warnings for the popup mods.
- Inspected a live screenshot of the tab bar and Agents sidebar. The buvis layout reported zero errors. Automated tests exercised agent launch and worktree lookup failures.

## Follow-up on the buvis layout

- **Pane gaps and helpers.** Settings → Look has two layout options. Split gaps default to 8 px and also accept 0, 4 and 12 px. Helpers start expanded by default. A parent remembers its manual fold choice. A blocked descendant temporarily expands the parent, including when a remote helper reports an error.
- **Compact tabs.** The active tab scrolls into view. The + button sits beside the tab list and stays available when it overflows. At narrow widths Projects and Automations use labeled icons. Tested with the work column at 320 px.
- **Color preview.** The separate **Buvis · Program colors** layout keeps the personal panels, keys, alert history and pager. Its headers pick readable text on the full-screen program's background. The active tab takes that color when the tab has one pane or a zoomed pane. Checked with Vim beside a shell and then zoomed. Restored the original layout, space, tab and focused pane.
