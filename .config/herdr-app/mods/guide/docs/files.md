<!-- covers: filetree, file-icons, file-picker, folio, markdown-panel, obsidian -->
# Files and notes

Use these tools to find, read and edit files and notes. `Ctrl-Q` means: press `Ctrl-Q`, release it, then press the next key.

## Files panel

The panel shows the folder of the focused pane. Press `Ctrl-Q F` to show or hide the right panel. Select Files.

- Press `1` for the Tree view and `2` for the Recent view.
- The Recent view shows what Claude Code agents read, wrote and did with git. It fills as they work. Other agents do not report there.
- The top lines show the branch, commits ahead and behind, and changed files.
- Type in "Filter files" to search by path. `Enter` opens the selected match.

Toolbar:

- `↑` goes up one folder and stops following the pane.
- `⌂` goes back to the folder of the focused pane.
- `◉` or `○` shows or hides dotfiles.
- `Σ` switches between sizes and dates.
- `⊟` closes all folders.

Mouse:

- Click a folder to open or close it.
- Click a file to select it. Double-click it to open it in Neovim in a right split.
- Right-click a row for: Preview, Open in default app, Reveal in Finder, Copy relative path, Copy absolute path, Send to agent.
- Send to agent pastes `@path` into the agent of the current tab. It does not press Enter.

Keys when the tree has focus:

- `Up`, `Down`, `j`, `k` move. `Page Up`, `Page Down` move 10 rows. `Home`, `End` jump.
- `l` or `Right` opens a folder. `h` or `Left` closes it or goes to the parent.
- `Enter` opens a folder or a file.
- `Space` opens or closes a folder, or previews a file. `p` previews a file.
- `y` copies the relative path. `Y` copies the absolute path.
- `a` sends the file to the agent.
- `/` goes to the filter. `.` shows or hides dotfiles. `Esc` clears.

In a preview, `Esc` or `h` goes back and `o` opens the default app. The header buttons go back, open the app, copy the path and send the file to the agent.

The file icons in the panel come from a separate icon set.

## File picker

Press `Ctrl-Q o` to search files in the folder of the focused pane. The focused pane must be a local terminal.

- Type to filter the list.
- `Enter` opens the file in Neovim in a right split.
- `Ctrl-D` shows the unstaged git changes of the file. Press `q` to close them.
- `Esc` closes the picker.

## Markdown preview

`Cmd`-click a local Markdown path in a terminal. A read-only preview opens in a right split. The on-screen menu also has Preview Markdown. A line number such as `file.md:12` is kept.

- Contents shows the headings. Click a heading to jump to it.
- Reload reads the file again. The preview also follows file changes.
- Neovim replaces the preview with the editor. Quit the editor to get the preview back.
- The preview draws Mermaid flowchart, sequence, state, class and ER diagrams.
- You can select text.

## Markdown panel

Press `Ctrl-Q m m` for a floating window that reads and edits Markdown. Drag the window by an empty area.

The list shows recent files from this terminal and Markdown files in this folder. Click a row to open it.

Header buttons:

- The back arrow returns to the list.
- Source or Formatted switches between whole-file editing and the formatted view.
- Read again loads the file again.
- `X` closes the window.

Editing:

- Double-click a block to edit it. Press `Esc` to leave the block. Press `Esc` again to close the window.
- Double-click the empty space below, or use Add paragraph, to add text.
- In a table editor, use Add row, Add column, the `x` icons and Done.
- Changes save automatically. If the file also changed on disk, choose "Keep mine" or "Take the file's".
- Files larger than 1 MiB cannot be edited here.

## Obsidian

Press `Ctrl-Q m o` for the search popup. Press `Ctrl-Q m O` for the panel in a right split. `obsidian.json` in the mod folder sets your vault.

What you type in the popup:

- A name finds a note.
- `/text` searches inside notes.
- `#tag` lists notes with a tag.
- `+text` adds a line to the note of today.
- `>title` saves the last reply of the agent.
- With no text, you can open the note of today or save the last agent reply.

Popup keys:

- `Up`, `Down`, `Ctrl-J`, `Ctrl-K` move. `Tab` switches between name search and text search.
- `Enter` opens the note in a viewer pane.
- `Cmd-Enter` opens it in the Obsidian app.
- `Shift-Enter` opens it in Neovim.
- `Alt-Enter` puts the note into the agent prompt. It does not send it.
- `Esc` closes.

Viewer:

- Back returns to the previous note.
- Path copies the file path. Content copies the text.
- PDF exports to Downloads. It needs extra bundle files in the mod folder.
- Edit changes the note in place. `Cmd-S` saves. `Esc` shows the note again and keeps unsaved text.
- Editor opens Neovim. Obsidian opens the app.
- Click a `[[link]]` to follow it. "LINKED FROM" lists notes that link here.
- Press `/` to find text in the note. `Esc` closes the search.

Panel:

- Search opens the popup. Today opens the note of today.
- RECENT and FILES list notes. Click opens a note, `Cmd`-click opens the app, `Shift`-click opens Neovim.
- With focus, use the arrows or `Ctrl-J` and `Ctrl-K`, then `Enter`. `Esc` returns to the pane on the left.

## Quick reference

- `Ctrl-Q F`: show or hide the right panel
- `Ctrl-Q o`: file picker
- `Cmd`-click a `.md` path: preview
- `Ctrl-Q m m`: Markdown panel
- `Ctrl-Q m o`: Obsidian search
- `Ctrl-Q m O`: Obsidian panel
