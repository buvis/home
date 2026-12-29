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

The snapshot in `0b60fe01` covered six mods. [The current snapshot](00014-local-edits-before.json) covers five after Ciupaga's removal.

## Choices (Decided)

- `reviewer`: alias import `ring as spinner`, two helper lines deleted, call unchanged. Undo: restore the two lines from `mods/reviewer/main.js` history.
- `walkthrough` suite: 8 tests before, 9 after (`rg -c "^test\("`), as the PRD says.
- GALLERY.md: the merge-lane sentence named nine mods before this PRD (not seven, as the PRD says). With `obsidian` and `recall` it now names eleven. The PRD's "names nine mods" check is out of date.

## Closing merge (Phase 2)

`bin/hmod-merge status` before: markdown-panel (4), obsidian (1), recall (2), revive (91). None of these is a lib-using mod except `revive`.

- `revive`: `bin/hmod-merge revive` stops with a merge conflict in `lib/core.js` (Codex `end`), `main.js` (3 hunks: imports, the Resume/Remember buttons, the Install button) and `revive.mjs` (Codex teardown check). **Nothing changed.** Four of the five areas are older local edits (Codex teardown settle, the busy labels), not this PRD. Only the import hunk is this PRD's, and it conflicts because upstream rewrote the line above it. Upstream rewrote the process model of teardown (`liveProcess`), so resolving needs a decision on Codex semantics and a Codex run. **Kept the local version**, per the PRD ("or keep the local version, and record the choice"). Backup of the edited folder: `docs/dev/tmp/prd-00014/revive-before`.
- The other six touched mods (`filetree`, `worktreeinclude`, `ciupaga`, `walkthrough`, `reviewer`, `on-screen`) are not named by `status`: current.

## Checks

- `node --test` for the six `-local` files, `on-screen-ring-local`, `lib-local`, `window-hidden`: 39 pass.
- `bun test bin/hmod-merge.test.ts`: 8 pass, including `merge_keeps_the_lib_copy_and_its_import_line`. Both cases ran; case 2 (upstream changes the line above the import) ends in a clean merge with the import kept or a conflict that changes nothing.
- `node bin/local-edits.mjs --verify 00014-local-edits-before.json`: exit 0.
- `herdr-app check mods/<mod>` for the seven mods: pass. `herdr-app status`: `errors: []`.
- `bin/sync-lib status`: exit 0, all copies current.
- Full run (`node --test tests/*.test.mjs mods/*/*.test.mjs mods/runway/test.mjs`): 1156 pass, 4 fail. The four are not from this PRD: three in `mods/tab-notes/run.test.mjs` (tab names "☰ step-2" vs "☰ Step 2 Claude", an open edit of another session) and one in `tests/mod-ports.test.mjs` ("a folded folder counts each space once"). Neither file is touched here.

### Recheck on 2026-12-29

The build commit `0b60fe01` is on `origin/master`. The full suite passed 1,202 tests before Ciupaga was removed and 1,201 after, with no failures or skips. All 39 focused tests and eight merge tests passed before removal. All seven mod checks passed in process after launchd failed. The checker warned about storage access and pending tasks on unload. After removal, the snapshot check passed, all 25 copies were current and Herdr reported no errors.

## Pictures

[Before](00014/window-before.png) and [after](00014/window-after.png) show the whole window. The build session did not capture individual pairs. The links below show crops from live `herdr-app shot` frames on 2026-12-29. For rows 4 to 6 and 9 the agent used Herdr commands in test tabs and restored the previous view.

## Click list

| Step | Result |
|---|---|
| 1 Ctrl-Q `m` `r` (Revive): loading line shows the ring | ok (person, 2026-12-29) |
| 2 Files panel in a large repo: ring while the tree loads | ok (person, 2026-12-29) |
| 3 Ctrl-Q `m` `i` (Worktreeinclude): a busy action shows the ring in `working` color | ok (person, 2026-12-29) |
| 4 Ctrl-Q `m` `t` (Ciupaga): Run shows the ring beside Cancel | not applicable: Ciupaga was removed (person's decision, 2026-12-29). Its panel stayed on "Reading project tasks…" in `herdr-app` and in `gems`, also with the old `ui.js` (A/B 2026-12-29), so the hang is older than this PRD |
| 5 Walkthrough, Generate | Ring visible while [reading the diff](00014/walkthrough-read.png) and [asking Haiku](00014/walkthrough-generate.png) about a two-line test Makefile. Claude hit its weekly limit. The test harness verified the animated ring on the final progress row, which the live run could not reach. |
| 6 Changes panel (reviewer) | ok. The panel calls refresh when it opens. [Loading changes](00014/reviewer.png) showed the ring. This version has no refresh button. |
| 7 `herdr-app status`: no mod error | ok (`errors: []`, 2026-12-29) |
| 8 `bin/hmod-merge status`: nothing for the six mods | ok for `filetree`, `worktreeinclude`, `ciupaga`, `walkthrough`, `reviewer`, `on-screen`. `revive` is still named (91 behind, conflict) |
| 9 On-screen, Ctrl-Q `y` | ok. [Reading the screen](00014/on-screen.png) showed the ring after `mod.open`. |

## Cost named (PRD risk)

Five of the six mods replaced one line and gained a copied file and one import line. A mod can be dropped by deleting its `buvis-lib.js`, the import and its `-local` test.

## Follow-up

- `revive` merge by hand (91 commits, 5 conflict hunks). Plan step added in `plans/next.md`.

## Ciupaga removed (2026-12-29, the person's decision)

The popup stalled in `herdr-app` and `gems` even with the old UI. Before removal, the agent ran a five-second Make task in a separate test folder through `ciupaga.run:show-busy-14`. The [ring beside Cancel](00014/ciupaga-run.png) rotated and the task exited 0. The person did not use the mod.
Removed: `mods/ciupaga`, `tests/ciupaga-local.test.mjs`, its Ctrl-Q `m` `t` key and palette row in `mods/prefix`, its section in the in-app guide, its rows in `GALLERY.md` and `THIRD-PARTY-LICENSES.md`, its entry in hmod's `sources.json`, and its lines in the snapshot `00014-local-edits-before.json`. The PRD's six mods are now five (plus `on-screen`).
Undo: the files are in `docs/dev/tmp/prd-00014/ciupaga-removed/` (`sources.json.bak` holds hmod's old list); also in `~/.buvis` history before this commit.
`gallery-ledger.jsonl` still says "installed" for it: only the skill's `record` writes that file.
