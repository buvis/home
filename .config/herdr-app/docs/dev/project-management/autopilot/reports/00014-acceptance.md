# PRD 00014 gallery-mods-shared-lib: acceptance (2026-12-29)

## Scan (`node bin/local-edits.mjs <mod>`, premise re-checked)

| Finding | Decision | Reason |
|---|---|---|
| `revive/main.js` `busyLabel` | replace: `ring(t)` | local edit, the PRD's site |
| `filetree/main.js` `busyNote` | replace: `ring(t)` | local edit, the PRD's site |
| `worktreeinclude/main.js` `spinner` | replace: `ring(t, 11)` | local edit. Its call sites already set `.text_color(t.working)`, so no new color; they stay as they are (fewer changed lines) |
| `ciupaga/ui.js` Run button | replace: `ring(theme())` | local edit, the PRD's site |
| `walkthrough/view.js` local `ring` helper | delete, import gives the same name | the PRD's site; call sites unchanged |
| `reviewer/main.js` local `spinner` helper | delete; `import { ring as spinner }` | its one call passes size 12, so the alias changes fewer lines than a rewrite of the call |
| `on-screen/main.js:392` loading row | replace: `ring(t)`; gets a lib copy | NEW finding (the PRD's table says "none"): the same expression as `ring`, a local edit (absent from the fork's commit `a88ff07`). Re-scan rule applies. `tests/on-screen-ring-local.test.mjs` is new; `tests/on-screen-inline.test.mjs` checked the old line and now checks the import |
| `recall/ui.js` `glyph` | report only | upstream's own line (present at `a7b0134`), not a local edit |
| `obsidian`, `file-icons` | none found | no ring, no repeated lib body |
| `markdown-panel` | out of scope | the PRD's decision (the scan shows one local text line, "Looking for Markdown…": not a ring) |

`bin/local-edits.mjs on-screen` stops with "shipped mod path-menu is missing" (its `cloned_from` has no shipped mod), so the snapshot holds the six table mods, and `on-screen` was compared by hand with `git show a88ff07:…/main.js`: the only lib lines are the import and the one `ring(t)` call.

Snapshot before the edits: `00014-local-edits-before.json` (6 mods).

## Choices (Decided)

- `reviewer`: alias import `ring as spinner`, two helper lines deleted, call unchanged. Undo: restore the two lines from `mods/reviewer/main.js` history.
- `walkthrough` suite: 8 tests before, 9 after (`rg -c "^test\("`), as the PRD says.
- GALLERY.md: the merge-lane sentence named nine mods before this PRD (not seven, as the PRD says). With `obsidian` and `recall` it now names eleven. The PRD's "names nine mods" check is out of date.

## Closing merge (Phase 2)

`bin/hmod-merge status` before: markdown-panel (4), obsidian (1), recall (2), revive (91). None of these is a lib-using mod except `revive`.

- `revive`: `bin/hmod-merge revive` stops with a merge conflict in `lib/core.js` (Codex `end`), `main.js` (3 hunks: imports, the Resume/Remember buttons, the Install button) and `revive.mjs` (Codex teardown check). **Nothing changed.** Four of the five areas are older local edits (Codex teardown settle, the busy labels), not this PRD. Only the import hunk is this PRD's, and it conflicts because upstream rewrote the line above it. Upstream rewrote the process model of teardown (`liveProcess`), so resolving needs a decision on Codex semantics and a Codex run. **Kept the local version**, per the PRD ("or keep the local version, and record the choice"). Backup of the edited folder: `docs/dev/tmp/prd-00014/revive-before`.
- The other five touched mods (`filetree`, `worktreeinclude`, `ciupaga`, `walkthrough`, `reviewer`, `on-screen`) are not named by `status`: current.

## Checks

- `node --test` for the six `-local` files, `on-screen-ring-local`, `lib-local`, `window-hidden`: 39 pass.
- `bun test bin/hmod-merge.test.ts`: 8 pass, including `merge_keeps_the_lib_copy_and_its_import_line`. Both cases ran; case 2 (upstream changes the line above the import) ends in a clean merge with the import kept or a conflict that changes nothing.
- `node bin/local-edits.mjs --verify 00014-local-edits-before.json`: exit 0.
- `herdr-app check mods/<mod>` for the seven mods: pass. `herdr-app status`: `errors: []`.
- `bin/sync-lib status`: exit 0, all copies current.
- Full run (`node --test tests/*.test.mjs mods/*/*.test.mjs mods/runway/test.mjs`): 1156 pass, 4 fail. The four are not from this PRD: three in `mods/tab-notes/run.test.mjs` (tab names "☰ step-2" vs "☰ Step 2 Claude", an open edit of another session) and one in `tests/mod-ports.test.mjs` ("a folded folder counts each space once"). Neither file is touched here.

## Pictures

`00014/window-before.png`, `00014/window-after.png`: the whole window only. The busy views of the six mods need clicks in the live window; no agent can click (`AGENTS.local.md`, "The live window"). The 6+6 PNG files of Phase 0/3 were NOT taken. Click steps 1 to 6 cover them.

## Click list (the person runs it)

| Step | Result |
|---|---|
| 1 Ctrl-Q `m` `r` (Revive): loading line shows the ring | not run |
| 2 Files panel in a large repo: ring while the tree loads | not run |
| 3 Ctrl-Q `m` `i` (Worktreeinclude): a busy action shows the ring in `working` color | not run |
| 4 Ctrl-Q `m` `t` (Ciupaga): Run shows the ring beside Cancel | not run |
| 5 Ctrl-Q `m` `w` (Walkthrough): Generate, each busy state shows the ring | not run |
| 6 Changes panel (reviewer): refresh shows the ring | not run |
| 7 `herdr-app status`: no mod error | ok (`errors: []`, 2026-12-29) |
| 8 `bin/hmod-merge status`: nothing for the six mods | ok for `filetree`, `worktreeinclude`, `ciupaga`, `walkthrough`, `reviewer`, `on-screen`. `revive` is still named (91 behind, conflict) |
| 9 (added) Ctrl-Q key of On-screen: while it reads the screen, the ring shows | not run |

## Cost named (PRD risk)

Five of the six mods replaced one line and gained a copied file and one import line. A mod can be dropped by deleting its `buvis-lib.js`, the import and its `-local` test.

## Follow-up

- `revive` merge by hand (91 commits, 5 conflict hunks). Plan step added in `plans/next.md`.
