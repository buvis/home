# Plan for herdr-app

Scope: the queued PRDs of this home, one at a time. Also the waypoint cutover
of intake 00022 with phone answers for every kind of agent (added by the user 2026-12-27).
Also review cost and quality for the remaining Claude Code automations (user request, 2026-12-29).
The 2027-01-02 Runway review includes resolving intakes 00003, 00016, 00020, 00021 and 00023.
For these five, assess the need and record the outcome. A review step grants no build approval.

Work in the live ~/.config/herdr-app folder. Keep PRD builds serial.
Intake reviews in steps 32-35 can proceed here one at a time during the branch work.

23. [ ] Verify PRD 00024 and PRD 00025 (waiting for feature/agent-dispatch to merge)
  Wait check: `cd ~/git/src/github.com/buvis/home && git merge-base --is-ancestor feature/agent-dispatch origin/master && p=origin/master:.config/herdr-app/docs/dev/project-management/prds/done && git cat-file -e $p/00024-agent-dispatch-v1.md && git cat-file -e $p/00025-agent-recovery-v1.md`
  Steps 23 and 24 belong to the branch plan. Keep both sessions and decisions there.
  ~/git/src/worktrees/home/agent-dispatch/docs/dev/project-management/plans/next-feature-agent-dispatch.md
  Verify both PRDs on master and in the live folder before closing this wait.
  For a squash, verify the merged PR and both delivered changes before clearing the wait.

## Automations and Waypoint

25. [x] Reduce Claude Code automation costs without lowering report quality
  Start with the failed Brush run for gems. This work can proceed during the PRDs.
  Check the scheduled runs from 2026-12-30 and the 2027-01-02 model review.
  Aim to reduce nine weekly Claude Code jobs to two only where repeated comparisons pass.
  First test local collection plus Kiro for the three Brush dry runs. Then test local Git plus
  Codex for ECC, Herdr Gallery and the Warden fork. Test Codex at high effort for backlog review.
  Keep checkup and hygiene on Claude until equivalent controls are proven.
  Compare pinned models and effort on identical inputs. Require equal accuracy, no new omissions
  or false alarms, and the same permissions, stop rules and evidence checks. Never replay writes.
  Measure cost per accepted report, including rejected attempts, retries and fallbacks.
  Keep Kiro credits and Codex tokens separate. Report unknown costs and document each decision.
  2026-12-30: see docs/dev/project-management/reviews/automation-costs-2026-12-30.md.
  All five starts failed. Fixed task input and backlog counts. No route change or replay.
  No new sessions allowed here. The January review and paired trials belong to step 28.

26. [ ] Set up Waypoint on the Mac and iPhone (waiting for a gems release with PRD 00290)
  Wait check: `cd ~/git/src/github.com/buvis/gems && git ls-tree -r --name-only "$(git describe --tags --abbrev=0 --match "gems-v*" origin/master)" | grep -q prds/done/00290-`
  Intake 00022, phase 1. Refresh gems tags and verify release coverage of 00286 through 00290.
  Follow intake/new/00022-waypoint-cutover/idea.md in order.
  Configure the shared decision store, allowed hosts and login service. Verify the server.
  Then ask the user to sign in from the iPhone home screen and check the inbox off Wi-Fi.
  After that check, build phone replies with the shared rule, ntfy link, wake and fallback.
  Keep permission prompts separate. Test session cleanup while a reply is pending.
  Ask the user to reply from the phone to Claude, Codex, Copilot, Kiro and Pi.
  Verify each agent resumes with the reply. Add a manual wait only when the device is ready.

27. [ ] Move Herdr plans and decisions to Waypoint (waiting for a gems release with PRD 00296)
  Wait check: `cd ~/git/src/github.com/buvis/gems && git ls-tree -r --name-only "$(git describe --tags --abbrev=0 --match "gems-v*" origin/master)" | grep -q prds/done/00296-`
  Why: the plan format, the decision store and the wait check exist twice until then.
  Intake 00022, phase 2. After step 26, move one caller at a time, each with its tests.
  Verify both phases against idea.md. Save the results and move the intake to intake/processed/.

28. [ ] Check the January review and compare seven automation jobs (waiting for the Claude reset)
    Wait check: `test "$(date +%s)" -ge 1798966800`
    Read docs/dev/project-management/reviews/automation-costs-2026-12-30.md for pins and cases.
    January 2 model review, archive agents-model-review-1798878622387340000.md in
    ~/.local/state/herdr-automations/archive/: 26 jobs, 9 Claude, 19 failures, 4 missed in 28 days.
    Check recurring failures of portfolio-standup, agents-guards and agents-warden-decisions.
    Verify natural launches. When the hold expires, recheck each route before any model test.
    Checked 2027-01-01 19:45 CET. Since Dec 31, eight cron runs have archives. Three exited 1
    with no archive (Brush agent-plugins, backlog review and Brush agent-skills). Check those
    failures against the review. The Claude hold ends Jan 3 at 10:00 CET. Recheck before trials.
    Use only authorized report trials. Compare Brush first, then upstream, then backlog high.
    Repeat on identical frozen inputs. Never replay writes. Keep checkup and hygiene on Claude.
    Require equal accuracy, no new omissions or false alarms and unchanged controls and proof.
    Record each outcome and cost per accepted report with rejects, retries and fallbacks.
    Keep credits and tokens separate. Leave routes unchanged where evidence is incomplete.

## Remaining PRDs

Run one at a time in attended sessions. Follow each PRD's acceptance checklist.
Use fresh independent review. Verify delivery and prds/done/ before ticking each step.

29. [ ] Run PRD 00018 in an attended session using its local checklist
  Read the local backlog copy. Confirm Home 00009 and ~/.claude 00188 are in prds/done/.
  Keep the PRD and discovery local until the fix is live. Complete its tests and click list.
  Verify the reviewed result on this Mac before including the records in the delivery.

30. [ ] Run PRD 00019 to harden the shared mod library and its callers
  Check that PRD 00010 is done. Test locking and rollback before syncing the library.
  Verify local and remote launch arguments for Issues and PRs. Check both mods in Herdr.
  Run the full suite in the PRD's exit criteria and require a clean `bin/sync-lib status`.

31. [ ] Run PRD 00008 to add Docket Jira queues to Herdr
  Use the shared panel kit from PRD 00011. Keep Jira settings and credentials local.
  Verify each space keeps its filter, paging works and a second start selects the same tab.
  Run the Docket, palette and hidden-window tests. Check mods/docket and mods/my-tabs in Herdr.

## Intake decisions

Read each intake/new/ record. Save the evidence and outcome there. For work still needed,
link an existing PRD or prepare one within scope and add its missing run step. For a closed
need, cite the delivered fix or the reason to drop it. Move the folder to intake/processed/
only after recording that outcome. Keep unresolved items open with a specific wait.

32. [x] Resolve intake 00021 on runner replies and Kiro trust prompts
  In a scratch checkout, fail a check once. Trace the reply, the retry and completion.
  Confirm a refused reply preserves the session. Check what happens unattended and when Kiro
  asks for trust. Respect the relay refusal and leave trust to the user. Record any unmet need.
  2027-01-02: without a tab, reply, retry and completion worked. In a tab, a refused reply kept
  the session. Unattended, it waits for you. Trust prompts show no status, and the runner asks
  about a failed check instead. Evidence in intake/processed/00021-*/idea.md.
  Step 37 builds the fix.

33. [x] Resolve intake 00016 on stale Runway lane labels
  2027-01-02: no current card affected. Reproduced the old label on an open PRD in a fixture.
  Evidence in intake/processed/00016-runway-stale-wave-lane-chips/idea.md. Step 36 owns the check.

>>> 34. [ ] Resolve intake 00020 on showing which checkouts can take a loop
  Compare Runway and the Loops panel for a free checkout, a busy one and an attended-only home.
  Record what a read-only hint can prove. Never run select or eligibility commands in a poll.
  Specify how unknowns and restrictions appear. A candidate flag grants no authority to start.
  2027-01-02: Runway already scans repos.csv in All repos; Loops shows active/stopped loops only.
  Passive Runway badges cover restrictions, unknowns (open plan, check needed, read error) and
  loop candidates without calling select, eligibility commands or git status. No start authority.
  Evidence in intake/processed/00020-loop-eligibility-flag/idea.md. Step 38 builds PRD 00020.

35. [ ] Resolve intake 00023 on automatic worktreeinclude setup
  Trace creation in my-worktree and the existing post-checkout hook using a scratch repository.
  Distinguish hook installation from copying files. Check an existing hook and destination.
  Record a design that avoids a manual trigger and preserves both. Leave live hooks unchanged.

36. [ ] Recheck intake 00003 against the Autopilot port (waiting for a certified host)
    Wait check: `jq -es 'any(.[]; .certified == true)' ~/git/src/github.com/buvis/agent-plugins/plugins/autopilot/compatibility/*.json`
    Verify the certified host can run the port before reassessing the panel. Keep the wait
    on the actual blocker if execution is still unavailable. Work from the existing discovery.
    Compare start commands, status, spec input and lane paths. Cite evidence for each row.
    Test the stale wave case from processed intake 00016 against the current worktree scope.
    Verify card targets and stages against the port or link the required changes to a PRD.

37. [ ] Run PRD 00021 so the runner leaves trust prompts to you and resumes unanswered replies
  Build in the live folder, serial after the PRDs above. Never answer a trust prompt in a test.
  Run its engine and host tests, then its live trial in a new scratch checkout.
  Verify the Kiro start-prompt question and a `resumed` log entry with resume_minutes set to 1.

38. [ ] Run PRD 00020 to show read-only loop candidate and restriction hints in Runway
  Build in the live folder, serial after the PRDs above. Keep candidate badges passive.
  Never execute autopilot select, eligibility commands or git status in Runway's poll.
  Run `herdr-app check ~/.config/herdr-app/mods/runway` and the PRD's Runway, settings and guide tests.
  Check This repo and All repos in Herdr on a free checkout, a busy one and ~/.config/herdr-app.
