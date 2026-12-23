# Split the sidebar's main.js

Status: processed, specced as PRD 00017. Recorded 2026-12-23.

## Idea (from the user)

`mods/my-space-folders/main.js` is too large. After `list.js` and `filters.js` were split out
on 2026-12-23 it still has about 2,080 lines. The user's limit is 800 lines per file, with
200-400 typical. The split was named as a follow-up, and the user ran `/follow-up` on it.
