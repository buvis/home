# Automated agent starts, 2026-12-30

The planner kept refusals in one checkout. Resume could forget them. A judge
could fail before a worker even ran. The scheduler already had a local quota
log. Guarded starts now use that log and the sidebar marks. A record
contains the account or model key, observation time, reset and optional job
name. Keep prompts and session content out of the log.

| Entry point | Who checks availability and chooses the next route |
| --- | --- |
| Herdr Notes, plan-run, parallel steps | The runner checks workers and Dredd before dispatch. It shares rejections with other checkouts and preserves the configured level. |
| PRD step | Codex can take one gate after drive-autopilot verifies the target. Other Claude slash commands wait. |
| Scheduled briefings, maintenance and retries | The existing recovery code uses the same log. Only jobs with an equivalent route can switch. |
| Autoclaude, autopilot loop and review-once | The local shell adapter wraps the installed loop. It checks Claude before launch and shares the loop's rejected reset. |
| Autocodex | The coordinator checks Codex. The review driver checks each approved backend, keeps the required provider and verifies evidence. |
| drive-autopilot, fresh handoffs, native subagents | Shared instructions require a check and a report of a rejection. The Claude, Codex and Copilot helper scripts enforce the preflight when the local checker is installed. A held helper returns 75 to its caller. |

## Boundaries

The two batch hosts have different time, budget, review and recovery rules.
They wait within their configured caps. Do not start a different queue or
change model family to evade a cap. A pause or permission denial stops dispatch.

The generic run-agent sandbox, manual Runway clicks and direct CLI commands
do not select substitutes. In-process native subagents rely on their caller
following the dispatch instructions. Direct calls into a plugin cache bypass
the shell adapter. Keep the installed package and the frozen repository intact.
The independent OVCAQ runner has its own tracked work in PRD 00072.

Use `bin/agent-off.mjs list` for current holds. A Claude reset from a session
record is numeric. A Copilot monthly refusal without a time uses the start
of the next UTC month. The planner uses its existing one-hour estimate for
unrecognized reset times. Scheduled failures without a known reset still
require inspection. See [the planner rules](../../../plan-runner.md).
