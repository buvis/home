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
  Template `herdr-maintenance-light` has the same text on Claude Haiku, for the jobs that a
  comparison proved (section "The model of each job").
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
| Agents | `agents-echo` | 1st 08:20 | Echo hook fires and tuning proposals | `audit-echo` |
| Agents | `agents-qwen` | 1st 08:40 | Qwen report card and fence verdict | `audit-qwen` |

Two more jobs of this wave, `agents-sessions` and `agents-config`, ran single audits of
claude-checkup. `agents-checkup` replaced them on 2026-12-29 (see "The checkup is one job").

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

A third job of this wave, `agents-authoring`, ran one audit of claude-checkup. `agents-checkup`
replaced it on 2026-12-29.

## The checkup is one job (2026-12-29)

The person corrected the split. claude-checkup has an orchestrator, `audit-claude-config`: it
runs each audit of its registry, prints one dashboard and builds one remediation plan. The
three jobs `agents-sessions`, `agents-config` and `agents-authoring` ran five audits apart,
each with a report format of its own. No job made the dashboard or the plan, and
`audit-mcp-health` had no job.

| Group | Job | When | Does | Skill | Tried |
|---|---|---|---|---|---|
| Agents | `agents-checkup` | Sat 08:00 | The full checkup: each audit of the registry, the dashboard, the remediation plan, a dated report | `claude-checkup:audit-claude-config`, mode full | Yes: 7 audits in 12 minutes, 618 findings, 0 critical, 10 high (9 accepted before) |

Install, with the removal of the three jobs:
`install.sh --remove agents-config --remove agents-sessions --remove agents-authoring <template> jobs/agents-checkup.json`.
The scheduler then holds 25 jobs.

What the job changes outside its report file: the dated report
`~/.claude/docs/dev/project-management/audit-results/YYYY-MM-DD.md`, where the reports since
July are.

Facts behind the choices:

- The job follows the registry of the installed skill. The installed plugin is 0.2.2, with 7
  skills: `audit-config`, `audit-context`, `audit-filesystem`, `audit-authoring`,
  `audit-mcp-health`, `audit-sessions` and the orchestrator. The registry also runs
  `warden:review-decisions`. The plugin's repo holds 6 more audits that no release has yet
  (`audit-tombstones`, `audit-spend`, `audit-frictions`, `audit-native-parity`, `audit-prefix`,
  `audit-references`). A plugin update brings the first four into the registry with no change
  of the job.
- The orchestrator leaves out `audit-prefix` and `audit-references`. The job runs them after
  the registry when they are installed, and says so in one line when they are not.
  `audit-prefix` gets `--skip-probe`: its probe is a nested `claude`, which cannot log in in
  the sandbox.
- `/doctor` is left out: an agent cannot start a built-in command.
- `audit-mcp-health` runs. A job starts with no MCP server, so a configured server with no
  tool in the run is "not checked", not a finding. No MCP server was configured on 2026-12-29.
- The installed skill names `dev/local/audit-results` for the dated report. That folder is
  closed to agents, and the next release names the folder that the job uses.
- `agents-warden-decisions` stays: it is daily, and the warden log holds under one day, so the
  weekly review inside the checkup sees the last day only.
- Timeout 60 minutes: the trial took 12, and a release adds 6 audits.

## The model of each job (2026-12-29)

The person asked whether each job needs Claude and its model, and which option is the cheapest
that gives the same quality.

Facts:

- The model of a job comes from its template, not from the job. The list shows "agent default"
  when the job itself names no model. No job ran on the top model: 24 ran on Sonnet at medium
  effort and 1 on Haiku (`weekly-gems-commit-digest`).
- Cost, from the token counts in the transcripts of 39 runs, at API list prices. The
  subscription pays these runs, so the price is a unit of comparison, not a bill. A Sonnet run
  costs 0.12 to 0.96 USD. The 17 jobs that had a run cost about 37 USD in a month. The start of
  a session (about 50,000 tokens of instructions) is 0.12 USD of each Sonnet run, before the
  task starts. The same tokens cost about one twentieth on Haiku.
- Comparison on 2026-12-29: 12 jobs ran once on Haiku, with the reports of the jobs set aside.
  Each report was read against the Sonnet report and against the real state.

| Job | Sonnet, USD a run | Haiku, USD a run | Haiku report | Model |
|---|---|---|---|---|
| `portfolio-standup` | 0.19 | 0.013 | Same | Haiku |
| `upstream-warden-fork` | 0.33 | 0.017 | Same 4 commits, same classes | Haiku |
| `agents-guards` | 0.19 | 0.011 | Same finding, same healthy list | Haiku |
| `backup-cricut` | 0.18 | 0.011 | Same | Haiku |
| `repos-devtmp` | no run found | 0.009 | Counts equal to the script's (7850 paths, 41 stores) | Haiku |
| `repos-hygiene-all` | 0.28 | 0.020 | Two runs. The second lost 1 old branch of 36 items; Sonnet on the same state: 36 of 36 | Sonnet |
| `upstream-deps-prs` | 0.28 | 0.018 | Its list of old pull requests left out the 4 oldest. It counted 3 of archived repos | Sonnet |
| `repos-backlog-review` | 0.75 | 0.071 | 1 of its 3 blocking findings is false (the PRD answers it). It skipped steps of the skill | Sonnet |
| `agents-checkup` | 0.67 to 0.96 | 0.10 | It did not separate the 9 accepted grants from the open one | Sonnet |
| `agents-warden-decisions` | 0.35 | 0.021 | Counts right. It called the forced removal of an agent's scratch worktree dangerous and wrote a rule of its own | Sonnet |
| `agents-echo`, `agents-qwen` | no run yet | 0.013, 0.017 | No Sonnet report to compare with | Sonnet |

The Haiku price is the one for prompts up to 100,000 tokens. The two long runs (checkup, backlog
review) can cost up to five times more than the table says.

The five jobs on Haiku cost about 8 USD in a month before (estimate for `repos-devtmp`) and
about 0.5 USD now. Install: `install.sh herdr-maintenance-light.md jobs/<the five>.json
jobs/repos-hygiene-all.json`.

The first install of this change (14:04) wrote the template and no job. It was the first
install that changed jobs that existed: `put` takes such a name only with `--original`, and
reports the refusal as a JSON `problem` with exit 0. `install.sh` threw the answer away and
printed "ok". It now names the job that it replaces, checks each job before it writes, and
stops on a `problem` (`tests/maintenance-install.test.mjs`). The earlier installs added new
jobs only: a comparison of the 17 job files with the scheduler showed no other difference.

`repos-hygiene-all` got three additions in its prompt, which Sonnet had filled in by itself and
Haiku had not: the command for a worktree with no branch, "a branch with no remote branch
counts as commits that are not pushed", and how to count the repos that need nothing.

Not measured:

- `upstream-ecc`, `upstream-herdr-gallery`, the three `repos-brush-*` jobs: no run yet, and a
  test run changes state (a cursor, a ledger, a report in the repo).
- The four BIM digests (Sonnet, about 6 USD in a month): a test run writes a note into the
  vault and moves the cursor of the repo.
- The three web briefings (Sonnet, about 3.4 USD in a month): research and writing. Their
  quality needs the person's eyes.
- A model of this machine in Pi. The server was down on 2026-12-29
  (`qwen-run.sh --approved-only --preflight`: `endpoint_unreachable`). The scheduler has no
  route by availability, so such a job fails each time the server is down.
- No model at all for the jobs that run one command (`repos-devtmp`, `backup-cricut`,
  `portfolio-standup`). On Haiku they cost about 0.4 USD in a month together.

To compare a job later: move its report file away, `trial.sh <job> haiku`, move the report
away again, `trial.sh <job>`, then read both reports against the real state. Move a job to
`herdr-maintenance-light` only after that, and add it to the list in
`tests/maintenance-jobs.test.mjs`.

## Kiro CLI trials (2026-12-29, evening)

The six replacements remove 15 of 33 weekly Claude Code starts and one of two monthly starts.
The Saturday 09:30 review adds one Kiro start. The old and new schedules have the same times
for all existing jobs. These are counts of scheduled starts, not prices or a quota forecast.

| Job | Choice | Evidence from the sandbox |
|---|---|---|
| agents-warden-decisions | Kiro Sonnet 5.5 medium | 0.378 to 0.434 credits. Found both remote deletions and the 14 asks. One trial invented a rule key. The collector now supplies the supported git pattern. It withholds unfamiliar command arguments for local inspection. |
| agents-guards | Kiro Haiku 5.5 medium | 0.029 credits. Same three native entries and healthy Loupe and braid checks. |
| weekly-gems-commit-digest | Kiro Haiku 5.5 medium | 0.029 credits. Covered all 23 hashes. The low effort probe actually used medium. |
| agents-model-review | Kiro Haiku 5.5 medium | 0.046 credits in the last trial. The first summaries miscounted failures. Code now supplies totals and each job's figures. |
| portfolio-standup | Local | Five urgent items, one new. Trial reused collected data to preserve the previous sample. |
| repos-devtmp | Local | Dry run counted 6708 paths across 40 stores. |
| agents-qwen | Local | Verbatim script card, verdict WIDEN. |

Kiro CLI 3.14.0 reported the model, effort and credits in its JSON stream. The weekly review
compares the current catalog and jobs with the last successful snapshot in
`~/.local/state/herdr-automations/model-baseline.json`. Its Kiro samples come from
`kiro-usage.jsonl` there. They exclude unmetered calls and failed responses. History by job
can span a change of launcher. No subscription price or credit purchase changes.

Keep the remaining jobs on their existing route until a trial preserves their inputs, tool
permissions and output. The Kiro web trial lacked search and received HTTP 403 from Cricut.
The report agent has no shell or file tools. It cannot replace a vault writer, a plugin
or a cleanup procedure. Test with `sh trial.sh <job>` from the maintenance folder under
`run-agent`. Kiro and local trials leave saved reports alone.

### Quality checks (2026-12-29, 20:28 Prague)

In the same simulated guard results, Haiku read an accuracy error as a correct result
(0.060 credits). Sonnet identified the error but guessed how many reports had errors
(0.439 credits). Both used medium effort. Code now counts each rejected report once
and each error type separately. Sonnet 5.5 medium designs trials only. The structured
trial cost 0.318 credits and the local count was 19 Claude Code jobs out of 26.

Warden Sonnet distinguished a temporary target, personal files and an unknown target in
a synthetic trial. It flagged the personal removal and requested inspection for the other
two. The live sample had two branch deletions and 14 asks for rm. The guard and Gems
trials passed the selected fact checks. This evidence does not establish equal quality
across models. Before moving a job, repeat both routes on identical inputs, including
known failures and clean cases. Compare accuracy, omissions, false alarms, tools and
permissions first. Compare credits for accepted and rejected outputs separately.

### Codex and local jobs (2026-12-29, 21:13 Prague)

The proposed change keeps every schedule and prompt. It removes nine weekly Claude Code
starts and the monthly Echo start. Nine weekly jobs still use Claude Code.

- Use the Codex SDK with the sandboxed Codex login, GPT-6.2 Sol and medium effort.
  The trials confirmed model, effort and read-only access. The three web jobs used
  live search. The second safety, Cricut and local AI reports consumed 441068, 305645
  and 816799 input tokens respectively, including 376556, 251726 and 714298 cached.
  The local AI trial used 11 calls despite a prompt asking for 10. The prompt is
  guidance. The runner enforces the time limit. There is no measured dollar saving.
- For BIM, GitHub returned eight Neovim changes and eight Superpowers changes. The
  first model pass dismissed a grammar checker because the PR lacked a description.
  Fetching repository descriptions before judging relevance retained it. Five new
  Neovim entries remained after deduplication. Superpowers covered all eight items.
  Shell and Claude Code lists had no new activity and needed no model. No trial
  changed a note or advanced a cursor. The write test used a temporary vault.
- The local dependency scan found 50 active PRs, two security updates, 27 failures
  and 37 over 14 days. Three archived PRs appeared separately. Echo found 397
  overrides among 618 denies. The backup trial read the index and Git status.
  The copy tests used synthetic projects. No extra backup ran.
- Keep the three brush jobs on the full dry workflow until a comparison covers
  catchup, live-batch and merge stops, every safety rule and the report file.
  Keep the backlog review and checkup for their full review procedures. The
  hygiene job runs a guarded cleanup. ECC and gallery advance persistent records.
  The fork review needs full diffs and local overlap evidence. Prioritize these
  nine jobs in later comparisons.

### Recovery at a usage limit (2026-12-29, 22:18 Prague)

Two small synthetic comparisons used the same inputs on all three models, each at
medium effort with tools disabled. The first had a guard failure, drift and a home
removal. The second had clean checks. Both included three related commits, a trial
proposal, two repository names and proposed versus merged changes. All three passed
the four report validators. Haiku substituted `unknown/unknown` for both repository
names on the second pass. Sonnet and Sol kept the names, classifications and change
states on both passes. This tests selected facts only. It does not show equal quality
on full reports. Keep checking rejected results and omissions in the Saturday review.

Kiro used 0.06695 credits on Haiku and 0.73695 on Sonnet. Codex used 39,580 input
tokens (16,896 cached) and 823 output tokens. These units do not establish dollar savings.
Use Sonnet 5.5 for a blocked Sol digest and GPT-6.2 Sol for a blocked Kiro summary.
Keep web search and native maintenance pinned. No tested equivalent covers their
tools and controls. The scheduler's retry command requires a machine or occurrence
ID. The local service uses one manual run of the same job after a safe quota stop.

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
| `claude-checkup:audit-claude-config` (the orchestrator of all checkup audits) | `agents-checkup` |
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
