<!-- covers: my-tabs, my-new-menu, my-pane, my-menu, prefix, nav, last-pane, move-pane, peek -->
# Tabs and panes

Tabs hold the terminals of one piece of work. Panes are the splits inside a tab. Most actions start from the mouse or from Ctrl-Q.

## Tab bar

- Click a tab to show it. Double-click to rename it.
- Drag a tab to move it. Right-click it for Rename, New tab and Close.
- Click the **×** on the active tab to close it.
- Scroll the wheel over the bar to go to the previous or next tab.
- **‹ n** and **n ›** show hidden tabs. Click one to show the nearest hidden tab.
- A spinner means that an agent works. A dot means blocked or done. **Z** means a zoomed pane.
- **+** opens the new tab menu.
- **Projects** and **Automations** open or close those side panels.
- Each space remembers its side panel.

Keys:

- Cmd-T new tab. Cmd-W close tab.
- Ctrl-Tab / Ctrl-Shift-Tab, or Cmd-Shift-] / Cmd-Shift-[ : next or previous tab.
- Cmd-1 to Cmd-9 : select a tab.
- Cmd-Ctrl-Left / Right : move the tab left or right.

## New tab menu

Click **+** in the tab bar.

- **Terminal** opens a shell tab.
- Click the model or effort to change it for one start. The next menu uses the standard profile again. Pi starts with its local model.
- Click an agent to start it in a new tab. Keys 1 to 9 start installed agents.
- **New space** asks for a machine. Press 1 to 9 or click.
- **Worktrees** opens the worktree dialog for the current repo.

## Pane header

Each pane has a header with its program, name, folder, branch and state.

- Click the header to focus the pane.
- Point at the header for buttons: split right, split down, zoom, close.
- Right-click the header for the pane menu.
- Panes without focus have a faded header.
- In a split tab, point at the top edge of a pane. Drag the grip to move it. Drop in the center to swap, or on an edge to place beside.

## Menus

In a menu, use Up, Down, Enter and Esc, or click.

**Pane menu** (right-click a pane header):

- Rename, Split right, Split down, Zoom, Close pane.
- Copy path, Copy branch name.
- **Send right-clicks to pane** lets the program get right-clicks. Shift and right-click still opens the Herdr menu.
- **Use Herdr right-click menu** turns that off.
- **Move to** opens the move dialog.
- **Send back to** (kept helpers) returns the helper to its parent. It keeps running.

A right-click inside a terminal opens the on-screen menu. It has its own guide.

## Move a pane

Right-click the pane header and choose **Move to**.

- Type to filter by space and tab name.
- Use Up, Down and Enter, or click a tab or **New tab**.
- Press Esc to leave.
- Only spaces on this computer are listed.
- If you move the only pane of a tab, that tab closes.

## Move between panes

- Ctrl-H, J, K, L move left, down, up, right.
- In a local nvim pane, these keys move between nvim splits first. This needs the matching nvim setup.
- Cmd-Alt-arrows also move between panes.
- Cmd-Alt-Shift-arrows swap the pane with its neighbor.
- Ctrl-Q ; goes back to the pane you used before in this space.

## Peek at a helper

A helper is an agent that another agent started. It can run without a pane.

- Click a helper in the sidebar to peek at it.
- You can also Cmd-click a live terminal address in terminal text.
- **↗ keep** gives it a tab. **↗ go to** shows its pane if it has one.
- **✕** closes the peek. The helper keeps running.

## Ctrl-Q menu

Press Ctrl-Q. Then press one key. Press Esc to leave.

| Key | Action |
|---|---|
| c or t | New tab |
| n or Right / p or Left | Next / previous tab |
| # / & | Rename / close tab |
| 1 to 9 | Select tab |
| ) / ( / @ | Next / previous / rename space |
| / | Search the sidebar |
| Tab / Shift-Tab | Previous space / recent spaces |
| s or " | Split down |
| v or % | Split right |
| x or q | Close pane |
| z | Zoom pane |
| h j k l | Focus pane |
| r | Resize mode |
| $ | Rename pane |
| ; | Last pane |
| b | Sidebar on or off |
| f | Focus mode |
| F | Side panel on or off |
| L | Next layout |
| . | Settings |
| Space / w / : | Launcher / picker / command palette |
| e / o / y or O | Recall / files / on-screen |
| a / A / g | Agent switcher / agent summary / Harpoon |
| [ / ? | Terminal search / key help |
| K | Keep awake |
| m | Mods list |

Mods list (Ctrl-Q m, then a key):

| Key | Mod |
|---|---|
| o / O | Obsidian popup / panel |
| m / b | Markdown / browse |
| p | Projects tab |
| r | Revive |
| u | Mod updates |
| i | Worktree include |
| x | Copy mode |
| w | Walkthrough |

## Resize mode

- Press Ctrl-Q r.
- Press h j k l or the arrows to move the pane border.
- Press Enter or Esc to leave.

## Focus mode

- Press Ctrl-Q f. It hides the sidebar, the repo strip, the status row and the side panel.
- The tab bar stays, without the panel buttons.
- Press Ctrl-Q f again to show the hidden parts.
- Sidebar list keys do not work while the sidebar is hidden.

## Quick reference

- Ctrl-Q : shortcut menu
- Cmd-T / Cmd-W : new or close tab
- Ctrl-Tab : next tab
- Ctrl-H J K L : move between panes
- Ctrl-Q ; : last pane
- Ctrl-Q z : zoom
- Ctrl-Q r : resize mode
- Ctrl-Q f : focus mode
- Right-click a pane header : pane menu and Move to
