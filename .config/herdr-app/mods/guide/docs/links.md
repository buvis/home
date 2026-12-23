<!-- covers: on-screen, beeline, copy-mode, launcher, picker -->
# Screen, links and navigation

Use these tools to act on text on the screen and to move around. `Ctrl-Q` means: press `Ctrl-Q`, release it, then press the next key.

## Terminal menu

Right-click a terminal. The menu lists files, links and commands that are on the screen. It also has the pane actions:

- Split right, Split down, Zoom, Rename, Close pane.
- Copy path copies the folder of the pane. Copy branch name copies the git branch.
- "Send right-clicks to pane" gives right-clicks to the program. `Shift`-right-click still opens this menu.

## On-screen menu

Press `Ctrl-Q y` or `Ctrl-Q O` to open the list of items on the screen, without the pane actions. The terminal must be local. The list shows up to three commands.

- Press `1` to `9` to select an item. `Up` and `Down` also move. Hover selects.
- `Enter` runs the default action. A letter runs that action.
- `Tab` changes where results open: Right, Below, New tab.
- `Esc` closes.

Files:

- `Enter` previews Markdown. For other files, `Enter` opens the default app.
- `o` shows the file in Finder. `y` copies the path.
- Installed editors have their own letter, for example Neovim, Zed or Cursor.

Links:

- `Enter` opens the browser. `y` copies the link.
- Other installed browsers have their own letter.

Commands:

- `Enter` or `r` runs the command in a split.
- `n` pastes it into a new split. `p` pastes it into the current pane.
- `y` copies it.
- Read the command before you run it.

## Cmd-click in terminals

- A Markdown path opens the preview.
- A file path with a line number, such as `file.py:12`, opens Neovim at that line in a right split.
- A file path without a line number opens the default app.
- A live terminal address opens a peek at that terminal.
- Remote files are not opened by the Markdown preview or by the line opener.

## Search, selection and copy

- `Cmd-F` or `Ctrl-Q [` opens the find bar. `Enter` and `Shift-Enter` move between matches. `Esc` closes it.
- `Cmd-A` selects all. `Cmd-C` copies. `Cmd-V` pastes. `Ctrl-V` pastes an image.
- Selecting text does not copy it here. Press `Cmd-C`.
- `Shift`-drag selects text in programs that use the mouse.
- `Shift`-click extends a selection.

## Copy mode

Press `Ctrl-Q m x`. A new tab shows the screen and history of the focused terminal in read-only Neovim.

- Move and search with the usual Neovim keys.
- Text that you yank goes to the system clipboard.
- Press `q` to close the tab and go back.

## Browse

Press `Ctrl-Q m b`. A right split asks for a URL and shows the page in the terminal.

- `name.domain` opens that site.
- A word with no dot starts a web search.
- An empty entry closes the program.

## App launcher

Press `Ctrl-Q Space` for the list of apps. The list has Obsidian and Sudoku.

- `Up`, `Down`, `j`, `k` move.
- `Enter`, a number or a click opens the app.
- `Esc` closes.

## Go to picker

Press `Ctrl-Q w` to jump to a tab, space or agent.

- Type to filter.
- Spaces with activity come first. Blocked agents come at the top.
- Click "earlier: N quiet spaces" to show the quiet ones.
- `Up`, `Down` and `Enter`, or a click, go there.
- `Ctrl-D` closes the selected tab.
- The last rows make a new tab or space, also on a connected machine.
- `Esc` closes.

## Quick reference

- Right-click a terminal: menu
- `Ctrl-Q y`: items on screen
- `Cmd`-click: open file or link
- `Cmd-F`: find
- `Ctrl-Q m x`: copy mode
- `Ctrl-Q m b`: browse
- `Ctrl-Q Space`: apps
- `Ctrl-Q w`: go to
