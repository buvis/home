# Discovery: Retire the Old Herdr Relay

## Classification

Depth: standard | Date: 2026-12-25 | Status: specced as PRD 00190.
Source: the backlog review of 2026-12-24
(`audit-results/backlog-review-2026-12-24.md`, gap 5) and the
worktree plan (`plans/next.md`). Written by `/follow-up`, which skips
`review-discovery-doc` on purpose.

## Problem

herdr-core replaced the old herdr. The user left the Herdr TUI on 2026-11-08
(discovery 00186). The relay that PRD 00160 built for the old herdr still runs
under launchd with `KeepAlive`, and its upstream socket
`~/.config/herdr/herdr.sock` does not exist (2026-12-24). Its script, its
test, its launcher block and two comments stay in the tools that guard the
sandbox. PRD 00187 builds a second relay in the same folder, and PRD 00174
leaves the old plist out and reports the old relay for retirement. Dead code
in a security tool costs attention at each review.

## Requirements

### Must have

1. The launchd job `com.buvis.herdr-relay` is stopped and its plist is gone.
2. `~/bin/herdr-relay`, `~/bin/tests/test_herdr_relay.py`,
   `~/.config/herdr-relay/relay.sock` and `~/Library/Logs/herdr-relay.log`
   are gone.
3. The launcher no longer points `HERDR_SOCKET_PATH` at the old relay.
4. The profile keeps its deny for sockets under `~/.config/herdr/`. Only the
   comment changes. A test binds the deny, so that it does not go away with
   the relay.
5. Each removal has a premise check. A failed premise stops the work.

### Out of scope

- The old `herdr` tool in the mise config (`herdr = "latest"`), the folder
  `~/.config/herdr/plugins` and the `herdr-plugins` repo. The user decides
  when they go.
- The new relay, its plist and its log (PRD 00187).
- The folder `~/.config/herdr-relay`: the new relay uses it.

## Constraints

- Build after PRD 00187. It uses the old relay, its plist and the launcher
  block as models, and it shares the folder.
- Build after PRD 00174. It decides what it does with the old plist.
- Attended hand-build with `eligibility: /usr/bin/false`. Staged copies under
  `docs/dev/tmp/`. One warrant request with pinned files deploys them.

## Codebase Context

- **Relevant code** (read 2026-12-25):
  - `~/bin/herdr-relay` and `~/bin/tests/test_herdr_relay.py`: tracked in the
    dotfiles repo.
  - `~/Library/LaunchAgents/com.buvis.herdr-relay.plist`: not tracked.
    `RunAtLoad`, `KeepAlive`, log `~/Library/Logs/herdr-relay.log`.
  - `~/bin/run-agent` lines 126-130: the block that sets `HERDR_SOCKET_PATH`
    to `~/.config/herdr-relay/relay.sock` when the name is set.
  - `~/.config/seatbelt/ai-agents.sb` lines 35-39: the comment and the deny
    for sockets under `~/.config/herdr/`.
  - No file in `~/.claude/hooks`, `~/.codex/hooks`, `~/.config/bash`,
    `~/.config/shell-hooks`, `~/.config/herdr-app/bin` or
    `~/.config/herdr-app/mods` names the relay or `HERDR_SOCKET_PATH`
    (searched 2026-12-25; a log file is the only hit).
- **Conventions**: the staged tests and the pinned `install.sh` request of
  PRD 00188; `test_run_agent.py` traces the launcher with `bash -x`.
- **Integration points**: the launcher, the profile, the two test files.

## Success Criteria

- `launchctl print gui/$(id -u)/com.buvis.herdr-relay` exits non-zero.
- The five paths of requirements 1 and 2 do not exist.
- The traced launcher does not export `HERDR_SOCKET_PATH`.
- A sandboxed process cannot connect to a socket under `~/.config/herdr/` of a
  throwaway home.
- The host suite is green.

## Risks

- **The user starts the old herdr again.** Its status reports then stop,
  because agents cannot reach its sockets. Mitigation: the premise check on
  `~/.config/herdr/herdr.sock` stops the build while the old herdr runs.
- **Something still uses the relay socket.** Mitigation: the searches above,
  repeated at the build.

## Open Questions

- None for the build. For the user, later: does the old `herdr` tool stay in
  the mise config?

## Discovery Log

No question went to the user: each answer is from files.

### Q1: What triggers this need?
**Answer** (from the review): a preventive clean-up. The relay has no
upstream, and two PRDs in the backlog name it as a leftover.

### Q2: What is out of scope?
**Answer** (from PRD 00187 and the mise config): the new relay and the old
tool itself.

### Q3: How will you know that it works?
**Answer** (from the conventions of PRD 00188): the checks in "Success
Criteria" run without a person.

### Q4: Which components does it touch?
**Answer** (from the scan): the launcher, the profile, their tests, one
launchd job and four loose files.

### Q5: Keep or remove the socket deny?
**Answer** (decided by Claude): keep it. A deny costs nothing, and without it
an old herdr that runs again would be open to every agent.
