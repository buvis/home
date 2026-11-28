# Discovery: Jira workstream queues in Herdr

## Classification

Depth: comprehensive | Date: 2026-11-28

Source: `idea.md` beside this file.

Scores: requirement clarity medium, scope breadth medium, codebase impact medium,
problem complexity high (unknown filter, tenant and access method at intake).

## Problem

The employer's Jira project key spans several workstreams. Today no Herdr panel
shows Jira tickets, so the person leaves Herdr to find the next ticket and
copies its text into an agent by hand. A project key alone cannot say which
tickets belong to the work in a given space. The person needs each space to
show the tickets of its own workstream and to start an agent on a ticket from
there, the way `ship-it-issues` does for GitHub issues.

## Requirements

### Must have

- **Access.** Call the Jira Cloud REST API directly with `fetch` and Basic auth
  (email + API token). There is no helper program and no download.
- **Credentials.** Read the token from `~/.local/secrets/jira-cloud-token`. Read
  the site URL and email from `~/.local/.config/herdr-app/jira.json`. If a file
  is missing or invalid, the panel shows one setup line that names the missing
  file, and it sends no request. Nothing employer-specific goes under
  `~/.config/herdr-app` (that tree is tracked in buvis).
- **Queues are saved Jira filters.** A queue is a filter ID with its name. The
  panel runs JQL `filter = <id>`. The person maintains the workstream rule in
  Jira, not in a local file.
- **Per-space queue pick.** A space with no queue shows a picker that lists the
  person's favourite filters, the same list as Jira's starred filters. The panel
  saves the selected filter ID per space ID beside `jira.json` under
  `~/.local/.config/herdr-app/`. The person can change the queue at any time.
  If the saved filter becomes unavailable, retain its ID and keep "Change
  queue" available. Replace the ID only after the person picks another filter.
- **List.** Each row shows the key, summary, status and assignee. Rows are
  grouped by status category (To do, In progress, Done) in Jira's order, with
  paging and a "Load more" control. Show Done tickets by default whenever
  the selected Jira filter includes them.
- **Open.** A click opens the ticket in the browser. The row can also copy its
  key.
- **Start an agent**, as `ship-it-issues` does. Choose from `knownAgents()`
  (installed only). Open a new tab named by the ticket key in the space's
  current folder (`spaces()[i]` focused pane cwd). The first task holds the key,
  summary, URL and description as plain text, converted from Jira Cloud's ADF.
  Record the launched tab ID for that space and ticket. A second start in the
  same space focuses that tab, even after a rename. Once the tab closes, a
  start opens a fresh tab. Each space can launch its own agent on the ticket.
- **Placement.** A Jira button in `my-tabs` beside Runway, Projects and Notes
  opens it as the right side panel, remembered per space. It also gets a Ctrl-Q
  `m` entry, mirrored in `mods/prefix/mod.json` `palette`.
- **House rules** (`AGENTS.local.md`). Use the shared ring spinner for loads and
  starts. Send errors to `notify({level: "error"})`, not a banner.
- **Refresh.** Refresh the active queue once per minute while both the panel
  and window are visible. User actions can request data immediately. If Jira
  rate-limits requests, honor its retry delay for user actions and refreshes.

### Nice to have

- A text search over the listed rows (local only, no extra request).
- A "Mine" toggle that adds `AND assignee = currentUser()` to the queue JQL.
- More than one queue per space, shown as tabs in the panel.

### Out of scope

- Checkout routing: which repository or worktree a ticket goes to. A queue can
  span repos, and some tickets have no local checkout. This needs its own
  discovery later.
- Writes to Jira: transitions, comments, assignment and creation.
- Jira Server/Data Center and the BIM adapter route.
- MCP, OAuth, and any Node or Python helper program.
- Mapping Herdr agent status to Jira status.

## Constraints

- Mods run in Herdr's JS engine. Use `fetch` and `readTextFile`, not `exec`
  of curl, for the API. The engine is about 12× slower than node, so keep ADF
  conversion and grouping simple and size each page by the page size.
- No prebuilt binaries and no installer scripts (the person's rule).
- This home is not a git repository. Files are tracked in `~/.buvis`, and
  commits go through `~/bin/warrant`. Autopilot cannot run here. Build the PRD
  in an attended session.
- Edit `my-tabs` (a clone), never the shipped `tabs`. Keep the clone chain in
  `AGENTS.local.md` correct.
- The employer approved the personal API token and approved sending ticket
  content to AI agents (Q8).

## Codebase Context

- **Relevant code**: `mods/ship-it-issues/main.js` and `issues.js` (issue
  list, paging with `PAGE`, `knownAgents` pick, tab start, focus on a second
  click, `shared("ship-it.issues")` counts). `mods/my-tabs` holds the panel
  buttons. `mods/prefix/main.js` holds `MOD_ITEMS`, and `mods/prefix/mod.json`
  holds `palette`.
- **Conventions**: the mod is named Docket (`mods/docket/`). Its button is
  labelled Jira. Write `mod.json` before `main.js` with `"place": "none"`. Put pure logic
  (ADF to text, JQL build, grouping) in a separate module with
  `node --test` tests that use the herdr, gpui-kit and gpui-base stand-ins
  (`tests/`, `mods/runway/*.test.mjs`). Pass `herdr-app check`, then
  `herdr-app shot`.
- **Integration points**: the `my-tabs` button row. The prefix `MOD_ITEMS`
  table and the palette mirror (`mods/prefix/palette.test.mjs` fails on drift).
  `tests/window-hidden.test.mjs` covers the new timer. Add an entry to
  `AGENTS.local.md` for the config file locations.
- **Similar implementations**: Mission Control Jira (CiprianSpiridon). It binds
  queues by repo root, uses status-category groups, refreshes every 60 s, pages
  by 50 with a 1,000-issue cap, and never changes status. It was declined in
  `GALLERY.md` because its Node `backend.mjs` helper is needed. The BIM adapter
  (`buvis/pybase/adapters/jira`) targets Server/DC with bearer `token_auth`,
  so it does not fit Cloud.

## Approach

- **Chosen**: Build a new standalone mod that calls the Jira Cloud REST v3
  API with `fetch`. It uses `/rest/api/3/filter/favourite` for the picker,
  `/rest/api/3/search/jql` with `filter = <id>` for rows, and `/rest/api/3/issue/<key>`
  for the description when a start needs it. It reuses the agent-start flow of
  `ship-it-issues`.
- **Why**: There is no new dependency and no helper process. The saved filter
  keeps the workstream rule in Jira. The panel saves the per-space pick
  automatically.
- **Rejected alternatives**:
  - Install Mission Control Jira: it needs a Node helper program, it was
    declined before, and it covers much more than v1 needs.
  - Wrap the BIM adapter through `exec`: it is Server/DC only, it needs a Python
    venv, and a process starts for each refresh.
  - Atlassian MCP: it needs OAuth outside the mod and is hard to call from a
    mod.
  - Queue config mapped to repo roots: the person prefers a pick in the panel.

## Success Criteria

- With valid `~/.local` files, a space with no queue shows the person's
  favourite filters. Select a fixed filter with known ticket keys spanning
  multiple pages, including a Done ticket. Its row is visible by default when
  its page loads. After loading the last page, the list contains all and only
  the expected keys, each exactly once, and "Load more" disappears.
- Two spaces show different queues, and each keeps its pick after a Herdr
  restart. If a saved filter becomes unavailable, opening and dismissing
  "Change queue" preserves its ID. Selecting a replacement updates only that space.
- A click opens the ticket URL in the browser.
- A start opens a tab named by the key in the space's folder. The chosen agent
  gets the key, summary, URL and description. Rename the tab and start the
  same ticket in that space again: the original tab receives focus and no
  agent starts. Starting in a second space opens its own tab. Closing the
  original tab permits a fresh start in the first space.
- With the panel and window visible, the active queue refreshes once per
  minute. Hiding either stops automatic requests. "Load more" works immediately
  after a refresh. If Jira supplies a retry delay, both request paths wait.
- A missing token file shows the setup line, and the panel sends no request.
  A 401 or 403 posts one error notification.
- `herdr-app check` passes. The `node --test` files for the pure logic, the
  prefix palette and window-hidden all pass.

## Risks

- **Search API change**: Atlassian replaced `/rest/api/3/search` with
  `/rest/api/3/search/jql`, which uses token paging (`nextPageToken`, no
  `total`). Check this against the live site in the first task. Base "Load
  more" on the token, not on a total.
- **ADF description**: Rich content (tables, mentions, media) can lose its
  form. Convert paragraphs, lists, code and links. Drop or label the rest,
  and test this with fixtures.
- **Token expiry**: Jira Cloud API tokens now expire (at most one year). A 401
  must say "token expired or invalid" and name the file.
- **Rate limits**: User actions and automatic refreshes can both encounter
  Jira's retry delay. Check both paths.

## Open Questions

None.

## Discovery Log

### Q1: Which Jira and access method should the queue panel use?
**Answer**: Jira Cloud with an API token (email + token, Basic auth). This is
not the BIM instance. The BIM adapter uses bearer `token_auth` (Server/DC
style), so it does not fit as is.

### Q2: What defines one workstream queue?
**Answer**: A saved Jira filter. Each queue is a filter ID with a display name,
queried with JQL `filter = <id>`. The workstream rule is maintained in Jira.

### Q3: How does a space know which queue(s) to show?
**Answer**: The person picks it in the panel, per space. The choice is stored
per space ID. Review clarified that the panel saves the mapping beside
`jira.json` under `~/.local`. A space with no choice shows the picker.

### Q4: What does v1 let you do with a ticket?
**Answer**: List the ticket and open it in the browser. Also start an agent now,
with the ticket as its task, in the space's current folder. Worktree and
checkout routing stays out of v1. The person chose this over the idea's
"pilot browsing first".

### Q5: Where do the site, email and API token live?
**Answer**: In `~/.local` files. The token goes in
`~/.local/secrets/jira-cloud-token`, and the site and email go in
`~/.local/.config/herdr-app/jira.json`. Nothing employer-specific enters
buvis.

### Q6: Where does the queue panel appear?
**Answer**: A Jira button in `my-tabs` beside Runway, Projects and Notes opens
it in the right side panel, remembered per space. It also gets a Ctrl-Q `m`
entry and its palette mirror.

### Q7: What happens when you start an agent on a ticket?
**Answer**: It works like ship-it-issues. The person picks from installed agents
(`knownAgents`). A new tab named by the ticket key opens in the space's current
folder. The task holds the key, summary, URL and description as plain text. A
second click focuses the existing tab and does not start again.

### Q8: Has the employer approved the API token and sending ticket text to agents?
**Answer**: Both are approved.

### Contradiction check
The idea says to pilot browsing before agent launch. In Q4 the person chose to
include agent launch in v1. The later decision wins, and checkout routing stays
deferred as the idea asked.
