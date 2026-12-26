---
default_model: opus
model_tier_rationale: the deploy removes live files and a launchd job outside the repo; the edits themselves are exact text below
design: skip
eligibility: /usr/bin/false
---

# Retire the old herdr relay

Source: [Discovery 00190](../../discovery/00190-retire-the-old-herdr-relay.md)
Scope: repo

Lane: hand-built in an attended session, like PRD 00188. `eligibility: /usr/bin/false` keeps the unattended drain away: every deploy target is outside the sandbox write allowlist. Implementation edits staged copies under `docs/dev/tmp/00190-stage/`. Paths are relative to `~/.claude` unless they start with `~/`.

Order: build after PRDs 00187 and 00174. PRD 00187 uses the old relay, its plist and the launcher block as models and shares the folder `~/.config/herdr-relay`. PRD 00174 decides what it does with the old plist. Premise check before the build: both PRDs are in `prds/done/`. If one is not, stop and report.

## Overview

### Problem Statement

herdr-core replaced the old herdr, and the user left the Herdr TUI on 2026-11-08. The relay of PRD 00160 still runs under launchd with `KeepAlive`, and its upstream socket `~/.config/herdr/herdr.sock` does not exist (2026-12-24). Its script, its test, a launcher block and two comments stay in the tools that guard the sandbox. Each review reads them again.

### Target Users

The solo developer and each reviewer of the launcher and the profile.

### Success Metrics

- `test_run_agent.py` and `test_seatbelt_profile.py` pass on the host against the live files, with no skipped test.
- `test_the_launcher_leaves_the_old_herdr_socket_name_alone` fails against the launcher of today.
- `launchctl print gui/$(id -u)/com.buvis.herdr-relay` exits non-zero after the deploy. The deploy script runs it and its output shows the result: an agent session cannot run `launchctl`.

## Functional Decomposition

### Capability: Retirement

The old relay stops, and the deny that it stood beside stays.

#### Feature: The old job and its files are gone
- **Description**: The launchd job is stopped, and the files of the old relay are removed.
- **Inputs**: The live job `com.buvis.herdr-relay` and five paths.
- **Outputs**: No job, no file.
- **Behavior**: Removed: `~/Library/LaunchAgents/com.buvis.herdr-relay.plist`, `~/bin/herdr-relay`, `~/bin/tests/test_herdr_relay.py`, `~/.config/herdr-relay/relay.sock`, `~/Library/Logs/herdr-relay.log`. The folder `~/.config/herdr-relay` stays: the relay of PRD 00187 uses it. Each file `~/bin/tests/__pycache__/test_herdr_relay.*.pyc` goes too (not tracked). The job and each of the five paths can be gone already, because the worktree plan has a step that stops the job before this PRD: the script then says so and goes on. Premise, checked again in the deploy script: `~/.config/herdr/herdr.sock` does not exist, so no old herdr runs. If it exists, remove nothing and report.

#### Feature: The launcher leaves the old socket name alone
- **Description**: The launcher no longer points `HERDR_SOCKET_PATH` at the old relay.
- **Inputs**: The launcher block below.
- **Outputs**: A launcher without it.
- **Behavior**: A value of `HERDR_SOCKET_PATH` that the caller has passes through as it is. The socket that it names stays denied by the profile. Premise: the block is in the live launcher exactly as written below, and no other line names `HERDR_SOCKET_PATH` (PRD 00187 leaves the block as it is). If not, stop and report.

#### Feature: The old herdr sockets stay denied
- **Description**: The profile keeps the deny for sockets under `~/.config/herdr/`.
- **Inputs**: The comment above the deny form.
- **Outputs**: A new comment and one test.
- **Behavior**: The deny form does not change. A deny costs nothing, and without it an old herdr that runs again is open to every agent. The new test binds the deny, so that a later clean-up cannot remove it with the relay.

## Structural Decomposition

### Repository Structure

```
docs/dev/tmp/00190-stage/
├── bin/
│   ├── run-agent                       # Maps to: The launcher leaves the old socket name alone
│   └── tests/
│       ├── test_run_agent.py           # Maps to: The launcher leaves the old socket name alone
│       └── test_seatbelt_profile.py    # Maps to: The old herdr sockets stay denied
├── .config/seatbelt/
│   └── ai-agents.sb                    # Maps to: The old herdr sockets stay denied
├── bootstrap.sh                        # Maps to: The old job and its files are gone (the one line of the request)
├── install.sh                          # Maps to: The old job and its files are gone
└── test_install.py                     # Maps to: The old job and its files are gone (the installer on a throwaway home)
```

### Module: Launcher
- **Maps to capability**: Retirement
- **Location**: `docs/dev/tmp/00190-stage/bin/run-agent`
- **Responsibility**: Starts a sandboxed run without a word about the old relay.
- **Exports**: none (a script)

Remove these five lines and the empty line after them:

```bash
# herdr: the profile denies its sockets (they run commands in the user's
# panes); status hooks report through ~/bin/herdr-relay instead (PRD 00160).
if [[ -n "${HERDR_SOCKET_PATH:-}" ]]; then
  export HERDR_SOCKET_PATH="$HOME/.config/herdr-relay/relay.sock"
fi
```

### Module: Profile
- **Maps to capability**: Retirement
- **Location**: `docs/dev/tmp/00190-stage/.config/seatbelt/ai-agents.sb`
- **Responsibility**: Keeps the deny and says why.
- **Exports**: none (a profile)

Replace the three comment lines above the form `(deny network-outbound` that names `/\\.config/herdr/` with:

```scheme
;; The old herdr's sockets served `pane run` / `send-keys` into the user's
;; unsandboxed panes. Its relay is retired (PRD 00190). The deny stays, in case
;; an old herdr runs again.
```

### Module: Tests
- **Maps to capability**: Retirement
- **Location**: `docs/dev/tmp/00190-stage/bin/tests/test_run_agent.py`, `docs/dev/tmp/00190-stage/bin/tests/test_seatbelt_profile.py`
- **Responsibility**: Binds the launcher change and the deny.
- **Exports**: none
- **New symbols**: `OldHerdrTests`, `test_the_launcher_leaves_the_old_herdr_socket_name_alone`, `OldHerdrSocketTests`, `test_agents_cannot_connect_to_an_old_herdr_socket`

`test_the_launcher_leaves_the_old_herdr_socket_name_alone` runs the traced launcher the way `ProjectFolderTests` does, with `HERDR_SOCKET_PATH` set to a path in the throwaway home, and finds no `export HERDR_SOCKET_PATH` in the trace. The control: the trace holds the line that starts `sandbox-exec`, so the launcher ran to its end. `test_agents_cannot_connect_to_an_old_herdr_socket` binds a real socket at `.config/herdr/herdr.sock` of a throwaway home and connects from inside the sandbox, the way the socket tests of PRD 00187 do. It runs on the host only. A control in the same test connects to a socket in a folder beside it, `.config/other/`, and succeeds.

### Module: Installer
- **Maps to capability**: Retirement
- **Location**: `docs/dev/tmp/00190-stage/install.sh`, `docs/dev/tmp/00190-stage/bootstrap.sh`, `docs/dev/tmp/00190-stage/test_install.py`
- **Responsibility**: Stops the job, removes the old files, puts the staged files live, checks them, commits and pushes. Phase 2 has the contract. `test_install.py` runs the script on a throwaway home with a throwaway repo and a fake `launchctl`, as the one of PRD 00188 does.
- **Exports**: none (a script)

## Dependency Graph

### Foundation Layer (Phase 0)
No dependencies - built first.

- **Stage**: Copies of the live files, taken after the deploys of PRDs 00187 and 00174.

### Core Layer (Phase 1)
- **Launcher**: Depends on [Stage]
- **Profile**: Depends on [Stage]
- **Tests**: Depends on [Launcher, Profile]

### Integration Layer (Phase 2)
- **Host deploy**: Depends on [Launcher, Profile, Tests] and the review. One warrant request that the user approves.

## Implementation Phases

### Phase 0: Foundation
**Goal**: A stage that is equal to the live files, and premises that hold.

**Tasks**:
- [ ] Check the premises (no deps) - Acceptance: PRDs 00187 and 00174 are in `prds/done/`; `ls ~/.config/herdr/herdr.sock` says that the file does not exist; `rg -l "bin/herdr-relay|herdr-relay/relay\.sock|com\.buvis\.herdr-relay|HERDR_SOCKET_PATH" ~/.claude/hooks ~/.codex/hooks ~/.config/bash ~/.config/shell-hooks ~/.config/herdr-app/bin ~/.config/herdr-app/mods ~/bin --glob "!*.log" --glob "!run-agent" --glob "!herdr-relay" --glob "!test_herdr_relay.py"` prints no file (measured 2026-12-25: only those three files of `~/bin` match; the pattern names the old relay only, because the relay of PRD 00187 has the same folder); `rg -c "HERDR_SOCKET_PATH" ~/bin/run-agent` prints 2; `ls ~/.config/launchagents/com.buvis.herdr-relay.plist` says that the file does not exist (PRD 00174 leaves the old plist out). If one check fails, stop and report: something still uses the old relay, or the launcher changed.
- [ ] Copy `~/bin/run-agent`, `~/bin/tests/test_run_agent.py`, `~/bin/tests/test_seatbelt_profile.py` and `~/.config/seatbelt/ai-agents.sb` into the staged layout above (depends on: the premise task) - Acceptance: `cmp` of each staged copy against its live source exits 0 before any edit.

**Exit Criteria**: Four staged copies, each equal to its live source.

### Phase 1: Core
**Goal**: The launcher and the profile without the old relay, tested as far as a sandboxed session can.

**Tasks**:
- [ ] Remove the block from `docs/dev/tmp/00190-stage/bin/run-agent` and add `OldHerdrTests` to `docs/dev/tmp/00190-stage/bin/tests/test_run_agent.py` (depends on: Phase 0) - Acceptance: `python3 -m unittest discover -s docs/dev/tmp/00190-stage/bin/tests -t docs/dev/tmp/00190-stage/bin/tests -p test_run_agent.py` exits 0. With the live launcher in place of the staged one, `test_the_launcher_leaves_the_old_herdr_socket_name_alone` fails. `rg -c "bin/herdr-relay|HERDR_SOCKET_PATH" docs/dev/tmp/00190-stage/bin/run-agent` prints nothing.
- [ ] Replace the comment in `docs/dev/tmp/00190-stage/.config/seatbelt/ai-agents.sb` and add `OldHerdrSocketTests` to `docs/dev/tmp/00190-stage/bin/tests/test_seatbelt_profile.py` (depends on: Phase 0) - Acceptance: `diff` of the staged and the live profile shows the three comment lines only; `load_profile` of `~/bin/warrant` returns equal roots for both; `python3 -m py_compile docs/dev/tmp/00190-stage/bin/tests/test_seatbelt_profile.py` exits 0 (the new test starts the real sandbox, so it runs in Phase 2).
- [ ] Review the staged diff for correctness and security in a fresh context (depends on: both tasks above) - Acceptance: no open CRITICAL or HIGH finding.

**Exit Criteria**: The staged launcher test is green and the review is closed.

### Phase 2: Integration
**Goal**: The old relay is gone and the change is published.

**Tasks**:
- [ ] Write `docs/dev/tmp/00190-stage/install.sh`, `docs/dev/tmp/00190-stage/bootstrap.sh` and `docs/dev/tmp/00190-stage/test_install.py` in the shape that PRD 00188 ran, and submit one warrant request: `/bin/bash -c '<the one line of bootstrap.sh>' install-00190 <install.sh> <sha256>`, then six pairs `<file> <sha256>`: the four staged files, this PRD at its place in `prds/wip/`, and its discovery (depends on: Phase 1) - Model: the three files of that name in `docs/dev/tmp/00188-stage/`, when that stage is still there. The contract, taken from that installer (review of 2026-12-25): agents can write the stage and the docs, so the bootstrap copies `install.sh` to a new folder directly under `$HOME`, checks its sha256 and runs the copy; each file argument is read once, and only a copy whose sha256 equals its argument is tested, installed, moved or committed; the script keeps `HOME`, `USER`, `LOGNAME`, `LANG`, `TERM` and `SSH_AUTH_SOCK` of the caller and no other name, sets `PATH=/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin` and keeps its temp files in the new folder; a suite with a skipped test is not green. It stops at the first failure and does, in order: stop if `~/.config/herdr/herdr.sock` exists; run both test files from the copies; stop if a live target is not the file that the stage was copied from, has edits that are not committed or has staged changes; run each test file in `~/bin/tests` (each must be the file that HEAD holds), `~/bin/warrant list`, and `~/bin/run-agent /usr/bin/true` from `~/.claude`; keep copies of the four live files and of each of the plist, `~/bin/herdr-relay` and `~/bin/tests/test_herdr_relay.py` that is there; note whether the job is loaded, then stop it with `launchctl bootout gui/$(id -u)/com.buvis.herdr-relay` (a job that is not loaded is no failure); remove each of the five paths of "The old job and its files are gone" that is there, and the `.pyc` files; install the four files from the copies; run the same host checks again; if one of these fails, put each kept copy back and start the job again with `launchctl bootstrap`, but only when it was loaded at the start; print the exit code of `launchctl print gui/$(id -u)/com.buvis.herdr-relay` and the result of `ls` for each of the five paths; move this PRD to `prds/done/` from its verified copy; commit with a private index; stop if a committed file differs from its verified copy; set the shared index to HEAD for the deploy paths with `git reset -q HEAD -- <paths>`; push the checked commit id to `refs/heads/master`; remove the new folder. Reason for the index step: this commit removes two tracked files, and the shared index still holds them, so the next plain commit of a session would put them back. If warrant refuses `/bin/bash`, hand the same command to the user as one line. Acceptance: `python3 -m unittest discover -s docs/dev/tmp/00190-stage -t docs/dev/tmp/00190-stage -p test_install.py` exits 0 before the request; the output of the request shows both test files green, before and after the install, with no skipped test; it shows that `launchctl print` exits non-zero and that none of the five paths exists.
- [ ] Commit content (part of that script) - Acceptance: `git --git-dir="$HOME/.buvis" show --stat --format= HEAD` lists exactly the four live files, the removals of `bin/herdr-relay` and `bin/tests/test_herdr_relay.py`, this PRD in `prds/done/`, and the discovery if it is not in git yet; `git --git-dir="$HOME/.buvis" --work-tree="$HOME" diff --cached --stat HEAD` prints nothing for these paths.

**Exit Criteria**: `python3 -m unittest discover -s ~/bin/tests -t ~/bin/tests` is green on the host.

## Test Strategy

### Critical Scenarios
- **Happy path**: a sandboxed run with `HERDR_SOCKET_PATH` in its environment → Expected: the launcher exports no new value (`test_the_launcher_leaves_the_old_herdr_socket_name_alone`).
- **Attack**: an agent connects to a socket under `~/.config/herdr/` → Expected: refused, while a socket in another folder answers (`test_agents_cannot_connect_to_an_old_herdr_socket`).
- **Edge case**: the job is stopped and its plist is gone before the deploy → Expected: the script says so, removes the rest and does not start the job after a failure (`test_install.py`).
- **Error case**: the old herdr runs at the deploy → Expected: the script stops before it removes a file.

## Risks

- **The user starts the old herdr again.** Its status reports then stop, because agents cannot reach its sockets and no relay is there. The `herdr` tool stays in the mise config; the user decides when it goes.
- **Something still uses the relay socket.** The premise task searches for it. A client outside the searched folders would get a refused connection, not wrong data.
- **A failed deploy leaves the job stopped.** The script puts the files back when a live test fails. It starts the job again only when the job was loaded at the start.
