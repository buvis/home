# Warrant requests

Read this before you run `~/bin/warrant request`. The user approves each request with a PIN in Herdr's
warrant dialog. Before the request shows, a model compares your reason with the command and rates its
risk (`~/.config/herdr-app/mods/my-space-folders/intent-check.mjs`). A vague reason or a step the reason
does not name makes the card red. The user then has to work out the script alone (2027-01-01: "I'm
worried about this warrant command").

## Before you request

- Finish the work first. Run the tests and a dry run of the script's checks. The request is the last step.
- Freeze the inputs. Give each file that the script reads as an argument: the broker hashes each argument
  and refuses a changed file. While the request waits, do not edit an argument file or a file that the
  script copies. A later change goes into a later request.
- Keep one pending request per session. Never replace a pending request (AGENTS.md, Gate 2).
- A request expires after 24 hours. Then send one fresh request with all the work. Start its reason with
  "Replaces <old id> (expired).".
- In the sandbox, git cannot write objects. Test the tree that will ship as files: `git archive HEAD`
  into a folder below `docs/dev/tmp/`, apply the patch there and copy the new files.

## The script

- Include only the steps that the task needs: stage, commit, push, and the install that the task is for.
- Commit from a private index (`GIT_INDEX_FILE` in a `mktemp -d` folder, then `git read-tree HEAD`), so
  that other sessions' staged edits stay out. Push next. Update the shared index last, and do not stop
  on a failure there.
- A new file under a gitignored folder (`.claude/agent-docs`) is refused by `git add`, and the shared index
  then shows it as deleted. Put it in the shared index with `git update-index --add --cacheinfo
  100644,$(git rev-parse HEAD:<path>),<path>` after the push.
- Make the patch through a private index too (`git read-tree HEAD`, then `git diff`). With the shared index,
  `git diff HEAD` shows a file that the index misses as deleted, and the patch then deletes it
  (2027-01-01, c662c149). Stop the script before the commit when `git diff --cached --diff-filter=D`
  lists a file that the task does not delete. In a test export, check that each file of the commit exists.
- Test before you install. Install after the commit. Then a failure leaves nothing half done.
- Check that what runs is what the user reviewed: compare a diff argument with the live file, and
  check a patch with `git apply --check`.
- Do not use `rm -rf`. The system clears `mktemp -d` folders. If the script must delete, the reason names
  what it deletes.

## The reason

The user reads the reason first, and the check compares the command with it. Name each effect:

- the repo and branch, and "push to origin <branch>";
- each file outside the repo that it installs or replaces, above all `~/bin/warrant`, `~/bin/run-agent`,
  the Seatbelt profile and hooks;
- each deletion;
- the files that the commit takes ("only this session's hunks of A, B and C");
- why it must run outside the sandbox, when that is not a commit in `~/.buvis`.

Use two or three sentences. Example: "Commit and push to ~/.buvis master: the sidebar intent check
(mods/my-space-folders, tests), only this session's hunks. Replace ~/bin/warrant with the reviewed
broker.diff after its tests pass in a temporary copy."

## After the request

Keep `~/bin/warrant wait ID` running (AGENTS.md, Gate 2). When it returns, check the commit with
`git log origin/master` and the files on disk.
