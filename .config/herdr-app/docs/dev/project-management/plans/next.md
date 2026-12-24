# Plan for herdr-app

Scope: the queued PRDs of this home, one at a time, starting with 00009.

- [x] Run PRD 00017 split-sidebar-main
      Attended, no autopilot loop here. The PRD is in prds/backlog.
- [x] Commit the focused-folder fix and its tests (waiting for the user)
      `~/bin/warrant approve 7ed6244ed600f3f3615301300e2c7dcd`
- [ ] Run PRD 00009 shared-mod-lib (attended), then its click list
      PRD: `prds/hold/00009-shared-mod-lib-v1.md`. Move it to `prds/wip` at the start.
      Its hold condition (00007 in `prds/done`) is met.
      No autopilot loop here: build attended, run all review lenses, commit through warrant.
      Re-check the line numbers and test counts of 2026-11-29 before each edit.
      The click list is Phase 3 of the PRD; the person runs it.
- [ ] Run PRD 00010 roster-agent-popup (attended)
      PRD: `prds/hold/00010-roster-agent-popup-v1.md`. Starts when 00009 is in `prds/done`.
      Build as step 00009: attended, all review lenses, commit through warrant.
- [ ] Run PRD 00011 mod-ui-kit (attended)
      PRD: `prds/hold/00011-mod-ui-kit-v1.md`. Starts when 00010 is in `prds/done`.
      Build as step 00009.
- [ ] Run PRD 00012 panel-status-signals (attended)
      PRD: `prds/hold/00012-panel-status-signals-v1.md`. Starts when 00011 is in `prds/done`.
      Build as step 00009.
- [ ] Run PRD 00013 clone-mods-shared-lib (attended)
      PRD: `prds/hold/00013-clone-mods-shared-lib-v1.md`. Starts when 00012 is in `prds/done`.
      Build as step 00009.
- [ ] Run PRD 00014 gallery-mods-shared-lib (attended)
      PRD: `prds/hold/00014-gallery-mods-shared-lib-v1.md`. Starts when 00013 is in `prds/done`.
      Build as step 00009.
