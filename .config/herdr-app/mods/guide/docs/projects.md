<!-- covers: bim-projects, worktreeinclude -->
# Projects

The Projects view checks your project notes and lists what needs attention. Worktree include copies ignored files into new worktrees.

## Project review

Open it with `Ctrl-Q` `m` `p` (new tab) or the **Projects** button in the tab bar.

It reads the notes of type `project` from `~/bim/notes/`.

- The header shows open and total projects.
- Search looks at title, tags and text. All words must match.
- **Open only** is on at first.
- Each issue chip has a count. Click to filter, click again to clear.
- Issues include: No next action, Untagged task, Overdue, Quiet, Missing section, Frontmatter.
- Overdue and Quiet are amber. The other issues are red.
- Quiet means no activity for 60 days (active) or 120 days (parked).

Click a project to see its state, issues and open tasks. Then use:

- **nvim**: open the note in a new tab.
- **Obsidian**: open the note in Obsidian.

## Project keys

Click in the panel first. Warning: `c`, `s` and `r` change the note at once. There is no confirmation and no undo.

- `j`/`k` or arrows: move.
- `Enter`: open in nvim.
- `c`: complete the project. Open tasks are cancelled with today's date.
- `s`: park. Act and wait tags become "someday". Dates are removed.
- `r`: move past due and scheduled dates to one week from today.
- `/`: search. `Esc`: leave the search.

The file `.bim-projects-ignored.json` in the vault lists names that need no contact link.

## Worktree include

Open it with `Ctrl-Q` `m` `i`. It is a small window. Close it with the `x` button.

- Put a `.worktreeinclude` file in the main checkout. It uses `.gitignore` syntax.
- A file is copied only if it matches **and** git ignores it.
- Existing files are never replaced.
- The window installs a git `post-checkout` hook in repositories that have the file.
- With the hook, `git worktree add` copies the files, also when Herdr is closed.
- Open this window once for each new repository, so the hook is installed.

Status on each repository:

- **hook on**: click to remove the hook. It stays removed.
- **hook off**: click to install it.
- **own hook**, **hooksPath**, **hook failed**: the window copies the files itself while it is open.

Worktree rows:

- The arrow shows the path, the copied files and errors.
- Click a row to go to its space.
- **Copy** copies the missing files now.
- "N files: click" asks for your click before a large copy.

## Quick reference

- `Ctrl-Q` `m` `p`: project review.
- `Enter` open, `c` complete, `s` park, `r` reschedule.
- `Ctrl-Q` `m` `i`: worktree include.
- `.worktreeinclude`: list of ignored files to copy.
