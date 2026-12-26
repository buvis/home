---
eligibility: /usr/bin/false
design: skip
default_model: opus
model_tier_rationale: generative prose at volume (slimming every mapped instruction section and rule file into RULE.md plus references) and destructive blast radius (replaces every host's instruction file)
---

# Migrate global instructions into buvis/agent-rules

Source: [Discovery 00182](../../discovery/00182-layer-agent-rules-across-hosts.md) (phase 3). Runs after buvis/gems PRD 00116 (rules kind) is released and installed, and after PRD 00183 moved the source list into `~/.config/buvis/buvis-braid.yaml`; the user starts it only when both are true (Lane below).

Where each phase runs (backlog review 2026-12-24; it replaces the `_AUTOPILOT_WRITE_SCOPE_EXTRA` line, which served an unattended batch only). Phase 0 runs in the sandboxed session: it writes only under `~/git/src` and `docs/dev/tmp`. The cut-over of Phase 1 and the two test edits of Phase 2 need paths that the Seatbelt profile denies: `~/.agents` (braid writes there), `~/.config/buvis/buvis-braid.yaml`, `~/.claude/hooks/tests` and the buvis index (the rollback). They run as one script through one warrant request, in the pattern of PRDs 00187 and 00188. The session writes `docs/dev/tmp/00184/cutover.sh` and staged copies of the two test files. Then it submits `/bin/bash` with these arguments: the script, each staged test file followed by its sha256, the commit id of agent-rules `HEAD`, and the absolute path of `braid` (from `mise which braid`; warrant gives a command no mise shims). The script copies its file arguments to a new folder directly under `$HOME`, stops when a hash differs, and stops when agent-rules `HEAD` is another commit or its tree is not clean. If warrant refuses `/bin/bash`, hand the same command to the user as one line.

Lane (backlog review 2026-12-10): the user runs this PRD attended and alone, as the only PRD of its run, like PRD 00174. `eligibility: /usr/bin/false` keeps the unattended drain from picking it. The buvis commit that records the deleted files is denied by the Seatbelt profile and goes through `~/bin/warrant request`, so the user is present to approve it with the PIN. The cut-over replaces `~/.claude/AGENTS.md`, `~/.claude/CLAUDE.md` and `~/.claude/rules/*.md`, so the instruction files change under the running session; every later session, the fresh review session included, loads the braid output. Order (backlog review 2026-12-24, replaces the note of 2026-12-10): run it before PRD 00181. On 2026-12-24 `~/.claude/AGENTS.md` had 56 bytes left below the Codex limit, and the request lines of PRD 00181 need about 560, so they cannot go into that file. PRD 00181 now writes them into the agent-rules sources that this PRD creates, and this PRD no longer touches `~/bin/tests/test_warrant.py`. Premise: PRD 00181 is still in `prds/backlog/`. If it is already built, stop and report: this PRD then needs the repoint of its binding test again. Preserve all required review lenses and the fresh-session build-to-review handoff.

## Overview

### Problem Statement

Global instructions live in two hand-kept places: `~/.claude/AGENTS.md`
(read by Claude through the `@AGENTS.md` import in
`~/.claude/CLAUDE.md`, and by Codex, Copilot CLI, Pi and Kiro through
hand-made links) and the files in `~/.claude/rules/` (read by Claude only;
most of them are one-line `Moved ...` pointers into `AGENTS.md`). The other
hosts never see the rules. Discovery 00182 moves all of
it into a new public repo `buvis/agent-rules`, composed by braid into every
host. The always-on part must stay small: Codex reads at most 32768 bytes of
instruction files by default (`project_doc_max_bytes`), and the sources
together exceed that; Phase 0 records their sizes in the inventory.

### Target Users

Every agent session on every host on this machine; later, other machines and
colleagues who add `agent-rules` to the `sources:` list of their `buvis-braid.yaml`.

### Success Metrics

- `braid --check` exits 0.
- `wc -c < ~/.agents/hosts/codex/AGENTS.md` is at most 24576 (three quarters of the Codex default of 32768, which stays the outer bound; it leaves 8192 bytes for a project `AGENTS.md`, and gems' own was 14793 bytes on 2026-12-24, see Risks).
- `python3 docs/dev/tmp/00184/check_lossless.py` exits 0: no source line was lost.
- `~/.codex/AGENTS.md`, `~/.copilot/copilot-instructions.md`, `~/.pi/agent/AGENTS.md` resolve to `~/.agents/hosts/<host>/AGENTS.md`, and `~/.claude/rules/<name>.md` resolves into `~/.agents/rules/` or `~/.agents/hosts/claude/rules/` for every rule in the mapping.

## Functional Decomposition

### Capability: The agent-rules repository

#### Feature: Local repository
- **Description**: A new git repo at `~/git/src/github.com/buvis/agent-rules`, default branch `master`, no remote (the user creates `buvis/agent-rules` on GitHub and pushes).
- **Inputs**: none.
- **Outputs**: `README.md` (what the repo is, the layout `rules/<name>/RULE.md`, `rules/<name>/references/`, `hosts/<host>/rules/<name>/`, the budget of 24576 bytes, "edit here, then `braid` and `braid --check`"), `LICENSE` (copy `~/git/src/github.com/buvis/agent-skills/LICENSE` verbatim), `.gitignore` (`__pycache__/`, `.pytest_cache/`), `tests/test_budget.py`.
- **Behavior**: Premise: the directory does not exist. Re-check; if it exists, skip the PRD and report.

#### Feature: Budget test
- **Description**: `tests/test_budget.py` guards the always-on size and the shared-rule format.
- **Inputs**: `rules/*/RULE.md`, `hosts/codex/rules/*/RULE.md`.
- **Outputs**: pytest results via `uv run --with pytest pytest`.
- **Behavior**: `test_codex_always_on_fits_the_budget`: the header line plus every shared and codex `RULE.md` (trailing whitespace stripped, joined by one blank line, as braid renders them) is at most 24576 bytes. `test_shared_rules_carry_no_frontmatter`: no `rules/*/RULE.md` starts with `---`. `test_every_reference_pointer_resolves`: every `~/.agents/rules/<name>/references/<file>` or `~/.agents/hosts/<host>/rules/<name>/references/<file>` path named in any `RULE.md` exists in this repo at `rules/<name>/references/<file>` or `hosts/<host>/rules/<name>/references/<file>`.

### Capability: Content migration

#### Feature: Rule mapping
- **Description**: Each source becomes one rule. The mapping is a rule, not a fixed table, because the sources change between authoring and run:
  - One shared rule per second-level (`## `) section of `~/.claude/AGENTS.md`, at `rules/<name>/`, where `<name>` is the heading in kebab-case (lowercase; each run of characters other than letters and digits becomes one `-`; no leading or trailing `-`). Example: `## Autonomy — standing authorization` becomes `rules/autonomy-standing-authorization/`. A `## ` line inside a fenced code block is not a heading (the `## [Unreleased]` example in `## Changelog`). The lines before the first `## ` heading (the title and the intro bullets) join the first section's rule.
  - `~/.claude/rules/claude-environment.md` maps to `hosts/claude/rules/claude-environment/`.
  - Every `~/.claude/rules/*.md` file that is only a `Moved ...` pointer into `~/.claude/AGENTS.md` or into `~/.claude/agent-docs/` is dropped: no rule, and its text is not migrated. (`rules/ai-app-design.md` points to `agent-docs` since 2026-12-13.)
  - Every other `~/.claude/rules/*.md` file maps to `hosts/claude/rules/<file stem>/`, as before (Claude-only rules).
  - At run start, Phase 0 generates the inventory from disk: `docs/dev/tmp/00184/inventory.json`, a JSON array with one row `{ "source", "bytes", "rule" }` per section or file above, where `rule` is the target path in agent-rules or `null` for a dropped pointer. The lossless check and the Phase 0 acceptance test against that inventory.
- **Inputs**: `~/.claude/AGENTS.md` and every `~/.claude/rules/*.md`, as they are on disk at run start.
- **Outputs**: `docs/dev/tmp/00184/inventory.json`; one rule directory per inventory row whose `rule` is not `null`.
- **Behavior**: `claude-tooling` keeps its `paths:` frontmatter in `RULE.md` (Claude host rule, passed through unchanged). Every other `RULE.md` starts with a `# ` title.

#### Feature: Slim always-on text
- **Description**: `RULE.md` keeps the rules; detail moves to `references/`.
- **Inputs**: Mapped source text.
- **Outputs**: `RULE.md` plus zero or more `references/<topic>.md` per rule.
- **Behavior**: Keep in `RULE.md` every imperative instruction line, unless the budget needs the room: when the two conflict, `test_codex_always_on_fits_the_budget` wins over keeping every imperative line. Move whole sections to `references/`, never single lines. These sections may move, named by their `~/.claude/AGENTS.md` headings: from `## Changelog`, the how-to detail (the subsections `### How to write the entry` and `### Self-check before committing`); all of `## Coding style`; from `## Final report and decisions`, the decision-format part (the bullet `Prepare each material decision in the same way` with its sub-bullets); all of `## Workflow`; all of `## Dotfiles repo`; from `## Working documents`, the subsection `### Worktree plan`. `## AI application design` left this list on 2026-12-24: since 2026-12-13 it is a pointer of 250 bytes. When the list does not reach the budget, move more whole `### ` subsections, largest first, and name each one in the report. Expected starting point, simulated on 2026-12-24 from the live `~/.claude/AGENTS.md` of 32712 bytes: with the five parts that were on the list of 2026-12-10 moved, the Codex always-on text is about 25490 bytes, about 910 over the budget of 24576 bytes. Moving `### Worktree plan` too (1371 bytes, added on 2026-12-13) brings it to about 24240. The margin is small: after any growth of the file, expect to use the fallback. A moved section still maps to its rule under the mapping rule: its text goes verbatim to that rule's `references/<topic>.md`, and `RULE.md` keeps the rule's `# ` title and, in place of the moved text, one pointer line `Read ~/.agents/rules/<name>/references/<topic>.md when <one-clause trigger>.` (host rules: `~/.agents/hosts/claude/rules/<name>/references/<topic>.md`). Moved text is not reworded. Stop slimming once `test_codex_always_on_fits_the_budget` passes; do not move more than needed.

#### Feature: Self-references rewritten
- **Description**: Text that names the old files is updated.
- **Inputs**: Lines matching `AGENTS\.md|CLAUDE\.md` in the sources.
- **Outputs**: Rewritten lines, the only lines allowed to change.
- **Behavior**: In `autonomy-standing-authorization`, the intro bullet starting `This file (` becomes `Always-on agent instructions come from ~/git/src/github.com/buvis/agent-rules plus the sources listed in ~/.config/buvis/buvis-braid.yaml (shared) and ~/.local/.config/buvis/buvis-braid.yaml (company or machine-local), composed by braid. Edit the rule source, then run braid and braid --check. Never edit ~/.claude/rules/*.md, ~/.kiro/steering/*.md or the generated ~/.agents/hosts/<host>/AGENTS.md. Custom agent prompts must preserve this shared authority.` (paths in backticks). The two intro bullets after it do not match the pattern, but they are false after the cut-over, so they change too (backlog review 2026-12-24). The bullet that starts `A rule for all agents goes in this file.` becomes `A rule for all agents is a shared rule in agent-rules (rules/<name>/). A rule for one host goes in hosts/<host>/rules/<name>/.` The bullet that starts `Keep this file below 32 KiB.` becomes `Keep the always-on text within 24576 bytes: tests/test_budget.py in agent-rules fails above it. Move detail to references/.` In `memory`, the first bullet's `live under ~/.claude/ (rules/, AGENTS.md) and MUST be committed to the buvis dotfiles bare repo` becomes `live in ~/git/src/github.com/buvis/agent-rules; commit there, then run braid --check`, its three sub-bullets about `git --git-dir=~/.buvis` staging stay, scoped by a new lead-in `Other ~/.claude config (settings, hooks) still goes to buvis:`, and the sub-bullet starting `` `~/.claude/CLAUDE.md` is only an `@AGENTS.md` pointer `` is deleted. Any other line matching the pattern: replace the old path with the rule name that now holds the text, and list each such line in the report. One exception: the line of `memory` that names `~/.claude/projects/<encoded>/CLAUDE.md` is history about another file and stays as it is.

#### Feature: Lossless check
- **Description**: A scratch script proves nothing was dropped.
- **Inputs**: `docs/dev/tmp/00184/inventory.json`, the live sources it lists, the agent-rules tree.
- **Outputs**: `docs/dev/tmp/00184/check_lossless.py`, exit 0 or a list of missing lines.
- **Behavior**: For every inventory row whose `rule` is not `null`, every non-blank source line, stripped, must appear stripped as a line in some `RULE.md` or `references/*.md`, except lines matching `AGENTS\.md|CLAUDE\.md` (rewritten above), the two intro bullets that "Self-references rewritten" names by their first words, and `## ` section headings of `~/.claude/AGENTS.md` (they become rule titles).

### Capability: Host cut-over

#### Feature: Retire the hand-kept files and links
- **Description**: Remove what braid now owns.
- **Inputs**: `~/.codex/AGENTS.md`, `~/.copilot/copilot-instructions.md`, `~/.pi/agent/AGENTS.md`, `~/.kiro/steering/AGENTS.md`, `~/.claude/AGENTS.md`, `~/.claude/CLAUDE.md`, every `~/.claude/rules/*.md` in the Phase 0 inventory.
- **Outputs**: Paths gone; buvis records the deletions of the tracked ones (`.codex/AGENTS.md`, `.claude/AGENTS.md`, `.claude/CLAUDE.md`, `.claude/rules/*.md`) by explicit `:(top)` pathspecs.
- **Behavior**: Premise: each of the four host paths is a symlink whose target resolves to `~/.claude/AGENTS.md`; `~/.claude/CLAUDE.md` holds only the `@AGENTS.md` import and the pointer comment; `~/.claude/rules/` holds exactly the files in the Phase 0 inventory; `git --git-dir=$HOME/.buvis --work-tree=$HOME diff HEAD --quiet` holds for every tracked source (a live edit since migration would be lost; on failure re-run the migration task for the changed file first); and `check_lossless.py` and `uv run --with pytest pytest` in agent-rules both pass, re-run immediately before the deletion. Re-check every premise first; if any fails, change nothing on the host side and report. Claude Code loads `~/.claude/rules/*.md` natively, so no `CLAUDE.md` replaces the deleted one.

#### Feature: Compose and verify
- **Description**: braid takes over.
- **Inputs**: `~/.config/buvis/buvis-braid.yaml`.
- **Outputs**: Links and generated files from PRD 00116.
- **Behavior**: Add `~/git/src/github.com/buvis/agent-rules` as a new item of the `sources:` list in `~/.config/buvis/buvis-braid.yaml` (buvis-tracked), then run `braid`, then `braid --check`. Exit 0 is success. If `braid` fails or `--check` drifts, restore every deleted path and `.config/buvis/buvis-braid.yaml` from buvis `HEAD` (`git --git-dir=$HOME/.buvis --work-tree=$HOME checkout HEAD -- ':(top)<path>'`), re-create the three untracked links to `~/.claude/AGENTS.md`, remove `~/.gemini/GEMINI.md` if this run made it, then report. The installed braid (gems 0.21.0) also serves the Gemini host: `~/.gemini` exists and holds no `GEMINI.md` (checked 2026-12-24), so the first run adds the link `~/.gemini/GEMINI.md`. That link is expected, not drift. Removing the hand-kept files and running braid happen in one task with no session boundary between them, so no host is left without instructions.

#### Feature: Repoint the remaining references
- **Description**: Code and tests that name the deleted files.
- **Inputs**: `hooks/tests/test_check_skill_triggers.py`, `hooks/tests/test_agents_md_size.py`. Both are under `~/.claude/hooks`, which the profile denies: edit staged copies under `docs/dev/tmp/00184/stage/hooks/tests/`, and the cut-over script installs them.
- **Outputs**: `test_tracked_claude_file_resolves_from_an_unrelated_cwd` reads `Path.home() / ".claude" / "settings.json"` (buvis-tracked) instead of `AGENTS.md`, with the skip message updated to match. `test_agents_md_fits_the_codex_default_limit` in `hooks/tests/test_agents_md_size.py` reads `~/.agents/hosts/codex/AGENTS.md` instead of `~/.claude/AGENTS.md` and keeps `CODEX_DEFAULT_LIMIT` at 32768, with the docstring and failure message updated to match.
- **Behavior**: After the edit, `rg -n -g '!*.log' "\.claude/AGENTS\.md|@AGENTS\.md" ~/.claude/hooks ~/.config/bash` and `rg -n "AGENTS\.md" ~/bin/tests` find nothing. (`~/.claude/hooks/notify.log` holds old messages and is not code.) `rg` does not follow the skill links, so a sweep of `~/.claude/skills` or `~/.agents` without `-L` proves nothing: run `rg -n -L "\.claude/AGENTS\.md|@AGENTS\.md" ~/.agents/skills` too. On 2026-12-24 it named files of the skills `manage-agents-md` and `structure-git-repo`. They belong to `buvis/agent-skills`: list each hit that names the deleted `~/.claude/AGENTS.md` in the report as a follow-up there, and do not edit it in this PRD. A hit about the `@AGENTS.md` import of a project is not a reference to the deleted file. The installed autopilot plugin's `skills/run-autopilot/SKILL.md` still cites `~/.claude/AGENTS.md § Toolchain`; it belongs to `buvis/agent-plugins`, so record it in the report as a follow-up there and do not edit the plugin cache.

## Structural Decomposition

### Repository Structure

```text
~/git/src/github.com/buvis/agent-rules/         # new repo
├── README.md
├── LICENSE
├── .gitignore
├── rules/<name>/RULE.md                         # one shared rule per AGENTS.md `## ` section (mapping rule)
├── rules/<name>/references/<topic>.md           # moved detail
├── hosts/claude/rules/<name>/RULE.md            # claude-environment and the other non-pointer rules/*.md
└── tests/test_budget.py
docs/dev/tmp/00184/inventory.json                # scratch, gitignored
docs/dev/tmp/00184/check_lossless.py             # scratch, gitignored
docs/dev/tmp/00184/cutover.sh                    # scratch, gitignored; Phase 1 as one warrant request
docs/dev/tmp/00184/stage/hooks/tests/test_check_skill_triggers.py   # staged copy, repointed
docs/dev/tmp/00184/stage/hooks/tests/test_agents_md_size.py         # staged copy, repointed
hooks/tests/test_check_skill_triggers.py         # repointed test, installed by the script
hooks/tests/test_agents_md_size.py               # repointed test, installed by the script
~/.config/buvis/buvis-braid.yaml                 # + agent-rules source
~/.gemini/GEMINI.md                              # new braid link
~/.claude/AGENTS.md                              # deleted
~/.claude/CLAUDE.md                              # deleted
~/.claude/rules/<name>.md                        # inventory files deleted, then braid links
~/.codex/AGENTS.md                               # hand link deleted, then braid link
~/.copilot/copilot-instructions.md               # hand link deleted, then braid link
~/.pi/agent/AGENTS.md                            # hand link deleted, then braid link
~/.kiro/steering/AGENTS.md                       # hand link deleted
```

### Module: agent-rules
- **Maps to capability**: The agent-rules repository, Content migration
- **Responsibility**: Hold the rules and guard their size.
- **Location**: `~/git/src/github.com/buvis/agent-rules/`
- **Exports**: rule directories; `tests/test_budget.py`
- New symbols: `test_codex_always_on_fits_the_budget`, `test_shared_rules_carry_no_frontmatter`, `test_every_reference_pointer_resolves`, `check_lossless.py`, `inventory.json`

### Module: host cut-over
- **Maps to capability**: Host cut-over
- **Responsibility**: Swap hand-kept files for braid output, verify, roll back on failure.
- **Location**: `docs/dev/tmp/00184/cutover.sh`, `docs/dev/tmp/00184/stage/hooks/tests/test_check_skill_triggers.py`, `docs/dev/tmp/00184/stage/hooks/tests/test_agents_md_size.py`, `hooks/tests/test_check_skill_triggers.py`, `hooks/tests/test_agents_md_size.py`, `~/.config/buvis/buvis-braid.yaml`
- **Exports**: none
- New symbols: `cutover.sh`

## Dependency Graph

### Foundation Layer (Phase 0)
No dependencies - built first.

- **agent-rules**: inventory, repo, content, budget test, lossless check.

### Core Layer (Phase 1)
- **host cut-over**: Depends on [agent-rules]

### Integration Layer (Phase 2)
- **references**: Depends on [host cut-over]

## Implementation Phases

### Phase 0: Foundation
**Goal**: agent-rules holds every instruction, within budget, with nothing lost.

**Tasks**:
- [ ] Generate `docs/dev/tmp/00184/inventory.json` from disk per the mapping rule (no deps) - Acceptance: `jq length docs/dev/tmp/00184/inventory.json` equals the count of `## ` headings outside fenced code blocks in `~/.claude/AGENTS.md` plus the count of `~/.claude/rules/*.md` files, and every `Moved ...` pointer file has `"rule": null`.
- [ ] Create the repo, `README.md`, `LICENSE`, `.gitignore`, `tests/test_budget.py` (no deps) - Acceptance: `git -C ~/git/src/github.com/buvis/agent-rules rev-parse --abbrev-ref HEAD` prints `master`.
- [ ] Migrate and slim the content per the mapping, rewrite self-references, write `docs/dev/tmp/00184/check_lossless.py`, commit in agent-rules as `feat(rules): migrate global instructions from ~/.claude` (depends on: first two tasks) - Acceptance: `uv run --with pytest pytest` in agent-rules passes; `python3 docs/dev/tmp/00184/check_lossless.py` exits 0; `ls ~/git/src/github.com/buvis/agent-rules/rules ~/git/src/github.com/buvis/agent-rules/hosts/claude/rules` lists exactly the rule names of the inventory rows whose `rule` is not `null`.

**Exit Criteria**: The repo passes its own tests and the lossless check.

### Phase 1: Core
**Goal**: Every host reads braid's output.

**Tasks**:
- [ ] Write `docs/dev/tmp/00184/cutover.sh` and the staged copies `docs/dev/tmp/00184/stage/hooks/tests/test_check_skill_triggers.py` and `docs/dev/tmp/00184/stage/hooks/tests/test_agents_md_size.py` (repointed as the feature says), and submit the warrant request described under the title (depends on: Phase 0) - The script does, in order: re-check the cut-over premises, delete the hand-kept files and links, append the source line, run `braid` and `braid --check`, roll back on failure, and install the two test files from its checked copies. Acceptance: the request's output shows each step; `braid --check` exits 0; `readlink ~/.codex/AGENTS.md` names `.agents/hosts/codex/AGENTS.md`; `test ! -e ~/.claude/AGENTS.md && test ! -e ~/.kiro/steering/AGENTS.md`; `wc -c < ~/.agents/hosts/codex/AGENTS.md` prints at most 24576.

**Exit Criteria**: Success Metrics 1, 2 and 4 hold.

### Phase 2: Integration
**Goal**: Nothing points at the deleted files.

**Tasks**:
- [ ] Check the installed `hooks/tests/test_check_skill_triggers.py` and `hooks/tests/test_agents_md_size.py`, and run the reference sweep (depends on: Phase 1) - Acceptance: `uv run --with pytest --with tree-sitter-language-pack pytest hooks/tests/test_check_skill_triggers.py -k tracked_claude_file` passes; `uv run --with pytest pytest hooks/tests/test_agents_md_size.py` passes; the `rg` sweeps in the feature find nothing in code that this PRD owns; the report names the agent-plugins follow-up and each agent-skills hit.
- [ ] One buvis commit through a warrant request (depends on: the task above) - Acceptance: `git --git-dir="$HOME/.buvis" --work-tree="$HOME" show --stat --format= HEAD` lists exactly the deleted tracked files (`.codex/AGENTS.md`, `.claude/AGENTS.md`, `.claude/CLAUDE.md`, each deleted `.claude/rules/*.md`), `.config/buvis/buvis-braid.yaml` and the two test files under `.claude/hooks/tests/`.

**Exit Criteria**: Full gate green: `uv run --with pytest --with tree-sitter-language-pack pytest hooks/tests`.

## Test Strategy

### Critical Scenarios
- **Happy path**: migration, cut-over, `braid --check` exit 0, Codex file under 24576 bytes.
- **Edge case**: a source line exists only in a reference after slimming → lossless check still passes.
- **Error case**: `braid --check` drifts after cut-over → every deleted path restored from buvis `HEAD`, links re-created, report filed.
- **Error case**: a host path is a real file, not a link → premise fails, host side untouched.

## Risks

- **Slimming changes meaning**: moved text is verbatim and the lossless check proves every line survives; only the listed self-reference lines are reworded.
- **The running session loses its instructions mid-task**: the delete-and-compose task has no session boundary, and failure restores from buvis `HEAD`.
- **Codex may count the global file and the project file against one budget of 32768 bytes** (not confirmed in Codex docs): the 24576 target leaves 8192 bytes for a project `AGENTS.md` inside that outer bound. The gems file is larger than that (14793 bytes on 2026-12-24), so if Codex does count both, the end of the gems file is cut.
- **`braid` needs `~/.agents`, which no sandboxed session can write.** After this PRD the rule text says "edit the rule source, then run braid". A sandboxed agent can edit and commit the source, but the compose step is a warrant request or a step for the user. This PRD does not change the profile.
- **Public repo exposure**: discovery 00182 decision 3 accepts personal-setup rules in public; nothing secret is in the sources (`~/.claude/AGENTS.md` and `~/.claude/rules/` are already in the public buvis/home repo).
