<!-- covers: reviewer, walkthrough -->
# Review changes

The Changes panel shows your diff. You can comment on lines, send the comments to an agent and commit. The Walkthrough lets a model explain a diff step by step.

## Changes panel

Open it with the work button in the ship-it strip.

Scope (the box in the header):

- **Uncommitted**: working tree against HEAD.
- **Last commit**: the last commit plus uncommitted changes.
- **vs base**: all changes of the branch.
- Or select one commit from the list.

Comments are saved per scope.

Files and diff:

- Click a file to show its diff. Click it again to close it.
- Click "N unchanged lines" to show them. The fold icon in the header shows the whole file.

## Comment and submit

- Click a line to comment. Click another line to make the range larger.
- Click a highlighted line to clear the range. Click a `@@` header to select the hunk.
- `Enter` adds the comment. `Shift-Enter` starts a new line. `Esc` cancels.
- The bubble icon on a file row comments on the whole file.
- Click a comment to edit or delete it.
- **Submit review** sends all comments to an agent.
- **Discard** deletes all comments of this scope at once.

## Ask about the diff

- Right-click a line or a `@@` header to ask about it.
- With no comments, **Ask about diff** asks about the open file.

In the send dialog:

- Choose the agent in **To** and add a note.
- `Enter` sends. `Esc` closes.
- If the agent is busy, the first click shows "Send anyway".
- With no agent, **Start agent** starts one in a new tab.

## Commit

- Type a message at the bottom. Press `Enter` or click **Commit**.
- Warning: Commit stages **all** files (`git add -A`), then commits.

## Walkthrough

Open it with `Ctrl-Q` `m` `w`, or "Walkthrough" in the command palette. It opens as a dialog. It works only on this computer. It explains the code and does not judge it.

Choose what to read:

- Uncommitted, Staged, Unstaged, Branch, Commit, Pull request or Last turn.
- Pull request needs `gh` and GitHub.
- Last turn needs the turn hooks, or recording for agents without hooks. The panel shows the steps.

Choose how it is written:

- **Task**: found from your prompts, the PR text or the commit message. You can write your own or turn it off.
- Backend (Claude Code, Codex or pi), model and language. Codex sends the diff to OpenAI.

Click **Generate**. The diff goes to the model. The work runs in the background, so you can close the dialog. **Cancel** stops it.

- Opened from Ship's **Read walkthrough**, it reads that pull request and Generate starts by itself.
- While it opens, it names the step that runs, for example `Reading the diff…`.
- A step with no answer after 40 seconds shows an error. The error names the command that did not answer. Click **Try again**.
- Autopilot run records (`docs/dev/project-management/autopilot/`) count as generated files. They are listed and not sent to the model.
- A very long line is cut on screen after 600 characters.

## Read a walkthrough

- The first page is a recap with a diagram. Then come the steps, then **Not covered**.
- `j`, `n` or right arrow: next page. Next also marks the step read.
- `k`, `p` or left arrow: previous page.
- `x`: mark read or unread.
- `u`: unread steps only.
- `r`: recap. `t`: task page.
- `Esc`: close the menu or text box, then the dialog.
- In menus, use up and down arrows, then `Enter`.

## Comment from a walkthrough

- Click a code line, type, then press `Enter`.
- Choose the agent in the footer, then click **Send**. Send pastes the comments and presses Enter at once.
- Comments stay when you close the dialog. They show again for the same diff.
- Send does nothing while the agent waits for an answer. Answer it first.
- **Copy as Markdown** copies the walkthrough.
- **Post to #N** adds it to the pull request after you confirm.

## Quick reference

- Changes: click a line, comment, Submit review.
- Right-click a line: ask an agent.
- Commit takes all files.
- Walkthrough: `Ctrl-Q` `m` `w`, then `j` `k` `x` `u`.
