# Harden the shared mod lib

Status: processed, specced as PRD 00019. Recorded 2026-12-25.

## Idea (from the follow-up of PRD 00009)

Four small items found in the review of PRD 00009 (`autopilot/reports/00009-acceptance.md`, "Follow-ups"):

1. `agentArgv` puts `run-agent` first on every machine. The machine `hall` has no `run-agent` (measured 2026-12-25 with `hc exec --on hall`). The PRs panel "Review with <agent>" ran `agent.run` directly before PRD 00009, so it worked there and now fails.
2. `tests/harness.mjs` has no raw-kids option and no style accessor. `tests/mod-ports.test.mjs` keeps its own `plain()` and `style()` helpers.
3. The import rule of `tests/lib-local.test.mjs` misses dynamic `import("./x")` and single-quoted imports.
4. `bin/sync-lib` has no lock between two runs and no rollback after a partial rename (`replaceAll`).

Not included: the inline unbound argv in `ship-it-issues` `takePick` and in Runway (PRD 00010 covers both).
