---
default_model: opus
model_tier_rationale: invented contracts (shared state shape, task text, backoff) plus timing (refresh, retry delay, new-tab detection)
design: skip
---

# Docket: Jira workstream queues in a Herdr side panel

Source: `docs/dev/project-management/intake/processed/00004-jira-workstream-queues/discovery.md`.
Number note: the intake item holds `00004`, but `prds/done/00004-runway-stage-start-v1.md` already uses it, so this PRD takes the next free number, `00008`.
Build in an attended session: this home is not a git repository, so Autopilot cannot run here (`AGENTS.local.md`).

## Overview

Docket's panel draws its frame, header, buttons, chips and rows with the kit in `buvis-lib.js` (PRD 00011).

### Problem Statement
The employer's Jira project key spans several workstreams. No Herdr panel shows Jira tickets, so the owner leaves Herdr to find the next ticket and pastes its text into an agent by hand. A project key cannot say which tickets belong to a space. A saved Jira filter can.

### Target Users
The owner of this Herdr setup. Each space shows the tickets of its own workstream and starts an agent on one, as `ship-it-issues` does for GitHub issues.

### Success Metrics
- `node --test mods/docket/logic.test.mjs mods/docket/jira.test.mjs mods/docket/ui.test.mjs` passes, including every test named in this PRD.
- `node --test mods/prefix/palette.test.mjs` and `node --test tests/window-hidden.test.mjs` pass.
- `herdr-app check mods/docket` and `herdr-app check mods/my-tabs` exit 0.

## Functional Decomposition

### Capability: Jira access
Read-only calls to Jira Cloud REST v3 with `fetch`. No helper program, no download.

#### Feature: Load config
- **Description**: Read site, email and token from `~/.local`.
- **Inputs**: `home()/.local/.config/herdr-app/jira.json` (`{"site": "https://x.atlassian.net", "email": "a@b.c"}`), `home()/.local/secrets/jira-cloud-token`.
- **Outputs**: `{ ok: true, site, email, token }` or `{ ok: false, line }` where `line` names the first missing or invalid file.
- **Behavior**: `readTextFile` returns null for a missing file. Invalid JSON, a missing `site` or `email`, a `site` that is not `https://`, or an empty token is invalid. The token is trimmed. With `ok: false` the panel draws `line` as its only content and sends no request.

#### Feature: Call Jira
- **Description**: One GET helper with Basic auth and shared backoff.
- **Inputs**: path with query, config.
- **Outputs**: parsed JSON, or a thrown `JiraError` with `kind` of `auth`, `rate`, `net` or `http`.
- **Behavior**: Header `Authorization: Basic base64(email:token)` and `Accept: application/json`. 401 or 403 gives `kind: auth` with the text `Jira token expired or invalid: check ~/.local/secrets/jira-cloud-token`. The response object exposes no headers, so `Retry-After` cannot be read: on 429 the helper sets one shared backoff deadline of 60 s, doubling per consecutive 429 up to 300 s, reset by any success (guess: the engine's `fetch` hides `Retry-After`; the fixed schedule replaces the header). While the deadline is in the future, every request, from a timer or a click, fails at once with `kind: rate` and no network call. Other non-2xx gives `kind: http`; a thrown fetch gives `kind: net`.

#### Feature: List favourite filters
- **Description**: The picker's data.
- **Inputs**: `GET /rest/api/3/filter/favourite`.
- **Outputs**: `[{ id, name }]` sorted by name.
- **Behavior**: `id` is a string.

#### Feature: Search a queue
- **Description**: One page of tickets for a filter.
- **Inputs**: `filterId`, optional `nextPageToken`.
- **Outputs**: `{ issues: [{ key, summary, status, category, assignee }], next }`.
- **Behavior**: `GET /rest/api/3/search/jql` with `jql=filter = <id>` URL-encoded, `fields=summary,status,assignee`, `maxResults=50`, and `nextPageToken` when given. `category` is `status.statusCategory.key`. `assignee` is the display name or `""`. `next` is the response `nextPageToken` or null. The response has no `total`: "Load more" depends on `next` only. Done tickets are not filtered out; the filter alone decides.

### Capability: Ticket text
#### Feature: ADF to text
- **Description**: Turn a Jira Cloud description into plain text.
- **Inputs**: an ADF document or null.
- **Outputs**: string.
- **Behavior**: Paragraphs separated by a blank line. Bullet and ordered lists as `- ` and `1. ` lines. `codeBlock` fenced with triple backticks. `text` with a `link` mark as `text (url)`. `hardBreak` as newline. `mention` as its `attrs.text`. Any other node (table, media, panel, and so on) becomes its text children if it has any, else `[unsupported: <type>]`. Null gives `""`.

#### Feature: Agent task
- **Description**: The first message of an agent.
- **Inputs**: `{ key, summary, url, description }`.
- **Outputs**: string.
- **Behavior**: `Work on Jira ticket <key>: <summary>\n<url>\n\n<description or "(no description)">`, description cut at 6000 characters. `url` is `<site>/browse/<key>`.

### Capability: Queue panel
#### Feature: Per-space queue pick
- **Description**: Each space remembers one filter.
- **Inputs**: space ID, filter list.
- **Outputs**: `home()/.local/.config/herdr-app/jira-queues.json`, `{ "<spaceId>": { "id": "<filterId>", "name": "<name>" } }`.
- **Behavior**: A space with no entry shows the favourite-filter picker. Choosing writes the entry with `writeTextFile` (re-read the file first and merge, since other sessions write too). "Change queue" is always shown and reopens the picker; dismissing it changes nothing. A saved filter that Jira answers with 400, 403 or 404 keeps its entry and shows "Queue unavailable" with "Change queue". Only a new pick replaces the entry.

#### Feature: Grouped list with paging
- **Description**: Rows of the active queue.
- **Inputs**: pages from Search a queue.
- **Outputs**: groups `To do`, `In progress`, `Done` in that order, each row showing key, summary, status and assignee.
- **Behavior**: `category` `new` is To do, `indeterminate` is In progress, `done` is Done; any other value goes to To do. Within a group, rows keep Jira's order. A "Load more" button shows only while `next` is non-null and loads the next page; the list never holds one key twice (a later page overwrites an earlier row with the same key). A load shows the shared ring spinner.

#### Feature: Open and copy
- **Description**: Row actions.
- **Inputs**: a row.
- **Outputs**: browser tab, clipboard.
- **Behavior**: Clicking the row calls `cx.open_url(<site>/browse/<key>)`. A copy control writes the key with `cx.write_to_clipboard`.

#### Feature: Start an agent
- **Description**: A `Solve` button on a row opens the agent popup that the Issues panel uses; the agent picked there starts in a new tab on that ticket, once per space and ticket.
- **Inputs**: a row, the agent picked in Runway's popup from `installedAgents()` (`knownAgents()` filtered to installed with `run`, Claude first, copied from `mods/ship-it-issues/issues.js:189-192`), the popup's "No sandbox" switch, the space.
- **Outputs**: the popup's answer in `shared("docket.pick")` = `{ key, unbound, at }`; a tab named by the key; `shared("docket.tabs")` = `{ "<spaceId>:<key>": "<tabId>" }`.
- **Behavior**: Choice, copied from Issues (`askAgent`, `takePick`, the `PICK` key and the `Solve` button in `mods/ship-it-issues/main.js:19`, `mods/ship-it-issues/main.js:27`, `mods/ship-it-issues/main.js:83-97`, `mods/ship-it-issues/main.js:227`, `mods/ship-it-issues/main.js:237-253`). `main.js` declares `const PICK = "docket.pick"`, and `init` sets `this.pickSeen = shared(PICK)?.at`. Each row has one button with id `ticket-send-to-agent-<key>`, icon `rocket` and label `Solve`. Its click calls `askAgent(row, cx)`: it returns at once while `this.busy` is set; else it sets `this.busy = { key, step: "Listing agents…" }` (the button shows the `loader` icon and that step), lists `installedAgents()` again on every click into `this.agents`, sets `this.pickingAgent` to the row's key and calls `openOverlay({ mod: "runway", kind: "popup", width: 280, height: 78 + Math.max(1, agents.length) * 31, props: { picker: { title: "Solve <key> with", reply: PICK, choices: agents.map((a) => ({ key: a.key, name: a.name, icon: a.icon ?? null, tint: Boolean(a.tint), via: "" })) } } })`. A failed listing calls `notify({ title: "Couldn't list agents", level: "error", timeout: 8000 })`; `this.busy` clears in `finally`. Runway's popup starts nothing: it writes `setShared(reply, { key, unbound, at: Date.now() })` (`mods/runway/main.js:394`). `render` calls `takePick(cx)` first. `takePick` returns when `shared(PICK)` is empty or its `at` equals `this.pickSeen`; else it sets `this.pickSeen = pick.at` (an answer is used once), reads and clears `this.pickingAgent`, finds the listed row with that key and the agent with `pick.key` in `this.agents`. With `pick.unbound` (the "No sandbox" switch) the agent is a copy whose `run` is `["run-agent", "--no-sandbox", ...found.run.filter((a, i) => i > 0 || !/(^|[/\\])run-agent$/.test(a))]`; the listed agent is not changed. It starts only when the row is still listed, the agent is found and `Date.now() - pick.at < 5000`, through `cx.spawn` into the start steps below. A change of space or queue sets `this.pickingAgent = null`, as Issues' `recall` does (`mods/ship-it-issues/main.js:103`). Start: if the map holds a tab ID for `<spaceId>:<key>` that still exists in `spaces()[i].tabs`, run `tab.select {id}` and stop. A rename does not matter because the ID is the key. Otherwise fetch `/rest/api/3/issue/<key>?fields=description,summary`, build the task, snapshot the space's tab IDs, run `tab.new {space, folder, name: key, argv, task}` with `folder` the space's focused pane `cwd` (else `space.folder`), then poll `spaces()` every 200 ms up to 3 s for the one new tab ID and store it. `argv` is built as `ship-it-issues` builds it (`run-agent` shim, Codex `--no-daemon` placed after `--no-sandbox` when present, Copilot `-i`; `mods/ship-it-issues/issues.js:206-213`). If no new tab appears, call `notify({level:"error"})` and store nothing. An ID whose tab is gone is dropped on the next start.

#### Feature: Refresh
- **Description**: The active queue stays current.
- **Inputs**: a 60 s timer, user actions.
- **Outputs**: reloaded first page.
- **Behavior**: Every 60 s, reload the first page only when the panel is shown and `window()?.visible !== false`. A reload keeps already loaded later pages out of the list: it resets to page one and "Load more" works at once after. The backoff deadline applies to the timer and to clicks alike. Errors go to `notify({level: "error"})`; an `auth` error posts once until the next success.

### Capability: Placement
#### Feature: Jira button and Ctrl-Q entry
- **Description**: Open the panel.
- **Inputs**: `my-tabs` button row, `MOD_ITEMS`, `palette`.
- **Outputs**: a Jira button beside Projects; Ctrl-Q `m` then `j`.
- **Behavior**: The button is a `panelButton("docket", "Jira", "mods/docket/docket.svg")`; `"docket"` joins the `enabled` list so the per-space panel memory restores it. `layouts/buvis.json` gets a `docket` block (`{"mod": "docket"}`) in `panel-body`. `MOD_ITEMS` gets `[["j"], "jira", open("docket")]` and `palette` gets `{ "title": "Jira", "command": "mod.open", "args": { "name": "docket" }, "words": "jira tickets queue" }`. (Premise: `mods/my-tabs` is the layout's tab bar and `j` is unused in `MOD_ITEMS`; re-check both at execution, and skip and report if either fails. The idea's wording "beside Runway" is wrong: the Runway button sits in the ship-it strip, not in `my-tabs`.)

## Structural Decomposition

### Repository Structure

```
mods/docket/
├── mod.json            # Maps to: Placement
├── docket.svg          # Maps to: Jira button
├── logic.js            # Maps to: ADF to text, Agent task, Grouped list
├── logic.test.mjs
├── jira.js             # Maps to: Load config, Call Jira, List favourite filters, Search a queue
├── jira.test.mjs
├── queues.js           # Maps to: Per-space queue pick, Start an agent (tab map)
├── main.js             # Maps to: panel UI, Refresh, Open and copy, Start an agent (Solve popup)
└── ui.test.mjs         # queues_, tab_ and panel_ tests, incl. panel_solve_opens_runway_agent_popup_and_starts_the_chosen_agent_once
mods/my-tabs/main.js
mods/prefix/main.js
mods/prefix/mod.json
layouts/buvis.json
tests/window-hidden.test.mjs
AGENTS.local.md
GALLERY.md
```

### Module: docket logic
- **Maps to capability**: Ticket text, Queue panel
- **Responsibility**: Pure functions, no host imports.
- **Exports**: `adfToText(doc)`, `taskFor(ticket)`, `groupIssues(issues)`, `mergeIssues(list, page)`.
- **Location**: `mods/docket/logic.js`
- New symbols: `adfToText`, `taskFor`, `groupIssues`, `mergeIssues`, `logic.test.mjs`, `adf_converts_paragraph_list_code_and_link`, `adf_marks_unsupported_node`, `adf_null_is_empty`, `task_cuts_description_at_6000`, `task_without_description`, `group_orders_todo_progress_done`, `merge_never_duplicates_a_key`, `adf_`

### Module: docket jira
- **Maps to capability**: Jira access
- **Responsibility**: Config, the GET helper, the backoff deadline, the three endpoints. `fetch` and the clock are injected so tests need no network.
- **Exports**: `loadConfig(read)`, `createClient({ config, fetch, now })`, `JiraError`.
- **Location**: `mods/docket/jira.js`
- New symbols: `loadConfig`, `createClient`, `JiraError`, `filterId`, `jira.test.mjs`, `config_missing_token_names_the_file`, `config_missing_site_names_jira_json`, `config_invalid_json_is_not_ok`, `call_sends_basic_auth`, `call_401_says_token_expired_and_names_file`, `call_429_backs_off_60_then_120_then_resets_on_success`, `call_during_backoff_sends_no_request`, `search_uses_filter_jql_and_page_token`, `search_next_is_null_on_last_page`, `search_reads_status_category_and_assignee`
- New symbols: `nextPageToken`, `status.statusCategory.key`, `indeterminate`, `codeBlock`, `hardBreak`

### Module: docket queues
- **Maps to capability**: Queue panel
- **Responsibility**: Read and write `jira-queues.json`; the tab map and new-tab detection.
- **Exports**: `readQueues(read)`, `saveQueue(read, write, spaceId, queue)`, `existingTab(map, spaces, spaceId, key)`, `newTabId(before, after)`.
- **Location**: `mods/docket/queues.js`
- New symbols: `readQueues`, `saveQueue`, `existingTab`, `newTabId`, `queues_`, `queues_save_merges_other_spaces`, `queues_two_spaces_keep_separate_picks`, `queues_unavailable_filter_keeps_id_until_new_pick`, `tab_second_start_selects_original_after_rename`, `tab_closed_allows_fresh_start`, `tab_other_space_opens_own_tab`, `tab_new_id_found_by_diff`

### Module: docket panel
- **Maps to capability**: Queue panel, Placement
- **Responsibility**: The View: picker, list, actions, timer.
- **Exports**: default `Docket` class (a gpui-kit `View`).
- **Location**: `mods/docket/main.js`, `mods/docket/mod.json`, `mods/docket/docket.svg`
- New symbols: `Docket`, `docket.svg`, `docket`, `panel_missing_config_shows_setup_line_and_no_request`, `panel_auth_error_notifies_once`, `panel_refresh_skipped_when_window_hidden`, `panel_load_more_hidden_when_next_is_null`, `panel_refresh_then_load_more_works`, `panel_uses_ring_spinner`
- New symbols: `docket.pick`, `panel_solve_opens_runway_agent_popup_and_starts_the_chosen_agent_once`

### Module: docket wiring
- **Maps to capability**: Placement
- **Responsibility**: The button, key, palette, layout block and notes.
- **Location**: `mods/my-tabs/main.js`, `mods/prefix/main.js`, `mods/prefix/mod.json`, `layouts/buvis.json`, `tests/window-hidden.test.mjs`, `AGENTS.local.md`, `GALLERY.md`

## Dependency Graph

### Foundation Layer (Phase 0)
- **docket logic**: no dependencies.
- **docket jira**: no dependencies.

### Core Layer (Phase 1)
- **docket queues**: Depends on [docket logic]
- **docket panel**: Depends on [docket logic, docket jira, docket queues]

### Integration Layer (Phase 2)
- **docket wiring**: Depends on [docket panel]

## Implementation Phases

### Phase 0: Foundation
**Goal**: Pure logic and the API client, fully tested without a network.

**Tasks**:
- [ ] Write `mods/docket/logic.js` and `logic.test.mjs` (no deps) - Acceptance: `node --test --test-name-pattern "adf_|task_|group_|merge_" mods/docket/logic.test.mjs` passes. Tests: `adf_converts_paragraph_list_code_and_link`, `adf_marks_unsupported_node`, `adf_null_is_empty`, `task_cuts_description_at_6000`, `task_without_description`, `group_orders_todo_progress_done`, `merge_never_duplicates_a_key`.
- [ ] Write `mods/docket/jira.js` and `jira.test.mjs` (no deps) - Acceptance: `node --test --test-name-pattern "config_|call_|search_" mods/docket/jira.test.mjs` passes. Tests: `config_missing_token_names_the_file`, `config_missing_site_names_jira_json`, `config_invalid_json_is_not_ok`, `call_sends_basic_auth`, `call_401_says_token_expired_and_names_file`, `call_429_backs_off_60_then_120_then_resets_on_success`, `call_during_backoff_sends_no_request`, `search_uses_filter_jql_and_page_token`, `search_next_is_null_on_last_page`, `search_reads_status_category_and_assignee`.

**Exit Criteria**: Both test files pass.

### Phase 1: Core
**Goal**: Queue storage, tab tracking and the panel.

**Tasks**:
- [ ] Write `mods/docket/queues.js` (depends on: Phase 0) - Acceptance: tests in `mods/docket/ui.test.mjs` matching `queues_` pass: `queues_save_merges_other_spaces`, `queues_two_spaces_keep_separate_picks`, `queues_unavailable_filter_keeps_id_until_new_pick`, `tab_second_start_selects_original_after_rename`, `tab_closed_allows_fresh_start`, `tab_other_space_opens_own_tab`, `tab_new_id_found_by_diff`.
- [ ] Write `mods/docket/mod.json` first (`"place": "none"`, title `Jira`), then `main.js` and `docket.svg` (depends on: Phase 0, queues) - Acceptance: `herdr-app check mods/docket` exits 0, and `node --test --test-name-pattern "panel_" mods/docket/ui.test.mjs` passes with the herdr, gpui-kit and gpui-base stand-ins (pattern: `tests/window-hidden.test.mjs`): `panel_missing_config_shows_setup_line_and_no_request`, `panel_auth_error_notifies_once`, `panel_refresh_skipped_when_window_hidden`, `panel_load_more_hidden_when_next_is_null`, `panel_refresh_then_load_more_works`, `panel_uses_ring_spinner`, `panel_solve_opens_runway_agent_popup_and_starts_the_chosen_agent_once` (as the Issues test at `mods/runway/ui.test.mjs:710`: the `Solve` click lists agents and opens the `runway` popup with `reply` `docket.pick`; the test then sets `docket.pick` itself, and `takePick` starts the picked agent on the row that asked once, ignores a second call, an answer 5 s old and a row no longer listed, and with `unbound` starts `run-agent --no-sandbox` without changing the listed agent). Premise: `mods/ship-it-issues/issues.js` `installedAgents` and the argv rule, and `askAgent` and `takePick` in `mods/ship-it-issues/main.js`, are the model; copy the behavior, do not import across mods.

**Exit Criteria**: `ui.test.mjs` passes and `herdr-app check mods/docket` exits 0.

### Phase 2: Integration
**Goal**: Reach the panel from the tab bar and Ctrl-Q.

**Tasks**:
- [ ] Wire `mods/my-tabs/main.js`, `layouts/buvis.json`, `mods/prefix/main.js`, `mods/prefix/mod.json` (depends on: Phase 1) - Acceptance: `node --test mods/prefix/palette.test.mjs` passes and `herdr-app check mods/my-tabs` exits 0. Premise: `rg -c 'panelButton\("' mods/my-tabs/main.js` is 1 (the Projects button) and `rg -c '\[\["j"\]' mods/prefix/main.js` finds nothing; if not, skip and report. Read each file again just before editing (other sessions edit this home).
- [ ] Extend `tests/window-hidden.test.mjs` to cover `docket` (depends on: Phase 1) - Acceptance: `node --test tests/window-hidden.test.mjs` passes. Premise: `rg -c "LOADED" tests/window-hidden.test.mjs` is at least 1; the test edit only adds `docket` to its lists.
- [ ] Document in `AGENTS.local.md` (config file locations, the `my-tabs` button, the Ctrl-Q entry) and `GALLERY.md` (Docket is own code, not a gallery mod) (depends on: Phase 1) - Acceptance: `rg -c "jira-cloud-token" AGENTS.local.md` is at least 1 and `rg -c "Docket" GALLERY.md` is at least 1.

**Exit Criteria**: `herdr-app check mods/docket` and `herdr-app check mods/my-tabs` exit 0; the three `node --test` commands in Success Metrics pass; no file under `~/.config/herdr-app` holds a site, email or token (`rg -il "atlassian.net" ~/.config/herdr-app/mods/docket` prints nothing).

## Test Strategy

### Critical Scenarios
- **Happy path**: a filter returns three pages with a Done ticket on page one → Expected: after "Load more" until `next` is null, all keys appear once, Done is grouped last, the button disappears.
- **Edge case**: a saved filter answers 404 → Expected: "Queue unavailable", entry in `jira-queues.json` unchanged until a new pick.
- **Edge case**: start the same ticket twice in one space after renaming its tab → Expected: one `tab.new`, one `tab.select`.
- **Error case**: 429 then a click within 60 s → Expected: no network call, an error notification; the next call after the deadline sends.
- **Error case**: token file missing → Expected: setup line naming the file, zero `fetch` calls.

## Risks

- **`Retry-After` unreadable**: the `fetch` response has no headers, so the fixed 60 to 300 s schedule stands in for Jira's delay. Mitigation: the schedule is one constant in `jira.js`.
- **Network policy or auth header refused by the engine**: `capabilities.network` may block the Jira host (guess: not blocked). Mitigation: the failure surfaces as an `net` error notification, and the first live use is the owner's check outside this PRD.
- **ADF loss**: tables and media degrade to text or `[unsupported: type]`. Mitigation: fixtures in `adf_` tests.
- **Token expiry**: Jira tokens expire within a year. Mitigation: the 401 text names the file.
- **Search API**: `/rest/api/3/search/jql` pages by token. Mitigation: paging uses `next` only.
