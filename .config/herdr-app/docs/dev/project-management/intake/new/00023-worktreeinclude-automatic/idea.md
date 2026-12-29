# Worktreeinclude without a manual trigger

Said by the person on 2026-12-29, during the PRD 00014 click list: "I'd prefer to not have to trigger this,
because I always forget this exists."

Today Ctrl-Q `m` `i` opens the dialog, and the person installs the `post-checkout` hook per repo
(`GALLERY.md`, row worktreeinclude). Idea: a repo that has a `.worktreeinclude` gets the hook, or the copy,
without the person opening the dialog. Open: what "this" is (the hook install, or the copy of the files),
and whether Herdr's `my-worktree` should do it when it makes a worktree.
Not started. Outside the plan's scope (PRD 00014 only moved the ring to the lib).
