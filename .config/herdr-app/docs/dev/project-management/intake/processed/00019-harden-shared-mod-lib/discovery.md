# Discovery: Harden the shared mod lib

## Classification
Depth: minimal | Date: 2026-12-25
Source: `idea.md` beside this file.
Scope: repo (home `~/.config/herdr-app`, attended build, no autopilot loop).

## Problem
PRD 00009 made `lib/buvis-lib.js`, `bin/sync-lib` and `tests/harness.mjs` the base of every mod. Its review left four known gaps. One is a regression: `agentArgv` always puts `run-agent` first, but a remote machine such as `hall` has no `run-agent`, so an agent that the PRs panel starts there fails. The other three are weak spots in the tools that guard the lib: a test helper that two test files re-implement, an import check that misses two import forms, and a sync tool that is unsafe against two runs at once and against a failed rename.

## Requirements

### Must have
- `agentArgv` and `openIn` know the machine. For a remote machine (`on` set) the argv has no `run-agent` wrapper and no `--no-sandbox`, and keeps the Codex `--no-daemon` and Copilot `-i` rules. A test pins a remote and a local case. Callers pass `on`: PRs `worktree` and `startFix`, Issues `issueStart`, Runway `argvFor`.
- `tests/harness.mjs` gives a style accessor and a raw-kids option. `tests/mod-ports.test.mjs` drops its `plain()` and `style()` helpers and uses them. No assertion is removed or weakened.
- `tests/lib-local.test.mjs` finds `import("./x")` and single-quoted imports when it checks that a managed source imports no other managed source. A test proves it with a temp source that uses each form.
- `bin/sync-lib` takes a lock for a run (one lock file in the app home, removed on exit, a stale lock from a dead process is ignored) and rolls back the renames of one mod when a later rename fails. Tests: `second_run_waits_or_refuses_while_locked` and `partial_rename_is_rolled_back`.

### Out of scope
- The unbound argv at `takePick` and Runway: PRD 00010.
- New lib functions, new copies, a move of the managed sources.

## Constraints
- A mod cannot import from outside its folder: lib changes go through `bin/sync-lib` to all 11 copies.
- Existing tests keep their assertions. The full suite passes: `node --test tests/*.test.mjs mods/*/*.test.mjs mods/runway/test.mjs`.

## Codebase Context
- **Relevant code**: `lib/buvis-lib.js` (`agentArgv`, `openIn`), `bin/sync-lib.mjs` (`replaceAll`, `syncAll`), `tests/harness.mjs`, `tests/lib-local.test.mjs`, `tests/mod-ports.test.mjs`.
- **Conventions**: tests named for the rule they enforce; managed copies edited only through the source.
- **Integration points**: `mods/ship-it-prs/main.js` (`worktree`, `startFix`), `mods/ship-it-issues/issues.js` (`issueStart`), `mods/runway/main.js` (`argvFor`).

## Success Criteria
- A PR review started on `hall` runs `<agent> ...` with no `run-agent` (test, plus one check by hand).
- `rg -c "function plain|function style|const plain|const style" tests/mod-ports.test.mjs` finds nothing.
- `bin/sync-lib status` exits 0 and the full suite passes.

## Risks
- **Another PRD (00010) edits the same callers**: build this PRD after 00010, or merge on the shared lines.
- **A lock file left by a crash blocks later runs**: the lock records its process id, and a dead process is ignored.

## Open Questions
- Does the Runway lane start on a remote machine at all? If not, `argvFor` needs no change.

## Discovery Log
Input was sufficiently clear - no questions needed. Items and measurements come from `reports/00009-acceptance.md` and the `hc exec --on hall` check of 2026-12-25.
