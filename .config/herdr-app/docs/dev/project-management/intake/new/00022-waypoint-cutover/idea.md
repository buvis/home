# Waypoint cutover: serve from this machine, then retire the copies here

Status: intake, not yet specced. Recorded 2026-12-27.

## Idea (from the user)

On 2026-12-27 the user asked for the logic of the Plan panel (`mods/tab-notes`) as a CLI in
buvis/gems, with a `serve` command and a Svelte web app for the iPhone. The purpose: see the
plans of all worktrees and answer the decisions of agents away from the computer. The gems part
is specced: gems intake 00286 and gems PRDs 00286 to 00296 (tool name `waypoint`). This item
holds the part that belongs to this home. It has two phases, and each waits for gems.

## Phase 1: run the server

Start when the gems release holds PRDs 00286 to 00290 (decisions, server, web inbox).

1. Settings in `~/.config/buvis/buvis-waypoint.yaml`:
   - `decision_store`: the store of `bin/decision-inbox.mjs`
     (`${XDG_STATE_HOME:-~/.local/state}/herdr-app/decisions.sqlite`), so that the web app and
     the Herdr panel show the same questions.
   - `allowed_hosts`: the name of this machine in the private network. A value for one machine
     only goes to `~/.local/.config/buvis/buvis-waypoint.yaml`.
2. A login service that runs `~/bin/run-agent waypoint serve`. The server refuses to start
   outside the sandbox on a machine that has the launcher.
3. Hand-off to the user: put the port on the private network (`tailscale serve`), open the page
   on the iPhone, type the token of `waypoint token show`, add the page to the home screen.
4. The user's check on the iPhone. No test in gems has a device, so this is the first real run:
   - the reply field stays above the keyboard;
   - a reply reaches a waiting agent;
   - after a reply the app stays in the same project.

### Answers from the phone, for every kind of agent

Decided by the user 2026-12-27: ntfy only links to the waypoint page and carries no answers
("option 2, but must work with any kind of agent"). Rejected: answer buttons in ntfy, and ntfy
replies typed into a terminal. The rest of this section is an agent's design, not yet built.

Why it is needed (measured 2026-12-27): 8 agents were blocked and the decision inbox was empty.
No rule in `~/.claude/AGENTS.md` names the inbox, so agents ask on their own screen. Waypoint
shows such a session as "is blocked" and cannot answer it. Without this part, the web inbox
stays almost empty.

1. **Rule, not hook.** Claude, Codex, Copilot, Kiro and Pi all load `~/.claude/AGENTS.md`, so the
   rule goes there: before a question to the person, run
   `python3 -B ~/.config/herdr-app/mods/pager/sender.py --presence`. With `"channel": "phone"`,
   ask through the decision inbox, not with the agent's own question tool, then end the turn.
   The presence command works in the agent sandbox (run there 2026-12-27). The file had 8 bytes
   left below its limit of 32 KiB on that day: shorten other text first.
2. **Push.** `mods/pager` reads the pending requests and sends one push for each new one, by its
   presence rule: the title, the start of the question, and the ntfy click address
   `<waypoint address>/decision/<id>` (the route of gems PRD 00290).
3. **Wake.** `decision wait` ends after 120 seconds at most, and a loop of waits costs a turn each
   time. So the pager wakes the agent when its request is answered or dismissed: it sends one
   fixed line with the request id to the terminal on record, only while its agent is idle. The
   line tells the agent to read the request. Never put the reply or other text of the store in
   it: agents can write the store, and the pager runs outside the sandbox. Check that the id is
   a UUID. The agents' relay keeps its refusal (`check_typing` in `~/bin/hc-relay`).
4. **Net.** An agent that asks on its own screen all the same, and every permission prompt, keeps
   today's push, with the text of the question when the agent reports it (`status.msg` of
   `hc get`). The answer goes through Moshi and wicket. Waypoint never answers a permission.

Check, once for each kind of agent (Claude, Codex, Copilot, Kiro, Pi): with the person away, the
agent asks; the push arrives; its link opens the question; the reply wakes the agent; the agent
goes on with that reply. Check also that `bin/close-finished.mjs` does not close a session that
waits for a reply.

Open: the link from ntfy opens in Safari, and a page on the home screen can have a login of its
own. Try it on the iPhone.

## Phase 2: one implementation

Start when gems PRD 00296 is done. The plan format, the decision store and the wait check then
exist twice. Move one caller at a time, each with its tests:

- `bin/plan.mjs` to the `waypoint` plan commands: the agents' rule in `~/.claude/AGENTS.md`,
  `docs/worktree-plan.md`, the guide docs.
- `bin/decision-inbox.mjs` to `waypoint decision`: the pager copy, `bin/pocket.mjs`, the
  Needs-you panel.
- The Plan panel (`mods/tab-notes`): keep the view. Decide whether its parser stays or the panel
  reads `waypoint view --json` (a process for each render costs time; the host runs script about
  12 times slower than node).
- The plan runner (`bin/plan-run.mjs`, `lib/plan-runner`) stays here. Waypoint reads its
  `status --json` and sends its five orders. It does not run steps.

## Not in this item

- A change of the gems PRDs.
- A reply into a terminal from the web, the start of a session or of a runner from the web,
  remote machines, the Runway and Ship panels in the web app. Nobody asked for these.
