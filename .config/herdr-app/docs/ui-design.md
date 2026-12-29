# UI design of this home

Read this before you draw or change anything that the person sees: a panel, a row,
a button, an icon, a dialog, the sidebar. It holds the choices of the person and the
looks that are in use. Started 2026-12-27, when the person said: "I feel like we
struggle a lot with style". A date, or "the person", marks a choice of the person: only
they change it. The rest is an agent's note: change it when it is wrong.

## How to work

1. Look for the part that exists already, in this order: the kit
   (`lib/buvis-lib.js`: `panelFrame`, `panelHeader`, `button`, `badge`, `chip`,
   `listRow`, `statusDot`, `stepRing`, `meter`, `ring`, `tint`), then the neighbour on the
   screen, then another mod of this home. Copy its measures. Do not invent a look.
2. A new thing looks as the thing beside it that has the same job. Two things with
   the same job and two looks are a fault, also when each looks good alone.
3. Use theme colors only (`t.accent`, `t.muted`), never a hex color. Pick the color
   from the tables below, by meaning.
4. Take a picture before and after: `herdr-app shot`. Compare the new part with its
   neighbours. Look also with the pointer on it, folded and open, with a long name,
   and in the narrowest sidebar.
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
  it should be red"). Pause is yellow: the run goes on later. `tests/red-controls.test.mjs` fails for a red control
  whose label and tooltip name no loss and no end. Red means `t.blocked`, `t.ansi1` and a red hex.
  A red state is right, also in a row that takes a click (a failed run in a list). The red
  `No sandbox` switch of the agent popup stays, because it takes a safeguard away.
- Runway keeps two choices of its own, so that the buttons of a card read apart: an
  action on an intake note is yellow, and the `Implement` of a repo is `t.accent`.
- Text that takes a click (the number of a step) keeps the color of the text, and turns
  `t.accent` under the pointer.
- The finished rows of a list fade as a whole (opacity 0.5), with their icons.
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
  yellow. One exception: "on hold" in Runway is red (PRD 00012).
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
| End of a row | an 18 px icon with no frame, the ground lit under the pointer | `glyph` in `lib/panel-icons.js` |
| Header of a panel, a row in its edit | a 26 x 22 icon in a frame, tinted | `tool` in `lib/panel-icons.js` |
| Bar or row of a panel | a small button with a word, tinted | `button` of the kit |
| The one main action of a dialog or a form | filled: `t.solid`, `t.solid_foreground` | `primary` of the kit, `dialogButton` |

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
  alone does not say what the click does. Never a bare word as a button.
- Each icon has a tooltip that names the action.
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

- A section looks as a folder of the list does. Automations is the model (2026-12-25:
  "styling should correspond to automations").
- Keep a thin red frame (`t.blocked`) around "Needs you", open or folded
  (2026-12-28: "I liked the red frame on needs you, without it, I'm not paying attention").
  Keep its icon, name, count and chevron in the same columns as the other headings.
- The heading of each section, left to right: a 20 px tile with an icon, the bold name,
  one badge, the fold chevron. The chevron ends every heading, also Automations, whose
  click opens a popup. The two right columns are those of an agent row: the badge ends where the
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
- The badge counts the most urgent state only. Its tooltip has all counts. "Needs you"
  adds one for open Decisions.
- Nothing moves under the pointer. A control that shows on hover has its room reserved
  at all times, and it shows in the same column in each row (2026-12-27: "the focus
  button appears at different places which makes it very weird").
  The headings obey this. On an agent row the button to wait takes the place of the age.
  A space row still moves when its buttons show: do not copy that.
- A thin line ends a section, as between two folders.
- Rejected by the person: a row that merges space and agent, a condensed font, a program
  icon on the agent rows of the tree (2026-12-23), a filter button for loops (2026-12-25).
- The parts have three sizes (`size()` in `mods/my-space-folders/look.js`). Tests compare a new part with the
  parts of the tree at each size (`tests/mod-ports.test.mjs`), not with fixed numbers.

## Lists in a panel

- A forge list (Pull requests, Issues) is a `ListPanel` of the kit. A row says its state with
  `statusDot` on its second line, a hold with a `badge` on the title line, and running checks
  with `meter` below (PRD 00012). The rules are `prStatus` and `issueStatus`.
- Work directly on the row (2026-12-11): a click ticks it, an icon changes one item, and
  the list has an order and a pointer. Styled raw text was rejected.
- When the panel changes to another project, it shows the current item (2026-12-13). A
  reload of the same list moves nothing.
- Text that the parser rejects is drawn as plain text, not as what Markdown makes of it.

## Dialogs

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
  to inbox"): the answer, and a quiet button that leaves it for later. The person runs 65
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
- **Errors go to the log**, not in a banner. How: `AGENTS.local.md`, "Rules and
  decisions of the person".

## Before you report it done

- The picture shows the new part beside its neighbours, and they look like one family.
- `node --test tests/red-controls.test.mjs tests/mod-ports.test.mjs tests/ui-design.test.mjs`
  passes, and `herdr-app check` passes for the mod.
- The guide (`mods/guide/docs/`) says what changed for the person.

## Session icons (asked 2026-12-29: "show agent icon for sessions", also loops, plan runners, shells)

Every session row (tree, plain list, Needs you, Loops block, helpers) starts with a 14 px icon from
`sessionIcon` (`mods/my-space-folders/look.js`): the program's icon (agent logo, `icons/shell.svg` for a plain
shell), for a loop the logo of its agent (`autoclaude`, `autocodex`, `autokiro`), `autopilot.svg` for any other
loop, `plan-runner.svg` for the plan runner. The slot is always 14 px wide, so names stay in one column.
