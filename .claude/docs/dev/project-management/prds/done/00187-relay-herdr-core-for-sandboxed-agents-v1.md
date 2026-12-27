---
default_model: opus
model_tier_rationale: a new trust boundary - caller identity, blocking calls in threads, and refusals where a miss is a silent sandbox escape
design: skip
eligibility: /usr/bin/false
---

# Relay herdr-core for sandboxed agents

Source: [Discovery 00187](../../discovery/00187-close-the-herdr-core-socket-to-sandboxed-agents.md). Its option 1 (a relay) is chosen, as in PRD 00160 Q2 for the old herdr. Option 2 (deny only) stops helpers and the session labels that Revive needs. Option 3 (accept) leaves the warrant PIN without effect.

**Build PRD 00188 first.** Both change the launcher and the profile, and the relay starts programs through that launcher.

**Do not push this file before the fix is live.** `buvis/home` is public. It goes out in the deploy commit (Phase 3).

Lane: hand-built in an attended session, like PRDs 00163, 00180 and 00188. `eligibility: /usr/bin/false` keeps the unattended drain away. Implementation edits staged copies under `docs/dev/tmp/00187-stage/`. Paths are relative to `~/.claude` unless they start with `~/`.

## Overview

### Problem Statement

Sandboxed agents can reach the herdr-core socket. The core starts programs itself, so they do not get the sandbox of the agent that asked. Measured on 2026-12-24 with `sandbox_check`: the agent session is sandboxed, the core and the process that holds the terminals are not. The user's own shell in the same terminal is not sandboxed either.

So `hc run`, `hc exec` and `hc file write` act outside the sandbox with no warrant and no PIN, and `hc send` can type into the user's shells. No escape was attempted.

The Herdr app has a second socket, `~/.config/herdr-app/herdr-app.sock`. `herdr-app do tab.new` with `argv` starts programs through the same core. Closing only the first socket closes nothing.

### Target Users

The solo developer, and the agents that run helpers in `hc`. In the 45 days before 2026-12-24, Claude sessions used mostly `hc read`, `ls`, `get`, `label`, `run`, `send` and `wait`. Codex and Copilot sessions use the same set.

### Success Metrics

- `test_hc_relay.py`, `test_run_agent.py` and `test_seatbelt_profile.py` pass on the host against the live files.
- In a new sandboxed session, `hc run -- /usr/bin/true` works through the relay, and `hc exec -- /usr/bin/true` is refused.
- `~/bin/warrant request` and `~/bin/wicket` work as before.

## Functional Decomposition

### Capability: Relay

One socket for sandboxed agents, which forwards only safe requests to the core.

#### Feature: Caller identity
- **Description**: The relay finds out who asks. It never believes the request.
- **Inputs**: The process id of the peer (`getsockopt(0, LOCAL_PEERPID)`), its parent chain (`proc_pidinfo`, flavor 3), and the terminals from `terminal.list`.
- **Outputs**: The caller's terminal: the live local terminal whose `pid` is the nearest process in the chain. Or none.
- **Behavior**: `hc` sends `caller` as text (the value of `HC_TERMINAL_ID` in a terminal, else `ppid:NNN`; read in `hc schema`), so a client can lie. Tests cover both forms. The relay replaces `caller` with the address it found. A helper of the caller is a local terminal whose `parent` chain reaches the caller's terminal. A name is resolved to an address once, and the address is forwarded. An address with `/` (another machine) is refused.

#### Feature: Allowed requests
- **Description**: An allowlist by method and target. Every other method is refused.
- **Inputs**: One JSON-RPC request per line.
- **Outputs**: The core's reply, or an error with code `-32000` and `data.kind` `forbidden`. `hc` prints such an error with its hint (measured). Every hint names `~/.claude/agent-docs/hc-in-the-sandbox.md`.
- **Behavior**: The request is built again from the known parameters. Unknown parameters are dropped.

| Methods | Allowed target |
|---|---|
| `terminal.list`, `terminal.get`, `templates.list`, `server.status` | any |
| `terminal.label` | own terminal and helpers |
| `terminal.read`, `terminal.wait`, `terminal.kill`, `terminal.rm` | helpers; `terminal.wait` with `children` also for the caller |
| `terminal.send`, `terminal.keys`, `terminal.interrupt` | helpers whose own first process is sandboxed at that moment, and that are not kept (`keep`) |
| `terminal.run` | see "Sandboxed helpers" |

Refused as a result: `machine.*`, `file.*`, `doc.*`, `terminal.attach`, `terminal.keep`, `terminal.put*`, `events.subscribe`, `server.stop`, `server.restart`.

Two methods of the API are in no row (`hc schema`, 0.1.23; backlog review 2026-12-24): `hello` (the handshake; its `framed: true` switches the connection to framed mode, which the relay cannot judge line by line) and `rpc.discover` (returns the schema). It is not measured whether a stock `hc` sends `hello` first, or whether a foreground `hc run` needs framed mode. Rule: Phase 1 records what a stock `hc` sends. The relay forwards `hello` or `rpc.discover` only when that record shows that an allowed command needs it, and it always removes `framed`. A command that needs framed mode or `terminal.attach` stays refused, and the agent text names it. If `hc run -- /usr/bin/true` (Success Metric 2) is such a command, stop after Phase 1 and report.

Result of the record (2026-12-27, `hc-requests.txt`): each command sends one request. None sends `hello`, and a foreground `hc run` needs no framed mode and no `terminal.attach`. So the relay refuses `hello` and `rpc.discover`. A stock `hc` reads `HC_SOCKET` and ignores `HC_TERMINAL_SOCKET`.

Changed 2026-12-27 (build): a kept helper gets no text. The core can put a shell of the user in the place of its program while a text waits. `terminal.get` needs no terminal of the caller.

Changed 2026-12-27 (review): the label `revive.cwd` names only a folder that the caller can write, with the same check as the folder of a helper. After a restart of the core, the Revive mod starts an agent in that folder by itself, so a free value would open another project. No other label of Revive or of the Herdr app starts a program: Revive checks the session id, takes flags only from its own list and quotes each word.

A helper cannot type a report into its parent (`hc send <parent>`), because the parent's terminal is a login shell with an agent in front. When that agent ends, the text runs in the user's shell. The refusal hint says: "Write your result to a file or leave it on your screen. Your parent reads it with hc wait and hc read."

#### Feature: Sandboxed helpers
- **Description**: `terminal.run` starts the program inside the sandbox.
- **Inputs**: `argv` or `line`, `cwd`, `name`, `labels`, `wait`, `timeout`, `rm`, and the parameters for the lifetime (die_with_parent and outlive_parent in `hc schema`). The schema has three more parameters that this list does not pass on: display, size and no_parent. They are dropped as unknown parameters, so a helper gets the default look and size, and it always has a parent. Changed 2026-12-27 (build): `no_notify` is not passed on either. The relay always sets it.
- **Outputs**: A terminal whose `argv` is `~/bin/run-agent --project <project> <argv>`.
- **Behavior**:
  - `line` becomes `/bin/sh -lc <line>`. Neither `argv` nor `line` becomes `/opt/homebrew/bin/bash -l`.
  - `cwd` is resolved to its real path. `<project>` is the nearest folder up that holds `.git`, else `cwd`, as in PRD 00188. The caller must be able to write both: `sandbox_check(pid, "file-write-data", path)` returns 0. So a helper never starts in a folder, or gets a project, that its caller cannot write. Its project can be another one than that of the caller: see Risks.
  - Refused: a first word that starts with `-` (the launcher and `sandbox-exec` read it as an option), any `env` (it reaches the launcher before the sandbox starts), `on`, `keep`, and a caller without a terminal.
  - `no_notify` is always true (changed 2026-12-27, build). The core types a note about a helper into the terminal of its parent. That is the text into the parent that this PRD refuses for `hc send`, for the same reason. The caller uses `hc wait` and `hc read`.
  - One leading word `run-agent` or `~/bin/run-agent` is dropped (added 2026-12-27, build). Agents are told to start sessions with it, the relay starts it already, and a second sandbox starts only when its profile and project are those of the first one (measured 2026-12-27: status 0 in the project of the session, 71 in another).
  - `parent` is always the caller's terminal. `keep` is always false, because the core restarts a kept terminal without the relay.
  - Templates do not work through the relay: the core sees the launcher as the program.

### Capability: Closed doors

#### Feature: Socket denies
- **Description**: The profile denies the direct ways to the core.
- **Inputs**: `_HOME`, `_PROJECT_DIR`.
- **Outputs**: Deny forms after every allow.
- **Behavior**: Connections to sockets under `~/.local/state/herdr-core/` are denied. Writes to `~/.local/state/herdr-core` and `~/.config/herdr-core` are denied (state, shell setting, templates: the core acts on them). Connections to `~/.config/herdr-app/herdr-app.sock` are denied, except when the project is `~/.config/herdr-app`. Added by the backlog review of 2026-12-24: writes to `~/.config/herdr-relay` are denied (the socket and the log of the relay). Writes to `~/.config/herdr-app` are denied, except when the project is `~/.config/herdr-app`. Reason: the Herdr app and the login shell (`~/.bash_profile`, the Revive block) run mod code from that folder, and after PRD 00188 a session can have the project `~/.config`. Without this form the gap that Risks accepts "for that project only" is also open for that second project. Added by the backlog review of 2026-12-25: `~/.local/state` is locked by name. The socket deny names a path below that folder, and each agent can write and move the folder. After such a move the socket has a path that no deny names. So the folder denies of this PRD go into the two deny forms of PRD 00188, whose tests hold the lock in place: `.local/state/herdr-core` and `.config/herdr-relay` into the first form and into `HELD`, `.local/state` into the second form and into `ABOVE`. `.config/herdr-core` is in the first form already.

#### Feature: Launcher
- **Description**: Sandboxed programs find the relay, and a helper gets exactly the project that was checked.
- **Inputs**: `--project <folder>` as the first argument.
- **Outputs**: `HC_SOCKET` in the environment of sandboxed programs, and `HC_TERMINAL_SOCKET` with the same value when the caller has that variable.
- **Behavior**: The launcher exports `HC_SOCKET="$HOME/.config/herdr-relay/hc.sock"` just before `sandbox-exec`, not for `--no-sandbox`. The core also gives each terminal `HC_TERMINAL_SOCKET` with the path of its own socket (seen in a session on 2026-12-24, where `HC_SOCKET` was not set). Revive's hook dials that variable itself (`coreUp` in `~/.config/herdr-app/mods/revive/revive.mjs`) and skips when the connection fails. So when `HC_TERMINAL_SOCKET` is set, the launcher sets it to the relay path too, in the shape of its `HERDR_SOCKET_PATH` block. Leave that block as it is, and name `HERDR_SOCKET_PATH` in no new line: PRD 00190 removes the block by its exact text (backlog review 2026-12-25). Without this, the socket deny stops the session labels that this PRD keeps the relay for. Not measured: which of the two variables a stock `hc` prefers; Phase 1 records it. With `--project`, it stops with an error when the project it finds is a different folder. `--project` is a check, never a way to set the project. PRD 00174 uses the same option for the scheduled jobs (backlog review 2026-12-24), so keep its form and its error text stable. This closes the time between the relay's check and the start, in which an agent could swap a folder for a symlink.

## Structural Decomposition

### Repository Structure

```
docs/dev/tmp/00187-stage/
├── bin/
│   ├── hc-relay                        # Maps to: Relay (new)
│   ├── run-agent                       # Maps to: Launcher
│   └── tests/
│       ├── test_hc_relay.py            # Maps to: Relay (new)
│       ├── test_run_agent.py           # Maps to: Launcher (from PRD 00188)
│       └── test_seatbelt_profile.py    # Maps to: Socket denies
├── .config/seatbelt/
│   └── ai-agents.sb                    # Maps to: Socket denies
├── com.buvis.hc-relay.plist            # Maps to: Relay (new)
├── hc-requests.txt                     # Maps to: Relay (what a stock hc sends, recorded in Phase 1)
├── bootstrap.sh                        # Maps to: Host deploy (Phase 3), the one line of the request
├── install.sh                          # Maps to: Host deploy (Phase 3)
└── agent-docs/
    └── hc-in-the-sandbox.md            # Maps to: Relay (what agents must know, new)
```

### Module: Relay
- **Maps to capability**: Relay
- **Location**: `docs/dev/tmp/00187-stage/bin/hc-relay`, `docs/dev/tmp/00187-stage/com.buvis.hc-relay.plist`
- **Responsibility**: Judges each request and forwards it. Python 3 standard library only, in the shape of `~/bin/herdr-relay`.
- **Exports**: `judge`, `caller_of`, `Relay`
- **New symbols**: `judge`, `caller_of`, `Relay`, `hc-relay`, `hc-requests.txt`, `LOCAL_PEERPID`, `sandbox_check`, `proc_pidinfo`

It listens on `~/.config/herdr-relay/hc.sock` (folder 0700, umask 077) and connects to `~/.local/state/herdr-core/default/default.sock`. One thread serves one connection. The connect has a timeout of 2 seconds. The reply has none, because `terminal.wait` and `terminal.run` with `wait` hold it open. When the client goes away, the relay closes its connection to the core. When a system call for identity or sandbox state fails, the answer is a refusal. The plist copies `~/Library/LaunchAgents/com.buvis.herdr-relay.plist` with the new label, program and log file. The log file is `~/.config/herdr-relay/hc-relay.log`, not a file in `~/Library/Logs` as in the old plist: every session can write `~/Library/Logs` (allow form of the profile), launchd opens the log outside the sandbox, and a log that an agent swapped for a link would send the relay's output into another file. The relay logs the method and the verdict of a request, never text from its parameters. The folder also holds `relay.sock` of the old relay; this PRD leaves it there.

### Module: Launcher and profile
- **Maps to capability**: Closed doors
- **Location**: `docs/dev/tmp/00187-stage/bin/run-agent`, `docs/dev/tmp/00187-stage/.config/seatbelt/ai-agents.sb`
- **Responsibility**: Closes the direct ways and points to the relay.
- **Exports**: none

```scheme
(deny network-outbound
  (remote unix-socket (path-regex (string-append "^" (regex-quote (param "_HOME")) "/\\.local/state/herdr-core/"))))
(if (not (string=? (param "_PROJECT_DIR") (string-append (param "_HOME") "/.config/herdr-app")))
    (deny network-outbound
      (remote unix-socket (path-regex (string-append "^" (regex-quote (param "_HOME")) "/\\.config/herdr-app/herdr-app\\.sock$")))))
(if (not (string=? (param "_PROJECT_DIR") (string-append (param "_HOME") "/.config/herdr-app")))
    (deny file-write*
      (subpath (string-append (param "_HOME") "/.config/herdr-app"))))
```

The folder denies are not a form of their own (backlog review 2026-12-25). Append to the first deny form of PRD 00188 (the `subpath` form): `(subpath (string-append (param "_HOME") "/.local/state/herdr-core"))` and `(subpath (string-append (param "_HOME") "/.config/herdr-relay"))`. Append to its second form (the `literal` form): `(literal (string-append (param "_HOME") "/.local/state"))`. In the staged `test_seatbelt_profile.py`, append the same names to the tuples `HELD` and `ABOVE` in the same order: `DenyFormTests` requires that each form holds exactly its tuple and that `ABOVE` holds each folder above a folder of `HELD`, and the loops of `ToolFolderTests` then try a write, a move and a move of the parent for each new name. Stage from the live files: the tuples have more entries than the text of PRD 00188 names.

Apple's own profiles use `if`, `not` and `string=?` with `param` (com.apple.cfprefsd.sb in /System/Library/Sandbox/Profiles). A sandbox with another profile cannot start inside the agent sandbox, so these forms run for the first time in Phase 3, before the install.

### Module: Agent instructions
- **Maps to capability**: Relay
- **Location**: `docs/dev/tmp/00187-stage/agent-docs/hc-in-the-sandbox.md`
- **Responsibility**: Tells an agent what works. It is not in `~/.claude/AGENTS.md`: that file had 56 bytes left below its limit on 2026-12-24. The refusal hints lead agents here.
- **Exports**: none
- **New symbols**: `hc-in-the-sandbox.md`

The file starts with this text. The build added short sections on the start of a helper and on what to do when `hc` fails (2026-12-27).

Text: "In the sandbox, `hc` goes through `~/bin/hc-relay` (PRD 00187): you can start helpers, and read, steer and end your own. They run in the sandbox, in a folder that you can write. Refused: other terminals, `hc exec`, `hc file`, other machines, templates, `--keep`, `env`, and `hc send` to your parent (leave your result on the screen or in a file). `herdr-app do|ls|status|shot` works only in `~/.config/herdr-app`. To open a tab, use `hc run --bg --label herdr.space=<id> --label herdr.tab=<id>`."

## Dependency Graph

### Foundation Layer (Phase 0)
- **Stage**: Copies of the live files after PRD 00188. No other dependencies.

### Core Layer (Phase 1, Phase 2)
- **Relay**: Depends on [Stage]
- **Launcher and profile**: Depends on [Stage]
- **Agent instructions**: Depends on [Relay]

### Integration Layer (Phase 3)
- **Host deploy**: Depends on [Relay, Launcher and profile, Agent instructions] and the review.

## Implementation Phases

### Phase 0: Foundation
**Goal**: A stage that starts from the live state.

**Tasks**:
- [x] Copy the live files into the stage (no deps) - Premise: PRD 00188 is live, that is, `~/bin/tests/test_run_agent.py` exists. If not, stop and report. Acceptance: `cmp` finds no difference between each copy and its live file.

**Exit Criteria**: Four equal copies: the launcher, the profile and two tests.

### Phase 1: Relay
**Goal**: A relay that passes its tests against a fake core.

**Tasks**:
- [x] Record what a stock `hc` sends, in `docs/dev/tmp/00187-stage/hc-requests.txt` (depends on: Phase 0) - With `HC_SOCKET` and `HC_TERMINAL_SOCKET` both set to the socket of a fake core in a short temp folder, run each command of "Target Users" once (`hc read`, `ls`, `get`, `label`, `run`, `send`, `wait`) and keep each request line. Nothing goes to the live socket. Acceptance: the file shows, for each command, every method and parameter that reached the fake core, and it answers three questions: does `hc` send `hello`, does a foreground `hc run` need framed mode or `terminal.attach`, and which variable wins when the two name different sockets.
- [x] Caller identity and allowed requests in `docs/dev/tmp/00187-stage/bin/hc-relay` with `docs/dev/tmp/00187-stage/bin/tests/test_hc_relay.py` (depends on: the task above) - Acceptance: `python3 -m unittest discover -s docs/dev/tmp/00187-stage/bin/tests -t docs/dev/tmp/00187-stage/bin/tests -p test_hc_relay.py` exits 0. The tests use a fake core on a socket in a short temp folder, never the live socket.
- [x] Sandboxed helpers in the same two files (depends on: the task above) - Acceptance: the same command exits 0, with one refusal test for each refused input in "Sandboxed helpers".

**Exit Criteria**: Every row of the methods table and every refused method has a test that reads what reached the fake core.

### Phase 2: Doors
**Goal**: The direct ways are closed.

**Tasks**:
- [x] `--project` and `HC_SOCKET` in `docs/dev/tmp/00187-stage/bin/run-agent` with tests in `docs/dev/tmp/00187-stage/bin/tests/test_run_agent.py` (depends on: Phase 0) - Acceptance: the staged `test_run_agent.py` exits 0. It covers an equal project, a different project (refused before `sandbox-exec`), no `HC_SOCKET` with `--no-sandbox`, and `HC_TERMINAL_SOCKET` (the relay path when the caller has the variable, absent when the caller has none, unchanged with `--no-sandbox`).
- [x] The deny forms above in `docs/dev/tmp/00187-stage/.config/seatbelt/ai-agents.sb` with tests in `docs/dev/tmp/00187-stage/bin/tests/test_seatbelt_profile.py` (depends on: Phase 0) - Acceptance: `load_profile` of `~/bin/warrant` returns equal roots for the live and the staged profile. The tests bind real sockets in a throwaway home and connect from inside the sandbox. Two more cases: a session whose project is `.config` of that home cannot write under `.config/herdr-app` or `.config/herdr-relay`, and a session whose project is `.config/herdr-app` can write its own folder.
- [x] The text above in `docs/dev/tmp/00187-stage/agent-docs/hc-in-the-sandbox.md` (depends on: Phase 1) - Acceptance: a test in `test_hc_relay.py` checks that each refusal hint names the installed path of this file.
- [x] Review the staged diff for security and correctness in a fresh context (depends on: all tasks above) - Acceptance: no open CRITICAL or HIGH finding.

**Exit Criteria**: The staged tests that can run in a sandboxed session are green, and the review is closed.

### Phase 3: Integration
**Goal**: The fix is live and published.

**Tasks**:
- [x] Write `docs/dev/tmp/00187-stage/install.sh` and `docs/dev/tmp/00187-stage/bootstrap.sh` in the shape that PRD 00188 ran, and submit one warrant request: `/bin/bash -c '<the one line of bootstrap.sh>' install-00187 <install.sh> <sha256>`, then ten pairs `<file> <sha256>`: the eight staged files, this PRD at its place in `prds/wip/`, and the discovery (depends on: Phase 2) - Model: `install.sh`, `bootstrap.sh` and `test_install.py` in `docs/dev/tmp/00188-stage/`, when that stage is still there. Reason for this shape (backlog reviews 2026-12-24 and 2026-12-25): warrant refuses an executable in a folder that agents can write, and it records a hash only for the executable and for each argument that names a file. Agents can write the stage and the docs. So the bootstrap, which is text of the request, copies `install.sh` to a new folder directly under `$HOME`, checks its sha256 and runs the copy. Each file argument is read once, and only a copy whose sha256 equals its argument is tested, installed, moved or committed. The script keeps `HOME`, `USER`, `LOGNAME`, `LANG`, `TERM` and `SSH_AUTH_SOCK` of the caller and no other name, sets `PATH=/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin` and keeps its temp files in the new folder. A suite with a skipped test is not green. It stops at the first failure and does, in order: run the three test files from the copies; stop if a live target is not the file that the stage was copied from, has edits that are not committed or has staged changes; run each test file in `~/bin/tests` (each must be the file that HEAD holds) and `~/bin/warrant list`; keep copies of the live files; install the relay and its plist from the copies and start the job; ask the relay for `server.status` and stop if no reply comes; install the launcher, the profile, the tests and the agent text from the copies; run the live tests; check the live path (below); if one of these fails, put the kept copies back and remove the new job; move this PRD to `prds/done/` from its verified copy; commit with a private index (`git add -f` for the agent text: the rule `.claude/*` of `~/.gitignore` ignores it, as it does the tracked file beside it); stop if a committed file differs from its verified copy; set the shared index to HEAD for the deploy paths with `git reset -q HEAD -- <paths>` (else the next plain commit of a session undoes the fix); push the checked commit id to `refs/heads/master`; remove the new folder. If warrant refuses `/bin/bash`, hand the same command to the user as one line. Acceptance: the output shows each step, with no skipped test.
- [x] Live path check (part of that script) - `install.sh` writes the check script itself, into the new folder; it is not a staged file. In a terminal of its own, `~/bin/run-agent` starts a script that runs `hc run -- /usr/bin/true` (exit 0), `hc exec -- /usr/bin/true` (refused) and `HC_SOCKET=<core socket> hc ls` (refused). It also prints `HC_TERMINAL_SOCKET`, which must be the relay path (the variable that Revive dials). Acceptance: these four results.
- [x] Commit content (part of that script) - Acceptance: `git --git-dir="$HOME/.buvis" show --stat --format= HEAD` lists exactly the relay, the launcher, the profile, the three tests, `.claude/agent-docs/hc-in-the-sandbox.md`, this PRD in `prds/done/`, and the discovery (it has a status edit of 2026-12-24 that is not committed); `git --git-dir="$HOME/.buvis" --work-tree="$HOME" diff --cached --stat HEAD` prints nothing for these paths.

**Exit Criteria**: `python3 -m unittest discover -s ~/bin/tests -t ~/bin/tests` is green on the host. Sessions that started before the install keep the old sandbox, so the report asks the user to restart them.

## Test Strategy

### Critical Scenarios
- **Happy path**: start a helper, wait for it, read it, steer it, end it → Expected: each request reaches the core with the caller's real address.
- **Attack**: a false `caller`, `parent` or name → Expected: the relay uses the address it found, and a terminal that is not a helper is refused.
- **Attack**: `argv` that starts with `--no-sandbox` or `-p`, an `env`, a `cwd` that the caller cannot write, a `cwd` whose checkout it cannot write → Expected: refused, and nothing reaches the core.
- **Attack**: `hc send` to the parent, to a user's shell, or to a helper that is not sandboxed → Expected: refused.
- **Edge case**: two requests on one connection, the second one refused → Expected: each is judged on its own.
- **Edge case**: a wait that lasts longer than the connect timeout → Expected: the reply arrives. A client that leaves early closes the connection to the core.
- **Error case**: the core is down, or identity cannot be found → Expected: an error reply, never a pass.

## Risks

- **Work in `~/.config/herdr-app` can still leave the sandbox.** The Herdr app runs mod code outside the sandbox and reloads it on save, and agents write mods there. That folder is the user's main Herdr workshop, so this PRD keeps it working and accepts the gap there, for that project only. The write deny for other projects in "Socket denies" makes "only" true: a session in `~/.config` cannot change the mods. Closing it needs another way to develop mods.
- **A shared terminal is not closed.** An agent runs in the same terminal as the user's login shell. It may be able to leave input for that shell, or use another `/dev/ttysNNN` (the profile allows writes to `/dev/`). The core also stores a resume command that a program reports for a kept terminal. None of this was tested. It needs its own discovery after this PRD.
- **An ended Codex, Copilot, agy or Muse session can come back after a restart of the core.** Revive clears the record of such a session from a process that it detaches from the terminal, 1.5 seconds after the end. The relay sees no terminal above that process and refuses the label. The record then stays, and the next start of the core resumes the session in the sandbox. Claude sessions are not affected: their record is cleared before the agent ends. The relay cannot trust such a request, so the fix belongs in Revive (`~/.config/herdr-app/mods/revive`), for example in the login shell when it gets its prompt back.
- **The folder of a Revive record can change after the check.** An agent can put a symlink in the place of a folder in its own project, as it can today for a folder in which the user starts the next session. Revive can close this: refuse a recorded folder that is not its own real path. The same place holds both changes.
- **A helper in another project can write what the profile closes for the project of its parent.** The profile denies `.vscode`, `.idea`, `.gitconfig`, `.bashrc` and `.zshrc` only in the project folder itself, and `~/git/src` is writable for each session. So a helper that starts in another folder can write `.vscode` of the first repo. Any session in another project can do this today, without `hc`. The relay adds no right, only a way to start such a session. A deny for these names under `~/git/src` also blocks tracked files in clones, so it needs its own decision.
- **A session in a folder that is locked by name is not remembered.** `~/.config`, `~/.local` and `~/bin` are such folders. Its agent cannot write the folder itself, so the relay refuses the record of Revive and a helper there.
- **A relay that is down stops helpers, not agents.** `hc` then waits 15 seconds and reports an error (measured). It tries to start a core of its own, which the sandbox stops. launchd starts the relay again.
- **An update of herdr-core can change its API.** Unknown methods are refused, so a change breaks a function and does not open the door. `hc schema` shows the new API.
- **`sandbox_check` is a private macOS call.** If Apple removes it, the relay refuses to start helpers.
