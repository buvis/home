# Plan for herdr-app

Scope: the queued PRDs of this home, one at a time. Also the waypoint cutover
of intake 00022 with phone answers for every kind of agent (added by the user 2026-12-27).
Also review cost and quality for the remaining Claude Code automations (user request, 2026-12-29).

>>> 23. [ ] Finish PRD 00024 agent-dispatch and verify independent review
  The build started in the home and agent-skills worktrees on feature/agent-dispatch.
  Use the existing session. Review in a separate context and verify delivery in both repos.
  Keep the live plan when integrating. Hand off recovery only after acceptance.

24. [ ] Run PRD 00025 agent-recovery (waiting for delivery of PRD 00024)
  Wait check: `git -C "$HOME" --git-dir="$HOME/.buvis" --work-tree="$HOME" ls-tree -r --name-only origin/master -- .config/herdr-app/docs/dev/project-management/prds/done/00024-agent-dispatch-v1.md | grep -q .`
  Start a fresh attended session from the integrated baseline in its own worktree.
  Review independently in a separate session before delivery.

25. [ ] Reduce Claude Code automation costs without lowering report quality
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
  Follow phase 1 of intake/new/00022-waypoint-cutover/idea.md in order. Refresh gems tags first.
  Configure the shared decision store, allowed hosts and login service. Verify the server.
  Then ask the user to sign in from the iPhone home screen and check the inbox off Wi-Fi.
  After that check, build phone replies with the shared rule, ntfy link, wake and fallback.
  Keep permission prompts separate. Test session cleanup while a reply is pending.
  Ask the user to reply from the phone to Claude, Codex, Copilot, Kiro and Pi.
  Verify each agent resumes with the reply. Add a manual wait only when the device is ready.

27. [ ] Move Herdr plans and decisions to Waypoint (waiting for a gems release with PRD 00296)
  Wait check: `cd ~/git/src/github.com/buvis/gems && git ls-tree -r --name-only "$(git describe --tags --abbrev=0 --match "gems-v*" origin/master)" | grep -q prds/done/00296-`
  Why: the plan format, the decision store and the wait check exist twice until then.
  Do: intake 00022, phase 2. Move one caller at a time, each with its tests.

28. [ ] Check the January review and compare seven automation jobs (waiting for 2027-01-02)
    Wait check: `herdr-automations history agents-model-review --json | jq -e 'any(.[]; .automation=="agents-model-review" and .trigger=="cron" and (.at | startswith("2027-01-02")) and (.status!="running"))'`
    Read docs/dev/project-management/reviews/automation-costs-2026-12-30.md for pins and cases.
    Verify natural launches and the January 2 archive. Check holds before any model test.
    Use only authorized report trials. Compare Brush first, then upstream, then backlog high.
    Repeat on identical frozen inputs. Never replay writes. Keep checkup and hygiene on Claude.
    Require equal accuracy, no new omissions or false alarms and unchanged controls and proof.
    Record each outcome and cost per accepted report with rejects, retries and fallbacks.
    Keep credits and tokens separate. Leave routes unchanged where evidence is incomplete.
