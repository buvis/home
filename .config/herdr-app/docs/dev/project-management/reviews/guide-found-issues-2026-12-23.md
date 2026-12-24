# Issues seen while the guides were written (2026-12-23)

Reported by the agents that read the mod code. Checked against the code the
same day.

## Fixed (`tests/guide-fixes-local.test.mjs`)

- `attn-next`: Ctrl-Q `a` jumped at once when Cmd was not held.
- `ship-it-prs`: plain Review and Create worktree ignored `worktrees.directory`.
- `walkthrough`: comments were lost when the dialog closed. Send could press
  Enter in an agent's permission prompt. A working agent still gets the text.
- `obsidian`: the viewer had no Edit button (lost in an earlier merge).
- `markdown-panel`: promised a Cmd-click that `folio` takes.
- `mods/prefix`: an absolute home path for Browse, in a public repository.

## Waiting for a live check by the person

Tests pass for these; nobody has tried them on screen (recorded 2026-12-24).

- Click **Ship** in ship-it: the dialog offers **Read walkthrough**.
- Press Ctrl-Q `a`, then `Enter`: the agent switcher stays open until then.
- Open a note in the Obsidian panel: **Edit** works.
- Open the walkthrough and click **Generate** on a small diff.
- Open **Files**, press `2`: **Recent** lists what a new Claude Code session read.

## Not changed

- `worktreeinclude` installs hooks only while its window is open: by design. An
  installed hook stays and works with Herdr closed.
- `filetree` Recent was empty: the optional Claude Code hook was not set up.
  The person asked for it later the same day.
- `peek` braille spinner: a shipped mod, replaced on each start, and Herdr opens
  it by name, so a clone would not be used.
- `last-pane` comment names the wrong key: a comment in an unedited gallery mod.
  An edit would cost a merge on each release.
