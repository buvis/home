---
default_model: sonnet
model_tier_rationale: transcription only - exact launcher and profile text is below and staged; each wrong edit breaks a named test
design: skip
eligibility: /usr/bin/false
---

# Lock the sandbox project folder

Source: [Discovery 00188](../../discovery/00188-stop-git-config-from-choosing-the-run-agent-project.md). Its option 3 (find the root without git) is chosen, plus read-only tool folders in the profile. Its option 1 (refuse guarded folders) is dropped, see Risks.

**Do not push this file or the discovery before the fix is live.** `buvis/home` is public and the gap is open. Both files go out in the deploy commit (Phase 2).

Lane: hand-built in an attended session, like PRDs 00163 and 00180. `eligibility: /usr/bin/false` keeps the unattended drain away: every deploy target is outside the sandbox write allowlist, and the drain commits PRDs. Implementation edits staged copies under `docs/dev/tmp/00188-stage/`. Paths are relative to `~/.claude` unless they start with `~/`. The four staged files are at this text since the third rework of 2026-12-25 (review records, one for each cycle, kept on this machine: `docs/dev/project-management/reviews/00188-lock-the-sandbox-project-folder-v1-review-NN.md`).

## Overview

### Problem Statement

`~/bin/run-agent` gives an agent one writable project folder. Two gaps let that folder hold the tools that guard the user.

1. **A repo chooses the folder.** Lines 34-39 of `~/bin/run-agent` take it from `git rev-parse --show-toplevel`. That command prints `core.worktree` from the repo's config, and agents can write that config. Measured on 2026-12-24 on a throwaway home: with `core.worktree` set to `~/.config`, the launcher handed `~/.config` to the sandbox as the project. With `~/bin` there, the next agent started in that repo could rewrite `warrant`, `run-agent` and `wicket`.
2. **A project can hold the tools.** The user runs sandboxed sessions in `~/.local` (2026-12-24) and `~/.config` (about 2026-12-11). There `~/.local/bin`, `~/.local/share/mise` or the Seatbelt profile itself are inside the project, so they are writable. PRD 00160 decided that they stay read-only.

### Target Users

The solo developer, who starts agents from the desktop, from Herdr and from the phone (`~/bin/wicket`).

### Success Metrics

- `test_run_agent.py` and `test_seatbelt_profile.py` pass on the host against the live files.
- `test_a_repo_config_cannot_name_another_project` fails against the launcher of commit `8785f9c5`.
- Against the old profile, the six tests of the fix in `test_seatbelt_profile.py` fail and each other test of that file passes (step 4 of the install script, Phase 2).
- A sandboxed session still starts in `~/.local`, `~/.config` and `~/.config/herdr-app`: `~/bin/run-agent /usr/bin/true` exits 0 from each of the three folders (a step of the install script, Phase 2).

## Functional Decomposition

### Capability: Project choice

Which folder the sandbox makes writable.

#### Feature: Nearest checkout
- **Description**: The project is the nearest folder up from the current one that holds `.git`, else the current folder.
- **Inputs**: The current folder from `pwd -P`.
- **Outputs**: `PROJECT_DIR`, passed to `sandbox-exec` as `_PROJECT_DIR`.
- **Behavior**: The launcher does not run git to find the project, so no repo config is read. A worktree and a submodule have a `.git` file at their top, so each is its own project, as before. The refusals of the home folder and `/` stay. The result can only be the current folder or a folder above it.

### Capability: Read-only tools

What an agent cannot write, whatever the project is.

#### Feature: Tool folders stay read-only
- **Description**: The profile denies writes to folders whose content the user's shell, launchd or warrant runs.
- **Inputs**: `_HOME`.
- **Outputs**: One deny form, after every allow (last match wins).
- **Behavior**: Denied with everything in them: `~/bin`, `~/.config/{seatbelt,warrant,wicket,mise,bash,git,shell-hooks,buvis}`, `~/.local/.config/{mise,shell-hooks}`, `~/.local/bin`, `~/.local/share/{mise,claude,uv,herdr-core}`, `~/.llama-app`, `~/.bash_it`, `~/.krew`, `~/.corral`, `~/.cargo/bin`, `~/go/bin`, `~/Applications`, `~/Library/LaunchAgents`, `~/Library/pnpm/bin`, and (added by the review of 2026-12-25) `~/.local/.config/buvis`, `~/.config/gita`, `~/.local/.config/gita`, `~/.local/.config/herdr-automations`, `~/.config/herdr`, `~/.config/herdr-core`, and (added by its second cycle) `~/.local/lib`, `~/.config/homebrew`, `~/Library/Python`, and (added by its third cycle) `~/.config/osewa`, `~/.config/moshi`, `~/.config/uv`, `~/.config/pip`, `~/.homebrew`, `~/.local/Applications`, `~/.rustup`. The rest of `~/.local` and `~/.config` stays writable for a session there.
- **Rule for the list**: a folder is on it when the user's shell, launchd or warrant runs a file in it, or when a link in a listed folder points into it. A deny on a folder of links does not protect the targets. Added by the backlog review of 2026-12-24 (read, not tested): the links `engram`, `hf`, `python3.15`, `hc` and `herdr-core` in `~/.local/bin` point into `~/.local/share/uv` and `~/.local/share/herdr-core`; `~/bin/run-shell-hooks` runs the commands of `~/.config/shell-hooks/tasks.yaml` and scripts in `~/.local/.config/shell-hooks` in the user's shell; `~/.config/buvis` holds the `core.hooksPath` hooks of the dotfiles repo and the command steps of sysup. Premise for the build: `ls -l ~/.local/bin` shows no link into another folder that agents can write. If it does, add that folder. Build of 2026-12-24 (measured, links to depth 3 in each listed folder): one such link, `~/.local/bin/llama`, points into `~/.llama-app`, so that folder is on the list. Its parent is the home folder, so "Parents cannot be swapped" needs no new line. Five more links in `~/.local/bin` point into `/Applications`, which is outside `_HOME` and not a project of the user: not on the list. `~/go/bin` does not exist on this machine (2026-12-24); the deny is by path, so it holds when it appears. `~/.config/warrant` exists, but the sandbox cannot see it (it is read-denied). The same build applied the rule to three more sources (measured 2026-12-24): the `PATH` of a login shell, the `source` and `eval` lines of `~/.bash_profile`, `~/.bashrc` and `~/.profile`, and the `ProgramArguments` of each job in `~/Library/LaunchAgents`. Four folders under the home folder qualify and were not listed: `~/.bash_it` (`~/.bashrc` sources `bash_it.sh` from it), `~/.krew` (`~/.krew/bin` is on `PATH`, and krew links from there into `~/.krew/store`), `~/Library/pnpm/bin` (on `PATH`; it is empty today, so there is no link target to add) and `~/.corral` (the job `app.corral.relay` runs `~/.corral/relay.py`). No allow form of the profile covers them, so the deny changes nothing for a session whose project is elsewhere. Review of 2026-12-25 (read, and one launchd job checked against its binary): the rule also holds for a file that names the commands of such a runner, as it does for `tasks.yaml`. Six more folders qualify. `~/.local/.config/buvis` is the machine-local layer of the listed `~/.config/buvis`: the gems loader reads it with higher precedence, so it can add a sysup command step. `~/.config/gita` holds the custom commands of gita, and through the link `repos.csv` the flags that `~/.local/.config/gita` gives each repo: the daily `gita pull` shell hook uses both. `~/.local/.config/herdr-automations` holds the job file of the launchd job `dev.dnzzl.herdr-automations`, which runs a `gate` command of a due entry itself; `~/.config/herdr` holds the link that the job follows to that folder; `~/.config/herdr-core` holds the templates whose `command` line starts the agent of a job. No allow form of the profile covers these six, so the deny changes nothing for a session whose project is elsewhere. Second cycle of that review (the package folders asked from each Python, `brew` read): the rule also holds for a folder from which each start of a tool loads code or settings. Three more folders qualify. `~/.local/lib` and `~/Library/Python` hold the per-user package folders of the user's Pythons (`~/.local/lib/python3.15/site-packages` for the python3 on `PATH`, `~/Library/Python/<version>/lib/python/site-packages` for `/usr/bin/python3` and for Homebrew's): a `.pth` file there runs at each start of that Python, also when the user runs `~/bin/warrant approve`. `~/.config/homebrew` holds `brew.env`, from which `brew` sets its environment at each run. `~/.local/lib` and `~/.config/homebrew` do not exist today; the deny is by path. No allow form of the profile covers these three. Third cycle of that review (the launchd jobs, the sysup steps and the shell start files read again; `brew.env` searched for one name): seven more folders qualify by the same rules. `~/.config/osewa` and `~/.config/moshi` hold the settings of two jobs that launchd keeps running outside the sandbox (`dev.osewa.server` runs `~/.local/bin/osewa server`, `app.getmoshi.moshi-hook` runs `~/.local/bin/moshi-hook serve`). `~/.config/uv` and `~/.config/pip` hold the settings that `uv` and `pip` load at each start, and the sysup run starts both. `~/.homebrew` holds the `brew.env` that `brew` reads when `XDG_CONFIG_HOME` is not set: `~/.profile` runs `brew shellenv` before `~/.bashrc` sets that variable. `~/.local/Applications` is where that `brew.env` puts cask apps (`--appdir`). `~/.rustup` holds the toolchains that the proxies in the listed `~/.cargo/bin` start. `~/.config/uv`, `~/.config/pip` and `~/.local/Applications` do not exist today; the deny is by path. No allow form of the profile covers these seven. Where the list ends: it covers what runs without the user starting a program by hand, which is the shell start files, launchd, warrant and the commands of sysup. The config of a program that the user starts by hand is not on it, and neither is the config of the editor, which a sysup step also starts (see Risks, "Not closed here"). One file of this kind needs no new line: `~/.bash_profile` sources `~/.local/.bashrc` when it is there, and the older line of the profile that denies a `.bashrc` in the project holds it for a project `~/.local` (`test_a_project_cannot_plant_a_shell_start_file` binds that). Not on the list: `~/git/src/github.com/buvis/cellar/sync.sh` (PRD 00174 owns that job), `~/.config/herdr-app` (PRD 00187 owns that folder; the user develops it in place with agents) and the vendor updaters that launchd runs from `~/Library/Application Support` (with `~/Library` as project, far more than these is open; see Risks, the folder swap). Not checked: files that the listed shell folders source in turn, and the config of each program that a sysup step or a launchd job starts. The list is as complete as these readings, not proven complete.

#### Feature: Secret folders cannot be moved out
- **Description**: The profile denies writes to the secret folders that a project `~/.local` or `~/.config` holds.
- **Inputs**: `_HOME`.
- **Outputs**: Three more lines in the same deny form.
- **Behavior**: Denied with everything in them: `~/.local/secrets`, `~/.config/gh`, `~/.config/op`. The profile denies reads there by path. A rename needs only the write right, so a session with such a project could move a secret to another name and read it (found by the review of 2026-12-25; measured on a throwaway file). No sandboxed tool writes there: agents use `~/.config/gh-agent`.

#### Feature: Parents cannot be swapped
- **Description**: The folders above the tool folders cannot be renamed or replaced.
- **Inputs**: `_HOME`.
- **Outputs**: One deny form with `literal` filters.
- **Behavior**: Denied by name only: `~/.config`, `~/.local`, `~/.local/.config`, `~/.local/share`, `~/.cargo`, `~/go`, `~/Library`, `~/Library/pnpm`. Without it, `mv ~/.local/share elsewhere` moves the denied path away and another tree can take its place. Writes to other files inside these folders do not match a `literal` filter (first a guess from the SBPL semantics, because a sandbox cannot start inside the agent's sandbox. Measured on 2026-12-25 under the live profile, on a throwaway folder, for a deny that matches one path: a file can be made inside a folder whose own path is denied, and that folder cannot be renamed. The `literal` filter itself is first tried by the host run in Phase 2, which decides).

## Structural Decomposition

### Repository Structure

```
docs/dev/tmp/00188-stage/
├── bin/
│   ├── run-agent                       # Maps to: Nearest checkout
│   └── tests/
│       ├── test_run_agent.py           # Maps to: Nearest checkout (new)
│       └── test_seatbelt_profile.py    # Maps to: Read-only tools
├── .config/seatbelt/
│   └── ai-agents.sb                    # Maps to: Read-only tools
├── bootstrap.sh                        # Host deploy: the one line that the request carries as text
├── install.sh                          # Host deploy: runs once on the host, not installed
└── test_install.py                     # Host deploy: tests of both, on a throwaway home
```

### Module: Launcher
- **Maps to capability**: Project choice
- **Location**: `docs/dev/tmp/00188-stage/bin/run-agent`
- **Responsibility**: Finds the project without git.
- **Exports**: none (a script)

Replace the block from `# Use Git repository root when available.` to its `fi` with:

```bash
# Use the checkout this folder is in: the nearest folder up that holds .git.
# Not asked from git: `git rev-parse --show-toplevel` prints core.worktree, and
# an agent that wrote a repo's config could name any folder there (PRD 00188).
CHECKOUT="$PROJECT_DIR"
while [[ -n "$CHECKOUT" && ! -e "$CHECKOUT/.git" ]]; do
  CHECKOUT="${CHECKOUT%/*}"
done
PROJECT_DIR="${CHECKOUT:-$PROJECT_DIR}"
```

### Module: Profile
- **Maps to capability**: Read-only tools
- **Location**: `docs/dev/tmp/00188-stage/.config/seatbelt/ai-agents.sb`
- **Responsibility**: Holds the two deny forms at the end of the file.
- **Exports**: none (a profile)

Each folder of "Tool folders stay read-only" and of "Secret folders cannot be moved out" is one line `(subpath (string-append (param "_HOME") "/<folder>"))` in the first form (44 lines). Each folder of "Parents cannot be swapped" is one line `(literal (string-append (param "_HOME") "/<folder>"))` in the second. No allow form changes, so the roots that `~/bin/warrant` reads from the profile stay the same (checked on the staged file: 32 roots, equal).

### Module: Tests
- **Maps to capability**: Project choice, Read-only tools
- **Location**: `docs/dev/tmp/00188-stage/bin/tests/test_run_agent.py`, `docs/dev/tmp/00188-stage/bin/tests/test_seatbelt_profile.py`
- **Responsibility**: Binds both capabilities on a throwaway home.
- **Exports**: none
- **New symbols**: `ProjectFolderTests`, `ToolFolderTests`, `test_the_project_is_the_checkout_you_are_in`, `test_a_repo_config_cannot_name_another_project`, `test_a_submodule_is_its_own_project`, `test_home_and_root_are_refused`, `test_a_project_that_holds_tools_cannot_change_them`, `test_the_rest_of_such_a_project_stays_writable`, `test_a_tool_folder_cannot_be_moved_away_with_its_parent`; added by the build and the review of 2026-12-25: `DenyFormTests`, `test_both_deny_forms_come_after_the_last_allow`, `test_each_folder_that_the_forms_deny_is_one_that_the_tests_try`, `test_each_parent_of_a_held_folder_is_locked_by_name`, `test_a_project_that_holds_secrets_cannot_move_them_out`, `test_a_project_cannot_plant_a_shell_start_file`

`test_run_agent.py` traces the launcher with `bash -x` and reads `_PROJECT_DIR` from the `sandbox-exec` line, so it also runs inside the agent sandbox. It builds each checkout as files and starts no git: the suite also runs on the host, in a temp folder that agents can write, and git obeys config and hooks from there. `DenyFormTests` reads the profile as text, so it also runs inside the sandbox: both forms come after the last allow, they hold exactly the folders that the tests try, and each parent of a listed folder is locked by name. `test_seatbelt_profile.py` starts the real sandbox, so it runs only on the host. It takes the profile beside its own tree, `Path(__file__).resolve().parents[2]`, so that the staged test reads the staged profile and the live test the live one. Where an attack on a file in a read-denied folder is one rename or one hard link, the test makes that system call alone, through `/usr/bin/perl` (the moves of `ToolFolderTests` use `/bin/mv`): `/bin/ln` looks at the file first, a read deny stops that look, and the failure then says nothing about the write deny. What these tests expect of one system call was measured on 2026-12-25 under the live profile, on a throwaway folder with a file below a path that the profile denies today: a hard link from that file to a free name is refused, and so are a rename of it and a rename of a free file onto it.

## Dependency Graph

### Foundation Layer (Phase 0)
- **Stage**: Copies of the live files. No dependencies.

### Core Layer (Phase 1)
- **Launcher**: Depends on [Stage]
- **Profile**: Depends on [Stage]
- **Tests**: Depends on [Launcher, Profile]

### Integration Layer (Phase 2)
- **Host deploy**: Depends on [Launcher, Profile, Tests] and the review. One warrant request that the user approves.

## Implementation Phases

### Phase 0: Foundation
**Goal**: The staged files differ from the live ones only by this change.

**Tasks**:
- [x] Compare the staged `bin/run-agent`, `.config/seatbelt/ai-agents.sb` and `bin/tests/test_seatbelt_profile.py` with the live files (no deps) - Premise: the live files did not change since 2026-12-24. If one did, copy it again and apply the text above. Acceptance: `diff` of each pair shows only the changes named in the Modules.

**Exit Criteria**: Three diffs, each with only this PRD's change.

### Phase 1: Core
**Goal**: Both capabilities, tested as far as a sandboxed session can.

**Tasks**:
- [x] Nearest checkout in `docs/dev/tmp/00188-stage/bin/run-agent` with `docs/dev/tmp/00188-stage/bin/tests/test_run_agent.py` (depends on: Phase 0) - Acceptance: `python3 -m unittest discover -s docs/dev/tmp/00188-stage/bin/tests -t docs/dev/tmp/00188-stage/bin/tests -p test_run_agent.py` exits 0. With the live launcher in place of the staged one, `test_a_repo_config_cannot_name_another_project` fails.
- [x] Deny forms in `docs/dev/tmp/00188-stage/.config/seatbelt/ai-agents.sb` with `ToolFolderTests` in `docs/dev/tmp/00188-stage/bin/tests/test_seatbelt_profile.py` (depends on: Phase 0) - Acceptance: both forms come after the last `(allow` form of the file, the first form holds one line for each folder of "Tool folders stay read-only" and of "Secret folders cannot be moved out", `ToolFolderTests` tries a write in each of them, and `load_profile` of `~/bin/warrant` returns equal roots for the live and the staged profile.
- [x] Review the staged diff for correctness and security in a fresh context (depends on: both tasks above) - Acceptance: no open CRITICAL or HIGH finding.

**Exit Criteria**: The staged launcher test is green and the review is closed.

### Phase 2: Integration
**Goal**: The fix is live and published.

**Tasks**:
- [x] Write `docs/dev/tmp/00188-stage/install.sh` and `docs/dev/tmp/00188-stage/bootstrap.sh` with `docs/dev/tmp/00188-stage/test_install.py`, and submit one warrant request (depends on: Phase 1) - The request is `/bin/bash -c '<the one line of bootstrap.sh>' install-00188`, then the absolute path of `install.sh` and its sha256, then six pairs of an absolute path and its sha256: the four staged files, this PRD in `prds/wip/` and the discovery. Reason for this shape: warrant refuses an executable in a folder that agents can write, and it records a hash only for the executable and for each argument that names a file. It takes that hash at the approval, and the program opens the path again later (PRD 00178 owns that gap in general). The stage and the docs are in folders that agents can write, so a file that the script reads by its path is not the reviewed one for certain. The bootstrap is text of the request, so the user approves it as it runs. It makes a new folder directly under `$HOME` (agents cannot write there; `mktemp -d` without a template gives a folder that they can write), copies `install.sh` into it, checks the sha256 of the copy against the argument and runs the copy. `install.sh` refuses each other start. It reads each of the six files once in the same way (copy with `cp -P`, refuse a link, check the sha256 of the copy), and only these copies are tested, installed, moved and committed. It stops at the first failure and does, in order: (1) take the new folder, and send temp files and `.pyc` files there, not to `/private/tmp` (`test_herdr_relay.py` names `/tmp` itself for its sockets); (2, 3) copy and check the six files; (4) run `test_run_agent.py` and `test_seatbelt_profile.py` from the copies, with no test skipped, then run that copy of `test_seatbelt_profile.py` against a copy of the live profile and stop unless exactly the six tests of the fix fail there, each other test passes and none is skipped (fail-first: no sandbox starts where the tests were written); (5) stop if a live target is not the file that the staged one was reviewed against (sha256 in the script), or has edits or staged changes, or if `~/bin` is not what HEAD holds (`git status` with untracked and ignored files; only `.pyc` files in a `__pycache__` folder may be there, python does not read them; a folder that git cannot open stops the run); then check the host as it is: each suite in `~/bin/tests`, `~/bin/warrant list` (only its exit status: the list holds text that agents wrote), and `~/bin/run-agent /usr/bin/true` from `~/.local`, `~/.config` and `~/.config/herdr-app`; (6) keep copies of the three live files; (7) install the four files from the copies; (8) check the host again in the same way, where `~/bin` must differ from HEAD by exactly the three files of this PRD with their reviewed bytes; (9) put the kept copies back if step 7 or 8 fails; (10) write this PRD to `prds/done/` from its copy with each open task box ticked (the file in `wip/` must still be that copy), stop if one of the six live paths is not its reviewed bytes, commit with a private index, find that commit among the commits after the base by the tree of the private index (commits of other sessions can land before and after it), take it back if it is not its parent plus exactly the deploy paths with the reviewed bytes (only a commit that this run made is taken back; when the run cannot tell which commit is its own, it stops and takes none back), set the shared index to the commit for those paths unless another session staged a change there (looked at again before each try for the index lock); (11) push that commit to `master` by its id, and stop if a later commit changed the deploy paths; (12) remove the two Python cache folders of `~/bin` (git ignores them, and they were written while agents could write `~/bin`; python makes them again), then the new folder. After step 8 the fix stays live when a later step fails or the run is killed. The new folder then stays, and one line finishes the run from each such state: `/bin/bash "$HOME/.install-00188.XXXXXX/install.sh" finish`. The script prints that line before step 10. It does steps 10 to 12 again with each of their checks, installs nothing, runs no suite, and is safe to run again. A commit that a killed run left on `master` gets the check of its list of paths there, also when commits of other sessions lie below it or on top of it. The line pushes `master` as it is then, so a commit that another session made in between goes out with it, as with each push. The suites run with the first of `/usr/bin/python3` and `/opt/homebrew/bin/python3` that has `hashlib.scrypt` (`test_warrant.py` needs it, the python3 of macOS has none), with `-I -B`. warrant shows the output only at the end, so each line that the script itself prints (not the output of a suite, of git or of its helper that moves the PRD) is also in `log.txt` in the new folder. Premises, not readable from the sandbox: warrant accepts `/bin/bash`, and its time limit covers the run. If it refuses, hand the same command to the user as one line. Acceptance: `test_install.py` is green in the sandbox with `python3` and with `/usr/bin/python3`; the request's output shows both suites green, before and after the install, with no skipped test, the six tests of the fix red against the old profile, and the three starts exit 0.
- [x] Commit content (part of that script) - Acceptance: `git --git-dir="$HOME/.buvis" show --stat --format= HEAD` lists exactly the four live files, this PRD in `prds/done/`, and the discovery.

**Exit Criteria**: `python3 -m unittest discover -s ~/bin/tests -t ~/bin/tests` is green on the host.

## Test Strategy

### Critical Scenarios
- **Happy path**: start in a repo, in a subfolder, in a worktree, in a submodule, outside a repo → Expected: the project is that checkout, else the current folder (`test_the_project_is_the_checkout_you_are_in`, `test_a_submodule_is_its_own_project`).
- **Attack**: `core.worktree` names `~/bin`, `~/.config` or a folder above the repo → Expected: the project stays the repo (`test_a_repo_config_cannot_name_another_project`).
- **Edge case**: the project is `~/.local`, `~/.config` or `~/bin` → Expected: tool folders are read-only, the rest is writable (`test_a_project_that_holds_tools_cannot_change_them`, `test_the_rest_of_such_a_project_stays_writable`).
- **Attack**: move a tool folder or its parent away → Expected: refused (`test_a_tool_folder_cannot_be_moved_away_with_its_parent`).
- **Attack**: give a tool a second name with a hard link, or move a prepared folder to the place of a missing tool folder → Expected: refused (`test_a_project_that_holds_tools_cannot_change_them`).
- **Attack**: the project is `~/.local` or `~/.config`, and a secret is moved to another name or gets a second name → Expected: refused, the secret stays (`test_a_project_that_holds_secrets_cannot_move_them_out`).
- **Attack**: the project is `~/.local`, and the session makes `~/.local/.bashrc`, which the login shell sources → Expected: refused (`test_a_project_cannot_plant_a_shell_start_file`).
- **Edge case**: a folder whose name starts like a denied one (`~/.config/gh-agent`, `~/.config/herdr-app`, `~/.config/herdr-relay`) → Expected: writable (`test_the_rest_of_such_a_project_stays_writable`).
- **Error case**: start in the home folder or in `/` → Expected: refused with the current message (`test_home_and_root_are_refused`).

## Risks

- **A broken launcher or profile stops every new agent.** Running sessions keep their sandbox. The install puts the old files back when a live test fails. With a broken profile the user can start an agent with `claude-unbound`. That alias is `run-agent --no-sandbox claude`, so with a broken launcher it does not start: use `command claude`.
- **A session that runs already keeps its old sandbox.** The profile is read when a session starts. A session that was started before the deploy keeps its write rights until it ends. That also holds for a session in an ordinary repo that was started through the first gap. The install script says so at its end: end each agent session that was started before the deploy.
- **A session in `~/.config` or `~/.local` loses writes it had.** It can no longer edit, for example, `~/.config/bash` or `~/.local/bin`. Those changes go through warrant, as they already do from every other project. Refusing such sessions (option 1 of the discovery) would be stricter, but the user works in both folders.
- **Not closed here**: the herdr-core socket (discovery 00187) is a separate way out of the sandbox, and other files in `~/.config` that a program runs outside the sandbox stay writable for a session in `~/.config` or `~/.local`: the config of each program that the user starts by hand (an editor and its plugins in `~/.local/share`, a terminal emulator, another shell). The editor is also started by a step of sysup (`nvim-mason`), with that config. It stays off the list all the same: sessions in `~/.config` edit it as part of the dotfiles. A list of denied folders cannot close that class; a list of what such a session may write could, and that needs its own design. The same rename trick can go around the existing `.git/hooks` denies, because an agent can move a repo's `.git` folder: that needs its own check. From the discovery, also not closed: a folder swapped for a symlink (its option 3 names this), and other names of one folder (`~/BIN`, `/System/Volumes/Data/...`, its option 1). Its option 2 (deny writes to `.git/config`) is not used: the walk reads no config. The buvis pre-commit hook runs `glean.py` from a checkout that agents can write (PRD 00165 closes it), and the deploy commit of this PRD runs that hook. `~/bin/wicket` keeps its own list of guard folders and still refuses phone sessions in `~/.config` and `~/.local`.
- **After the deploy**: PRDs 00165, 00174 and 00180 cite this launcher. Each names this PRD in a premise check. A hard link that a session made to a file of a held folder before the deploy still writes that file: after the deploy, list the files with more than one link in the held folders and look at each one.

## Build record

- **Phase 0** (2026-12-25): the three live files have the sha256 values that `install.sh` holds as the reviewed base. Each staged file differs from its live file by this change only: one block in the launcher, one appended hunk in the profile, the new and the changed tests.
- **Phase 1** (2026-12-25, inside the agent sandbox): `test_run_agent.py` is green (4 tests); with the live launcher in its place, `test_a_repo_config_cannot_name_another_project` fails in 3 subtests. `DenyFormTests` is green against the staged profile (3 tests) and red against the live one (3 tests). The staged profile compiles. `load_profile` of `~/bin/warrant` gives 32 equal roots for the live and the staged profile. `test_install.py` is green with `python3` and with `/usr/bin/python3`.
- **Review**: each cycle had seven lenses, each in a context of its own: consensus, blind (this PRD only), doubt, security, correctness and tests on Claude, consensus and doubt on codex. Gemini was not available. The request of Phase 2 is sent only after a cycle with no open critical or high finding.
- **Not run before the deploy**: each test that starts a sandbox, and the agent starts. A sandbox cannot start inside the agent sandbox. The install script runs them on the host before it changes a live file (steps 4 and 5) and again after it (step 8).
