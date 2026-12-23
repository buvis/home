# Discovery: split the sidebar's main.js

## Classification
Depth: minimal | Date: 2026-12-23
Source: `idea.md` beside this file.

## Problem
`mods/my-space-folders/main.js` has about 2,080 lines. The user's limit is 800 per file. Every
change to the sidebar loads and risks the whole file, and several sessions edit it at once.

## Requirements

### Must have
- Every `.js` file of the mod has 800 lines or fewer.
- Pure move: no change in behavior or look.
- Each step leaves a mod that loads, because the app reloads it on every save.
- Methods move into objects attached to the class as `list.js` and `filters.js` are.
- `AGENTS.local.md` names the new files.

### Out of scope
- Renames, cleanup and new features.
- Shared code between mods (PRDs 00009 to 00014, on hold).

## Success Criteria
- `herdr-app check mods/my-space-folders` passes and `herdr-app status` shows no errors.
- The six sidebar test files pass with no changed assertions.

## Discovery Log
Input was sufficiently clear - no questions needed.
