<!-- covers: tab-notes -->
# Plans and notes

The Notes panel shows the plan of the current branch as a checklist. Outside a project, it holds a note for the tab. Agents and you edit the same file.

## Open and close

- Click the **Notes** icon at the left of the ship-it strip.

The header says "Plan" in a project, else "Notes".

## Where the plan is

- File: `docs/dev/project-management/plans/next-<branch>.md`. A `/` in the branch name becomes `-`.
- With no branch, the file is `next.md`.
- Outside a project, the note belongs to the tab. It is deleted when the tab is gone.
- Each change in the panel commits the plan file alone.
- For the full format, see `docs/worktree-plan.md`.

## Steps

- Click the **box** to mark a step done or open. The current mark moves to the next step.
- Click the **number** of an open step to make it the current step.
- An arrow and the accent color show the current step.
- The **page icon** shows or hides the details.
- The **copy icon** copies the step with its details.
- The **pencil** opens the editor.

## Run a step

- Click the **play icon** of an open step. The agent picker opens, the same one as in Runway, Issues and Pull requests.
- Choose an agent: click it or press its digit. It starts in a new tab, in the space of the checkout. With no space there, a new space opens.
- The agent gets the step and its details as its task. The first line names the plan file and the step.
- **No sandbox** is a switch in the picker (`s`). It is off each time you open it.
- A finished step has no play icon. A tab note has none.

## Edit a step

- Change the title and the details.
- **Check** saves. `Enter` in the title or `Cmd-Enter` in the details also saves.
- **x** or `Esc` cancels. After changes, the first `Esc` warns and the second one drops them.
- Arrows move the step up or down.
- The trash icon deletes the step and its details.

## Add and edit all

- Type in **Add a step** at the bottom and press `Enter`.
- The **Text** button (local repositories) edits the whole file. Save with the check icon.

## Warnings in the panel

- **N commits since the plan changed**: the plan may be old.
- **N format problems**: hover to read them. **Fix** repairs them.
- **Ask agent**: shows when an idle agent works in this checkout. It sends a prompt about the plan.
- **not committed**: click **Commit**.
- **This tab has an old note**: click **Move into plan**.

## Command line

Agents and you can use `node ~/.config/herdr-app/bin/plan.mjs`:

- `show`: print the plan.
- `done [N]`: mark a step done.
- `point N`: set the current step.
- `add "text" [--before N]`: add a step.
- `check` and `fix`: test and repair the format.

It does not create a plan.

## Notifications

A completion notification includes the current step. Settings, Look, Plan reminders adds warnings about an old, uncommitted or badly formatted plan.

## Quick reference

- Notes icon: open the plan.
- Box: done. Number: current. Pencil: edit.
- Play icon: run the step in a new agent session.
- Add a step: type, then `Enter`.
- One step per line, at most 100 characters.
