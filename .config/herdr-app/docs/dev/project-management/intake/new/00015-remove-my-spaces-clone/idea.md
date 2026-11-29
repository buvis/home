# Remove the unused `my-spaces` clone

Status: intake, not yet specced. Recorded 2026-11-29.

## Idea (from the agent, while writing PRD 00013)

`mods/my-spaces` is an old clone of `spaces`. No layout and no key names it
(`rg "my-spaces" layouts keys.json` finds nothing, checked 2026-11-29);
`my-space-folders` holds the `spaces` slot. PRD 00013 leaves it alone.

Removing it is more than deleting the folder:

- `tests/mod-ports.test.mjs:56` loads `mods/my-spaces/main.js` as `Spaces`,
  and tests in that file use it. They go with the mod. PRD 00009 pins that
  file's test count at 25, so do this before PRD 00009 or update the pin.
- `AGENTS.local.md` (the clone table, "Who opens whom"),
  `THIRD-PARTY-LICENSES.md` and `GALLERY.md` (Declined, last-but-five row)
  name it.
- The folder is tracked in `~/.buvis`; a deletion is recoverable from there.
