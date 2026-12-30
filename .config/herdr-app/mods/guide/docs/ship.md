<!-- covers: ship-it, ship-it-prs, ship-it-issues, ship-it-review, ship-it-file, ship-confirm -->
# Ship it: pull requests and issues

The ship-it strip is the row below the tabs. It follows the focused pane. It shows the folder, the changes, the pull request and the buttons to open the panels.

## The strip

Left side, from left to right:

- **Notes icon.** Click to open or close the Notes panel.
- **Folder button** (repository name, or "Files"). Click to open or close the Files panel. Right-click to copy the path or the branch.
- **Work button.** Shows the uncommitted files and lines, or the branch changes, or "clean". Click to open or close the Changes panel.
- **Conflicts, threads, review label.** Click any of them to open the review.

Right side:

- **Checks.** Counts of checks that pass, fail or run. Click to open the Checks tab.
- **Runway, Issues, PRs.** Click to open or close that panel. The number is the count of items.
- **PR button.** Shows the number and the state. A red triangle means conflicts. An amber triangle means another block. Hover to read the reason. Click to open the review.
- **Create PR.** Shows when the branch has no pull request.
- **Ship.** Merges the pull request.

A second click on the button of the open panel closes the panel. In a narrow window, scroll the strip sideways.

## Create PR

- On GitHub, an idle or done agent in the checkout gets the task. Click the message to watch it.
- With no such agent, the first installed agent starts in a new tab.
- The agent commits uncommitted changes, pushes and creates a **draft** pull request.
- On Bitbucket and GitLab, or with no agent, the branch is pushed and the web form opens.

## Ship and Clean up

- Ship is off when the pull request cannot merge. Hover to read the reason.
- Click Ship. Read the warnings in the dialog. Confirm within 120 seconds.
- The dialog recommends the walkthrough. **Read walkthrough** opens it for this pull request and merges nothing. The writing starts by itself. Click Ship again after it.
- A repository on another machine has no walkthrough button.
- The method is squash if allowed, else merge, else rebase.
- After the merge, **Clean up** shows for a linked worktree.
- Clean up removes the worktree, the local branch and the **remote branch**. It also closes the space and its terminals.
- Clean up stops if files are not committed or the worktree is in use. It keeps a recovery ref under `refs/archive/ship-it/`.

## Pull requests panel

Open it with the PRs button.

- **This space** or **All spaces** selects the scope. The arrow button refreshes.
- Filters in This space: All, Mine, To review. "Load 10 more" shows more.
- Click a row to show or hide its details. An open row shows its full title.
- Click the `#number` to copy the link.
- Each row has a dot with its status. The first that applies: **On hold**, **Checks failing**, **Changes requested**, **Checks running**, **Draft**, **Review required**, **Approved**, **Checks passed**, **Open**.
- **On hold** is a label named `blocked`, `on hold` or `on-hold`. The title also has a badge. Bitbucket pull requests have no labels here.
- While checks run, a bar shows how many are finished.
- The worktree icon goes to the space, opens the worktree or creates it.

In the details:

- The **Review** button opens the agent picker. Click the model or effort to change it for one start. Click a row or press its digit. "No sandbox" is a switch in the picker (`s`).
- The agent starts an independent review in a new tab. It does not change or post anything.
- On GitHub, for a branch in the same repository, there are also **Address comments** and **Fix checks**. Each opens the same picker and starts that fix.
- A fix makes local changes only. It does not push or comment.
- The same fix with the same agent, model and effort again goes to the agent that already runs. A fix with "No sandbox" has its own agent and tab.
- The next button is **Space** (go to the space of the worktree), **Open** (open the worktree as a space) or **Worktree** (create it). The branch that is checked out here has none.
- The last two buttons open the pull request in the browser and copy its link.

All spaces:

- Filters: Open, To review, Failing checks.
- Click a title to open the browser. Click the folder icon to go to the repository space.
- The list excludes GitLab and shows at most 50 pull requests per repository.

## Issues panel

Open it with the Issues button. It supports GitHub, GitLab and Bitbucket.

- Filters: All, Assigned to me. "Load 15 more" shows more.
- Each row has a dot with its status: **On hold** (the same labels, with a badge), **Assigned** or **Open**.
- Click a row to see its full title, text, labels and worktree. Click `#number` to copy the link.
- **Solve** opens the same agent picker. Its model and effort apply to this issue session.
- With no worktree, a dialog asks for the branch name. The agent then starts in a new tab.
- **Worktree** or **Go to worktree** starts no agent.
- Other buttons open the issue in the browser or copy the link.

## Review panel

Open it with the PR button, the signals or the Checks button. Click in the panel before you use keys.

Keys:

- `1`, `2`, `3`: Overview, Files, Checks.
- `r`: refresh. `o`: open in the browser.
- `Esc`: close the drawer or log, or leave a text box.
- `Ctrl-Enter` or `Cmd-Enter`: post a comment or reply.

Overview:

- Click `#number` to copy the link. Click a branch to copy its name.
- Click the checks chip to see the checks.
- Click a conflicted file or an open thread to see it in Files. "Copy details" copies the conflicts.
- Write in the comment box, then click **Comment**.

Files (the diff includes uncommitted changes):

- `j`/`k` or arrows: next or previous file. `n`: next file not viewed.
- `v` or **Viewed**: mark the file. The mark clears when the file changes.
- `e` or **Open**: show the whole file in a read-only pane. The pane follows edits.
- Click a line that has a badge, or "N threads", to open the threads.
- In the thread drawer, reply, resolve or reopen.
- A yellow dot means uncommitted changes. A, M, D mean added, modified, deleted.
- Very large diffs are cut at 1500 lines and 1000 files.

Checks:

- `j`/`k`: select. `Enter`: show the failed log or open the link.
- Click a failed check to read the end of its log.
- **Re-run failed** runs the failed checks again.

## Quick reference

- PR button: review. Ship: merge. Clean up: remove worktree and branches.
- PRs button: list, review and fix pull requests with agents.
- Issues button: Solve an issue in its own worktree.
- Review keys: `1 2 3 r o j k v n e Esc`.
