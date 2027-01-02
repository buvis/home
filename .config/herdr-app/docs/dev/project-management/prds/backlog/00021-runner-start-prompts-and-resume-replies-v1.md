---
design: skip
default_model: opus
model_tier_rationale: timing predicates (start window, answer race with the inbox, resume while a tab lives) decide correctness
---

# Runner start prompts and resumed replies

Source: docs/dev/project-management/intake/processed/00021-plan-runner-cannot-type-into-its-sessions/idea.md

## Overview

### Problem Statement

The plan runner (`bin/plan-run.mjs`, `lib/plan-runner/`) cannot see a trust prompt, and it cannot reply to a session in a tab. The live trial of 2027-01-02 (evidence in the Source file) showed both problems:

1. **Start prompts.** A new folder makes Codex ("Trust this folder?") and Kiro 3.14 ("Trust this workspace?") ask for trust before the first turn. At that prompt the terminal reports no status (`hc get` gives `status: null`). After 3 minutes, `supervise` in `lib/plan-runner/watch.mjs` treats the session as a finished turn. It runs the step's `check:` and asks the person "Tell the session what Dredd proposes?" about a failed check, with no word about trust. In a tab, nothing is typed: `deliver` in `mods/my-agents/decisions.js` refuses a terminal with no status. Without a tab, `say` calls `host.reply`, which runs `hc send` (paste, then Enter). The relay lets the runner type into a terminal that is not kept (proven in the trial at 11:37:29). At the Codex prompt, "1. Trust and continue" is already selected and Enter continues. So the runner would trust the folder for the person. This was inferred from the code and the screen, and was not run.
2. **Unattended replies.** The relay refuses text for a kept terminal (`check_typing` in `~/bin/hc-relay`), and every session with a tab is kept (unverified library claim). So each reply of Dredd becomes a Yes/No question in Decisions, and the session waits for the person. Across the run logs of this Mac there were 12 such questions (median wait 9.6 min). Three waited 170, 693 and 1645 minutes.

### Target Users

The person, who runs the plan runner overnight and answers trust prompts once per folder. Sessions started by the runner.

### Success Metrics

- A session that waits at a start prompt gets no check run, no typing and no Dredd proposal. The person gets one question that names the agent, the folder and the tab.
- A reply of Dredd that the person leaves unanswered for `limits.resume_minutes` reaches the session through a resume with those words, with the same context, in the same tab.
- The named tests below pass: `node --test lib/plan-runner/engine.test.mjs lib/plan-runner/host.test.mjs`.

## Functional Decomposition

### Capability: Start prompts

Recognise a session that waits before its first turn, and leave the answer to the person.

#### Feature: No typing without a status

- **Description**: `host.reply` refuses a terminal whose program reports no status.
- **Inputs**: the result of `look(terminal)`.
- **Outputs**: an error with the text "the session reports no status: it may wait at a start prompt".
- **Behavior**: This matches the guard in `deliver` (`mods/my-agents/decisions.js`). It applies to every caller of `reply`, both with and without a tab. `say` in `watch.mjs` catches the error and puts the start-prompt question (next feature) in place of the reply.

#### Feature: Start-prompt question

- **Description**: When the start window ends (the `3 * MIN` test in `supervise`) and the status is still null, the runner asks the person. It does not run the step's check.
- **Inputs**: the last 40 lines of the screen (`host.screen`), the agent, and `a.cwd`.
- **Outputs**: one own question (`put(..., own = true)`) and the run status "person".
- **Behavior**: A screen that matches `/\btrust\b[^\n]*\b(folder|workspace|files)\b/i` gives: "The session of step N (<agent>) waits at its trust prompt for <cwd>. Answer it in its tab: the runner never trusts a folder for you." Any other screen gives: "The session of step N reports no status after 3 minutes. Look at its tab." The question closes by the existing rule in `answered`: a session that starts working closes its question. The regex matched the Codex and Kiro screens of the trial. The Claude wording is not verified (guess).

#### Feature: Kiro trust known before the start

- **Description**: Before it launches Kiro, the runner reads whether Kiro trusts the folder.
- **Inputs**: `cwd`. Kiro keeps trust in `~/.kiro/workspace-roots/<first 16 hex of sha256(cwd)>/permissions.yaml` as `workspaceTrusted: true` (verified 2027-01-02 on two folders; the Kiro prompt prints this path).
- **Outputs**: `host.kiroTrusted(cwd)` returns true or false. It only reads.
- **Behavior**: When it returns false, the start note says "Kiro will ask to trust <cwd> in its tab". The start-prompt question then comes at once, with no 3-minute wait. The runner never writes the file.

### Capability: Resumed replies

A reply of Dredd reaches a session in a tab without the relay, when the person does not answer.

#### Feature: Resume after an unanswered proposal

- **Description**: A proposal question (`a.question.proposal`, without `finish`) that stays pending for `limits.resume_minutes` (default 30: the median answer of the 12 measured questions took 9.6 minutes, so most attended answers still come first) while the session is idle is withdrawn. The session is then resumed with the words.
- **Inputs**: the proposal words (`a.question.text` block), the session id, and the labels of the old terminal.
- **Outputs**: a new kept terminal with the same `herdr.space` and `herdr.tab` labels, a log entry `resumed`, and `a.replies` counted as for a reply.
- **Behavior**: `host.withdraw(id, revision)` runs first. If it fails because an answer came, the answer wins and no resume runs. Then the runner kills the old terminal (`hc kill`, allowed from the sandbox, tried 2027-01-02) and launches `RESUME[agent](id, words)` through `host.launch` with the same tab id. A blocked session (a permission prompt) is never resumed. Neither is a `finish` question or a step in a parallel group.

#### Feature: Resume forms

- **Description**: `RESUME` in `lib/plan-runner/agents.mjs` gives the argv for each agent that can resume.
- **Inputs**: the model, the effort, the session id and the words.
- **Outputs**: `claude --resume <id> --model m --effort e "<words>"`, `codex resume <id> --no-daemon --sandbox danger-full-access --ask-for-approval on-request -m m -c model_reasoning_effort="e" "<words>"`, and `kiro-cli chat --resume-id <id> --trust-all-tools --model m --effort e "<words>"`.
- **Behavior**: The ids come from different places. Claude uses `a.session`, which the runner gives. Codex uses the `revive.session` label of the terminal (seen on both Codex terminals of the trial). Kiro uses the newest `sess_<id>` folder in `~/.kiro/sessions/<first 16 hex of sha256(cwd)>/` that was made after `a.started_at` (seen in the trial). Copilot and Pi have no entry: their proposals keep today's question.

## Structural Decomposition

### Repository Structure

```
lib/plan-runner/
├── agents.mjs          # Maps to: Resume forms
├── host.mjs            # Maps to: No typing without a status, Kiro trust known before the start, Resume after an unanswered proposal
├── watch.mjs           # Maps to: Start-prompt question, Resume after an unanswered proposal
├── settings.mjs        # Maps to: Resume after an unanswered proposal (limits.resume_minutes)
├── engine.test.mjs     # tests
└── host.test.mjs       # tests
plan-runner.json        # limits.resume_minutes
docs/plan-runner.md     # "Limits that are known", "What always goes to the person"
mods/guide/docs/plans.md
```

### Module: plan-runner host
- **Maps to capability**: Start prompts, Resumed replies
- **Responsibility**: talk to hc and read agent records.
- **Exports**:
  - `reply()` - refuses a terminal with no status
  - `kiroTrusted()` - reads the Kiro trust record
  - `resumeId()` - the session id of a terminal for its agent
- **New symbols**: `kiroTrusted`, `resumeId`

### Module: plan-runner watch
- **Maps to capability**: Start prompts, Resumed replies
- **Responsibility**: supervise one session.
- **Exports**:
  - `supervise()` - calls the start-prompt question and the resume
- **New symbols**: `startPrompt`, `resume`, `RESUME`, `resume_minutes`, `limits.resume_minutes`

## Dependency Graph

### Foundation Layer (Phase 0)
No dependencies - built first.

- **plan-runner host**: `reply` guard, `kiroTrusted`, `resumeId`.

### Core Layer (Phase 1)
- **plan-runner watch**: Depends on [plan-runner host].

### Integration Layer (Phase 2)
- **docs and guide**: Depends on [plan-runner watch].

## Implementation Phases

### Phase 0: Foundation
**Goal**: The host cannot type into a start prompt, and it can find trust and session ids.

**Tasks**:
- [ ] Guard `reply` in `lib/plan-runner/host.mjs` on `look().state === null` (no deps) - Acceptance: a new host test `reply refuses a terminal that reports no status` fails on today's code and passes.
- [ ] Add `kiroTrusted(cwd, home)` and `resumeId(agent, terminal, cwd, since, home)` to `lib/plan-runner/host.mjs` (no deps) - Acceptance: host tests with fixture homes cover a trusted and an untrusted Kiro folder, a Codex `revive.session` label and the newest Kiro `sess_` folder.

**Exit Criteria**: `node --test lib/plan-runner/host.test.mjs` passes.

### Phase 1: Core
**Goal**: Start prompts go to the person, and unanswered proposals resume.

**Tasks**:
- [ ] Add `startPrompt` to `lib/plan-runner/watch.mjs`, called where `supervise` today passes the start window with a null state. Also call it from `say` when `reply` refuses (depends on: Phase 0) - Acceptance: engine tests `a session at a trust prompt gets a question and no check` and `a session with no tab at a trust prompt gets no text` pass. The second one fails on today's code.
- [ ] Add `RESUME` to `lib/plan-runner/agents.mjs` and `limits.resume_minutes` to `plan-runner.json` and `lib/plan-runner/settings.mjs` (no deps) - Acceptance: `node --test lib/plan-runner/settings.test.mjs` passes with the new limit.
- [ ] Add `resume` to `lib/plan-runner/watch.mjs` and call it from `answered` for a pending proposal past `resume_minutes` (depends on: Phase 0) - Acceptance: engine tests `an unanswered proposal resumes the session in the same tab`, `an answer that comes first stops the resume` and `a blocked session is never resumed` pass.

**Exit Criteria**: `node --test lib/plan-runner/engine.test.mjs` passes.

### Phase 2: Integration
**Goal**: The person can read the new behavior.

**Tasks**:
- [ ] Update `docs/plan-runner.md` ("Limits that are known" trust item, "What always goes to the person", `limits`) and `mods/guide/docs/plans.md` (depends on: Phase 1) - Acceptance: `rg -n "resume_minutes" docs/plan-runner.md` and `rg -n -i "trust prompt" mods/guide/docs/plans.md` each find a line.

**Exit Criteria**: `node --test lib/plan-runner/*.test.mjs tests/guide.test.mjs` passes. A live trial in a new scratch checkout, with the failing-once check of the Source file, shows the start-prompt question for Kiro. In a trusted tab folder it shows `resumed` in the log after `resume_minutes` set to 1.

## Test Strategy

### Critical Scenarios
- **Happy path**: a session in a tab idles with a proposal for `resume_minutes` → Expected: the old terminal is killed, one new terminal with the same tab id runs the resume argv, and the log says `resumed`.
- **Edge case**: the person answers while the resume starts → Expected: `withdraw` fails, the answer goes through `deliver`, and no resume runs.
- **Error case**: a session without a tab reports no status at a trust prompt → Expected: `hc send` is never called, and the person gets the start-prompt question.

## Risks

- **A resume re-asks permissions given in the old session**: the runner never answers a permission, so a re-asked one reaches the person as a permission prompt does today.
- **The agents' resume or trust storage changes with a release**: `resumeId` returns null, and the proposal stays a question (today's behavior). The host tests pin the formats that were seen.
