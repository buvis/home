# Plan for herdr-app

Scope: the queued PRDs of this home, one at a time, starting with 00009. Also the waypoint cutover
of intake 00022 with phone answers for every kind of agent (added by the user 2026-12-27).
Also review cost and quality for the remaining Claude Code automations (user request, 2026-12-29).

- [x] Run PRD 00017 split-sidebar-main
      Attended, no autopilot loop here. The PRD is in prds/backlog.
- [x] Commit the focused-folder fix and its tests (waiting for the user)
      `~/bin/warrant approve 7ed6244ed600f3f3615301300e2c7dcd`
- [x] Approve the two commit requests of PRD 00009 (waiting for the user)
      Why: request 3b952b51 commits the shared index as it is staged. Its staged form of
      `mods/tab-notes/run.test.mjs` lacks the icon order test of commit f1445480
      (found 2026-12-24). Request 3cf56e4b stages that file again from the work tree.
      Do: approve 3cf56e4b first, then 3b952b51. The PRD 00009 session filed both and gives
      the full commands.
      Check: `git --git-dir=$HOME/.buvis show HEAD:.config/herdr-app/mods/tab-notes/run.test.mjs`
      contains "the icons of a row start with the edit icon". If it does not, commit that
      file again from the work tree.
      Order: the commit of PRD 00009 (the next step) must not land with the old staged file.
      Done 2026-12-24: HEAD holds the icon order test, and `feed327d` is pushed.
- [x] Run PRD 00009 shared-mod-lib (attended), then its click list (waiting for the user)
      PRD: `prds/wip/00009-shared-mod-lib-v1.md`.
      Done: the build is committed as `feed327d` and pushed.
      Do: run the 8 rows of the click list in `autopilot/reports/00009-acceptance.md`.
      All were "not run" on 2026-12-24. Then move the PRD to `prds/done`.
      The click list is Phase 3 of the PRD; the person runs it.
      Done 2026-12-25 (by Claude): steps 7 and 8 ran, both ok (9 copies synced, `status` exit 0,
      `herdr-app status` showed no errors). Steps 1 to 6 need clicks in the window.
      Owner: the session "PRD 00009 shared-mod-lib click list". Only it asks the person for the
      click list. Other sessions: do not list it as a follow-up or a call to action.
- [x] Commit the test harness move of PRD 00009 (waiting for the user)
      Why: `feed327d` held the harness, but not nine test files that move to it. On a clean HEAD
      export, `tests/ship-it-pr-actions-local.test.mjs` fails (found 2026-12-25).
      Do: approve the warrant request that runs `docs/dev/tmp/prd-00009/harness-commit.sh`.
      Check: `git --git-dir=$HOME/.buvis grep -l registerHooks HEAD -- .config/herdr-app` prints
      `tests/harness.mjs` and `mods/pager/step.test.mjs` only. The script ticks this step.
      Order: before the pager commit, which commits the last of these files.
- [x] Commit the pager change and its test harness move (waiting for the user)
      Why: `mods/pager/step.test.mjs` uses `tests/harness.mjs` (PRD 00009) and also holds the pager
      change: plan reminders became notices. A Codex session finished it on 2026-12-20 and did not commit.
      Do: approve the warrant request that runs `docs/dev/tmp/prd-00009/pager-commit.sh`.
      Check: `rg -l registerHooks mods tests` prints `tests/harness.mjs` only, also on a clean HEAD checkout.
      Order: it needs no step above; it must land before the harness is relied on in HEAD by PRD 00010.
- [x] Run PRD 00010 roster-agent-popup (attended)
      PRD: `prds/done/00010-roster-agent-popup-v1.md`.
      Why: the person saw on 2026-12-25 that the agent list differs from panel to panel.
      Done 2026-12-27: `a9bfb8d4` is pushed, and the person ran the click list: all ok.
      Report: `autopilot/reports/00010-acceptance.md`.
- [x] Approve the two commit requests of the Plan panel looks
  Why: the wait messages, the new agents of the plan runner, the action colors and
  `docs/ui-design.md` are live since 2026-12-27, but not committed.
  Do: run `~/bin/warrant approve 01cf7d3be2623f4feb030e282f082ab6`. Then run
  `~/bin/warrant approve 8a9fae3fade54b45f149e2dd201e5c75`. The last line of each is `pushed`.
  Order: the second commit needs the first. PRD 00011 changes `mods/tab-notes` on top of both.
- [x] Approve the commit request of the sidebar headings
  Why: the headings of Needs you, Loops, Automations and the folders are live since 2026-12-27, but not
  committed. The commit scripts of the sessions that made them refuse: the first one compares its
  patch with the live files, which changed later, and each other one needs the one before it.
  Do: approve the warrant request that runs `docs/dev/tmp/plan-waits-commit.sh` with the five sidebar patches.
  It makes one commit for each patch, then commits this plan. It replaces the scripts in
  `docs/dev/tmp`: `loop-counts.Au5GD3`, `sidebar-heads.RGHdB9`, `focus-column.Mv5LVy`, `fold-corner`.
- [x] Run PRD 00011 mod-ui-kit (attended)
      PRD: `prds/hold/00011-mod-ui-kit-v1.md`. Built, reviewed and live since 2026-12-28.
      Do: rows 2, 5 and 7 of the click list in `autopilot/reports/00011-acceptance.md` (the only open
      ones), then `~/bin/warrant approve b53507b563a4f31c1acfc4778bddbad2` (filed 2026-12-29, valid for
      24 hours; file it again for `/bin/bash docs/dev/tmp/prd-00011/accept.sh` with its full path).
      The script commits the code and the report, moves the PRD to `prds/done`, ticks this step and pushes.
      If a row is wrong: do not approve. Fix it, build the patch again and file a new request.
- [x] Check that the gray wait of Runway is committed
  Why: the user said on 2026-12-27 that a wait is no error, so a card that waits is not red any more.
  The change is live. It stands in files with open edits of PRD 00011, whose session was asked to commit it.
  Do: if the check fails, commit these lines from the live files: `mods/runway/main.js`, `help.js`,
  `ui.test.mjs`, `mods/guide/docs/runway.md` and the Runway bullet of `docs/ui-design.md`.
  Check: `git --git-dir=$HOME/.buvis show HEAD:.config/herdr-app/mods/runway/ui.test.mjs` contains
  "a wait is gray and not red".
  Order: after the commit of PRD 00011. PRD 00012 changes the same files.
- [x] Run PRD 00012 panel-status-signals (attended)
      PRD: `prds/hold/00012-panel-status-signals-v1.md`. Starts when 00011 is in `prds/done`.
      Build as step 00009.
      Commit with it the 3 shortened lines of `~/.claude/AGENTS.md` (`--outlive-parent`, below 32 KiB).
      Review: `reviews/00012-panel-status-signals-v1-review-01.md`. Fix its "Worth fixing" items first.
- [x] Run PRD 00013 clone-mods-shared-lib (attended)
      PRD: `prds/hold/00013-clone-mods-shared-lib-v1.md`. Starts when 00012 is in `prds/done`.
      Build as step 00009.
      Built 2026-12-29, all checks pass (`autopilot/reports/00013-acceptance.md`). Open: commit
      (`~/bin/warrant approve 32fda9f822cece422fc81fa88b1923de`) and the click list in the report;
      then move the PRD to `prds/done` and tick this step.
- [x] Run PRD 00014 gallery-mods-shared-lib (attended)
      PRD: `prds/done/00014-gallery-mods-shared-lib-v1.md`. Build `0b60fe01` pushed.
      Six mods remain after the person removed Ciupaga. Live checks and pictures are in
      `autopilot/reports/00014-acceptance.md`. The test harness covered Walkthrough's final
      progress row after Claude hit its weekly limit. The next step covers the Revive conflicts.
- [x] Merge revive with upstream by hand (91 commits behind, 5 conflicts)
      Why: `bin/hmod-merge revive` stops on conflicts in `lib/core.js`, `main.js` and `revive.mjs`
      (Codex teardown, buttons, imports). Found by PRD 00014. sysup's `hmod-merge --auto` fails on it.
      Do: resolve in a work folder, keep the local Codex settle edit, run `tests/revive-local.test.mjs`
      and a Codex teardown by hand. Backup: `docs/dev/tmp/prd-00014/revive-before`.
- [x] Commit the finished PRDs and the PRD 00013 fix (waiting for the user)
      Why: `prds/done` was never committed. PRD 00013 named `main.js` for lines now in `tree.js`.
      Do: approve the warrant request that runs `docs/dev/tmp/commit-followups.sh`.
      Check: `git ls-files` lists `prds/done`. The script ticks this step and commits the plan.
>>> - [ ] Run the waypoint server on this Mac (waiting for a gems release with PRD 00290)
  Wait check: `cd ~/git/src/github.com/buvis/gems && git ls-tree -r --name-only "$(git describe --tags --abbrev=0 --match "gems-v*" origin/master)" | grep -q prds/done/00290-`
  Why: gems PRDs 00286 to 00290 are the decisions, the server and the web inbox. 00286 is in work
  in the worktree `feature-waypoint` (2026-12-27). The check reads local tags: fetch gems first.
  Do: `intake/new/00022-waypoint-cutover/idea.md`, phase 1, items 1 and 2.
  Order: independent of the PRD steps above. It can start before them when its wait is over.
- [ ] Open waypoint on the iPhone (waiting for the user)
  Wait check: ask: Open the waypoint page on your iPhone from the home screen and log in. The inbox must show, also with Wi-Fi off.
  Do: intake 00022, phase 1, items 3 and 4. The session of the step above gives the commands.
- [ ] Build phone answers for every kind of agent (waiting for the step Open waypoint on the iPhone)
  Wait check: `grep -q "^- \[x\] Open waypoint on the iPhone" docs/dev/project-management/plans/next.md`
  Why: the push links to the address that the step above makes.
  Do: intake 00022, "Answers from the phone, for every kind of agent": the rule in
  `~/.claude/AGENTS.md`, the push with a link, the wake line, and today's push as the net.
- [ ] Answer one question of each kind of agent from the iPhone (waiting for the user)
  Wait check: ask: Away from the Mac, tap the ntfy push of a test question from Claude, Codex, Copilot, Kiro and Pi, and reply on the page. Each agent must go on with your reply.
- [ ] Move the Herdr plan and decision tools to waypoint (waiting for a gems release with PRD 00296)
  Wait check: `cd ~/git/src/github.com/buvis/gems && git ls-tree -r --name-only "$(git describe --tags --abbrev=0 --match "gems-v*" origin/master)" | grep -q prds/done/00296-`
  Why: the plan format, the decision store and the wait check exist twice until then.
  Do: intake 00022, phase 2. Move one caller at a time, each with its tests.
- [ ] Reduce Claude Code automation costs without lowering report quality
  Independent of waypoint. Check the scheduled runs from 2026-12-30 and the 2027-01-02 model review.
  Aim to reduce nine weekly Claude Code jobs to two only where repeated comparisons pass.
  First test local collection plus Kiro for the three Brush dry runs. Then test local Git plus
  Codex for ECC, Herdr Gallery and the Warden fork. Test Codex at high effort for backlog review.
  Keep checkup and hygiene on Claude until equivalent controls are proven.
  Compare pinned models and effort on identical inputs. Require equal accuracy, no new omissions
  or false alarms, and the same permissions, stop rules and evidence checks. Never replay writes.
  Measure cost per accepted report, including rejected attempts, retries and fallbacks.
  Keep Kiro credits and Codex tokens separate. Report unknown costs and document each decision.
- [ ] Run PRD 00024 agent-dispatch in a fresh attended session with independent review
- [ ] Run PRD 00025 agent-recovery in a fresh attended session with independent review (waiting for PRD 00024)
  Wait check: `test -f docs/dev/project-management/prds/done/00024-agent-dispatch-v1.md`
