<!-- covers: runway, roster -->
# Runway

Runway shows the planned work of a repository: PRDs, specs and ideas. From a card you can open the file, make a worktree or start an agent.

## Open and close

- Click the **Runway** button in the ship-it strip. The number on it counts the items that are not parked.
- Click it again to close the panel.

## Header

- **This repo** or **All repos** selects the scope.
- All repos reads the repository list from `~/.config/gita/repos.csv`.
- **?** opens the help "How to read Runway". Press `Esc` to close it.

## Groups and cards

- Cards come from the PRD folders `backlog`, `wip`, `hold` and `done` under `docs/dev/project-management/prds/`. Runway hides completed PRDs and any backlog copies with the same filename across worktrees.
- Runway shows unfinished specs and ideas from all worktrees. It hides an idea once any worktree has the same folder name in `intake/processed`.
- Groups: PRDs, Specs, Ideas, Waiting, Parked. Click a folded group header to open it.
- A card shows its number, stage, progress ring, title, task count and review cycle.
- A gray clock shows what the card waits for.
- **checked at Build**: click to run the check now. A failed check stops the card.
- Click a card to open its file in nvim in a new tab.

## Chips on a card

- Branch or worktree chip: go to its space. If no worktree exists, a dialog creates one.
- The worktree of the card itself has no chip: use **Go to worktree**.
- Issue or PR chip: show it in the Issues or PRs panel. `Cmd-click` or `Ctrl-click` opens the browser.
- `#number` chip: open the browser.

## Card buttons

- **Go to worktree**: show the space of the card. Hover to read its branch.
- **Worktree**: make a new worktree. Change the branch name if necessary. `Enter` creates, `Esc` cancels.
- **Move to worktree**: for work started on the main checkout. Read the list, then click Move.
  - It moves **all** uncommitted files and unpushed commits.
  - It resets the main branch to its upstream.
- **Un-park** or **Resume**: take a parked item back.
- **Create PRD**, **Spec**, **Elicit**: turn an idea into the next document.
- **Build**, **Continue**, **Review**, **Finish** and similar: open the agent picker.

## Agent picker

Runway, Issues, Pull requests and the Notes panel open the same picker.

- Click a model or effort to cycle through the choices for this start. Use `m` or `e` on the highlighted row. The next popup starts fresh. Pi starts with its local setting. OpenRouter choices cost money. Queue drivers manage their own sessions.
- Choose a row. In Runway, the label says which workflow runs, or "direct".
- Keys: `1` to `9` choose that row. `Up` and `Down` move the highlight, and `Enter` chooses it. `Esc` closes the picker and starts nothing.
- A greyed row cannot start. Its reason shows below the row, or the row says "sandbox only".
- **No sandbox** is off each time you open the picker. Click it or press `s` to change it.
- The agent starts in a new tab of the checkout space, or in a new space.

## Implement

The **Implement** button is in the repository header. It builds every eligible backlog PRD.

- Choose Claude (`autoclaude`) or Codex (`autocodex`).
- It warns you when the branch is not `master` or `main`.

## Refresh

The panel refreshes only while it shows: every 30 seconds, or every 2 minutes for All repos and remote repositories.

## Quick reference

- Runway button: open or close.
- Card click: open the file.
- Green button: start an agent.
- Agent picker: `1` to `9`, `Up`, `Down`, `Enter`, `s` (No sandbox), `Esc`.
- Worktree: isolate the work first.
- Move to worktree: moves everything from the main checkout.
