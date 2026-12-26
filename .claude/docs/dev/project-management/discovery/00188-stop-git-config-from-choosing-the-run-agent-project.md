# Discovery: Stop Git Config From Choosing the run-agent Project

## Classification

Depth: seed | Date: 2026-12-24 | Status: specced as PRD 00188 (option 3
plus read-only tool folders). Do not push before the fix is live.
Found by the second review of `~/bin/wicket`. Not caused by wicket: the desktop
menus start agents through the same launcher. No escape was attempted.

## Premise check

- **The launcher trusts the repo's config (read).** `~/bin/run-agent` lines
  35-39 set `PROJECT_DIR` to `git rev-parse --show-toplevel`. The Seatbelt
  profile makes that folder writable (`ai-agents.sb` line 136).
- **A repo's config can name another folder (measured).** In a throwaway repo,
  `core.worktree = <other folder>` made `git rev-parse --show-toplevel` print the
  other folder, from inside the repo, with exit code 0.
- **An agent can write that config (read, not tested).** Repos under
  `~/git/src` are writable. The profile denies `.git/hooks` there, but no rule
  for `.git/config` was found.
- **What follows (inferred, not tested).** With `core.worktree = ~/bin` or
  `~/.config`, the next agent that the user starts in that repo can write
  `warrant`, `run-agent`, `wicket` or the Seatbelt profile. `run-agent` refuses
  only the home folder and `/`.
- `wicket` checks the folder before it starts an agent, but it sees the repo's
  folder, not the one that git names. It cannot close this gap.

## Options to assess

1. In `run-agent`: accept the git root only if it is the current folder or a
   parent of it. Also refuse a project that is, contains or is inside a guard
   folder (`~/bin`, `~/.config/seatbelt`, `~/.config/warrant`, `~/.local/bin`,
   `~/.local/share/mise`). Compare by device and inode, because `~/BIN` and
   `/System/Volumes/Data/...` are other names of the same folder.
   Recommended: small, and it covers every way to start an agent.
   Check first who works in those folders on purpose (for example a session in
   `~/.config`).
2. In the Seatbelt profile: deny writes to `.git/config`. Agents then cannot add
   remotes, set upstreams or make some worktrees.
3. Find the root without git: walk up to the folder that holds `.git`. This
   closes the config path, but not a folder swapped for a symlink.

## Still open after PRD 00188: a folder swapped for a symlink

- **Measured 2026-12-24 with a stand-in launcher that also runs `pwd -P`.** While a
  process swaps the project folder with a symlink to a guarded folder, `pwd -P`
  prints the guarded folder in 11, 34 and 30 of 150 starts (three swap speeds).
  Bash resolves the path as text, so a check before the start does not help.
- It needs an agent that swaps at the moment when the user starts a session in
  that folder. All starts have it: the desktop menus, `run-agent` by hand, and new
  sessions in `wicket`. The panels of `wicket` do not: they start in `/var/empty`.
- Idea to assess: the caller gives the folder that it checked, and `run-agent`
  stops when `pwd -P` differs (`--project` in PRD 00187 has this form).

## Next step

Build PRD 00188.
