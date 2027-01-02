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

## Needs you

The top of the list shows only the runs that need you. A job has at most two rows there:

- its newest run, if that run failed or was missed and you did not open it;
- its newest report, if you did not review it.

A newer good run removes an old failure. A newer report replaces an older one. A report that says "nothing to do" does not ask for a review.

- Click a run to open it.
- A run that needs review opens the report. Its summary line shows below the name.
- A run with a live terminal takes you to that terminal.
- Failed and missed runs also send a notification.

## Unread

UNREAD holds all other finished runs that you did not read. It is folded.

- Click the UNREAD line to show or hide the runs.
- "Mark all read" marks these runs as read. A failure under NEEDS YOU stays.

## Sessions

SESSIONS lists the runs whose session is still open. It starts folded in **All**. A job keeps its session open when "Close workspace" is off.

- Click the SESSIONS line to show or hide the sessions.
- Click a session to go to it. This marks a finished run as read.
- `×` closes one session. Herdr asks first when the space closes with it.
- "Close 3 read" closes the sessions of the runs that you read. Click it two times.
- A run that works has no `×`. A run under NEEDS YOU stays open.

## Groups

The jobs show in groups, one line for each job.

- Click a group line to fold or open it. Herdr remembers the fold.
- The group line shows the number of jobs. At its right it shows a ring while a job runs, the number of failed jobs, or the next run.
- A job line shows the name and the next run. Hold the pointer on it for the schedule, the agent and the workspace.
- Click the green play icon at the end of a row to run the job now.
- Click a job line for details.
- A job with no group is in "Other".

Details page:

- Green actions start work. **Run now** starts one run. **Resume** restarts the schedule.
- Yellow actions change the job. **Pause** suspends its schedule. **Edit** opens the form.
- Delete needs a second click on "Confirm delete".
- HISTORY lists past runs. A failed run can have a Retry button.
- The back button returns to the list.

## Review a report

1. Click the run that shows "Needs review".
2. Read the report.
3. Type feedback for the next run. This is optional.
4. Click "Mark reviewed". Later, the button is "Save feedback".

"Open terminal" goes to the run, if it is still open.

## Make or edit an automation

Fill in these fields:

- Name.
- Group: click a group, or type a new name. Leave it empty for "Other".
- Schedule: pick a preset, or type a cron line.
- Repo: type the folder or click "Choose…".
- Runs in: New worktree, Repo root or Existing space.
- Close workspace: close the space after a successful run.
- Agent, or a template. Model is optional. A template brings its own model: the list then shows "agent default" for that job.
- Prompt.
- Timeout in minutes.
- MCP config file. This is optional.

The form shows the next run times, or the problem to fix. Click Save. "Check targets", if shown, tests where the run can start.

## Jobs that save a report

Herdr sends the task when the launcher is ready. The launcher checks the folder, template and full message before it runs a scheduled job. If these differ, check the job and template before you retry.

The backlog review counts each repo's PRDs in the last Postup collection. It skips repos reviewed in the last 28 days. The first eligible repo wins a tie. Check the files in that repo for the current count.

A job gets a report to review when its prompt names its own report file: `~/.local/state/herdr-automations/briefings/<job name>.md`, written as a full path. The prompt must name no report file of another job.

- Herdr keeps a copy of each report by run.
- Your feedback goes to the next run of that job.
- The first lines of a report can say `Status: nothing to do` and `Summary: <one line>`. The first one stops the review request. The second one shows in the list.
- The Claude Code maintenance templates request these lines. The local and Kiro report jobs supply them too.

## Model choices

`agents-model-review` reviews enabled jobs each Saturday at 09:30 local time. It checks templates against the Kiro catalog and the local Codex model list. It shows 28 days of job history. Earlier runs can use a previous model. Compare Codex input, cached input and output tokens separately from Kiro credits. A dash means no sample.

- `herdr-local` runs the standup, temporary file scan, Qwen card, dependency PR report, Echo audit and Cricut backup without a model. These fixed reports display feedback verbatim.
- `herdr-codex` uses GPT-6.2 Sol at medium effort for three web briefings and four GitHub digests. The web briefings require a search and linked sources. The GitHub jobs collect data locally and skip Codex when there is no activity. The runner writes the digest and updates only its repository date after checking coverage.
- `herdr-kiro-light` uses Haiku 5.5 at medium effort for guard checks and the Gems digest.
- `herdr-kiro` uses Sonnet 5.5 at medium effort for Warden decisions and the model review. Warden gives the type of removal target when it can. Inspect temporary and withheld targets locally by timestamp.

The launcher checks commit hashes, guard failures and counts, Warden timestamps and labels, and trial choices. The review counts rejected reports and shows their measured credits separately. One report can have several errors. These checks cover specific facts. A job without checks has unknown quality.

The cost per report includes failed calls, rejected reports, retries and fallbacks. Each completed run that passes the report checks counts once. Missing measurements or no checked completions give an unknown cost. The Kiro sample average alone excludes rejected reports.

Keep the current model until repeated trials on the same inputs match its accuracy, miss no additional findings, add no false alarms and preserve permissions and checks. The review proposes up to two trials. It spends no credits running them.

These templates work only with their named jobs. The launcher collects the inputs. Kiro has no shell or file tools. A rejected or incomplete response leaves the last report in place. There is no automatic switch to Claude Code.

## Usage limits

The launcher skips agents marked unavailable and respects account and model limits from automation runs and the plan runner. Only a usage limit or an existing hold can select another route. A permission denial, login error, search failure or bad report stops the job.

- The four Kiro reports can use Codex GPT-6.2 Sol at medium effort.
- The four Codex GitHub digests can use Kiro Sonnet 5.5 at medium effort. Only the current request changes routes. The same code verifies the result before it writes a note or changes a date.
- The three web reports wait for Codex live search. The nine Claude maintenance jobs keep their tools and permissions. If Claude stops after work starts, inspect the run before you retry it.
- The six local jobs need no quota. Trials stay on the selected model.

The first run still shows **Failed**. A local login service checks every five minutes. It can start one new run after reset if the original scheduled run failed before any write or Claude tool call. A pause, a changed job, a newer run or the next scheduled time cancels the retry. Manual runs cannot add another retry.

The Saturday review lists fallback models, checks and usage separately. Look under `~/.local/state/herdr-automations/` for `quota.jsonl`, `pending/` and `retry.log`. A null reset holds that route until you confirm availability and remove that specific entry. Sidebar holds remain separate.

## The sidebar folder

Click **Automations** in the sidebar to fold or show the items that need you and the open sessions. Click an item marked **Failed**, **Missed** or **Review** to open the inbox.

A dedicated run space stays in this folder if its original terminal exits and a replacement opens in the same space. Right-click the heading and choose **Open Automations panel** for the full list and history.

If a job runs in an existing project space, that space stays in its project folder. Use the Automations panel to open the run.

- The badge counts the attention rows shown above the open sessions. A search limits the count to matching rows.
- When no item needs you, the badge counts working sessions.
- The folder shows when a run is open, or when the count is not zero.

## Daily Gita discovery

The daily shell hook `gita-discover` runs before `gita-pull`. It adds primary checkouts under `~/git/src/github.com/{buvis,doogat,tbouska}` when the folder, `origin` and GitHub owner agree. It skips worktrees, fixtures, the frozen repo and third-party clones. It keeps existing registrations and aliases.

Run `gita group ll forks` to see the forks. The group file at `~/.config/gita/groups.csv` links to `~/.local/.config/gita/groups.csv`. The discovery log at `~/.local/state/shell-hooks/gita-discover.log` lists repos that need an ownership check. Run `python3 -I ~/.config/shell-hooks/register_repos.py` for a preview.

## Weekly repo check

On Tuesday at 07:30, `repos-hygiene-all` scans `github.com`, `gitlab.com` and `.local` under `~/git/src`. A new repo needs no registration. The job compares Git's list with the folders in `~/git/src/worktrees`. It reports dotfiles separately and skips the frozen Autopilot repo.

After 14 days the job checks a worktree for cleanup. Only a clean, inactive checkout in a managed GitHub project (`buvis`, `doogat` or `tbouska`) can go. Its branch must be in both local and live remote `master`. A lock, local files (including ignored files), a plan, work in progress, an open PR, a session or an inconclusive check keeps it. For a fork, the job also checks PRs in its parent. The report flags repos without `origin`. The agent explains retained work. Its labels cannot authorize removal.

The job keeps each branch. Before removal it verifies a copy under `~/.local/state/herdr-automations/worktree-recovery/`. The report gives the folder. Read `record.json` there for the repo, path, branch and commit. To restore, run `git worktree add <path> <branch>` in the repo if the branch still points to that commit. Otherwise use `git worktree add --detach <path> <commit>`. The backup's `files` folder holds the original contents.

Run `~/.config/herdr-app/bin/check-repos` to preview the checks. Running the scheduled job with **Run now** also applies cleanup.

## Command line

- `herdr-automations list`: jobs and next run times.
- `herdr-automations history`: results.
- `herdr-automations run <name>`: run now.
- `herdr-automations pause <name>` and `resume <name>`.

The job file is `~/.local/.config/herdr-automations/automations.yaml`. The groups are in `~/.local/state/herdr-automations/groups.json`: `order` lists the groups from top to bottom, and `jobs` gives each job its group.

## Quick reference

- `Ctrl-Q F`, then the Automations button: panel
- Green play icon: run now
- `+`: new automation
- Group line: fold or open
- UNREAD line: show the other unread runs
- SESSIONS line: show the open sessions
- Right-click **Automations** in the sidebar and choose **Open Automations panel**.
