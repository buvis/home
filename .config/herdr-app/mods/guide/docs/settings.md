<!-- covers: -->
# Settings, layouts and keys

Herdr is made of files in `~/.config/herdr-app`. Changes apply while the app runs. `Ctrl-Q` means: press `Ctrl-Q`, release it, then press the next key.

## Settings window

Press `Cmd-,` or `Ctrl-Q .`. The sections are Look, Machines, Alerts, Updates, Privacy and Keyboard.

## Options of your layout

In Settings, section Look:

- Pane gaps: space between split panes. Off, 4, 8 or 12.
- Helpers: whether helper agents start shown or folded.
- Sidebar size: compact, normal or roomy rows.
- Plan reminders: add plan problems to the "finished" alert.

The theme picker in Look overrides the theme of any layout.

## Layouts

- Press `Ctrl-Q L` to switch to the next layout.
- Your custom layout has the most features. A preview variant colors pane headers like the program.
- The shipped layouts are Herdr, Terminals and Herdr 98.
- Herdr replaces shipped layouts and mods on each start. Make a copy before you change one.
- `Ctrl-Q b` shows or hides the sidebar. `Ctrl-Q f` turns focus mode on or off.
- `Ctrl-Q F` shows or hides the right panel.

## Keys

`keys.json` sets all shortcuts.

- `Cmd-/`, `Ctrl-Q ?` or the **?** button in the tab bar opens this guide. `Ctrl-Q :` opens the command palette.
- This file is your own. New Herdr default shortcuts are not added to it.
- Ask an agent to bind a key. A plain `Ctrl` letter is taken away from terminal programs.
- If the file is wrong, the app keeps the last good version and writes `keys.error`.

## Updates

This setup only notifies you about app updates.

1. Open Settings, section Updates.
2. Click Download when an update is available.
3. Click Restart to update. Terminals keep running.

You update the terminal core yourself from the same section.

## Escape hatch

Use this if a layout or key change locks you out.

1. Press `Ctrl-Alt-Shift-Escape`.
2. Herdr renames your layout and `keys.json` with a `.reset-<time>` ending.
3. Herdr shows the default layout.
4. To go back, ask an agent to rename the files to their old names.

## Ask an agent to change Herdr

Say what you want, for example "move the agent list to the right".

Tell the agent to:

- Read `AGENTS.md` and `AGENTS.local.md` in the Herdr config folder.
- Edit copies, not shipped mods or layouts.
- Run `herdr-app check mods/<name>` after a mod change.
- Look at `layout.error`, `keys.error`, `settings.error` and `programs.error`.
- Take a picture of the window with `herdr-app shot`.

## Quick reference

- `Cmd-,`: settings
- `Ctrl-Q L`: next layout
- `Cmd-/`: help
- `Ctrl-Q :`: command palette
- `Ctrl-Alt-Shift-Escape`: recover
