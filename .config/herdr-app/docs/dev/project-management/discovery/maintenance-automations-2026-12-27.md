# Maintenance tasks as Herdr automations

Date: 2026-12-27. Request: find the maintenance skills that the person forgets to run, and say
which of them fit a schedule. Make the Automations panel fit for many jobs.

## State before

- The scheduler held 8 jobs: 5 digests and 3 web briefings. None was maintenance.
- The scheduler runs agent prompts only (`backend: hc` refuses `workflow`). It has no group
  field, and it drops unknown keys when it saves its YAML.
- sysup runs each day as a shell hook, before the first prompt of a shell
  (`~/.config/shell-hooks/tasks.yaml`: `sysup --unattended`, also `gita pull` and the repo
  discovery). The first version of this document said that it had no schedule: that was wrong.
- The panel's inbox showed 20 two-line rows from 14 days: every unread digest, 5 old failures
  and each unreviewed briefing. The job list was below the fold.

## How a maintenance job works

- Template `herdr-maintenance`: sandboxed Claude Sonnet (`run-agent`), medium effort, no MCP,
  with the report hooks of the panel. Text: `maintenance-automations/herdr-maintenance.md`.
- Each job is report-only. It saves one report to
  `~/.local/state/herdr-automations/briefings/<job>.md`. The first two lines are
  `Status: nothing to do` or `Status: action needed`, and `Summary: <one line>`.
- The panel keeps a copy by run, asks for a review only when action is needed, and gives the
  person's feedback to the next run.
- No job uses `gate:`. The scheduler runs a gate outside the sandbox, so a gate that runs a
  script or `git` in a folder an agent can write is a way out of the sandbox. A future gate must
  start with `~/bin/run-agent`.
- `catch_up_minutes: 720`: a job that could not start at its time still runs that day and does
  not show as missed. `close_workspace: on-success`: a good run leaves no tab.

## Wave one: 11 jobs, installed 2026-12-28

Entry files: `maintenance-automations/jobs/`. Install: `maintenance-automations/install.sh`
(the scheduler accepted all 11 in `--dry-run`).

| Group | Job | When | Does | Skill or script |
|---|---|---|---|---|
| Upstream | `upstream-ecc` | Mon 07:30 | New commits of everything-claude-code, classed; moves the cursor | `catchup-ecc` steps 1-5 |
| Upstream | `upstream-deps-prs` | Mon 07:45 | Open dependency pull requests of all repos, security first | `git-ferry:review-deps-prs`, list only |
| Upstream | `upstream-herdr-gallery` | Mon 08:00 | New gallery mods: triage, source check, open candidates | `catchup-herdr-gallery` steps 1-4 |
| Repos | `repos-devtmp` | Wed 07:30 | Stale files in `docs/dev/tmp` of all repos (dry run) | `purge_devtmp.py --all` |
| Repos | `repos-brush-gems` | Wed 07:45 | Git hygiene facts and what a brush would do | `brush dry` |
| Repos | `repos-brush-agent-plugins` | Thu 07:45 | Same | `brush dry` |
| Repos | `repos-brush-agent-skills` | Fri 07:30 | Same | `brush dry` |
| Agents | `agents-sessions` | Sat 08:00 | Repeated patterns, anomalies, unused skills of 7 days | `claude-checkup:audit-sessions` |
| Agents | `agents-config` | 1st 08:00 | Settings risks, context cost with the change, disk to free | `claude-checkup:audit-config`, `audit-context`, `audit-filesystem` |
| Agents | `agents-echo` | 1st 08:20 | Echo hook fires and tuning proposals | `audit-echo` |
| Agents | `agents-qwen` | 1st 08:40 | Qwen report card and fence verdict | `audit-qwen` |

What each job changes outside its report file:

- `upstream-ecc`: the cursor file `~/.claude/docs/dev/project-management/meta/ecc-cursor`. The
  cursor is in the old format (2026-07-19), so the first run reads only the last 30 commits.
- `upstream-herdr-gallery`: appends skip, candidate and defer verdicts to `gallery-ledger.jsonl`
  (the skill's own triage). It records no answer of the person.
- `repos-brush-*`: the skill's `brush-report.md` in the repo. A brush stops when an autopilot
  batch is live there (gems was live on 2026-12-27).
- All others: nothing.

Switches for later, one word in a prompt each:

- `repos-brush-*`: `brush dry` to `brush quick`. Quick runs the reversible cleanup by itself.
- `repos-devtmp`: add `--apply`. It moves stale files to the trash, and it empties trash older
  than 30 days. That last part cannot be undone, so it is the person's switch.

## Wave two: 8 jobs, installed 2026-12-28

The person asked for the fork catch-ups, git hygiene for all repos, postup and the checkup, and
for one pass over all skills. The entry files are in the same `jobs/` folder. The scheduler
accepted all 8 in `--dry-run`. "Tried" is one run by hand with `trial.sh`, in the sandbox.

Both waves are installed since 2026-12-28 (27 jobs in the scheduler). The first run that the
scheduler started by itself was `repos-hygiene-all` on 2026-12-29 at 07:30: done in one
minute, with its report in the panel.

| Group | Job | When | Does | Skill or command | Tried |
|---|---|---|---|---|---|
| Upstream | `upstream-warden-fork` | Mon 08:15 | New commits of banyudu/claude-warden, classed take, skip, ask | `git-ferry:catchup-upstream` steps 1-3 | Yes: 4 new commits, 1 to decide |
| Repos | `portfolio-standup` | Mon-Fri 07:10 | The postup standup: failing CI, waiting pull requests, releases to cut, repos never brushed | `postup collect --no-fetch`, `postup brief` | Yes, since warden allows `postup` (2026-12-29): failing CI in 4 repos |
| Repos | `repos-hygiene-all` | Tue 07:30 | Forgotten work in all repos: diverged, not pushed, old changes, old worktrees and branches, the dotfiles repo | `gita ll`, `git for-each-ref` | Yes: 7 repos need the person |
| Repos | `repos-backlog-review` | Thu 08:15 | One PRD backlog a week: the largest with no review for 28 days | `review-prd-backlog`, report only | Yes: ddb, 2 Blocking findings in the 10 lowest PRDs |
| Repos | `backup-cricut` | Wed 19:00 | Copies the offline Cricut projects to the private repo and reports what changed | `cricut_projects.py backup` | Yes: 6 projects updated in the repo, none new, not committed |
| Agents | `agents-authoring` | 1st 09:10 | Skills and rule files: conflicts, duplicates, validator errors | `claude-checkup:audit-authoring` | Yes: no high finding |
| Agents | `agents-guards` | Sat 08:30 | The guards themselves: warden, loupe, the skill links | `warden:diagnose`, `loupe:loupe-check-health`, `braid --check` | Yes: 1 warden finding |
| Agents | `agents-warden-decisions` | daily 18:30 | Dangerous commands that warden allowed, safe ones that it asks about again and again | `warden:review-decisions` | Yes: `rustfmt` asked 16 times |

What each job changes outside its report file:

- `upstream-warden-fork`: `git fetch` of the remote `banyudu` (remote refs and tags).
- `portfolio-standup`: its data folder `~/.local/state/postup/`.
- `backup-cricut`: files in `cricut-projects-private` (it adds and updates, with no commit).
- All others: nothing.

Facts behind the choices:

- `portfolio-standup` sets `BUVIS_POSTUP_OUT_DIR=~/.local/state/postup`: the sandbox refuses
  the default `~/.local/share/postup`. The person's own `postup` reads the default folder. That
  folder did not exist on 2026-12-28: postup had never collected on this machine.
- warden asked about `postup` (unknown command), and the first scheduled run timed out at that
  question (2026-12-29 07:10). The person allowed it the same day (`/warden:allow postup`, a
  rule in `~/.claude/warden.yaml` as for `braid`).
- No `postup enrich` and no `distil-memory`: both start a nested `claude`, which fails in the
  sandbox ("Failed to refresh OAuth token: can't save to the Keychain", 2026-12-28).
- `--no-fetch`: the daily shell hook `gita pull` fetches.
- `repos-backlog-review` reads the data of `portfolio-standup`. On 2026-12-28 the backlogs were:
  ddb 28, claude-checkup 9, claude-git-ferry 9, ovcaq 9, agent-plugins 8, agent-skills 8.
- `agents-warden-decisions` is daily because the audit log holds under one day (13 hours on
  2026-12-28).
- `backup-cricut` starts in `~/.claude`: in a folder that Claude Code never opened, a run stops
  at "Trust this folder?".
- Guessed limits, to tune after some runs: 7, 14 and 30 days in `repos-hygiene-all`; 10 asks in
  `agents-warden-decisions`; 28 days and 10 PRDs in `repos-backlog-review`.

## All skills, one pass (2026-12-28)

Scheduled (wave one and two):

| Skill or tool | Job |
|---|---|
| `catchup-ecc`, `catchup-herdr-gallery`, `git-ferry:review-deps-prs` | `upstream-ecc`, `upstream-herdr-gallery`, `upstream-deps-prs` |
| `git-ferry:catchup-upstream` | `upstream-warden-fork` (the one fork: `gh repo list --fork` shows no other) |
| `brush`, `purge-devtmp` | `repos-brush-*` (3 repos), `repos-hygiene-all`, `repos-devtmp` |
| postup (gems tool) | `portfolio-standup` |
| `review-prd-backlog` | `repos-backlog-review` |
| `backup-cricut-projects` | `backup-cricut` (the copy; "Save for Offline" stays the person's step) |
| `claude-checkup:audit-sessions`, `audit-config`, `audit-context`, `audit-filesystem`, `audit-authoring` | `agents-sessions`, `agents-config`, `agents-authoring` |
| `audit-echo`, `audit-qwen` | `agents-echo`, `agents-qwen` |
| `warden:review-decisions`, `warden:diagnose`, `loupe:loupe-check-health`, `braid --check` | `agents-warden-decisions`, `agents-guards` |
| `digest-github-repo` | The 5 digest jobs that were there before |

Not scheduled:

| Candidate | Verdict | Reason |
|---|---|---|
| sysup, `gita pull`, `brew bundle dump` | Covered | Shell hooks, each day. |
| `glean` | Covered | The scan runs in sysup (`dotfiles-drift`). The walk and the push are manual. |
| hmod, hmod-merge | Covered | sysup step `herdr-mods`. |
| `agoge:run-agoge` | Covered | It runs after autopilot batches. |
| Clones of other owners' repos (llama.cpp, herdr-mod-updater, OrpheusDL) | Covered | `gita pull` each day. herdr-mod-updater had no new commit on 2026-12-28. |
| `distil-memory`, `postup enrich` | Blocked | A nested `claude` fails in the sandbox. distil-memory also took 58 minutes in its first run. |
| Approvals that wait (warrant) | Blocked | `warrant list` is closed to agents on purpose. |
| `claude-checkup:audit-mcp-health` | No | A job runs with no MCP server, so it has nothing to compare. |
| `git-ferry:review-deps-prs` merges, the take and merge of `catchup-upstream`, the cleanup of `brush` | Manual | Each is the person's decision. The jobs list and name the next step. |
| `manage-agents-md` promotion | Manual | It deletes memories after promotion. |
| `assess-evolution`, `strunk:audit-overengineering`, `strunk:harvest-debt` | No | Audits of one repo for a decision about it. assess-evolution writes PRDs unasked. |
| Herdr release review | Later | A convention in `AGENTS.local.md`, with no record of the last review to compare with. |
| All other skills | No | They belong to a piece of work, not to a date (create, design, review, debug, document, convert, the autopilot and specflow steps, `sweep-fix`, `follow-up`, `survey`). |

## Panel changes (done)

- NEEDS YOU: per job at most one failure (its newest finished run on a machine, failed and not
  opened) and one report (its newest, not reviewed, not "nothing to do").
- UNREAD: all other unread finished runs, folded, with "Mark all read".
- Jobs in foldable groups, one line per job. A group line shows the count and a failure, a
  running ring or the next run. Fold state is kept.
- Groups are in `~/.local/state/herdr-automations/groups.json`. The form has a Group field.
- The review flow works for each job whose prompt names its own report file. Before, three job
  names were written into the code.
- The sidebar signals, the panel lists (decided by the person, 2026-12-28). The popup of open
  runs is gone from the sidebar. The Automations line shows the count of the panel's Needs you
  and opens the panel (`automationsBadge`, `refreshAutomations` in
  `mods/my-space-folders/tree.js`; the count comes from `mods/automations/needs-you.mjs`). A
  first try, one popup line per job with a "close older runs" line, was dropped for this.
- The panel has a folded SESSIONS section: the runs whose session is still open, a close on
  each, and "Close N read" for the runs that were read. The 8 old jobs keep their sessions
  open (`close_workspace: never`), so this is how the pile is cleared.
- Rules: `tests/automations-local.test.mjs`, `tests/mod-ports.test.mjs`. Guide:
  `mods/guide/docs/automations.md`, `mods/guide/docs/spaces.md`.
