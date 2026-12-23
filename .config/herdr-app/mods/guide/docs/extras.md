<!-- covers: mod-updater, ciupaga, sudoku -->
# Mod updates, tasks and games

This page covers mod updates, project tasks and Sudoku. `Ctrl-Q` means: press `Ctrl-Q`, release it, then press the next key.

## Mod updates dialog

Press `Ctrl-Q m u`. It needs the `hmod` command line tool.

- "Check for updates" asks for new versions. The dialog also checks if the last check is old.
- "Update all" updates the mods that are safe to update in bulk.
- A row button can be Update, Retry, Link source, Confirm again or Unlink.
- "Nothing needs you" means that there is no work.
- Folded lists show up-to-date mods, mods that update with Herdr, and your copies.

Warnings:

- Update on an "Edited locally" mod replaces your edits after you confirm. It keeps a backup. Use the merge tool below instead.
- Link source trusts the owner of the repository to run code on your computer. Link only a source that you know.

## Update your edited mods

Run these commands in the Herdr config folder.

- `bin/hmod update --all` updates the unedited mods.
- `bin/hmod update <mod>` does the first update of a mod. This step is never automatic.
- `bin/hmod-merge status` shows which mods are behind.
- `bin/hmod-merge <mod>` merges new upstream changes and keeps your edits. It makes a backup and checks the mod.
- A merge conflict changes nothing. The message says where to solve it.
- `forks.json` lists mods that you merge by hand with the same command.
- Do not run `hmod update --force` on an edited mod.

## Project tasks (Ciupaga)

Press `Ctrl-Q m t`. It lists the tasks of the current project. It reads files such as `justfile`, `Makefile`, `Taskfile.yml`, `mise.toml`, `package.json`, `composer.json` and `deno.json`.

- Type in "Find a task…" to filter.
- The source menu picks a task file, if there is more than one.
- The star pins a task. Unpinned tasks fold under "Others".
- Run starts the task in the background. While it runs, the button is Cancel.
- Click the task name or the `…` button for details and arguments. A `*` marks a required value. `Enter` in a field runs the task.
- The terminal button on a task opens its output: new tab, beside, above or below. You can then hide it and the task keeps running.
- The arrow menu in the header opens Ciupaga in a tab or a split.
- The refresh button reads the task files again.

## Sudoku

Press `Ctrl-Q Space` and select Sudoku.

Keys:

- `1` to `9` fill a cell. `0` or `Backspace` clears it.
- The arrows move. `j` and `k` also move down and up.
- `s` takes one step and explains it.
- `p` turns pencil marks on or off. `u` undoes. `c` checks your digits.
- `h` shows the digit after you confirm. `n` starts a new puzzle.
- `e` types in a puzzle from paper. `Enter` plays it.

Buttons:

- NEW PUZZLE picks a level.
- Solve fills the grid after you confirm.
- Save stores the puzzle with a description and tags.
- Library plays or deletes saved puzzles. Delete needs a second click.
- Print makes an A4 sheet of 9 puzzles with solutions, saved to Downloads.
- Guide teaches the methods. Use `Left` and `Right` for pages and `Esc` to close.

## Quick reference

- `Ctrl-Q m u`: mod updates
- `bin/hmod-merge status`: edited mods behind
- `Ctrl-Q m t`: project tasks
- `Ctrl-Q Space`: Sudoku
