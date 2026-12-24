---
default_model: opus
model_tier_rationale: invented predicate (which PRD autopilot would pick) and a start contract that PRD 00005 consumes; a wrong start runs an agent on the wrong PRD
eligibility: test -f mods/runway/model.js
---

# Runway stage start: one click runs the next stage

Source: `docs/dev/project-management/discovery/00002-prd-spec-panel.md` (PRD B1 of four).
Builds on PRD 00002 (`docs/dev/project-management/prds/done/00002-runway-panel-v1.md`).
Command facts were read on 2026-11-12 from the installed autopilot 0.10.0, specflow 0.1.0,
`~/.config/bash/plugins/development.plugin.bash` and `~/.config/autocodex/README.md`.

## Overview

### Problem Statement
The Runway panel shows each PRD's and spec's stage, but starting the next stage
still means opening a tab in the right checkout and typing the right command for
the right agent. The commands differ per agent and per workflow, and autopilot
0.10.0 ignores the PRD named on its command line when it starts a build.

### Target Users
The owner of this Herdr setup, who wants to start the next stage of a PRD or
spec from its card, with any installed agent, in a fresh visible tab.

### Success Metrics
- `node --test mods/runway/start.test.mjs` passes.
- `node --test mods/runway/test.mjs` still passes.
- `herdr-app check mods/runway` exits 0.

### Scope decisions (discovery open questions, resolved)
- One click opens one agent tab and runs one session. The panel never chains stages.
- Claude on a PRD: first message `/autopilot:run-autopilot <prd file name>` (bare file name; a path is refused by autopilot).
- Codex on a PRD, this computer only: the tab runs `autocodex --once` (a bash function; one phase session, then stops). On another machine Codex is ungated.
- Kiro and every other agent on a PRD: a plain task, button marked `ungated`. Autopilot has no stage runner for them.
- A spec, on every agent that has specflow: first message `Continue spec <spec name>`; Claude gets `/specflow:spec-workflow Continue spec <spec name>`.
- Autopilot 0.10.0 starts the lowest `wip/` PRD, else the lowest `backlog/` PRD, whatever name it is given. A gated PRD start is therefore offered only on the card autopilot would pick. Other PRD cards say which PRD goes first.
- Parked and idea cards get no start here (PRD 00005).
- No loop button, no new worktree (PRD 00005).

## Functional Decomposition

### Capability: Start rules
Pure functions: which button a card gets and what each agent is sent.

#### Feature: Find autopilot's pick
- **Description**: The PRD the installed autopilot would enter in one checkout.
- **Inputs**: a checkout from the PRD 00002 snapshot (`buckets.wip`, `buckets.backlog`).
- **Outputs**: `pickOf(checkout)` → a file name or null.
- **Behavior**: The first of `wip` sorted by name; else the first of `backlog` sorted by name; else null. `eligibility:` frontmatter is not evaluated.

#### Feature: Name the stage
- **Description**: The primary button's label, from the card PRD 00002 built.
- **Inputs**: a card (`kind`, `group`, `stage`, `next`).
- **Outputs**: `startLabel(card)` → a string, or null for no button.
- **Behavior**: the first rule that matches, in this order:
  - `group` `parked` or `idea`: null.
  - PRD, stage `paused`: `Resume`.
  - PRD, stage `backlog` or `wip`: `Start build`.
  - PRD, `next` starts with `review`: `Start ` plus `next` (for example `Start review, cycle 2`).
  - PRD, stage `review`, `next` `build`: `Start rework`.
  - PRD, `next` `done`: `Finish`.
  - PRD, stage `build`, `next` `build`: `Continue build`.
  - PRD, any other case: null.
  - Spec: `Continue: ` plus `next` when set, else `Continue: ` plus `stage`.

#### Feature: Build the start for one agent
- **Description**: What a click on one agent's button does.
- **Inputs**: `startFor(card, agent, env)`; `agent` = `{ key, name, run }` from `knownAgents()`; `env` = `{ pick, on, specflow: { claude, codex, kiro } }` (`pick` from `pickOf` of the card's checkout; the three booleans say where specflow is installed).
- **Outputs**: `{ argv, task, name, gated, disabled, tip }`. `name` is the tab name `<number> <agent name>`. `task` may be absent.
- **Behavior**:
  - PRD, card is not `pick` and `pick` is set, agent `claude` or local `codex`: `disabled: true`, `tip: "autopilot 0.10.0 starts <pick> first"`.
  - PRD, `claude`: `argv: agent.run`, `task: "/autopilot:run-autopilot <file name>"`, `gated: true`.
  - PRD, `codex`, `env.on` null: `argv: ["autocodex", "--once"]`, no task, `gated: true`.
  - PRD, any other agent, and `codex` on another machine: `gated: false`, task `Work on PRD <number> "<title>" in <file relative to checkout>. Its stage is <stage>. Do only this next stage: <label>. Follow the repository's workflow documents. Stop when that stage is done.`
  - Spec, agent `claude`, `codex` or `kiro` with its `env.specflow` flag true: `gated: true`, task `Continue spec <spec name>`, with the prefix `/specflow:spec-workflow ` for `claude`.
  - Spec, one of those three without specflow: `disabled: true`, `tip: "specflow is not installed for <agent name>"`.
  - Spec, any other agent: `gated: false`, task as for a PRD with `spec` in place of `PRD`.
  - `copilot`: `argv` is `[...agent.run, "-i"]` (it takes its first prompt after `-i`).

### Capability: Start UI
Buttons on the card and the tab they open.

#### Feature: Agent buttons
- **Description**: One button per installed agent on every card that has a label.
- **Inputs**: `installedAgents(on)` (the `mods/ship-it-issues/issues.js` function, copied: installed agents with a `run`, Claude first), cached per machine.
- **Outputs**: A row under the card: the stage label, then one button per agent.
- **Behavior**: A button shows the agent's name; an ungated one adds the word `ungated`. A disabled button is dimmed, does nothing, and shows its `tip` as the row's last line. While the agent list loads the row shows the busy ring (`mods/workspace-chrome/spinner.svg`). A failed `knownAgents` shows `Could not list agents`.

#### Feature: Open the agent tab
- **Description**: Start the agent where the item lives.
- **Inputs**: a click on an enabled button.
- **Outputs**: A new tab named `name` in the card's checkout.
- **Behavior**: The space already inside the checkout (`spaceAt`, from PRD 00002's `mods/runway/read.js`): `run("space.select", { id })` then `run("tab.new", { space: id, folder: <checkout>, name, argv, task })`. No such space: `run("space.new", { folder: <checkout>, tab: name, machine: on ?? "", argv, task })`. The empty machine string explicitly selects this computer. `task` is left out when absent.
- **Contract correction (2026-11-15)**: The original rule omitted `machine` for local starts. Herdr inherits the focused machine for clicks, so All repos could launch a local card remotely. Use the explicit local value, matching PRD 00002's chip fix in `75f68ea9`. This correction preserves the intended checkout target.

#### Feature: Detect specflow per agent
- **Description**: Fill `env.specflow`.
- **Inputs**: the machine's home.
- **Outputs**: `specflowHosts(on)` → `{ claude, codex, kiro }`.
- **Behavior**: `exec("test", ["-d", path], { on })`, exit 0 is true: `claude` → `~/.claude/plugins/cache/buvis-agent-plugins/specflow`; `codex` → `~/.codex/plugins/cache/buvis-agent-plugins`; `kiro` → `~/.kiro/powers/installed/specflow`. A rejected exec counts as false. Cached per machine until the panel reloads.

## Structural Decomposition

### Repository Structure

```
mods/
└── runway/
    ├── start.js          # Maps to: Find autopilot's pick; Name the stage; Build the start for one agent
    ├── start.test.mjs    # Node tests for start.js
    ├── read.js           # Maps to: Detect specflow per agent (existing file, edited)
    └── main.js           # Maps to: Agent buttons; Open the agent tab (existing file, edited)
```

### Module: runway start rules
- **Location**: `mods/runway/start.js`, `mods/runway/start.test.mjs`
- **Maps to capability**: Start rules
- **Responsibility**: Every decision about labels, commands and gating. Imports nothing.
- **Exports**:
  - `pickOf(checkout)` - autopilot's next PRD in a checkout
  - `startLabel(card)` - the stage label or null
  - `startFor(card, agent, env)` - argv, task and gating for one agent
- New symbols: `pickOf`, `startLabel`, `startFor`, `mods/runway/start.js`, `mods/runway/start.test.mjs`, `pick_is_lowest_wip_then_lowest_backlog`, `labels_each_prd_stage`, `parked_and_idea_cards_have_no_label`, `spec_label_names_next_gate`, `claude_prd_start_sends_run_autopilot_with_bare_file_name`, `local_codex_prd_start_runs_autocodex_once`, `remote_codex_prd_start_is_ungated`, `other_agent_prd_start_is_ungated_plain_task`, `gated_prd_start_is_disabled_off_the_pick`, `ungated_start_is_never_disabled_by_the_pick`, `spec_start_sends_continue_with_claude_prefix`, `spec_start_is_disabled_without_specflow`, `copilot_gets_dash_i`
- New symbols: `wip`, `backlog`, `paused`, `autocodex`, `copilot`, `kiro`, `codex`, `claude`, `spec`, `ungated`, `buckets.wip`, `buckets.backlog`, `env.on`, `env.specflow`, `Finish`, `next_phase`, `toCard`
- `toCard` is created by PRD 00002, not here; it is listed because it does not exist until that PRD is built.

### Module: runway reader
- **Location**: `mods/runway/read.js`
- **Maps to capability**: Start UI
- **Responsibility**: Adds agent and specflow detection to the reader.
- **Exports**:
  - `installedAgents(on)` - installed agents, Claude first
  - `specflowHosts(on)` - where specflow is installed
- New symbols: `installedAgents`, `specflowHosts`

### Module: runway panel
- **Location**: `mods/runway/main.js`
- **Maps to capability**: Start UI
- **Responsibility**: Draw the button row and open the tab.
- **Exports**: unchanged (`default class Runway`)

## Dependency Graph

### Foundation Layer (Phase 0)
No dependencies - built first.

- **runway start rules**: `pickOf`, `startLabel`, `startFor` and their tests

### Core Layer (Phase 1)
- **runway reader**: Depends on [PRD 00002's `mods/runway/read.js`]

### Integration Layer (Phase 2)
- **runway panel**: Depends on [runway start rules, runway reader]

## Implementation Phases

### Phase 0: Foundation
**Goal**: Tested start rules.

**Tasks**:
- [x] Write `mods/runway/start.js` and `mods/runway/start.test.mjs` (no deps). Premise: PRD 00002 is built, so `mods/runway/model.js` exports `toCard`; re-check at execution, and if it does not hold, skip and report, never force - Acceptance: `node --test mods/runway/start.test.mjs` passes `pick_is_lowest_wip_then_lowest_backlog`, `labels_each_prd_stage`, `parked_and_idea_cards_have_no_label`, `spec_label_names_next_gate`, `claude_prd_start_sends_run_autopilot_with_bare_file_name`, `local_codex_prd_start_runs_autocodex_once`, `remote_codex_prd_start_is_ungated`, `other_agent_prd_start_is_ungated_plain_task`, `gated_prd_start_is_disabled_off_the_pick`, `ungated_start_is_never_disabled_by_the_pick`, `spec_start_sends_continue_with_claude_prefix`, `spec_start_is_disabled_without_specflow`, `copilot_gets_dash_i`

**Exit Criteria**: The 13 named tests pass and `rg -c "from \"herdr\"" mods/runway/start.js` finds nothing.

### Phase 1: Core
**Goal**: The reader knows the agents and where specflow is.

**Tasks**:
- [x] Edit `mods/runway/read.js`: add `installedAgents` and `specflowHosts` (depends on: Phase 0) - Acceptance: `rg -c "export (async )?function (installedAgents|specflowHosts)" mods/runway/read.js` prints 2 and `herdr-app check mods/runway` exits 0

**Exit Criteria**: `herdr-app check mods/runway` exits 0.

### Phase 2: Integration
**Goal**: Buttons on the cards.

**Tasks**:
- [x] Edit `mods/runway/main.js`: the button row and the tab start (depends on: Phase 1) - Acceptance: `rg -c "startFor|startLabel" mods/runway/main.js` prints 2 or more, `rg -c "run-autopilot|Continue spec|autocodex" mods/runway/main.js` finds nothing (command text lives in `mods/runway/start.js` only), and `herdr-app check mods/runway` exits 0

**Exit Criteria**: `node --test mods/runway/start.test.mjs`, `node --test mods/runway/test.mjs` and `herdr-app check mods/runway` all exit 0.

## Test Strategy

### Critical Scenarios
- **Happy path**: backlog card that is the pick, agent Claude → Expected: label `Start build`, task `/autopilot:run-autopilot 00014-x-v1.md`, gated, enabled. link-ok: fixture name
- **Happy path**: spec card in `requirements`, design gate closed, Claude with specflow → Expected: label `Continue: design gate`, task `/specflow:spec-workflow Continue spec 00009-cross-host-validation`. link-ok: fixture name
- **Edge case**: backlog card `00067` while `00014` is the pick → Expected: Claude and local Codex disabled with tip `autopilot 0.10.0 starts 00014-x-v1.md first`; Kiro enabled and ungated. link-ok: fixture name
- **Edge case**: wip card whose state says `review`, `next_phase` `build` → Expected: label `Start rework`.
- **Edge case**: Codex on another machine → Expected: ungated plain task, argv `agent.run`.
- **Error case**: `knownAgents` rejects → Expected: `Could not list agents`, no buttons, nothing throws.

## Risks

- **A slash command as a first message is unproven for `tab.new {task}`** (guess): Mitigation: the task text is one line in `mods/runway/start.js`; if Claude takes it as prose, the skill still triggers on its name.
- **`autocodex` is a bash function**: `tab.new {argv}` runs in the interactive shell, which defines it. Mitigation: local only; a shell without it prints `command not found` in the visible tab.
- **The pick ignores `eligibility:`**: autopilot may skip the lowest backlog PRD and enter the next. Mitigation: the tab is visible and autopilot prints what it entered.
- **Autopilot fixes the named-PRD defect**: the pick rule then blocks starts that would work. Mitigation: the rule is one function; intake item `docs/dev/project-management/intake/new/00003-revisit-prd-spec-panel-after-autopilot-port/idea.md` covers the revisit.
- **Kiro CLI with specflow is untested upstream**: Mitigation: the button is offered only where the power is installed, and the tab is visible.
- **Ungated agents improvise a stage**: accepted by the user; the `ungated` mark is the mitigation.
- **The plain task quotes the PRD title**: a hostile repo's `# ` line reaches an ungated agent's prompt. Accepted: Runway lists only the owner's repos, and the tab is visible.
