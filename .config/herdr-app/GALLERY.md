# Gallery mods: what is installed, from where, and what was declined

Ledger for herdr.dev/gallery mods. Update it when a mod is added, removed or
edited. Update tracking itself is hmod's: open Mod updates with Ctrl-Q `m` `u`,
or run `bin/hmod check` (data in `~/.local/state/herdr-mod-updater`; the clone
is `~/git/src/github.com/jonathan-fielding/herdr-mod-updater`).

Checking the gallery for new mods (2026-12-01): the `catchup-herdr-gallery`
skill. It keeps one verdict per gallery mod in `gallery-ledger.jsonl`, so a mod
that was decided is not asked about again. The "Declined" table below is where
class rules live (why a kind of mod is refused); the skill reads it each run.

Policy: no downloads of prebuilt binaries or release bundles from GitHub. Grep a
mod for `curl`, `releases/download`, `.tar.gz`, `fetch(` and installer scripts
before adding it.

## Installed 2026-11-08

Keys corrected 2026-11-24: on 2026-11-15 the per-mod `cmd-`/`ctrl-shift-` keys
left `keys.json`. Mods open from the Ctrl-Q popup (`mods/prefix/main.js`), and
since 2026-11-24 by name from the command palette (Ctrl-Q `:`).

| Mod folder | Source (gallery owner/repo, path) | Key | Local edits and notes |
|---|---|---|---|
| revive | dmazlum/herdr-revive 0.14.2 (`d6c83e9`) | Ctrl-Q `m` `r` | Update with `bin/hmod-merge revive` to keep the shared spinner and existing hooks. For hook setup on this machine, use `node mods/revive/revive.mjs install --no-codex` in place of the dialog's **Install** action. Local edit: `lib/ps-mac.py` replaces `ps` where the agent sandbox refuses it (2026-12-23); keep it on merges. |
| reviewer | vytasgavelis/herdr-reviewer 0.4.0 | Changes slot (`changes` child of `panel-body`); no `mod:reviewer` keys, the panel's buttons do it | Inline diff comments sent to the space's agent with `hc send`. Lost the slot to ship-it-changes on 2026-11-08, got it back on 2026-11-09 (its agent comments are the point; ship-it-changes only fed the strip's file count). hmod can't link it (`cloned_from: changes`). |
| obsidian | cunderw/herdr-obsidian | Ctrl-Q `m` `o` popup, Ctrl-Q `m` `O` panel | `obsidian.json` sets vault `~/bim`, editor nvim. mod:obsidian: ctrl-j/k, alt-enter send, cmd-s/ctrl-s save. PDF export needs two third-party bundles that are NOT in dotfiles (the repo is public; `.gitignore` lists them). On a new machine: `cd mods/obsidian/pdf && npm install && bun build convert.src.mjs --target node --outfile convert.mjs`, then `npm install --no-save mermaid && cp node_modules/mermaid/dist/mermaid.min.js .` (Mermaid diagrams print as source text without it). |
| markdown-panel | jlopezlira/herdr-kanso, markdown-panel/mods/markdown-panel | Ctrl-Q `m` `m` | Kanso Markdown `.md` handler app not installed. |
| copy-mode | zamonia500/herdr-copy-mode | Ctrl-Q `m` `x` | Runs nvim and hc in a terminal tab. |
| on-screen | kerembakir/herdr-mods, on-screen/mods/on-screen | Ctrl-Q `y` or `O`, right-click | `terminal_menu: on-screen` on the buvis root (items match shipped `menu` 0.1.13). Local changes: Markdown defaults to Folio preview; Right/Below/Tab placement for previews and terminal editors; other paths use the default app. Editor detection includes mise shims. Inline command extraction matches foreground color spans from a short read-only `hc attach --observe` to visible rows. The picker lists the first three distinct commands in screen order. Backticks and plain text also work. Run prints the selected command before execution. Tests: `node --test tests/on-screen-inline.test.mjs`. hmod can't link it (`cloned_from: path-menu`). |
| folio | local | Cmd-click a Markdown path in a terminal; on-screen's Markdown actions | Link handler (`link_handlers` on the buvis root) since 0.1.17; reads `link.line`/`link.column` since 0.1.18. Read-only native Markdown preview; Neovim replaces it in place and quitting restores the preview. Watches file changes. `nvim.sh` uses native pane commands and preserves sizing; see `mods/folio/README.md`. |
| beeline | local (2026-11-24) | Cmd-click `file:line` in a terminal | Link handler after folio in `link_handlers`: opens the file in nvim at that line (and column), split right of the clicked pane. A link without a line stays with Herdr's default opener; remote terminals pass. `node --test mods/beeline/link.test.mjs`. |
| recall | shihyuho/herdr-recall | Ctrl-Q `e` | Opens a kept 2x2 tracker window `recall-tracker`. |
| attn-next | iml885203/herdr-mods, attn-next/mods/attn-next | Ctrl-Q `a` (cmd-shift-j/k inside) | |
| last-pane | ohneda/herdr-last-pane | ctrl-q ; | Floating 0x0 block `last-pane` on the buvis root; `;` added to mods/prefix KEYS. |
| worktreeinclude | madwire/herdr-worktreeinclude | Ctrl-Q `m` `i` (its second key, cmd-alt-shift-i, is unbound) | Writes `.git/hooks/post-checkout` into repos that have a `.worktreeinclude`. |
| mod-updater | jonathan-fielding/herdr-mod-updater (clone-installed) | Ctrl-Q `m` `u` | Installed with `bin/hmod mod install`; `bin/hmod` shim sets HMOD_HOME. Update it from the dialog (pulls the clone). The CLI reads mod sources from api.github.com (source files, no binaries). |
| filetree + file-icons | cybertron288/herdr-mods, filetree/mods/{filetree,file-icons} | Files slot; Ctrl-Q `f` toggles the panel | `files` child of `panel-body` now shows filetree (file-icons is its icon store). config.json `open` -> `bin/open-in-nvim {path}` (double-click opens the file in nvim, split right), so hmod shows it Edited locally. Claude Code hook (`bridge.ts`, bun) registered in `~/.claude/settings.json` 2026-12-23: it fills the Recent view. Runs git, sh, find, stat, du, open; reads `~/.local/state/herdr-filetree/activity.jsonl`. In dotfiles since 2026-11-09 with the upstream MIT `LICENSE`, `LICENSE-claude-code-filetree` (the port's source) and `LICENSE-lucide` added. |
| file-picker | arjunmahishi/herdr-file-picker | Ctrl-Q `o` | `file-picker.json`: Enter opens the file in nvim (right split), ctrl-d git diff popup. picker.js lines 82 and 101: `/bin/sh -c` -> `-lc`, so the fzf and action shells read `~/.profile` (mise shims) whatever PATH herdr-core holds; hmod shows it Edited locally, redo after an update. Not in dotfiles (only `file-picker.json` is): the upstream repo has no license, so the code is not redistributable; reinstall with hmod. |
| tab-notes | unknown (not in ashrodan/ship-it; hmod can't link it) | Notes child of `panel-body` | The worktree plan of the focused pane's checkout (`docs/dev/project-management/plans/next-<branch>.md`); see `AGENTS.local.md`, "Worktree plans". Outside a project: per-tab notes in `~/.config/herdr-app/tab-notes/` (gitignored). Ships `LICENSE-lucide`. |
| automations | DnzzL/herdr-automations v0.14.0 (`05e4629`), `app/mods/automations` | Automations button beside Projects | Uses the source-built scheduler CLI and `hc`. `mods/automations/scheduler-machine-scope.patch` adds opt-in **All machines** dispatch and per-machine history. Polls only while Herdr is visible. Failures go to the alert log and missed runs appear in the inbox. A job whose prompt names its own report file (`briefings/<job>.md`) keeps its newest report under NEEDS YOU until explicitly reviewed; a report that starts with `Status: nothing to do` asks for no review. The `herdr-web-briefing` and `herdr-maintenance` templates load `mods/automations/briefing-hooks.json` to save reports by run ID and give later runs the latest feedback. The list shows what needs the person first (one failure and one report per job at most), folds the other unread runs, and shows the jobs in foldable groups from `~/.local/state/herdr-automations/groups.json` (`mods/automations/inbox.mjs`, rules in `tests/automations-local.test.mjs`). A folded SESSIONS section lists the runs whose session is still open and closes those of read runs. `mods/automations/needs-you.mjs` prints the NEEDS YOU count for the sidebar's foldable Automations folder. MIT license included. |
| harpoon | ryanthedev/herdr-harpoon (`acf48b4`), added 2026-12-05 | Ctrl-Q `g`, palette "Harpoon" | Numbered marks: `a` marks what has focus, `1`-`9` jump across spaces and tabs. One list in shared `harpoon.marks`. Edited 2026-12-25 (buttons for add, remove, move, open, close) and 2026-12-27 (Open filled, so it does not look like Close), so hmod-merge lane. No license copy in the folder (MIT upstream). Audit 2026-12-05 (every file read): no programs, no network, no files. |
| agent-summary | iankressin/herdr-agent-summary (`8d32d78`), added 2026-12-05 | Ctrl-Q `A`, palette "Agent summary" (upstream's cmd-shift-u is not bound) | What each agent did since the last open. Each open with something new makes one Claude Haiku call (tools off) and sends up to 4,000 characters of terminal text per changed agent. The model and effort follow `helper.haiku` in `plan-runner.json`. Local edits, kept by `node --test tests/agent-summary-local.test.mjs`: `main.js` starts `bin/run-claude-pat` in place of `claude`, and shows the shared ring in place of braille frames; upstream MIT `LICENSE` added. Left as upstream: a failed call shows in the dialog and does not go to the alert log. State: `data/agent-summary/last.json` holds the summaries; never add it to dotfiles. Audit 2026-12-05 (every file read): runs `hc get`, `hc read` and claude; no download. |
| jig-keep-awake | ClawdBuilder/jig-herdr-gallery (`d83fc37`), `jig-keep-awake/mods/jig-keep-awake`, added 2026-12-05 | Ctrl-Q `K` opens its popup (upstream's ctrl-shift-alt-k is not bound) | Holds the Mac awake with `caffeinate -i -w <Herdr pid>`: Off (the default), On, or While agents work (plus 5 minutes). Runs as the 0 px floating block `keep-awake` in `layouts/buvis.json`; the popup needs props, so `mods/prefix` opens it with `openOverlay` (its `OVERLAY` action). **The screen must be able to sleep** (the person's condition, burn-in): `config.json` says `"display": false`, kept by `node --test tests/jig-keep-awake-local.test.mjs`. Do not turn "Keep screen on" on. It ticks while the window is hidden on purpose, like `pager`. It writes `jig-keep-awake.stop` and `jig-keep-awake.helper.json` in this home; never add them to dotfiles. Upstream Apache-2.0 `LICENSE` added. Audit 2026-12-05 (every file read): runs sh, ps, pgrep, kill, pkill and caffeinate; no network. |
| walkthrough | dmazlum/herdr-walkthrough 0.12.0 (1232a46, merged 2026-12-23), added 2026-11-24 | Ctrl-Q `m` `w`, palette "Walkthrough" (upstream's cmd-shift-k is not bound) | A model orders a diff into steps and explains each (Uncommitted, Staged, Branch, Commit, Pull request); it explains, it does not judge. The picker and automatic reports use Claude helper roles and Codex profiles from `plan-runner.json`. Keep the shared `agent-models.js` copy. Local edits, kept by `node --test tests/walkthrough-local.test.mjs`: `engine.js` `programOf` starts `bin/run-claude-pat` (claude with the setup token; a bare `claude` from Herdr has no token and its OAuth login expires); `view.js` shows the shared ring in its 5 busy states (helper `ring`) and turns the mod's own update check off (`check: false` to `updater`); upstream MIT `LICENSE` added. Local edits of 2026-12-27, kept by `node --test tests/walkthrough-start-local.test.mjs`: `local-start.js` (ours) with hooks in `view.js` `init`, `tick` and `body` (each stage of the start is named and drawn; a first stage with no answer after 4 s runs once more and says so in one warning; a stage or a read with no answer after 40 s shows an error with Try again, names the silent command and says whether a plain command answered; props `pr` and `generate` from Ship); `lib/local-pieces.js` (ours) with one line each in `engine.js` `readDiff` and `lib/digest.js` (a large patch is parsed in pieces of 0.5 MB with a command between them: Herdr stops one piece of script work after about 0.5 s with no error, and a 7.4 MB pull request ended the read); `lib/generated.js` counts autopilot run records (`docs/dev/project-management/autopilot/`) as generated, so they are listed and not sent; `view.js` `line` draws at most 600 characters of a line. Not installed: the "Last turn" hooks (the agent sandbox cannot write `~/.herdr`, and each prompt would snapshot the tree); Record stays off. On Generate it sends the diff, untracked files up to 1 MB, and up to 6,000 characters of the prompts typed to Claude, pi and codex in that repo (read from `~/.claude/projects`, `~/.pi`, `~/.codex`) to the model. The Pull request tab needs `gh` and GitHub. Its own update check is off since 2026-11-25: its strip handed out a "Copy prompt", and an agent that follows it replaces the folder and drops the edits. Updates come through sysup: `hmod-merge --auto` stops at the first update (hmod's first-update review: run `bin/hmod-merge walkthrough` by hand), at a conflict and at a failed check; later it merges unattended, and sysup then runs the test. State: `~/.herdr/walkthrough/`. Audit 2026-11-24 (every file read): no download, no config edit; `find "$@"` in `lib/sources.js:188` and `hooks/turn.sh:47` reads an untracked file name that starts with `-` as an option (Last turn flows only). |

The `my-space-folders` sidebar groups labeled scheduler runs from all machines
under **Automations**. Drag its header among local folders to change its saved
position. Right-click it to set a color, edit the folder, or open a space there.
Unnamed scheduler spaces show the automation's name.
The sidebar scrolls to the highlighted row when you jump to a space or session.
The agents tree keeps generated plan IDs in the tooltip so the tab name has room.
Plan runner tabs show the Autopilot phase and number repeated starts of that phase.
The flat list keeps the space and session on separate lines at any list length.
The focus button appears in one column on headings and spaces, left of the fold arrow.
In a heading it takes the place of the badge, which ends where the ages of the agents end.
Hover over a space and click the button to show only that space
and its open Git worktrees. The × in the sidebar header restores the full list.
Focus **Needs you**, **Loops** or **Automations** from the heading to see that section alone.
**Needs you** and **Loops** expand in focus and return to the list when empty.
The sidebar state toggles filter **Loops** and its counts, including loops without tabs.

Installed by another session the same evening, not through this ledger:
ship-it, ship-it-changes, ship-it-file, ship-it-prs, ship-it-review
(ashrodan/ship-it): a 40px strip under the tabs and panel children
ship-it-review and ship-it-prs. The Notes icon opens notes for the active tab. The Files button shows the repository name.
Hover over a pane’s path for its full working directory, or over the PR for its title. Below 900 px, Runway, Issues and PRs show icons and counts.
The strip scrolls horizontally if the actions still need more room.
ship-it-changes held the `changes` slot from
2026-11-08 to 2026-11-09, when reviewer took it back; its folder was deleted
2026-11-10 together with the strip's dead `pr-changes` button (it rendered only
with a `ship-it-changes` block). PR, checks, Review, PRs and Ship are unaffected. No downloads or network calls in its code.
In dotfiles since 2026-11-09 with the upstream MIT `LICENSE` in each folder and
`LICENSE-lucide` beside the icons. Local edit: `GH` in main.js and data.js is
`() => \`${appHome()}/bin/ghx\`` (gh with Bitbucket Cloud support) instead of
upstream's `gh`; redo after an update. Local edit 2026-11-10: the strip
always shows the folder (upstream hides it at a repo root) and, beside it, the
uncommitted files/+/− (`git diff HEAD`), or when clean the branch's since its
base ("vs master"), as a button that toggles the `changes` panel (reviewer);
my-tabs dropped its Files and Changes buttons for these and moved `+` beside
the last tab. A deleted folder (a removed worktree) shows "folder deleted"
instead of silently looking like a non-repo. Local edit 2026-11-10: Create PR
(strip and review) calls `createPr` in data.js. On GitHub it hands the PR to
an agent (`prTask` is the prompt): an idle or done agent already in the
checkout gets it with `hc send --if idle`, else the first installed agent
starts in a "Create PR" tab. Both buttons track the same terminal for the branch.
Closing it enables retry. Each request checks for an open PR before starting an agent. Bitbucket, GitLab and no installed agent: push a branch with no
upstream, then `gh pr create --web`, failures as a toast (upstream ran gh
alone and dropped its "you must first push" error). `ship-it/data.js` is the
source of managed copies in ship-it-prs and ship-it-review (line 1 is the
`sync-lib` header; run `bin/sync-lib`, never edit a copy; see "Shared code" in
`AGENTS.local.md`). ship-it-issues no longer carries it. Local edit 2026-12-24
(PRD 00009): the busy ring in ship-it, ship-it-file, ship-it-review and
ship-it-prs is `ring` from `buvis-lib.js`; ship-it-prs also takes
`installedAgents`, `openIn` and `agentArgv` from it, so an agent started from
the PRs panel now runs through `run-agent`; `addWorktree` reads
`worktreeDirectory` from it. Local edit 2026-11-10: an open PR row in ship-it-prs
starts an agent (as ship-it-issues does for issues). Since 2026-12-25 (PRD
00010) it has one `Review` button: it lists the installed agents at the click,
opens the `roster` popup, reads the choice from `roster.pick.prs` and starts
the agent in a `#<n> <agent>` tab in the PR's checkout
(created if missing) with `reviewTask` in main.js as the prompt. The other
buttons are one word: `Space`, `Open` or `Worktree`, the forge, `Copy`. Since
2026-12-27 (PRD 00011) `mods/ship-it-prs/main.js` is drawn with the kit of
`buvis-lib.js` (frame, header, chips, rows, buttons), so it is far from upstream;
`forks.json` keeps it out of unattended merges. Its open row is reworked: the
row's own title wraps and is not repeated, then the branch and worktree, then
checks, review and labels, then one row of actions. Both panels
add `-i` before the task for Copilot (`copilot "<prompt>"` is rejected);
`programs.json` runs Kiro as `kiro-cli chat` for the same reason and retires
Gemini with `"run": []` (CLI discontinued; ship-it and my-new-menu skip
agents with an empty `run`). on-screen's pane
menu gained Copy path and Copy branch name the same day.
Expanded GitHub PRs in This space also offer Address comments and Fix checks
for branches in the same repository; with one of them selected, the button says
`Fix` and opens the same popup. The chosen agent gets unresolved review
threads or failed checks, with local edits only. The action checks the selected
commit, uses the configured worktree directory for new checkouts, and focuses
an existing matching agent tab on a repeat click. Tests are in
`tests/ship-it-pr-actions-local.test.mjs`.
Local edit for PRD 00006: ship-it-prs and ship-it-issues read shared "runway.show" at the top of render and expand that PR or issue (the runway mod's chip jump).
The Issues panel uses Runway's shared `my-worktree` dialog. `Worktree` prefills an existing issue branch or an editable Git Flow name. The dialog uses the configured worktree directory and saves the issue link in local Git config. `Go to worktree` selects its space or opens one if needed.
New issue branches use `bugfix/` or `feature/` based on GitHub's issue type, the forge's labels, or the title, in that order.
The agent picker is one popup, the local mod `roster` (PRD 00010, 2026-12-25), opened by Runway, Issues, PRs and the Notes panel. `Solve` lists the installed agents, reads the choice from `roster.pick.issues`, and passes the configured run-agent command to the worktree dialog.
2026-12-30: The Plan, Runway, Issues and PR picker and the new tab menu show model and effort. Click a value to override one launch. `lib/model-picker.js` is copied by `bin/sync-lib`. Plan steps accept a profile or an exact agent line.
The Issues panel starts the worktree check on a timer after reading the picker reply. This lets the check request a redraw after the current render.
Runway opens from the repository strip, before Issues and PRs. Its badge counts the current repository's items outside Parked. `Worktree` asks for a branch name and opens a shell. The step button (`Build`, `Review`, `Elicit`, ...) opens the agent picker and uses run-agent for the chosen workflow. The picker's `No sandbox` switch (off on each open) adds `--no-sandbox` to run-agent, as the `*-unbound` aliases do; local Codex autopilot (`autocodex`) cannot leave the sandbox. The Issues panel gets the switch's state in its reply (`unbound`) and starts the agent the same way.
`Implement` runs the repository queue from the Runway header.
Runway excludes processed ideas from the list and badge, even when older worktrees still list them as new.
Runway excludes backlog copies from the list and badge when any worktree has the same PRD filename in `done`.
Runway shortens long worktree and branch names to fit the card. Hover over the badge to see the full name.
New PRD worktrees get a Git-local Autopilot scope so the controller selects that lane's PRD.
On a fresh Runway jump from All spaces, ship-it-prs switches to This space, drops the queue request and refreshes the repo list. On a jump, both panels also reset a Mine, To review or Assigned to me filter to All.
Local edit 2026-11-16: Ship ran `ship(cx)` straight from the click and used
the click's `cx` after an await ("cx is no longer valid"); it now runs in
`cx.spawn`. The strip's own message banner is gone: `say` posts `notify()`,
so errors land in the status bar log (my-toast, see below). data.js exports
`backTo()`; createPr and the error paths in ship-it-review, -prs and -issues
capture it before their first await, so each error's Go leads to the terminal
the action started from.
Local edit 2026-12-05: Ship is off, with the reason as its tooltip, when the
forge will not merge: conflicts, `BLOCKED` (required checks or review) or
`BEHIND`. The strip's PR button then carries a warning mark (red for
conflicts) and the reason in its tooltip. The rule is `mergeBlock` in
`blocked.js` (ours, not upstream); `UNSTABLE` and `UNKNOWN` do not block.
While an open PR is blocked the strip asks the forge every 30 s (as for
pending checks), so Ship turns on by itself. Redo after a merge: the import,
`waitsToMerge` and its use in the 30 s timer, three lines in `shipBlock` and
four in `prButton`. Tests: `node --test mods/ship-it/blocked.test.mjs mods/runway/ui.test.mjs`.

Local edit 2026-12-13: strip count badges use the theme's foreground and
background for legibility. An accent border marks nonzero counts. Keep this
in `badge` when merging ship-it.

Local edit 2026-12-29: ship-it-prs and ship-it-issues show one status on each row
(rules: `docs/dev/project-management/prds/done/00012-panel-status-signals-v1.md`).
The check icon and the inline review word of a PR row are gone. Both panels extend
`ListPanel` of `buvis-lib.js`: take list behavior from there on a merge.

## Local fixes (2026-12-23)

Kept by `node --test tests/guide-fixes-local.test.mjs`. Redo after a merge.

- attn-next: the list stays open when Cmd is not held (Ctrl-Q `a`, palette).
- ship-it-prs `prs.js`: every new worktree uses `worktrees.directory`.
- walkthrough `view.js`: line comments are stored; Send refuses a blocked agent.
- obsidian `note.js`: the viewer's Edit button is back.
- markdown-panel: the empty list no longer promises Cmd-click (folio takes it).

## Walkthrough before Ship (2026-12-23)

ship-it's Ship opens `mods/ship-confirm` (ours), not the shipped `confirm`:
same question, plus **Read walkthrough** (scope Pull request, this computer
only). Kept by `node --test tests/ship-confirm-local.test.mjs`.

Since 2026-12-27 the dialog only sends `ship-it.walkthrough`. ship-it
(`readWalkthrough`, a local edit) closes the dialog and, 250 ms later from a
timer, opens the walkthrough with `{folder, scope: "pr", pr: <number>,
generate: true}`: the pull request that Ship named is read, and the writing
starts with no second click. Reason: opened by the dialog in the click that
closed it, the walkthrough's first commands got no answer, three times of
three (the person waited 5 minutes on "Reading…"). The cause inside Herdr is
not found; what was measured is in `AGENTS.local.md` ("A view that waits for
commands"). With this hand-off the person's Ship, Read walkthrough worked
the same day (pull request 791 of container-images, written in 21 s). The
walkthrough's own guards for that case are in its row above
(`tests/walkthrough-start-local.test.mjs`).

## Notification history (updated 2026-12-06)

The buvis layout sets `"toast": "my-toast"` (clone of `toast`) and its status
block shows `my-status` (clone of `workspace-status`). Every toast enters shared
`alerts.log`: the newest 50 routine notices, plus all errors and warnings until
Clear. Each notification count and `my-status.log` open the history ten entries
at a time. Scroll past the bottom for older entries or past the top for newer
entries. The arrows also change pages. Copy all includes every page. Each entry
keeps its full text, Copy action and link to its source pane. The count is red for
errors, amber for warnings, otherwise muted. Errors and warnings go straight
to the log instead of popping up, except Herdr's `agent.focus` "needs you"
toasts, which stay visible and are also logged. Info and success still pop up.
Herdr 0.1.17 always expires native toasts; `timeout: 0` is not persistent.
A mod that reports after an await passes
`action: {name: "pane.focus", args: {terminal} | {pane}}` captured at the start.
Gallery mods edited for that, redo after an hmod update: file-picker (Go to
where the picker was opened), reviewer `ask.js` (Send failed goes to the
agent). Local: move-pane, folio, runway. The other gallery mods' errors
(obsidian, filetree, on-screen) come within a second of the click, so the
focused terminal at post time is right; left unedited to keep hmod updates clean.

The local `move-pane` mod uses core labels to attach the running terminal to
the selected space and tab. Herdr 0.1.21 drops parked terminals from its
window model, so `terminal.keep` can no longer find them.

## Custom mod fixes (2026-11-24)

2026-12-29: The `my-space-folders` Automations badge counts the attention rows shown above the open sessions. These rows come from the panel's inbox and open it when clicked. The sidebar uses the scheduler's space IDs to keep replacement terminals in dedicated run spaces under Automations. Spaces configured as existing project spaces stay in the project tree.

2026-12-29: `automations` shares the green play icon and header controls with Plan through `lib/panel-icons.js`. The frame, buttons, filters and busy ring use `lib/buvis-lib.js`. Sync both with `bin/sync-lib`.

2026-12-29: `my-space-folders` wraps search, state and program filters at small widths. A failed availability change logs once and reloads the marks. A folded folder counts each space once. Automations counts failures and reviews first, then working runs. Plan and Automations give shared icon buttons an accessible name. Automations uses stronger contrast for section names and counts.

2026-12-30: `my-space-folders` hides spaces with no matching sessions while agent filters are on. Live agent programs and revived sessions without status reports show as working rows.

2026-12-30: The `my-space-folders` funnel pauses filters and folds both rows. Click it again to show both rows and restore the saved filters. Right-click to reset.

2026-12-28: `automations` remembers the selected list filter. All shows the full list. Inbox, Sessions and Plans each show one section.

2026-11-24: selectively ported 0.1.17 fixes into my-agents (kept-child Done
status and parent priority), my-tabs/my-agents/my-space-folders/my-spaces
(saved-state recovery), and my-toast (full text with scrolling). Herdr only
auto-sizes its shipped toast, so the custom card keeps its fixed height.
Local branch labels, hold-in-Done, and the error log remain. Provenance versions
remain unchanged because these are partial ports. Regression command:
`node --test tests/mod-ports.test.mjs`. See
`docs/dev/project-management/reviews/herdr-mod-ports-2026-11-24.md`.
2026-11-29: the unused `my-spaces` clone and its tests were removed.

2026-12-30: **Needs you** separates requests, wraps question titles, opens the selected question and groups copy commands with their session.

2026-12-30: The Decisions dialog groups retry status on one line and offers an editable draft for saved review repairs.

2026-12-30: **Needs you** shows the live terminal under the session header. Reply there or page back to a saved question.

2026-12-30: **Needs you** uses a compact dialog when only terminal prompts remain. It shows the waiting agent’s message when available.

2026-12-30: **Needs you** opens one dialog for questions and terminal prompts. The colored header identifies the session. The reply box names the recipient.

2026-12-30: **Warrants** and **Needs you** each show one item. **Show N more** opens the full section. The Decisions dialog puts the retry question first and keeps the original note under **Show details**.

2026-12-31: Dialogs use the upper-right × from `lib/dialog-close.js`. This includes Decisions, Warrant, folder and wait forms, worktrees, Guide, Harpoon, reviewer, Revive, Recall, Walkthrough, recent spaces, agent summary, notification history, Move pane, Runway help and both Ship confirmations. The app launcher, Obsidian search, comment editor, Markdown and Worktree include use the same control. Warrant continues in the background after PIN acceptance.

After reinstalling the local-only mods, run `bin/sync-lib add lib/dialog-close.js mod-updater file-picker`. Restore the × in both Mod updates headers and in the file picker’s launcher and terminal header. Keep the picker’s existing terminal cleanup on close.

2027-01-02: `my-space-folders` waits for the PIN prompt and retries when Herdr has not focused it. Herdr and Wicket remove the request from pending approvals when execution starts. Keep `lib/warrant-waits.js` in sync in `my-space-folders`, `my-pane`, `my-tabs` and `my-status`.

2027-01-02: `my-space-folders`, `my-pane`, `my-tabs` and `my-status` show resumed work while the request stays in **Warrants**. The existing `message-agent` prompt hook marks a Codex reply during an open turn with the session ID and time only.

2026-12-30: `my-space-folders` separates **Warrants** from **Needs you**, shows the space and session, and opens Warrant’s PIN prompt in a terminal dialog. `my-pane` names the action and `my-tabs` keeps the blocked mark during the wait.

2026-12-30: `my-space-folders` groups sessions under the plan runner that started them. A thin line marks one level in the tree. Other tab handoffs stay flat.

2026-12-29: `my-space-folders` lists separate tabs at the same level and adds session names to repeated tab names. The buvis layout starts with helpers folded.

2026-12-28: `my-space-folders` gives Needs you the focused terminal's header tint and divider in red.

2026-12-27: `my-space-folders` pins Automations above the scroll area and lets you fold Needs you. Badges count runs, spaces in folded folders and folded helpers in the most urgent state.

2026-12-28: `my-space-folders` restores the red frame around Needs you, open or folded, and keeps the heading aligned with Loops and Automations.

2026-12-27: `my-space-folders` aligns the headings, badges and controls for Needs you, Loops and Automations. The Needs you badge replaces the red frame.

2026-12-27: `my-space-folders` shows plain state marks and right-aligned counts in headings. Only the filter buttons have outlines.
It also ends every heading with the fold arrow, shows the + of a folder on hover beside focus, and gives each state one mark. Counts stand close to their marks.

2026-12-13: `my-space-folders` adds an emoji icon field to the folder editor.
It replaces the folder glyph in both sidebar views. Clear it to restore the
standard glyph.

2026-12-13: `my-space-folders` shows how long each agent has reported working.
Space rows omit branch labels and commit counts. Folder headers omit space counts.
Wait notes appear only in the hourglass tooltip. Branch names still match
sidebar searches. Two Claude Code panes with Warden
`PreToolUse` confirmation prompts continued to report `working` to herdr-core.
The [status investigation](docs/dev/project-management/discovery/herdr-stale-claude-status-2026-12-14.md)
confirms the mismatch and records the Stop hook as the leading cause.

2026-12-27: In Needs you, `my-space-folders` uses each space's color and
shows the session in monospace. Hover over a row to see both full names.

2026-12-14: `my-tabs` hides the Projects and Automations buttons in focus mode.
It restores the selected space's right panel preference after focus mode ends.

Toast durations now use milliseconds. Check-mode startup skips background work.
See `docs/dev/project-management/reviews/herdr-checker-closeout-2026-11-24.md`.

2026-11-24: adapted four Mission Control ideas. Agent task titles appear in
`my-pane` headers. Recall tracks recently closed tabs and uses Revive's
session record to reopen an agent. Ship It PRs shows open pull requests,
review requests and failing checks across GitHub and Bitbucket spaces. The Claude
status line keeps Ponytail and sends the reported context reading and session
ID to herdr-core for the agent list. Jira workstream queues are in project intake.

2026-12-31: Recall can reopen a closed local Kiro V3 conversation by its saved ID.

2027-01-02: Recall verifies saved Claude Code, Codex and Copilot sessions in their local `run-agent` homes before reopening them. A session it cannot resume stays in **Closed** with an error on the attempted reopen.

2026-12-01: adapted the decision inbox from [Super Agent](https://github.com/ergunozyurt/herdr-super-agent). `my-agents` shows pending questions and follow-ups. Agents retrieve replies by request ID. See [Decisions in Herdr](mods/my-agents/DECISIONS.md).

2026-12-27: Decisions shows arrows only for multiple questions and closes when none remain. Removal requires confirmation.

2026-12-28: Decisions has two ways out, Answer and Back to inbox. The options of a question are rows to click (`mods/my-agents/question.js`). An answer about an open plan step goes into the tab of its session.

2026-12-27: `my-space-folders` lists Decisions (n) first under Needs you, with a question mark and the theme's accent color. The count stays beside the label so the right column shows only wait times. When the plan runner needs an answer in a session, the step row opens that tab directly.

2026-12-27: The Loops badge in `my-space-folders` counts loops in the most urgent state. Launcher names moved to the tooltip to leave more room for space names.

## Herdr 0.1.20 (2026-12-06)

Settings → Look offers pane gaps (0, 4, 8 or 12 px) and the initial helper
fold. A blocked helper opens its parent until the blockage clears. The tab
bar keeps the active tab and + visible when panel captions collapse to icons.
Select **Buvis · Program colors** to preview terminal-colored pane headers
and a matching active tab for a single or zoomed pane. Select **buvis** to return.

The agent launcher creates unnamed tabs. The tab bar follows the program and
its agent title. Explicit tab names stay fixed. Agent status ages use the
time reported by core. The worktree picker runs independent Git reads together
and sends lookup failures to notification history.
[Release review](docs/dev/project-management/reviews/herdr-0.1.20-opportunities-2026-12-06.md).

## Herdr 0.1.18 round (2026-11-24)

Report: `docs/dev/project-management/reviews/herdr-0.1.18-opportunities-2026-11-24.md`.

- `my-worktree` was based on shipped `worktree` 0.1.18 with the ring spinner and the shared Runway and Issues worktree actions.
  It stops the space's programs before git deletes the checkout, refuses a
  locked worktree and the main checkout, reads `worktrees.directory` and gives
  git 10 minutes. Rebase the local edits on each release.
  `node --test mods/my-worktree/remove.test.mjs tests/ship-it-issues-local.test.mjs`.
- Polls wait while the window is hidden (minimized, covered, on another
  Space). Local edits, redo after a merge: ship-it `data.js` (`windowHidden`
  in `panelShown` and `modShown`; copy the file to the three other ship-it
  folders), ship-it `main.js` (`back(cx)`, its three timers, one line in
  `render`; after an absence of 30 s or more the first look refreshes git and
  the PR; `watchAgents` still runs hidden, because it acts only when an agent
  stops), ship-it-prs `main.js` (`refreshQueue` marks a load that was dropped
  out of sight as stale), reviewer `main.js` (the 10 s timer). Also
  my-space-folders (two 15 s timers) and runway (`onTick`). Not done on
  purpose: filetree (merge lane), pager (it must alert while hidden).
  `node --test tests/window-hidden.test.mjs`.
- Links: folio reads `link.line` and `link.column`; the new local mod
  `beeline` opens `file:line` in nvim (table above).
- Look: `"veil": 0.3` on the pane frame in `layouts/buvis.json`. Herdr draws
  the veil over the terminal area only, and for the same selected pane that
  `my-pane` uses for its header fade, so the two do not stack. The header
  fade went from 0.35 to 0.55, so the title stays readable beside the veil.
- Palette: the Ctrl-Q `m` list is mirrored in `mods/prefix/mod.json`
  `palette`; `my-status` adds "Notification log".
  `node --test mods/prefix/palette.test.mjs`.
- tab-notes colors Markdown from the theme
  (`node --test mods/tab-notes/colors.test.mjs`).

## Keeping mods current (2026-11-16)

Three lanes; `bin/hmod-merge status` shows all of them.

- **hmod** (linked, unedited): `hmod update --all` in sysup. A mod's first
  update is never automatic (`first_update_pending`): run `hmod update <mod>`.
- **merge** (linked, edited: revive, file-picker, filetree, worktreeinclude,
  file-icons, walkthrough, agent-summary, jig-keep-awake, obsidian,
  recall; ciupaga was removed 2026-12-29, its task list never loaded):
  `bin/hmod-merge <mod>` 3-way merges upstream into the
  local files (base = hmod's recorded install commit), checks, backs up, and
  records the new baseline in hmod's sources.json. A conflict changes nothing.
  Never `hmod update --force` these: it replaces the edits.
- **fork** (`forks.json`: ship-it, ship-it-prs, ship-it-review, ship-it-file,
  reviewer, on-screen): rewritten here or refused by hmod (`cloned_from`).
  Same merge engine, base = the commit in forks.json, never unattended. Install
  commits found 2026-11-16 from the mods' versions and dates.
- Ours, nothing upstream: ship-it-issues, tab-notes, folio, runway, and the
  other local mods. my-* clones of Herdr's own mods: gems PRDs 00156/00160.
- Reaper checks close requests every five seconds while the window shows.
  A verified standalone user command can close the current tab after its review.
  Reaper recognizes late ChatGPT, Codex and Kiro tool hosts and checks their child processes for work.
- Ring from `buvis-lib.js` (PRD 00014, 2026-12-29), kept by `tests/<mod>-local.test.mjs`:
  revive, filetree, worktreeinclude, walkthrough, reviewer, on-screen. The
  lib import is a new line after the last import; upstream's import lines stay as they are.
  A merge conflict on that line: keep both lines.

2026-11-18 round: recall a7b0134 and markdown-panel 8375f11 (hmod), revive
0.11.0 (hmod-merge; its spinner edit redone on 0.8's new dialog), reviewer
0.6.0 (fork merged, two spinner conflicts resolved by hand). Reviewed first:
markdown-panel 3.30 vendors Kanso's platform library (process kill, Docker,
Herdr restart, keystroke paste); only its file, `userHome` and clipboard-read
parts are called. revive 0.8+ asks GitHub's releases API once a day while its
dialog is open: turned off with its own "Stop checking" flag (shared
`revive.update.off`), not by editing `CHECK`, because a line next to
`VERSION` conflicts on every release. Keep local edits away from lines
upstream bumps; prefer settings and shared state over code edits.

2026-11-24 round: markdown-panel c0fe910 (adds saving edits, local and
remote, with a changed-on-disk check; no network) and revive 0.12.1 (Muse,
Code Mode; merged, spinner edits kept) via sysup. ship-it fork: upstream
1a9978d (Ship = a 3 s stoppable countdown instead of the confirm, `--admin`
override when branch rules block, confetti mod `ship-it-confetti`) was NOT
taken: it conflicts in 5 places with this fork's own Ship flow (fresh PR
re-read, ghx/Bitbucket, Clean up, `say()` error log), and its GraphQL query
needs GitHub. forks.json marks 1a9978d as seen; port it by hand if wanted.
obsidian 0998781 (a stale viewer opens a new pane) merged over another
session's local edits (export, copy) by 10:40 the same day; check passed.

sysup `herdr-mods` (personal override in `~/.config/buvis/buvis-sysup.yaml`)
runs `hmod update --all`, then `hmod-merge --auto`: edited mods past their
first update merge unattended; everything that needs a decision fails the
step with the command to run, so it stays in sysup's attention until done.

## Setup done 2026-11-08

- `~/.profile` line 40 puts `~/.local/share/mise/shims` on PATH, so Herdr's
  `exec` (a non-interactive login shell; `.bashrc` returns before
  `mise activate`) finds node, fzf, rg, nvim. Takes effect after a Herdr relaunch.
- herdr-nvim's leftover runtime removed.
- Revive hooks installed (`doctor`: claude, codex, pi, bash).
- Revive Codex setup: `~/.codex/hooks.json` uses `herdr_revive.py` for
  `SessionStart` and `SessionEnd`. Keep the wrapper for the Autopilot hook
  doctor. Revive's own doctor only detects direct hooks and reports Codex as
  missing. The wrapper's `SessionEnd` is enabled. Codex reports `/exit` as
  `other`, so the local Revive edit clears the record only when the same
  terminal returns to a shell prompt. Verified in Herdr: `/exit` cleared the
  record, and stopping the whole test terminal kept it. If Codex alone stops
  and emits the same event while the shell survives, Revive treats it like a
  clean exit. `tests/revive-local.test.mjs` also checks thread teardown while
  Codex remains open.

herdr-core keeps the PATH it started with (2026-11-09: still the pre-change
one, up 8 h), so `hc run` shells don't see mise tools until the core restarts:
Ciupaga tasks that need npm or just fail until then. `hc server restart` parks
kept terminals (agents become shells; Revive resumes only sessions started
after its hooks were installed), so do it at a quiet moment, from your own
terminal, or let the next reboot do it.

Optional, not done: `ln -s ~/.config/herdr-app/bin/hmod ~/.local/bin/hmod`;
`herdr-app do app.welcome` to show the Files and Changes buttons again
(`workspace.panels`).

## Declined

| Mod | Why |
|---|---|
| github (mrolafsson) | Installed 2026-11-08, removed the same day: it downloads the `herdr-github` release binary from GitHub on first open. |
| herdr-nvim (ChmaraX) | Installed 2026-11-08 22:32 by its installer (release bundle download), uninstalled with its own `--uninstall` the same evening: policy. |
| usage-limits (nozikov) | Installed 2026-11-08, removed the same day on request. Also: `claude -p` every 5 min would use the Keychain OAuth login; the setup token reports no rate limits. |
| quote-reply (daniel7an) | Installed 2026-11-08, removed the same day on request. |
| Agent sessions (cunderw) | Not wanted. |
| Kiosk, Telescope, Sheepdog, WASM Mods, Mission Control | Need a downloaded helper program or installer. |
| Tab bar, spaces sidebar, pane header replacements (Auto tabs, Session titles, Better *, Spaces *, Paddock, Crest, ...) | Collide with the my-tabs, my-space-folders, my-pane clones. |
| Splits Nav | mods/nav already does ctrl-h/j/k/l with nvim. |
| Desktop notifications | mods/pager covers desktop and phone alerts. |
| Automate everything, Task scheduler | Overlap the autoclaude loop and the sysup rule for recurring work. Automations (DnzzL) was declined here on 2026-11-08 for the same reason; it is installed since (table above). |
| Linear, Jira, Sentry, Vercel, Cloudflare, Kubernetes, Pokémon family | Not used. |
| Broadcast input to all panes (Sync panes) | Declined 2026-12-03: niche here, and a wrong broadcast into several agents is costly. |
| Agent bake-offs (Arena) | Declined 2026-12-03: overlap the autopilot and fast-track lanes, high upkeep. |
| Commit graph panels (Git graph and similar) | Declined 2026-12-03: history is read in the editor or the terminal. |
| Pipeline status (Pipelines) | Declined 2026-12-03: ship-it shows PR checks, and the mod stores API tokens in a file. |
| Screen pickers (Screen picker, Paul-Yuchao-Dong, and similar) | Installed 2026-12-05 and removed the same day: on-screen already picks paths, links and commands by keyboard. Its Ctrl-Q `y` key went to on-screen. |
