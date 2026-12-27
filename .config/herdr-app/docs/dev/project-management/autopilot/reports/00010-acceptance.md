# PRD 00010 roster agent popup: acceptance

Phases 0, 1 and 2 built attended, 2026-12-25 (no autopilot loop in this home). Phase 3 done 2026-12-27: the person ran the click list and reported "all went fine". Accepted without screenshots. Three reviews ran on the build; their fixes are in (see "Review fixes").

## Result of the build

- Full suite (`node --test tests/*.test.mjs mods/*/*.test.mjs mods/runway/test.mjs`): 879 tests, 879 pass, 0 fail, 0 skipped, after the review fixes. It ran on the live tree, which also holds uncommitted work of other sessions. Before the build: 828 pass.
- `herdr-app check` passes for roster, runway, ship-it-issues, ship-it-prs, tab-notes. `bin/sync-lib status` exits 0 (12 copies, all current).
- `mods/roster` is not docked: `layouts/buvis.json` does not name it.
- `rg -c "renderPicker|pickerHeight|ship-it\.pick" mods` still finds `mods/my-new-menu/main.js` (2 lines). That is its own machine picker, not this popup. The other searches of the PRD find nothing.
- `bin/hmod-merge status`: `ship-it-prs` is not in the list of mods that are behind. With `--json`: `fork: true`, `behind: 0`, `edited: true`. Upstream did not move, so there is nothing to merge.

## Where the PRD did not match the code

- **Fix modes in PRs.** The PRD does not name the chips `Review`, `Address comments` and `Fix checks`. They stay. With a fix chip selected, the button says `Fix`, the popup title names the fix, and the answer starts that fix. Without this, the one button would have removed the fix actions.
- **`Implement` in Runway** opened the picker mode too. It opens `roster` now.
- **`closeOverlay` in Runway** stays imported: the help dialog uses it. `image` is gone.
- **Start after a reply.** The PRD starts the agent with `cx.spawn` from `render`. A redraw request during `render` throws, so PRs uses `cx.timer.after(0, ...)`, as Issues does.
- **Tips.** The PRD counts distinct tips in the height. The old popup drew a tip under each row that has it. `roster` draws a shared tip once, under the last of those rows.
- **Test assertions.** The PRD says that no other assertion changes in `mods/runway/ui.test.mjs`. Two did: `agentArgv` adds `--no-daemon` for Codex to what Issues passes on (the final start is the same). The popup helpers there leave out the key hints; `roster.test.mjs` tests those.
- **Click step 3** named a card's popup. There, every agent starts through `run-agent`, so after `s` the digit of Codex starts it without the sandbox. The rows that stay in the sandbox are those of `Implement`. The step is corrected here and in the PRD.

## Review fixes

Each behaviour fix has a test that failed without it.

- Popup: a key with Control, Alt or Cmd is no choice (Shift is allowed). A held key only moves the highlight. One popup acts once, so a double click starts one agent. The lines for tips that no row has are gone.
- PRs: a click on a worktree button makes a waiting `Review` out of date, and no popup opens while a worktree opens.
- PRs: a fix without the sandbox has ` · no sandbox` in its tab name. So it never goes to a sandboxed agent that already runs, and a sandboxed fix never goes to one without the sandbox.
- Notes panel: a failed `git worktree list` is an error message, and no popup opens.
- Tests: the "another filter" case and the check that the list loads without an agent check can fail now (seen with the code changed in a scratch copy).

## Not fixed

- `askAgent` in `mods/ship-it-issues/main.js` sets `pickingAgent` after the agents are listed and does not check that the issue is still the selected one. A person who goes to another issue during the listing still gets the popup of the first one. This is older than this PRD.

## Screenshots

The before and after screenshots were not taken: an agent cannot click in the window, so it cannot open the popup or a row. The old popup is gone from the live window, so a before picture now needs the committed version.

## Click list (the person runs it)

Restart Herdr first.

| Step | Result |
|---|---|
| 1. In Runway, click a card's step button. The popup lists the agents, each with a digit. Press Down and Up: the highlight moves. Press Escape: the popup closes and nothing starts. | ok |
| 2. Click the button again and press the digit of Claude. A tab named `<number> Claude` opens in the checkout's space and runs that card's workflow. | ok |
| 3. In Runway, click `Implement` in the header of a local repository. Do not use a card's step button here: its rows can leave the sandbox, so after `s` a digit starts an agent without the sandbox. Press `s`: `No sandbox` is checked, both rows are dim and show `sandbox only`, and no row is highlighted. Press `1`, then `2`: nothing starts. Press `s` again, then Escape. | ok |
| 4. In Issues, open an issue and click `Solve`. Press Enter. The panel asks for a branch name or uses the issue's worktree, and the highlighted agent starts there with the issue as its task. | ok |
| 5. In PRs, open a PR. There is one `Review` button and no button per agent. The other buttons are one word each. (The chips above the buttons can have two words.) | ok |
| 6. Click `Review` and press a digit. A tab named `#<n> <agent>` opens in the PR's checkout, and the agent gets the review task for that PR. | ok |
| 7. Click `Solve` in Issues, do not choose, press Escape, then open the PRs panel. Nothing starts. | ok |
| 8. In the Notes panel of a project with a plan, click the play icon of an open step and press a digit. A tab named `Step <n> <agent>` opens in the checkout's space, and the agent gets that step as its task. | ok |

## Follow-ups (not done here)

- `startAgent` in `mods/runway/main.js` has no caller. It was dead before this build.
- `mods/tab-notes` keeps its own `argvOf` and popup height until it gets a lib copy (PRD 00011).
