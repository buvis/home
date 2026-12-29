# PRD 00013 clone-mods-shared-lib: acceptance (2026-12-29)

## Scan of the nine clones (`node bin/local-edits.mjs <9 mods>`)

`spaces` is split since PRD 00017: its shipped mod has `main.js` only, so every other file of
`my-space-folders` is a "local file" and `--verify` protects no line in it. The diff of `tree.js` is the proof there.

| Finding | Decision | Reason |
|---|---|---|
| `my-worktree/main.js` ring (dialog, while git runs) | replace: `ring(t)` | the PRD's site |
| `my-space-folders/tree.js` machine loading row | replace: `ring(t)` | the PRD's site |
| `my-space-folders/tree.js` merge button, busy | replace: `ring(t)` | the same expression, size 12. The PRD's "folded folder, `ring(t, 11)`" site does not exist in `tree.js` |
| `my-pane/main.js` header ring | replace: `ring(t)` | new finding: the same expression. Gets a lib copy |
| `my-space-folders/agent-rows.js:201` | report only | adds `.mx(1)`: not the same expression |
| `my-space-folders/filters.js:106` | report only | adds `.mx(1)`, no `.spin`: a still ring by design |
| `my-space-folders/list.js:42` | report only | size 11, white, no `flex_none`: a badge mark, not the ring |
| `my-tabs/main.js` tab ring | report only | color is `tabInk ?? t.working`: `ring` fixes `t.working` |
| `my-worktree` `pane.focus` action in a notify | report only | `backTo` reads `focused()`; this one uses the terminal of the failed action |
| `my-worktree` `open()` select-or-make | report only | `openIn` uses `spaceAt(places(on))`; this one uses `spaceOf` with its own list, and `name`/`tab` differ |
| `my-toast` `pane.focus` | report only | reads the action that `backTo` writes (the PRD says so) |
| `my-new-menu` `space.new` with machine | report only | not the `openIn` pair |
| `worktreeDirectory`, `installedAgents` filter and sort | none found | `my-new-menu` keeps agents that are not installed |

Snapshot before the edits: `00013-local-edits-before.json` (9 mods).

## Pictures

| View | Before | After |
|---|---|---|
| Whole window (spaces sidebar) | `00013/sidebar-before.png` | `00013/sidebar-after.png` |
| New worktree dialog | not taken | not taken |

The dialog needs a click in the live window (`AGENTS.local.md`, "The live window"); no agent can click. Click step 4 covers it.

## Checks

- `node --test tests/local-edits.test.mjs`: 7 pass.
- `node --test --test-name-pattern "clone_" tests/lib-local.test.mjs`: pass.
- `node bin/local-edits.mjs --verify 00013-local-edits-before.json`: exit 0.
- `herdr-app check` for `my-worktree`, `my-space-folders`, `my-pane`: pass.
- `remove.test.mjs`, `window-hidden`, `mod-ports`, `sidebar-files`: 225 pass.
- Full suite (`tests/*.test.mjs mods/*/*.test.mjs mods/runway/test.mjs`): 1150 pass, 0 fail, 0 skipped.
- `bin/sync-lib status`: exit 0. `herdr-app status`: no errors.
- The `svg` import stays in `my-worktree/main.js` (now unused): the import line is a baseline line, and `--verify` forbids changing it.

## Click list (the person)

| Step | Result |
|---|---|
| 1. Spaces sidebar looks as in the before picture | ok (user) |
| 2. Fold a folder with a working agent: ring on the folded folder | no ring; not from this PRD. The folder badge hides `working` by default (`QUIET` in `agents.js`) and its ring code is not edited. Not re-tried with the working chip on |
| 3. Restart Herdr: the machine row shows the ring while loading; no `-edited` toast | ok (user); no `-edited` folder on disk, `herdr-app status` no errors |
| 4. New worktree from `+`: the ring shows while git runs, the space opens | ok (user). Path: `+` > Worktrees… > type a new branch > the `+ New worktree` row |
| 5. Remove worktree: the ring shows, the space closes | ok (user) |
| 6. `herdr-app status`: no mod error | ok (2026-12-29, by the agent) |

Also look at a working agent in a pane header (`my-pane`, new in this PRD): the ring is the same as before.

## Proposals

- Replace the report-only rings (`agent-rows.js`, `filters.js`) only if `ring` gets a margin option. Not built.
