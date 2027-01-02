<!-- covers: my-agents, attn-next, harpoon, recall, revive, muster, reaper, agent-summary -->
# Agents

These tools help you find the agent that needs you, return to places you used and bring back lost sessions.

## Agent states

- **Working**: the agent is busy.
- **Blocked**: the agent waits for your answer.
- **Done**: the agent finished and you did not look yet. In the sidebar it stays done until you leave it.
- **Idle**: the agent can take new work.
- **Waiting**: you marked it as waiting for something else. It does not count as needing you.

## Walk the agents that need you

- Press Alt-Shift-Down to go to the next agent that is blocked or done.
- The current project comes first. Then comes the project with the longest wait.
- Press again to continue. A notice tells you when no other agent needs you.
- The command palette name is **Next agent that needs you**.
- Press Cmd-] or Cmd-[ to go to the next or previous agent in list order.

The sidebar must be visible for Alt-Shift-Down.

## Agent switcher

Press Ctrl-Q a. The switcher sorts blocked, done, working, then idle when an agent is blocked or done.

- The first agent that needs you is selected, or the next one in order.
- Up and Down move, Enter or click goes, Esc closes.
- Cmd-Shift-J and Cmd-Shift-K also move. Release Cmd to go.

## Decision inbox

Agents can send you questions that need judgment. They do not block a terminal.

- Ask an agent to "use the decision inbox".
- A notice says **Decision requested**.
- Click **Answer** under **Needs you**, or run **Decisions** from the command palette.
- When the plan runner asks how to retry a step, read the question first. Click **Show details** for the full note that came with it.
- For a saved repair plan, **Use this draft** can fill an empty reply box. Edit the text before you click **Answer**. The draft stays local until you send it.
- Use the arrows to move between saved questions and the sessions listed when you opened **Needs you**.
- A live terminal takes your keystrokes directly, including Esc. Respond to the prompt there. Click **×** at the top right to leave the terminal running or **Open session** to switch to its tab. If Herdr cannot show the terminal, the dialog shows the available status.
- To answer, click an option, or type your own words, or do both. Then click **Answer** or press Cmd-Enter (Ctrl-Enter). A click on an option sends nothing yet.
- To leave a saved question for later, click **×** or press Esc. Each question keeps what you chose and typed until Herdr restarts or the mod reloads.
- When the question belongs to an open session of a plan, Herdr types your answer in the tab of that session. When the session asks for a permission, give that first in its tab.
- The **copy icon** of an option copies its command.
- The header shows the space in its sidebar color, the tab and the plan step when available. The line above the reply box says who receives your answer. Click the header name to show that session. The question stays in the inbox.
- To delete a question, click the red **trash icon**, then **Delete question**. The agent gets no answer. Click **Keep it** to cancel.

Grant permissions only at the tool’s own terminal prompt.

## Harpoon (marks)

A short numbered list of the places you use often. It works across spaces and tabs.

Press Ctrl-Q g. Then:

- **a**: mark what has focus now.
- **1** to **9**: jump to that mark.
- **j** / **k** or arrows: move. **g** / **G**: first or last.
- **Enter**, **l** or click: jump.
- **J** / **K**: move the mark down or up.
- **d**, **x**, Backspace or Delete: remove the mark.
- **q** or Esc: close.

A mark shows **gone** when its terminal ended.

## Recall (recent items)

A search window for recent spaces, tabs, panes and agents.

Press Ctrl-Q e. Press it again to close.

- Categories: All, Spaces, Tabs, Closed, Panes, Agents, Clues.
- Click a category, or press Tab and Shift-Tab.
- Type to search. Press Up / Down or Ctrl-P / Ctrl-N to move.
- Press Enter or click to open.
- Press Esc to clear the text, then to close. Ctrl-C closes at once.
- Drag a column edge to resize it. Double-click the edge to reset it.
- In **Agents**, press Ctrl-S or click to sort: Recent, Priority, Grouped.

**Closed** reopens shells and resumes saved agent sessions by ID. Recall can use the homes that `run-agent` manages for Claude Code, Codex and Copilot. If a session cannot resume, Recall shows the reason and keeps the entry in **Closed**.

**Clues** finds a pane by what it runs or shows.

- Start with `cmd `, `ssh `, `file `, `term `, `port ` or `pid ` to narrow the search.
- Start with `.` to search only the pane text.
- Example: `port 3000` finds the pane that listens on port 3000.

## Revive (sessions)

Revive records agent sessions and brings them back after a reboot or a core restart. It works on this computer only.

Press Ctrl-Q m r.

The focused terminal card:

- **F**: fork the session to the right. **D**: below. **T**: new tab.
- **Enter**: resume a lost session.
- **Remember**: record a running session that has no record.

Other sessions:

- Click a row to go to its terminal.
- **Resume** restarts a lost, interrupted or failed session.
- **Auto** turns automatic resume on or off for that terminal.

Press **R** to refresh and Esc to close. Not all agent types can fork.

If the footer says setup is not complete, check your setup notes (GALLERY.md) before you click **Install**.

## Muster (automatic)

Muster has no window. Every 10 minutes, while the window shows, it records running sessions that Revive missed. A warning names what it recorded. Find it in the notification log.

## Reaper (automatic)

Reaper has no window. Every 5 minutes it ends phone `hc attach` sessions (Moshi) that have no viewer. It acts only while you are at this computer. Terminals keep running.

## Finished sessions (automatic)

A workflow handoff gets its own tab. If a plan agent starts without a tab or space, Reaper checks whether it can run after its parent exits. It restores the tab only when one local space has a pane in the same folder. **Send back** parks a restored session again.

Ordinary helpers open in a floating preview. **Finished** means the agent completed a turn. Closing the preview leaves the terminal running.

The Plan panel, wicket and the runner tell each session to run `/close` before its final report. A successful end-of-step check requests a Herdr review. Herdr checks requests every 5 seconds while the window shows. It checks other finished tabs every 5 minutes.

- The tab name starts with ☰. Herdr puts ☰ on a session that works on a step of a plan.
- Herdr checks a session when it reports completion, when the original plan shows a tick, or when the step's PRD reaches `prds/done`. A missing tick alone does not keep a finished session open.
- A handoff also counts when an independent successor starts. The session can name it under `Waiting:`, or the runner can start the next session for the same step. Herdr leaves the runner's current session and parallel workers alone.
- The report asks nothing of you.
- The tab is out of view. If the last turn has a verified `/close` request, Herdr can start the review right away. Otherwise the session must be quiet for 10 minutes.
- The session has no background command, subagent or scheduled wake-up. Herdr checks for jobs under the ChatGPT Node helper, the Codex code host and the Kiro agent server. These helpers alone can stay running while Herdr closes the tab.
- Herdr asks the session to run `/close` again, read-only. Only a fresh receipt with a matching checker call and result closes the tab. A refusal keeps it open. If the check came before the step or PRD finished, Herdr checks again after completion.
- Herdr can check local Claude, Codex, Copilot, Pi, and Kiro V3 transcripts. A session without a verifiable record stays open. Recall reopens a Kiro conversation by its saved ID.

Enter `$close` or `/close` on its own to request closure of the current tab. Herdr verifies that you entered the command, runs the same read-only review and can close the tab while it is in view. You can also ask **Can I close this session?** for a verdict. **SAFE TO CLOSE** means you can leave. **KEEP OPEN** gives the reason.

For a tab without ☰, only your standalone close command starts a review for closure.

A space never closes. When the last tab of a space closes, a shell takes its place.

A notice names each tab that it closed. Find it in Recall (Ctrl-Q e) under **Closed**. A reopened tab loses ☰ and stays open.

A finished session that still asks you something stays open. Its row in the sidebar shows **?**. Point at the mark to read the question.

- To keep a session open, pin it, mark it as waiting, or remove ☰ from the tab name.
- To see what keeps each finished session open, run `node ~/.config/herdr-app/bin/close-finished.mjs`. This command asks and closes nothing.
- Add `--requested` to check recent close requests on regular tabs and plan tabs.

## From the phone (wicket)

Connect to this computer from the phone (for example with Moshi) and select a plain shell. The list opens by itself on a narrow screen. On a wide screen (the phone on its side), run `wicket`. Esc in the list gives the shell.

The list has the folders of the sidebar, in the same order. In a folder, each project has a heading, and the agents of its worktrees are under it. The same agents are hidden at first as in the sidebar (working and waiting). Shells are hidden too. The top says how many are hidden.

- `+ New session or shell`: select a space or a repo, then an agent or a shell. It starts in the top folder of that checkout or worktree. It opens as a Herdr tab and on the phone. The view on this computer does not change.
- `Warrant (N)`: shows the requests that wait for you and asks for your PIN.
- `!` is blocked, `●` finished and you did not look yet, `○` is idle, `◐` works, `…` waits for something else, `$` is a shell, `★` is pinned.

Keys (all are on the key bar of Moshi):

- Up, Down, Enter: open an agent. On a heading, Enter puts the focus on that folder, project or state: the list shows nothing else.
- Right arrow on a project: open its Plan, Runway or Ship panel, start a session or a shell in it, or focus it.
- Right arrow on an agent: open the panels of its worktree, pin it, start a session or a shell in the same place, or focus its project or folder. A pin is the pin of the sidebar.
- To rename an agent or shell, press Right and select **Rename session**. Edit the name and press Enter. Esc or a blank name keeps the old name. This changes the Herdr tab for all panes in it. The option appears only when the Herdr window is open and the session has its own tab.
- Tab: the filter. Enter switches a state on or off, the right arrow focuses that state. Here you can also group by folder or by state, change the order, and hide what is older than 4 hours. The phone keeps its own filter.
- Type a part of a name to search. A project, a folder and a state (`idle`, `done`, `pinned`) are also found. If nothing matches, Enter also searches what is hidden.
- Esc: goes one step back. In the full list it ends wicket.
- Ctrl-Q on the phone, Ctrl-\ on a computer: leaves a terminal and goes back to the list. The terminal keeps running. The top of the list shows the key.

An agent that you looked at on the phone does not count as "needs you" here.

To start something new, the Herdr window must be open on this computer. The list does not refresh by itself: open and leave a terminal, or run `wicket` again.

### Plan, Runway and Ship on the phone

Press the right arrow on an agent or a project, then select a panel. Enter opens a row, Esc goes one step back.

- **Plan**: the steps of the worktree plan, at the current step. On a step, Tab marks it done or opens it again. The right arrow runs it with an agent that you select. Enter opens the step. There you can edit its text, move it, delete it, make it the current step, or add a step before it. Enter on a line of the details changes that line. A step that waits says what it waits for. The row `Check the wait:` shows its command: Enter runs the command in the agent sandbox and shows the result. `End the wait` removes the wait. The plan shows how many steps wait. Each change is committed, as in the panel here.
- **Runway**: the PRDs, specs and ideas of the project. Enter shows the text and the ways to start it. A parked PRD can go back to the backlog.
- **Ship**: the pull request of the branch, its checks and review threads. You can merge it, ask an agent to create it, and remove a merged worktree. The merge and the removal each have a second screen.

Before a merge, a removal or the deletion of a step, the screen starts on a line that does nothing. Move down to the action, then press Enter. A key that changes or starts something has no effect in the first 0.6 seconds of a new screen, because the phone does not show the screen yet.

To edit, change the text and press Enter. Esc keeps the old text. A line of the details without text is removed. A text is one line of at most 998 characters: do not paste more lines.

A session starts only after you select the agent. The screen shows the folder and the first words of the task. If the agents get different words, each agent shows its own.

These stay on this computer: make a worktree from a card, Implement for the full backlog, "All repos", and answers to review threads.

Limits on the phone:

- The panels run in the sandbox of the agents. Commits and merges have the name and the GitHub account of the agents.
- A plan that the sandbox cannot write is read-only.
- A worktree with files that the sandbox protects (for example `.claude/settings.json`) cannot be removed. The phone tells you this before it removes something.
- Ship reads GitHub only. The sandbox hides the Bitbucket login.

## Agent summary

See what each agent did since the last summary.

Press Ctrl-Q A.

- Each open sends up to 4,000 characters of terminal text per changed agent to a Claude Haiku model.
- **New** cards have a fresh summary. **Old** cards show the last one.
- **Needs you** shows the question the agent waits on.
- Click a card to go to the agent.
- Click outside the panel or press Esc to close.

If you close it while it runs, the next open asks again.

## Quick reference

- Alt-Shift-Down : next agent that needs you
- Cmd-] / Cmd-[ : next or previous agent
- Ctrl-Q a : agent switcher
- Ctrl-Q A : agent summary
- Ctrl-Q g : Harpoon marks
- Ctrl-Q e : Recall
- Ctrl-Q m r : Revive
- Palette "Decisions" : decision inbox
- `wicket` in a phone shell : agents, new sessions and warrant
- Right on a session in `wicket` > Rename session : change the Herdr tab name
