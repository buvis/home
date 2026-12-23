# Discovery: Close the herdr-core Socket to Sandboxed Agents

## Classification

Depth: seed | Date: 2026-12-23 | Status: open, needs a decision by the user.
Found in a sandboxed Claude session that built `~/bin/wicket` (the phone menu
for Herdr). No escape was attempted.

## Premise check

- **The old door is closed.** `ai-agents.sb` lines 35-39 deny agents the
  sockets under `~/.config/herdr/`, because herdr can type into the user's
  unsandboxed panes (PRD 00160 Q2).
- **The new door is open (measured).** herdr-core (`hc`) replaced that herdr.
  Its socket is not under `~/.config/herdr/`, and the profile has no rule for
  it. In this sandboxed session `hc run`, `hc send`, `hc keys`, `hc label` and
  `herdr-app do tab.new` all worked.
- **What that allows (inferred, not tested).** The core starts the programs, not
  the agent, so they should not inherit the agent's Seatbelt profile. Then
  `hc run -- CMD` runs any command outside the sandbox with no warrant and no
  PIN. `hc send` types into the user's own shells. `hc read` reads any screen.

## Related question (not tested)

`ai-agents.sb` line 148 allows writes to all of `/dev/`. An agent may be able
to open the user's `/dev/ttysNNN`, draw on it, or compete for the typed input
while `warrant approve` asks for the PIN. Raised by the review of `wicket`.

## Why it is not a one-line deny

Agents use `hc` for real work: helpers (`hc run --bg`), `hc wait`, reports to
a parent (`hc send`), and hooks that set labels. A deny of the socket stops all
of it.

## Options to assess

1. A relay, as `~/bin/herdr-relay` does for herdr: it forwards reads, labels
   and sends to the caller's own children, and starts programs only through
   `run-agent`.
2. A deny of the socket. Agents then lose helpers in `hc`.
3. Accept the risk, and write that down beside PRD 00160 Q2.

## Next step

The user picks a direction. Then `/create-prd 00187`.
