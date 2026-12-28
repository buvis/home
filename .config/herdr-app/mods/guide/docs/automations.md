<!-- covers: automations -->
# Automations

Automations are agent prompts that run on a schedule. You manage them in a panel or with the `herdr-automations` command.

## Filter the list

Herdr remembers the filter you select below the header.

- **All** shows the inbox, open sessions and plans together. This is the initial view.
- **Inbox** shows runs that need you and other unread runs.
- **Sessions** expands the list of open sessions.
- **Plans** shows scheduled jobs by group, including paused jobs and any schedule errors.

Changing the filter leaves all jobs and runs unchanged.

## Open the panel

1. Press `Ctrl-Q F` to show the right panel.
2. Click the Automations button in the tab bar.

The header shows Active, All paused or Scheduler stopped. The switch pauses or resumes all automations. Press `+` to make a new one.

## Inbox

The inbox lists finished runs that you did not read, and briefings that you did not review.

- Click a run to open it.
- A run that needs review opens the report.
- A run with a live terminal takes you to that terminal.
- "Mark all read" marks the runs as read.
- Failed and missed runs also send a notification.

## Automation list

- A row shows the name, the schedule and the next run.
- `▶` runs it now.
- Click a row for details.

Details page:

- Run now, Pause or Resume, Edit.
- Delete needs a second click on "Confirm delete".
- HISTORY lists past runs. A failed run can have a Retry button.
- The back button returns to the list.

## Review a briefing

1. Click the run that shows "Needs review".
2. Read the report.
3. Type feedback for the next run. This is optional.
4. Click "Mark reviewed". Later, the button is "Save feedback".

"Open terminal" goes to the run, if it is still open.

## Make or edit an automation

Fill in these fields:

- Name.
- Schedule: pick a preset, or type a cron line.
- Repo: type the folder or click "Choose…".
- Runs in: New worktree, Repo root or Existing space.
- Close workspace: close the space after a successful run.
- Agent, or a template. Model is optional.
- Prompt.
- Timeout in minutes.
- MCP config file. This is optional.

The form shows the next run times, or the problem to fix. Click Save. "Check targets", if shown, tests where the run can start.

## Runs in the sidebar

The sidebar has one Automations line. It shows how many runs are new.

- Click the line for the list of open runs.
- Click a run to go to it.
- Click `x` to close its session. Herdr asks first.

## Command line

- `herdr-automations list`: jobs and next run times.
- `herdr-automations history`: results.
- `herdr-automations run <name>`: run now.
- `herdr-automations pause <name>` and `resume <name>`.

The job file is `~/.local/.config/herdr-automations/automations.yaml`.

## Quick reference

- `Ctrl-Q F`, then the Automations button: panel
- `▶`: run now
- `+`: new automation
- Sidebar line "Automations": open runs
