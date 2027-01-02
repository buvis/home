# UI design of this home

Read this before you draw or change anything that the person sees: a panel, a row,
a button, an icon, a dialog, the sidebar. It holds the choices of the person and the
looks that are in use. Started 2026-12-27, when the person said: "I feel like we
struggle a lot with style". A date, or "the person", marks a choice of the person: only
they change it. The rest is an agent's note: change it when it is wrong.

## How to work

1. Look for the part that exists already, in this order: the kit
   (`lib/buvis-lib.js`: `panelFrame`, `panelHeader`, `button`, `badge`, `chip`,
   `listRow`, `statusDot`, `stepRing`, `meter`, `ring`, `tint`) and the icons
   (`lib/panel-icons.js`), then the neighbour on the screen, then another mod of this home.
   Use the shared builder when it exists. Run `bin/sync-lib` after editing a source.
   For a new consumer, run `bin/sync-lib add <source> <mod>`. Never edit a managed copy.
2. A new thing looks as the thing beside it that has the same job. Two things with
   the same job and two looks are a fault, also when each looks good alone.
3. Use theme colors for controls, states and text. Use `tint` for alpha.
   Transparent space, artwork and a person's chosen avatar colors carry no action meaning.
   Apply the rule for the part first, then the table for its action or state.
4. Take a picture before and after: `herdr-app shot`. Compare the new part with its
   neighbours. Look also with the pointer on it, folded and open, with a long name,
   and at minimum width. In the buvis layout check the panel at 280 px, the open
   sidebar at 160 px and the macOS rail at 76 px. Restore the original view.
5. When the person makes a choice about looks, write it here in the same change,
   with the date and their words.

## Colors

### An action: the color says what the click does

| Color | The click | Examples |
|---|---|---|
| `t.ansi2` green | starts work | run a step, run the plan, Run now, Resume, Retry, Build, Ask agent |
| `t.ansi6` cyan | makes a worktree or goes to it | Worktree, Go to worktree |
| `t.ansi3` yellow | changes the thing | edit, move, Fix, pause, End wait, Un-park |
| `t.accent` blue | shows, opens, copies, checks, saves, adds, answers | details, copy, refresh, save, Answer |
| `t.muted` gray | steps back and changes nothing | Cancel, Not yet |
| `t.blocked` red | deletes, removes, discards or terminates | the trash icon, Stop of a plan run |

- An action has a color. Gray icons at the end of a row do not look like buttons
  (2026-12-27: "we have so many uncolored action buttons").
- Red is only for a click that loses something (2026-12-27: "red being used for button
  with no destructive action") or terminates it (2026-12-28: "stop button terminates so
  it should be red"). Pause is yellow: the run goes on later. `tests/red-controls.test.mjs`
  scans common control calls for `blocked`, `ansi1` and `ansi9`. It can miss aliases,
  literal colors and callbacks on other lines. Check the rendered control too.
  A red state is right, also in a row that takes a click (a failed run in a list). The red
  `No sandbox` switch of the agent popup stays, because it takes a safeguard away.
- Runway keeps two choices of its own, so that the buttons of a card read apart: an
  action on an intake note is yellow, and the `Implement` of a repo is `t.accent`.
- Text that takes a click (the number of a step) keeps the color of the text, and turns
  `t.accent` under the pointer.
- A finished plan step fades as a whole (opacity 0.5), with its icons.
  In the sidebar only the state mark fades with age (`mods/my-space-folders/comfort.js`).
- An icon that opens something in place keeps its color. While that is open, its
  ground is lit (`on` of `glyph` and `tool` in `lib/panel-icons.js`).

### A state: the color says how it is

| Color | State | Mark in the sidebar |
|---|---|---|
| `t.blocked` red | an agent is blocked, or something failed | `!` |
| `t.accent` blue | a question or a decision for the person | `?` |
| `t.working` yellow | at work | the ring |
| `t.done` | finished, not seen yet | a full dot |
| `t.idle` | idle | an empty dot |
| `t.muted` gray | an agent or a card waits | the hourglass |
| `t.ansi3` yellow | needs care, nothing failed; a step of a plan waits | none: words (not committed, behind, waiting for) |

- A wait is no error, so it is never red (2026-12-27: red "is color for error, but
  waiting isn't an error"). Its end is `t.done`. In a terminal, a wait for the person is
  yellow. An explicit hold in Runway, Pull requests or Issues is red (PRD 00012).
  The hold badge describes the item. Its color does not apply to the action that releases it.
- A step that waits must stand out in its plan (2026-12-27, on gray words: "I appreciate
  that waiting isn't red, but this way it isn't standing out at all!"). "Waiting for ..."
  is a yellow chip with a clock, as "N steps wait" in the header. The command or the
  instructions below it stay `t.dim`, and the result of a check that does not pass is gray.
- A color alone does not say a state. Give it a word, a mark or a tooltip.
- Every agent row keeps its state mark and its age (2026-12-23). Quiet marks fade.
  They do not go.
- Kinds have a color too (Runway): PRD `t.accent`, spec `t.ansi5`, idea `t.ansi3`,
  branch and worktree `t.ansi6`, issue and pull request `t.ansi4`.

## Buttons and icons

| Where | Look | Builder |
|---|---|---|
| End of a row | 12 px icon in an 18 x 18 target, no frame, lit on hover | `glyph` in `lib/panel-icons.js` |
| Header of a panel, a row in its edit | 13 px icon in a tinted 26 x 22 frame | `tool` in `lib/panel-icons.js` |
| Bar or row of a panel | a small button with a word, tinted | `button` of the kit |
| Main action of a panel form | filled with `t.solid` and `t.solid_foreground` | `button` with `primary: true` |
| Main action of a dialog | filled, 32 px high | `dialogButton` in `mods/my-space-folders/model.js` |

- In a bar or a row, a button looks as its neighbours, also when it asks for the person
  (2026-12-27, on a filled "Answer in its tab": "The button isn't appropriately
  styled"). At most one filled button in a view.
- The main action of an opened row has the color of its click, not the fill: `Review` and
  `Solve` are green, `Address comments` and `Fix checks` are yellow (2026-12-28: "some blue buttons became white", then
  "green"). The buttons beside it can stay neutral (Pull requests, Issues).
- One button for one action, and it starts at once. No row of chips above a button that
  chooses what the button does (2026-12-28: "there are two review buttons"), and no chip that
  goes where a button of the same card goes ("worktree chip on Runway card feels redundant").
- Use an icon where it is not confusing (2026-12-27). Keep the word where the icon
  alone does not say what the click does. Use a frame for standalone text buttons.
  Inline links in a heading, such as Mark all read, keep the heading's ink until hover.
- Each icon button names its action in both `tooltip` and `accessibility_label`.
  Give a custom icon button the `button` role. A tooltip alone is silent to a screen reader.
  Check keyboard focus and the result of Enter and Escape where the view handles keys.
- Keep actions inside a clickable row independent. Stop the click before it reaches
  the row. Stop the press too when the parent handles a press or drag.
- Use `play` from `createPanelIcons(tint)` for a row that starts work. Plan and Automations
  share the green icon and its hover color. Run `bin/sync-lib` after a change to `lib/panel-icons.js`.
- One icon for one action: play = start, pen = edit, page = details, two sheets = copy,
  round arrow = check now, trash = delete, check = save, x = cancel or close, plus =
  add, frame corners = focus, clock or hourglass = waits, arrow out of a box = opens in
  the browser. The files are in `mods/workspace-chrome`, `mods/tab-notes`,
  `mods/my-space-folders`, `mods/ship-it/icons` and `mods/runway/icons`.
- In a row: edit first, play last (2026-12-24: "let play be the last icon and edit the
  first one"). A row without play keeps its place empty, so the icons stay in columns.
- A button that stands alone gets no row of its own: put it in the header.
- Text must fit its button in the narrowest panel. Shorten the words, and put the rest
  in the tooltip.

## The sidebar

- Keep **Warrants** above **Needs you** (2026-12-30, "We need a section for warrants").
  Use an amber frame and shield for requests to run outside the sandbox. Count requests.
  Keep each row to the space and session (2026-12-31, "I won't read that before I see dialog").
  Show the reason in the dialog. Open the broker’s terminal for the PIN in Herdr's peek: a
  terminal block in a dialog does not take the keyboard (2027-01-01, "I still have to click in
  the dialog to be able to type PIN"). Close the peek when the broker signals execution. The
  command keeps running. A closed peek leaves the request pending (Ctrl-C to the broker).
  The dialog opens with a verdict card (2026-12-31, "The verdict should have more weight"):
  a 24 px shield and a 16 px semibold title in a tinted frame of the verdict color, then
  two lines, Purpose and Risk, each in its own color, then the concerns as bullets, then
  the model in gray. The worst line colors the card. A match alone is never green
  (2026-12-31, "if it becomes rogue, its intent might be: delete all files in home"):
  green needs a matching purpose and a low risk. The keyword check is the fallback.
  The dialog is 920 px wide and 0.8 of the window high, so it fits without a scroll
  (2026-12-31, "I have to scroll to see everything"). Its header is the decision dialog's:
  the space and session are the link to the session, so there is no Open session button.
  Each part is a block on `t.background` with a 13 px semibold `t.accent` heading
  ("subsections are easy to overlook"): What the agent said beside What the command does,
  then Request. Copy is a copy icon at the left; Continue to PIN is the one filled button.
  All text in it can be selected and copied (2027-01-01, "I can't select the text"). Agent text
  is escaped before it is drawn, so no Markdown, HTML or link comes from it.

- A section looks as a folder of the list does. Automations is the model (2026-12-25:
  "styling should correspond to automations").
- Keep a thin red frame (`t.blocked`) around "Needs you", open or folded
  (2026-12-28: "I liked the red frame on needs you, without it, I'm not paying attention").
  Keep its icon, name, count and chevron in the same columns as the other headings.
- The heading of each section, left to right: a 20 px tile with an icon, the bold name,
  one badge, the fold chevron. Click Automations to fold or show runs in the tree.
  Right-click it for **Open Automations panel**.
  The two right columns are those of an agent row: the badge ends where the
  ages end, and the control stands in the column of the states (2026-12-27: "the badges
  are too far to left which is weird when you compare to agents in spaces"). On hover the
  focus button takes the place of the badge, as the button to wait does with an age.
  A folder shows `+` just before focus, also on hover only, in the column of the `+` of a
  space. A `+` that always shows, in two columns, was wrong (2026-12-27: "this isn't
  visually consistent").
  The fold ends the heading, at the right edge (2026-12-27: "it isn't common to have
  collapse toggle anywhere else then to the right corner"). Focus is not left of the
  name: there it would move the name or hide the tile. Each part
  has the same column in all sections. Code: `blockHeading` in
  `mods/my-space-folders/attention.js`, `folderHead` in `mods/my-space-folders/tree.js`.
- Give the "Needs you" heading the focused terminal's 20% tint and 1 px divider
  (2026-12-28: "style it similar to terminal highlight"). Use the red of the frame
  for both. When folded, keep the tint and omit the divider.
- Keep heading counts light (2026-12-27: "look at the badges mass"). Use a plain
  state mark and a number close to it (2026-12-28: "bring them closer"), with the same
  gap in headings and filters. The number ends where the ages end. Keep no room for a
  second digit. Outline the filter buttons, but keep the counts plain. Keep the marks inside
  those buttons plain too.
  A state has one mark in rows, headings and filters: `!` and `?` have no tile. The mark
  has the color, and the number has the gray and the size of an age.
- An ordinary folder counts each space once, at its most urgent visible state.
  Folded helpers count helpers. Loops count loops. Show the count of the most urgent
  state and put the breakdown in the tooltip. Use `PRIORITY` in `mods/my-space-folders/agents.js`.
- Needs you counts blocked rows plus one for an open Decisions inbox.
  Automations counts its attention rows, shown above the open sessions. Use the red `!` for a failed or missed run and the blue `?` for a report to review. With no attention rows, count working sessions.
- Nothing moves under the pointer. A control that shows on hover has its room reserved
  at all times, and it shows in the same column in each row (2026-12-27: "the focus
  button appears at different places which makes it very weird").
  The headings obey this. On an agent row the button to wait takes the place of the age.
- The funnel is the only control for folding and opening the filter rows
  (2026-12-30: "just clicking the funnel achieves the same").
- At narrow widths wrap controls before the search field, counts, clock or reset
  get cut off. Check two-digit counts with a filter active.
- A thin line ends a section, as between two folders.
- Give sessions in separate tabs the same indent, even across handoffs
  (2026-12-29, on nested sessions, "it then don't match the tabs").
  Keep the tab name and use the detail column for the session name when tab names repeat.
  Keep generated plan IDs in the tooltip (2026-12-30, "I can't see session/tab names").
  One exception in the tree (2026-12-30, "when sessions were started by plan runner,
  then they belong to it", "Be subtle"). Group direct sessions under their visible
  runner with a thin line. Use one indent at most. At narrow widths put the line
  in the margin and keep the step number visible.
- Keep a space separate from its agent. Avoid condensed fonts and a loops filter button.
  In the flat list, keep the space above the session even when the list scrolls
  (2026-12-29, on the one-line rows, "so condensed it is illegible").
  Reserve a 14 px icon slot on every session row, including the tree
  (2026-12-29: "show agent icon for sessions", superseding the earlier rejection).
- The parts have three sizes (`size()` in `mods/my-space-folders/look.js`). Tests compare a new part with the
  parts of the tree at each size (`tests/mod-ports.test.mjs`), not with fixed numbers.

## Lists in a panel

- Use `panelFrame` for the 13 px base and `panelHeader` for the 42 px header
  with a semibold title, 14 px side padding and 8 px gaps. Use 11 px for action
  labels and supporting text. Use `t.muted` for section names and `t.foreground`
  for their counts on `t.raised` in Automations. Keep `t.dim` for less important details.
  Compare text and icons against their actual backgrounds, including hover and selection.
- Keep the last action in the same column across panels. Plan and Automations
  leave 8 px after the play target. Compare the total margin and padding.
- A forge list (Pull requests, Issues) is a `ListPanel` of the kit. A row says its state with
  `statusDot` on its second line, a hold with a `badge` on the title line, and running checks
  with `meter` below (PRD 00012). The rules are `prStatus` and `issueStatus`.
- Work directly on the row (2026-12-11): a click ticks it, an icon changes one item, and
  the list has an order and a pointer. Styled raw text was rejected.
- When the panel changes to another project, it shows the current item (2026-12-13). A
  reload of the same list moves nothing.
- Text that the parser rejects is drawn as plain text, not as what Markdown makes of it.

## Dialogs

- Put one × at the top right of the fixed header (2026-12-31, "cross button in upper right corner").
  Use `dialogClose` from `lib/dialog-close.js` through `bin/sync-lib`. Use the 16 px mark in
  a 28 px target, a tooltip and an accessible name. Keep the header outside the scroll area.
  Omit footer buttons that only close. Keep Back for navigation and Cancel for stopping work.
  Closing must never confirm, send, delete or stop work that already started.

- Dialogs look alike (2026-12-27: "maintain visual consistency in our herdr mods
  dialogs"). Copy the parts of one that is right: `mods/my-agents/decisions.js` (much
  text and a reply) or `mods/ship-confirm/main.js` (a question). A mod cannot import
  from another folder. `tests/mod-ports.test.mjs` compares the buttons of the decision
  dialog with `dialogButton`. Compare the other parts yourself.
- Measures: `t.popover` ground, 18 padding, a 15 px semibold title, a footer with the
  buttons of `dialogButton` (`mods/my-space-folders/model.js`: 32 high, 8 radius, a border).
- A dialog of an agent shows its mark (40 px tile) and bold name at the top left (2026-12-28:
  "agent identity isn't obvious ... it should be given some emphasis").
- A click in a dialog that fails says so in the dialog, in red beside the buttons: the toast of an
  error only goes to the log (2026-12-28: "after sending reply nothing happened"). Log it too.
- No `Esc` label (2026-12-28: "yes, I know I can dismiss with ESC, it is very common").
  Name a key only where it does something that is not usual.
- **A dialog that asks has two ways out** (2026-12-28: "To ask me to decide or put it back
  to inbox"): the answer and the × that leaves it for later. The person runs 65
  agents at the same time, so each more button is work. A rare action (delete) is an icon at
  the left, and its tooltip says what is lost. A button says the whole action: "remove what?"
- **Options are rows to click**, not text to answer with a number. A click chooses, and the
  main button sends: an answer can allow what cannot be undone. Never ask the person to copy
  or to paste words from one place of Herdr to another.
- The main action is filled and last, at the right. Cancel is quiet. A small form in a
  panel obeys the same order (2026-12-27).
- Text to read gets room (the person): 900 px wide or more, 0.8 of the window high, 14 px text with
  1.6 line height, drawn as Markdown. Look at it with a real long text.

## Busy, waits and errors

- **One busy indicator** (the person, more than three times). Each slow action or loading state shows the shared ring beside
  its label: `ring` of the kit, or
  `svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900)`.
  No "Working..." without the ring, no braille frames, no other speeds.
- **Say who waits** (2026-12-27: "it isn't the plan runner that is waiting, but the
  session it started"). A program that supervises a session names that session.
  While that session is blocked, the plan runner's row has the gray hourglass and a gray name, and
  its tab and pane header have the gray hourglass, not the yellow ring (2026-12-28: "showing the plan-runner as working at that moment is also confusing").
  Each other wait of the runner (a usage limit, a step that waits, a retry, Dredd) looks the same:
  its title starts with "Plan runner waits:", and each mod that draws a state reads that.
  While the runner works, a finished session of it has no blue "done" dot: the runner reads that
  result, not the person.
- Log errors as described in `AGENTS.local.md`. A dialog also shows a failed action
  beside its buttons. Keep field validation next to the input. Avoid panel-wide banners.

## Before you report it done

- Compare the same action across panels at rest and on hover. Check the mark, color,
  size, gap, column and click. Exercise empty, busy, disabled and failed states where supported.
- Add a test of the rendered action in the mod that uses it. Check its meaning,
  color and effect. An import check alone cannot catch a gray play icon.
- Run `bin/sync-lib status` and `herdr-app check` for each changed mod. Inspect the live window.
  Run the affected mod's tests and these checks from the app home.
- Check the files that will ship too. Export the proposed Git tree to a clean folder.
  Supply Herdr's own `gpui-kit.d.ts`, `herdr.d.ts`, `installed.json` and
  `mods/workspace-chrome` from the same app version. Run the tests there before
  syncing anything. A local file can hide a missing import or a stale copy.

```sh
node --test tests/{red-controls,mod-ports,ui-design,lib,lib-local,guide}.test.mjs \
  tests/{automations,ship-it-issues,ship-it-prs}-local.test.mjs \
  mods/tab-notes/{render,run,runner}.test.mjs mods/runway/ui.test.mjs \
  tests/sidebar-*.test.mjs tests/comfort.test.mjs tests/sync-lib.test.mjs
```

- The guide (`mods/guide/docs/`) says what changed for the person.

## Session icons (asked 2026-12-29: "show agent icon for sessions", also loops, plan runners, shells)

Every session row (tree, plain list, Needs you, Loops block, helpers) starts with a 14 px icon from
`sessionIcon` (`mods/my-space-folders/look.js`): the program's icon (agent logo, `icons/shell.svg` for a plain
shell), for a loop the logo of its agent (`autoclaude`, `autocodex`, `autokiro`), `autopilot.svg` for any other
loop, `plan-runner.svg` for the plan runner. The slot is always 14 px wide, so names stay in one column.
