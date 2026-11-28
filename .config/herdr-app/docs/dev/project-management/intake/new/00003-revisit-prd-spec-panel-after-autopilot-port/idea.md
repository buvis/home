# Revisit the PRD and spec panel after the autopilot port

Status: intake, not yet specced. Recorded 2026-11-10.

## Idea (from the user)

also record somewhere as intake taht we need to revisit this enhancement once
autopilot gets ported from Claude specific to Agents Plugins standard in
agent-plugins

## Context

"This enhancement" is the PRD and spec panel:
`docs/dev/project-management/discovery/00002-prd-spec-panel.md`.

Trigger: `buvis/agent-plugins/plugins/autopilot` becomes runnable. On
2026-11-10 its `plugin.json` said execution is unavailable pending host
certification, and the panel is designed against the Claude-specific plugin
installed from the frozen `buvis/claude-autopilot` (0.10.0).

What to check then, as far as the discovery already shows:

- Command strings per agent: the panel sends `/autopilot:run-autopilot <prd>`
  to Claude and uses autocodex for Codex. A host-neutral autopilot may give
  every agent a gated command, which would remove the "ungated" buttons.
- State shape and location: `docs/dev/project-management/autopilot/state.json`
  fields (`prd`, `phase`, `next_phase`, `cycle`, `rework_cap`, task counts),
  the `prds/{backlog,wip,hold,done}` buckets, `wave.json`.
- Whether the port prints machine-readable status for all PRDs of a repo. If
  so, the panel should read that and drop its own bucket parsing.
- Whether the unattended loop can be pinned to one PRD (it cannot today).
- Whether autopilot now takes specflow specs as input (open in agent-plugins
  `meta/decisions.md` on 2026-11-10). If so, spec cards and PRD cards may
  share one start path.
- Where wave lane worktrees land (`<repo>-l<n>` beside the repo today, against
  the `~/git/src/worktrees/{repo}/` rule).
