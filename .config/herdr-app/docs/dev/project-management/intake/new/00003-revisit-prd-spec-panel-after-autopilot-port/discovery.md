# Discovery: Re-align Runway with the ported autopilot

## Classification
Depth: standard | Date: 2026-11-28

Source: `idea.md` beside this file.

Scored: clarity medium (what and why are clear, how depends on the port),
scope medium (four Runway modules), impact medium (Runway only), complexity
high in principle but blocked: the port has not settled the facts this work
depends on. So this pass refreshes the check list against shipped code and
parks the decisions until the trigger fires, instead of asking questions that
only the port can answer.

## Trigger (partly met on 2026-12-01)
Start this work when `buvis/agent-plugins/plugins/autopilot` can run:
`plugins/autopilot/plugin.json` no longer says "execution is unavailable
pending host certification", and agent-plugins PRD 00014
(`prds/hold/00014-autopilot-host-execution-v2.md`) has left `hold/`.
On 2026-12-01 (origin/master `2664db6`): 00014 is in `done/` (met), but
`plugin.json` is still version 0.10.0 with the "pending host certification"
text (not met). 00019 and 00085 are in `done/`; 00016, 00020 and 00021 are in
`backlog/`. Re-check when `plugin.json` changes.

## Problem
The idea targeted the panel design (`discovery/00002-prd-spec-panel.md`).
That design has since shipped as the `runway` mod (PRDs 00002, 00004, 00005,
00006 done; 00007 in backlog). Runway hard-codes facts of the Claude-only
autopilot 0.10.0: start commands, the `state.json` shape, the PRD buckets and
`wave.json`. When the host-neutral port replaces it, those facts can change
and Runway can show wrong stages or start the wrong thing, without an error.

## Requirements

### Must have
- Re-check every coupling point below against the ported autopilot, and fix
  each one that changed.
- Start buttons use the port's command per agent. Remove the Codex
  `autocodex --once` special case if the port gives Codex a gated command.
- If the port prints machine-readable status for all PRDs of a repo, read it
  and delete Runway's own bucket and state parsing.
- Show the worktree PRD scope (agent-plugins PRD 00085 `scope` in the
  selection result) on lane cards, if 00085 has shipped.
- Keep `node --test` suites in `mods/runway/` and `herdr-app check` green.

### Nice to have
- One start path for spec cards and PRD cards, if the port takes specflow
  specs as input.

### Out of scope
- Changes to autopilot itself. Report port defects in agent-plugins.
- Any work before the trigger fires.

## Constraints
- `~/.config/herdr-app` is not a git repo. Runway files are tracked in the
  buvis bare repo; `docs/dev/project-management/` is tracked nowhere
  (re-checked 2026-11-28). Build attended, not with `/run-autopilot`.
- `buvis/claude-autopilot` is frozen. Read the port, never the old repo.

## Codebase Context
- **Relevant code**:
  - `mods/runway/start.js:60-61`: Claude gets `/autopilot:run-autopilot <file>`;
    Codex gets `autocodex --once`, local only. Line 70 tip names
    "autopilot 0.10.0".
  - `mods/runway/start.js:6-7`: next PRD = first `wip/`, else first `backlog/`
    (mirrors 0.10.0 selection; the port's 00019 now scopes controller jobs to
    one PRD and 00085 adds a scope file, so this rule may change).
  - `mods/runway/read.js:12,38-39`: lists `prds/{backlog,wip,hold,done}` with
    `ls`, reads `autopilot/state.json` and `wave.json`.
  - `mods/runway/model.js:108-119`: stage text from `state.phase`,
    `cycle`, `rework_cap`, `next_phase`.
  - `mods/runway/lane.js:3,54`: refuses a lane whose worktree has a tracked
    `state.json`.
- **Integration points**: backlog PRD 00007 (lanes write the 00085 scope file)
  is the first piece of this alignment; its `eligibility:` line already waits
  for 00085. Do it before or inside this work, not twice.
- **Conventions**: pure logic in `model.js`, `start.js`, `lane.js` with I/O
  injected; tests in `*.test.mjs` with fake I/O.

## Check list at trigger time
| Item from `idea.md` | Known on 2026-11-28 |
|---|---|
| Command per agent | Unknown. Port skills still name `run-autopilot`. |
| `state.json` shape and path | Unknown; controller records PRD 00021 still in backlog on 2026-12-01. |
| Status for all PRDs | 00085 (done 2026-12-01): selection result carries `scope`; no all-PRD status command seen. |
| Pin loop to one PRD | Answered on 2026-12-01: 00019 and 00085 are done. Earlier note: 00019 scopes controller jobs to one PRD; 00085 adds a per-worktree scope file. |
| specflow specs as input | Not decided in agent-plugins `meta/decisions.md`. |
| Wave lane worktrees | Still `<repo>-l<n>` beside the repo (`skills/run-autopilot/references/waves.md:30`), against the worktree rule. Runway's own lanes already use `~/git/src/worktrees`. |

## Success Criteria
- Every row of the check list has an answer from the port, with a file or
  commit reference.
- A Start button on a backlog card in a checkout of a repo that uses the port
  starts the PRD that card shows, for Claude and Codex.
- Runway stage text matches the port's status for a PRD in each stage.

## Risks
- **The port changes again after the re-align**: read through the port's
  status output where it exists, so Runway follows it without code changes.
- **Old and new autopilot run side by side during cutover**: Runway must show
  both until the old plugin is uninstalled, or detect which one a checkout uses.

## Open Questions
- How does Runway tell which autopilot a checkout uses during the cutover?
- Does the port expose a status command (JSON) for all PRDs of a repo?
- Does Codex get a gated command, so `autocodex --once` goes away?
- Do wave lanes move to `~/git/src/worktrees/{repo}/`? If not, record the
  conflict in agent-plugins.

## Discovery Log
No questions asked. Every open decision depends on the port, which cannot run
yet (see Trigger). Facts were taken from code instead:
- Runway coupling points: `rg` over `mods/runway/{start,read,model,lane}.js`.
- Port status: `plugins/autopilot/plugin.json`, the agent-plugins PRD folders,
  and `git log` (00019 close-out commit `21b03ab`: "scope controller jobs to
  one PRD").
- Tracking: buvis `ls-files` for the intake folder returned nothing; the
  control path `mods/runway/main.js` returned a hit.
