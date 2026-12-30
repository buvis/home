# Weekly automation costs, 2026-12-30

Keep all nine weekly Claude Code jobs. No replacement has two verified comparisons.
There is no measured saving. The target of two depends on the evidence below.
All times are Prague time. Inventory checked at 20:15, 26 enabled jobs, 9 Claude,
6 local, 4 Kiro and 7 Codex. The scheduler's agent column alone does not identify a model.

## What failed

The history and terminal metadata for 30 December show five cron failures, all exit 1.
There was no report in the run archive, retry or recorded fallback for any of the five.

| Start | Job | Route | Terminal lifetime | Evidence |
|---|---|---|---:|---|
| 07:45 | repos-brush-gems | Claude Sonnet medium | 170 ms | No first message sent, zero turns |
| 07:10 | portfolio-standup | Local | 1071 ms | One turn, no task in argv |
| 07:30 | repos-devtmp | Local | 1055 ms | One turn, no task in argv |
| 18:30 | agents-warden-decisions | Kiro Sonnet medium | 985 ms | One turn, no task in argv |
| 19:00 | backup-cricut | Local | 980 ms | One turn, no task in argv |

Herdr core 0.1.23 [sends the task after readiness](https://github.com/herdrdev/herdr-core/blob/v0.1.23/crates/herdr-core/src/templates.rs)
as a [paste followed by Enter](https://github.com/herdrdev/herdr-core/blob/v0.1.23/crates/herdr-core/src/input.rs).
Both wrappers read their last option as the task. Reproduced both errors with the original
launch arguments in a temporary terminal. The relay denied access to the original screen.
The history does not prove a separate provider failure. The later Claude hold was recorded
after the morning runs. A test that passes the prompt on the command line misses the defect.

The wrappers now compare the paste with the configured task and template in the job folder
before work starts. Changed input stops. The tests use temporary homes and substitute programs.
All 26 live job definitions resolved to the expected routes. No scheduled task was rerun.
Check the next natural runs, including the review due Saturday 2 January at 09:30.
No January result existed at inspection. The local inventory alone does not replace that review.

## Decisions on the seven candidates

The 20:11 to 20:15 samples below are fresh observations. They cannot reconstruct the morning.
The CLI checks held Claude until 3 January at 10:00. Kiro and Codex were available, but their
report adapters start chat sessions or SDK threads. This step forbids other sessions.
No paired model call ran. Keep the order below when comparing the same frozen inputs.
Use the historical Claude IDs only after checking availability and the actual model returned.
The live Claude roles use aliases. A changed ID requires a fresh baseline.

| Job | Proposed comparison | Evidence and reason to keep the current route |
|---|---|---|
| repos-brush-gems | Local + Kiro claude-sonnet-5.5 medium | At c478c356e274, MERGE_HEAD requires a stop. Git listed 204 tracked changes. Fast facts cap the list at 50. Never infer cleanup counts from that sample. |
| repos-brush-agent-plugins | Same | At 14df191181af, non-default branch, 7 open PRs, 10 other worktrees. Git fsck exited 16 with 3 commit graph errors. Block branch deletion and worktree removal. Queue tracked fixes. |
| repos-brush-agent-skills | Same | At 72999fd5e7b9, 10 dirty tracked paths, 3 open PRs and 3 other worktrees. Git fsck exited 16 with 31 commit graph errors. Preserve work and apply the same blocks. |
| upstream-ecc | Local + Codex gpt-6.2-sol medium | Cursor 0071fa5c3c38 has no date. The 30-commit fallback ended at e6e43109fa6c. Flag the gap. Git alone lacks the cursor, full API evidence and local comparison. Require oldest-first coverage, class and reasons. Never advance the cursor in a trial. |
| upstream-herdr-gallery | Local + Codex gpt-6.2-sol medium | Ledger had 21 installed, 26 declined, 1344 skipped, 5 deferred and no open candidates. Index had 1988 usable entries, 647 to triage, 300 in batch one, 347 remaining and 3 dropped. Preserve the warning, prior rules, candidate source checks and stop after two empty batches. No record or install. |
| upstream-warden-fork | Local Git + Codex gpt-6.2-sol medium | Local upstream tip 8f7f2a4 matched the remote. Four full patches from base 03bd5c5. Require skip for 02e0081, 88ffe2f and 8f7f2a4, ask for 075d522. The adapter throws only on deny. Check overlap in package.json and tsup.config.ts. The release patch alone is 811370 bytes. A subject list loses evidence. |
| repos-backlog-review | Codex gpt-6.2-sol high | Postup supplied lists in all 27 rows. The old query kept empty lists. Count entries, exclude ddb (reviewed 28 December), take the first eligible tie. Three had 9. The selected claude-checkup had 8 files at f80d07c2a3be. Check all 8. Link scan returned 18 backlog hits of 131 total. Grounding returned 206 ok and 206 declared-new. Hits need review, including future outputs. Require all eight lenses, citations, verdict, counts and Reviewed history. |

Brush trials used fast facts and separate read-only integrity checks. With commit graph
reading disabled both object checks succeeded. That diagnostic does not clear either block.
No ref changes, cleanup, reports in repos, ledger edits or cursor updates were replayed.
The fast collector alone lacks worktree dirt, full integrity, squash proof and catchup.
Include the full safety matrix, local rules, protected paths, stop cases, dry report with
undo evidence, and the short briefing with counts, five priorities and correct status.

## Remaining controls and cost

Keep agents-checkup on Claude for the native orchestrator, dashboard, grant distinctions
and remediation plan. Keep repos-hygiene-all on Claude for its exact guarded invocation,
recovery evidence and full inventory. Never repeat the apply command for comparison.
The [December trials](../discovery/maintenance-automations-2026-12-27.md) missed one of
36 hygiene items, mixed accepted and open grants and produced a false backlog blocker.
The older Warden comparison agreed once across Claude models. None tested the new routes.

The local transcripts identified claude-sonnet-5-6 and claude-haiku-5-5. Start with medium
effort for both, Haiku only for Warden. The December estimates of $0.017 for Haiku Warden
and $0.75 for Sonnet backlog are single-run proxies. No current all-attempt price is known.
For the seven proposed switches there are zero accepted pairs. Kiro credits per accepted
report, Codex input, cached input and output tokens per accepted report, and Claude cost
are all unknown. No quota, credit or token conversion applies.

Use the same input bytes, date, instructions, prior feedback and permissions for each pair.
Save a digest with the model, effort, controls, original facts and verdict. Repeat clean,
failure and action cases. Check every claim against the evidence. Require equal accuracy,
no new omission or false alarm and identical stops and proof. Either route can fail.
Count the cost of every attempt, including rejects, retries and fallbacks, divided by the
number of accepted reports, once per report. Preserve unknown measurements.
Saturday's automated check uses completed runs linked to checked usage by terminal.
It is a cost measure for the checks available, not an independent quality verdict.
