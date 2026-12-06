# Runway shows lane chips from a stale wave plan

Status: new. Recorded 2026-12-06.

## Idea (from the agent, while reviewing agent-plugins lanes)

Runway reads `docs/dev/project-management/autopilot/wave.json` in the main
checkout (`mods/runway/read.js:40`) and puts a "lane l1 (planned)" chip on
every PRD the wave names (`mods/runway/model.js:280`). It does not check
the wave's age or whether the PRDs still exist.

In agent-plugins, a wave planned on 2026-11-02 was never launched. On
2026-12-06 it still put lane chips on PRDs 00015, 00016, 00017, 00020 and
00021. It also named PRDs that were already done (00019), or that exist
only under a newer version (00014-v1). The chips looked like a current plan.
Since PRD 00007, the real lanes are one worktree per PRD (or a few related
PRDs) with an `autopilot-scope` file. Waves are no longer how lanes start.
The stale file was retired by hand on 2026-12-06.

Options to weigh:

- Do not show a chip for a `planned` wave older than N days, or show it with
  a "stale" mark.
- Do not show chips for PRD names in the wave that match no file in
  `backlog/` or `wip/`.
- Do not read `wave.json` at all. Worktree scope files have replaced waves.
