<!-- covers: my-space-folders, space-switch, my-worktree, workspace-chrome -->
# Spaces and the sidebar

The sidebar shows all spaces and their agents in one list. You can sort them into folders, filter them, search them and switch between them fast.

When you jump to a space or session, the sidebar scrolls just enough to show the highlighted row. You can then scroll away. A jump leaves your search, filters and folded folders as they are.

## Sidebar header and footer

- Click the magnifier next to "Herdr" to open the picker.
- Click the sidebar button to fold the sidebar to a narrow rail, or to open it again.
- Press Ctrl-Q b to hide or show the sidebar.
- On the macOS rail, use the sidebar button at the top of the list to open it again.
- Click **Settings** at the bottom. A dot shows that an app update waits.
- Click **Add machine** at the bottom to add a remote machine.
- Set row size and helper folding in Settings > Look (**Sidebar size**, **Helpers**).
- In a narrow sidebar, search, add buttons and filters wrap onto more lines.

## Space rows

- Click a space to show it.
- Right-click a space for its menu: Rename, Copy path, Copy branch name, Worktrees, Remove worktree, Close.
- Point at a space to see its buttons: branch (worktrees, main checkouts only), **+** (new tab) and focus.
- Drag a space to move it. Drop it on a folder header to put it in that folder.
- Drop it on **Drop here to take it out of its folder** to remove it from a folder.
- Worktrees show below their main checkout.
- If no space has the main checkout, its worktrees show under a heading with the repo name.
- Click that heading to open a space on the main checkout. Drag it to move the group to a folder.
- A space without a name shows the name of the repo of its first terminal. Two spaces in one repo thus show the same name.
- Two spaces that show the same name merge without a click when they are one place of work.
- One place of work: all terminals of both spaces are in the same repo (else in the same folder).
- A space with a name that you gave also gets a space without a name that shows this name. All terminals of that space must be in its repo. The first terminal of the named space must be in that repo, or in a folder above it that is in no repo.
- The merge occurs one minute after both spaces are out of view, while the Herdr window is visible. It does not occur while you type in the space that moves, or while you drag a row.
- The space that moves is the one without a given name. Else it is the one that has shown the name for the shorter time, then the one with fewer terminals, then the lower one.
- Its tabs move into the other space. Your view does not change. A notification tells you, and a click on it shows the moved tabs. Programs keep running, and the empty space closes. The panes of a split tab arrive side by side. The note of a tab moves with it.
- If you go to one of the two spaces during the merge, the merge stops before the next tab. The notification says so.
- Until the merge, the lower of the two spaces has a merge button just left of the focus button. It stays visible. Click it to merge immediately. Herdr then shows the moved tabs.
- Two spaces in different repos or folders (for example two worktrees with the same name) only have the button.
- A merge that fails or stops is not tried again without a click. The reason of a failure is in the error log. If tabs moved before the failure, a notification shows where they are.
- A tab that holds a panel stays in its space. Runs of an automation do not merge.
- To keep two spaces apart, give one of them another name.
- To give a folder its own icon, add `.herdr/icon.svg` or `.herdr/icon.png` to it (this computer only).

## Agent rows

In the tree, a thin line connects a plan runner to the sessions it started in that space.
They follow your age order below the runner. If a filter hides the runner, matching sessions stay visible.
Handoffs between sessions never add another level.

If tab names repeat, the tree shows the session name beside the tab name when available.
Point at the tab name to see a generated plan ID. It takes no space on the row.
In a narrow sidebar, point at a step number to see its full name.

- Click a row to go to the agent. The icon at the start identifies the session.
- Right-click a row to pin or unpin it. A pinned agent stays in view when a filter hides its state.
- Point at a row and click **i** to see its folder, branch, state and last message.
- Point at a row of an agent that is not working and click the hourglass to mark it as waiting.
- Click the hourglass on a waiting agent to end the wait. New work also ends it.
- Helpers without a separate tab start folded in the buvis layout. Click the chevron to show or fold them. The badge counts helpers in the most urgent state. A helper that needs you opens the group.
- Click a helper to go to its pane. A helper without a pane opens in a peek window.

Marks: spinner (working), **!** (blocked), dot (done), ring (idle), hourglass (waiting), **?** (its step or PRD is done, but it still asks you something). Idle marks are faint. A done mark fades as it gets older. While the session of a `plan-runner` is blocked, the runner shows the hourglass, not the spinner.

A loop (`autoclaude`, `autocodex`, `plan-runner`) has **↻** before its name. Its row is working while the loop runs. When an autopilot loop stops, the row stays and shows how it ended:

- Done: the loop finished all its work.
- Blocked: the loop stopped for another reason (paused, failed or killed). It needs you.
- The row goes when you have been on its pane and left it, or when you press Enter at its "loop stopped" prompt.
- A loop that you stop with Ctrl-C while it is in front leaves no row.
- A loop that runs behind the prompt always leaves a row when it stops. This is a loop in an older shell, or one that you left with **q** in tracon.

## Folders

- Click the folder-plus button in the header to make a folder.
- Click a folder header to fold or open it. A folded folder counts spaces in the most urgent state. Each space counts once, even with several agents.
- Drag a folder header onto another folder to change the order.
- Point at a folder and click **+** to make a space in it.
- Point at a folder and click the focus button to show only that folder.
- Right-click a folder for colors, **New space here**, **Edit folder** and **Delete folder**.

In **Edit folder**:

- **Name** and **Icon**: the icon is an emoji or a picture file path.
- **Start new spaces in**: the folder for new spaces.
- **Collect spaces from**: comma separated names or paths, for example `my-project, ~/code/client-*`.
- Press Enter or click **Save**. Press Esc or click **×** at the top right to close without saving.

**Automations** stays above the list as you scroll. Open it to see the failed or missed runs and reports to review that its badge counts, followed by open sessions. Click an attention row to open the Automations inbox. When no item needs you, the badge counts working sessions. Right-click the heading and choose "Open Automations panel" for the full panel.

The outlined counts at the top filter the list. Point at a plain count beside a heading to see the totals by state. Blocked comes first, then done, working, idle and waiting.

## Machines

A machine header shows when a remote machine has spaces that are not in a local folder.

- Click the header to fold the machine.
- Use its folder-plus button to make a folder there, and **+** to make a space there.

## Filters

- The first header button switches between the tree and the flat agent list.
- The second button switches between youngest first and oldest first. It also sorts **Needs you**, which shows the longest wait first until you click the button.
- Click the funnel to pause the state, age and program filters and hide both filter rows. Click again to show the rows and resume with the same settings. Right-click to reset the filters.

In the filter row:

- Click a state (blocked, done, idle, working, waiting) to hide or show it.
- Right-click a state to show only that state. Right-click again, or click **Back**, to return.
- Click the clock to hide agents older than 4 hours. Right-click it to show only those.
- A third row has one chip for each agent program (Claude, Codex, Kiro and so on), with its count. Click a chip to hide or show that program. Right-click it to show only that program. Middle-click it to mark the agent unavailable: its chip gets a red border, and the plan runner and drive-autopilot start no session on it. Middle-click again to clear the mark. `node ~/.config/herdr-app/bin/agent-off.mjs list|off <agent> [hours]|on <agent>` does the same from a terminal.
- Program buttons wrap onto another line when space is short. If a mark cannot be saved, Herdr logs the error and reads the marks again.
- Click **×** to show all states, ages and programs. This leaves availability marks unchanged.

At first, working and waiting agents are hidden. The agent you are on always shows. When a filter would hide it, its row is dim.
While a filter is on, the tree hides spaces with no matching sessions. It keeps the current space, the spaces in a focused project, and the checkout above any visible worktree. Pause the filters to show spaces that the filters hid.
A live agent program or revived agent session with no status report shows as working until it reports a state.

The flat list groups agents by state. Each row shows the space above the session name, even when the list scrolls. Long names keep both ends. Point at the row and click **i** below the age to see the full names. Click the row to go to the agent. Right-click to pin it.

## Search

- Press Ctrl-Q / or click the search box.
- Type words. The list keeps only items that have all words.
- Search by space name, repo, branch, machine, folder or agent title.
- Search by state: `idle`, `working`, `blocked`, `done`, `waiting`, `pinned`.
- Search for `loop` to find autopilot loops in the list. The states and the clock still apply. To find loops at work, show the working state first.
- Press Enter to go to the first result. Press Esc or click **×** to clear.

## Focus and move through the list

- Point at a heading or space to show the focus button near the right edge, just left of the fold arrow. In a heading it takes the place of the badge. On a space, click it to show only that space and its worktrees.
- Point at **Warrants**, **Needs you**, **Loops** or **Automations** and click the focus button to see only that section.
- Click **Show N more** to see all items in **Warrants** or **Needs you**. Focus also expands **Loops** with its state filters. When the last row goes, the usual sidebar returns.
- Click the **Focusing** bar or its **×** to show all again.
- Press Alt-Up or Alt-Down to go to the previous or next space in the list.
- Ctrl-Shift-PageUp and Ctrl-Shift-PageDown do the same.
- Press Alt-Shift-Up to fold all folders except the current one. Press again to open all.
- Press Ctrl-1 to Ctrl-9 to select a space by number.
- Press Cmd-N for a new space.

The list keys need a visible sidebar.

## Warrants

- Send a message in the session to question a request. The sidebar, tab and pane show the working ring while the agent responds. The request stays in **Warrants**. If the agent stops and the request is still open, the blocked mark returns.
- The amber shield counts requests. The sidebar shows the space and session. Point at the row for the reason, program, age and ID. Click **Review** to compare the agent’s reason with the local check. Click the space and session at the top of the dialog to go to the source tab.
- Before a request shows, a model answers two questions: does the command do what the agent said (**Purpose**), and how much harm can it do (**Risk**: low, medium or high). The risk is rated apart from the purpose, because an agent can honestly say it will do harm. Commands that delete the home folder, force push, throw away work, read keys, run downloaded code, touch the sandbox or warrant, or erase a disk are always high, whatever the model says. The card is green (**Looks safe to approve**) only when the purpose matches and the risk is low, yellow (**Approve with care**) for medium or unclear, and red (**Check closely before you approve**) for high or a mismatch. Until the check ends, the session stays working, and no row, mark or notification appears. The first local check starts the model server (Qwen3.5 9B on port 8084) and can take a minute. If no check ends within 3 minutes, the request shows anyway and the dialog checks it again.
- A machine that cannot run the local model (not an Apple silicon Mac with 16 GB, or no `llama-server`) asks Claude Haiku 5.5 through Kiro, then Claude Haiku through Claude Code. So does a Mac when the local model fails. A route at its usage limit is skipped. The command and script then leave this computer. The dialog says which model answered.
- The model reads text that the agent wrote, so its verdict is advice. An answer without a risk rating is never green. It cannot see staged changes. Long commands and scripts it cannot read never get **matches**.
- When the model cannot answer, the dialog shows why and falls back to the keyword check. That check looks for keywords in the command and small scripts in this checkout’s `docs/dev/tmp`. It can miss changes or flag words in comments. No check approves a request.
- Click **Continue to PIN** for a local request. The review stays open until Warrant reports that the prompt is ready. If the prompt fails to open, retry or copy the host command.
- Check the ID, folder, command and file contents in Warrant. Enter your PIN only at its prompt. The digits stay hidden. When execution starts, the PIN prompt closes and the request leaves **Warrants**. The session shows work until the command finishes.
- Close the prompt or press Ctrl-C in it to leave the request pending. The copy icon at the bottom left of the review dialog copies the host command, so you can review in a separate terminal.
- For an obsolete request, click **Reject** in Herdr. In Wicket, type **y** at the rejection prompt or press Enter to cancel. Neither action asks for a PIN.
- On the phone, Wicket checks the request again when you select it. It skips requests under review by the local model and commands already running. A normal approval opens the full Warrant review and shows the command result on the phone.

## Needs you

- The red frame stays visible even when the list is folded. Click the bell heading to fold or open the list. Herdr remembers your choice. The badge counts items even when folded. It shows **!** for blocked agents or **?** when only Decisions remains.
- **Needs you** at the top lists blocked agents. Click a row to open the same dialog for questions and blocked sessions. A helper without its own tab shows as `parent › helper`. A blocked helper of a working agent comes here only after 5 minutes. Plan runner sessions come at once.
- The sidebar shows one item. Questions come first. Click **Answer** to open the question. Point at it for the step number.
- If only **Decisions (n)** appears, click it to open the inbox. On the rail, click **! n**.
- When the Plan panel says **Answer in its tab**, click the step in **Needs you**, then **Open session**. Alt-Shift-Down goes there too when that step is next. You can still open the runner from its tab.

## Loops

The **Loops** block below **Needs you** shows one line per loop in the states you select. Hide **Working** and **Waiting** to remove those lines, including loops with no tab. If no lines match, the block disappears. Search, the clock and space focus do not change this block. The rail does not show it.

- The badge counts only loops in the most urgent state. Blocked comes first, then done, working, idle and waiting. One finished loop and four working loops give a blue dot and **1**. Point at the heading for all counts.
- A line shows the space, age and state. A custom tab name also appears. Point at the line to see the launcher name when available.
- The line of the loop that you are on is highlighted.
- A loop that you put to wait shows the hourglass. It comes last. Point at the hourglass to read what the loop waits for. To end the wait, click the hourglass on the row of the loop in the list.
- Click a line to go to the pane of the loop.
- A loop without a pane shows its repo and **no tab**. This occurs when you close its pane while the loop runs, or when the loop starts outside Herdr.
- A loop shows its repo and **shares a tab** when another program has the row of its pane. Click the line to go to that pane.
- When a loop without a pane stops, its line stays and shows how it ended. Click the line to remove it.
- The block shows 8 loops. With more loops, a line shows the number of the others, for example **+2 more**. Click that line to show all loops. Click **Show fewer** to show 8 loops again.
- Click the heading to fold the block. The badge stays visible.

## Space switcher

- Press Ctrl-Q Tab to go to the space you used before. Press again to come back.
- Press Ctrl-Q Shift-Tab to see cards of the last ten spaces.
- Move with h j k l, the arrows, Tab or Shift-Tab.
- Press Enter or click a card to go there. Press Esc to close.
- A card shows the state, tab, branch, agents and the last lines of one terminal.
- Spaces you did not visit yet come after the visited ones.

## Worktrees

A worktree is a second checkout of a repo on its own branch.

Open the dialog from the branch button on a space, the space menu (**Worktrees**) or the **+** tab menu.

- Type to filter the list, or type a new branch name.
- Press Up or Down to choose. Press Enter or click to open.
- An existing checkout opens its space, or gets a new one.
- Choose **+ New worktree** to create the branch from the current HEAD and open a space.
- Press Esc to close.

New checkouts go to `~/.herdr/worktrees/<repo>/<branch>`, unless settings.json names another directory.

To remove one, right-click its space and choose **Remove worktree**. Press Enter to confirm.

- This closes the space and deletes the checkout folder. The branch stays.
- The dialog warns you about uncommitted changes and unpushed submodule commits. These are lost.
- A locked worktree and the main checkout cannot be removed.

## Quick reference

- Ctrl-Q / : search the sidebar
- Ctrl-Q Tab : previous space
- Ctrl-Q Shift-Tab : recent spaces
- Ctrl-Q b : sidebar on or off
- Alt-Up / Alt-Down : previous or next space
- Alt-Shift-Up : fold other folders
- Alt-Shift-Down : next agent that needs you
- Ctrl-1..9 : select space
- Cmd-N : new space
