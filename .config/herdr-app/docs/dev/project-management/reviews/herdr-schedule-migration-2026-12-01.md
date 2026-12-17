# Herdr schedule migration

Eight recurring jobs are enabled in Herdr on macOS. Seven migrated from Claude and ChatGPT. The existing weekly repository digest remains enabled. The source-built scheduler uses the desktop `hc` backend and a user login service.

| Jobs | Count | Agent and effort |
|---|---:|---|
| Local repository digest | 1 | Claude Haiku 5.5, low |
| GitHub digests for a local knowledge vault | 4 | Claude Sonnet, medium |
| Web research briefings | 2 | Claude Sonnet, medium |
| Cricut Maker 5 project guide | 1 | Claude Sonnet, medium |

## Configuration

- Edit jobs in `~/.local/.config/herdr-automations/automations.yaml`. The plugin configuration directory links to this directory.
- Edit agent commands and model settings in `~/.config/herdr-core/templates/`. All three templates use the existing `run-agent` wrapper and a login shell.
- Run `herdr-automations list` to see upcoming jobs and `herdr-automations history` to see results. Briefings keep their latest successful report under `~/.local/state/herdr-automations/briefings/`.

## Machine scope

Checked on December 11, 2026. The Mac runs all eight configured schedules. The connected `hall` core has no `herdr-automations` process or user service. The installed v0.14.0 scheduler starts `hc run` without `--on`. The v0.15.0 configuration also has no per-job machine target.

**This machine** is the default. **All machines** means one run on this machine and one run on each permanent machine registered with its core at launch. Set a working directory for each remote machine. A relative path starts from that machine's home. Use an agent or template available on each target. Each machine gets its own run record. A missing folder, an unavailable machine, or a failed run leaves the other machines' runs independent. Existing BIM and briefing jobs use the local default.

The target-check build adds **Check targets** to the editor and **Retry** to eligible failed machine results. A check probes the configured directory and agent or template without starting the agent. Each fan-out has an occurrence ID. A retry uses the current job configuration and adds its result to that occurrence for the selected machine. The install is pending Warrant `f63633d3d6a4cec6c06af27e1a0682d2`.

The Automations form exposes machine scope when its scheduler supports it. The local scheduler patch is `mods/automations/scheduler-machine-scope.patch`, based on upstream tag `v0.14.0` (`05e4629`). Rebuild by applying the patch to a clean checkout of that tag, running `go test ./...`, then building the CLI with `go build`. The protected scheduler binary is installed through warrant. One scheduler dispatches the runs. Remote machines need their existing `hc` connection and the job's prerequisites.

## Verification

- On December 12, 2026, the live Cricut run `weekly-cricut-project-1797075072614022000` finished. The archived edition matched the working report byte for byte. It awaits the owner's review.
- Warrant `291ecb6024ccb92eb1ab8f38115ff035` has the two-hour catch-up change for the four Sunday digests.

- The source build and Go tests passed. An isolated cron test fired on schedule and skipped before starting an agent. The production login service was running with eight enabled jobs when checked on December 3, 2026.
- A manual GitHub digest wrote an inbox note and advanced its registry cursor. The source Claude schedules were verified paused in the app. The owner confirmed pausing the two original research briefings in ChatGPT.
- The manual web briefing saved a cited report. A separate sandbox probe confirmed that the report directory was writable and both the schedule and template directories were protected.
- Haiku and Codex both covered the main findings from the same 37-commit week in manual tests. Haiku took 15 seconds and Codex took 26 seconds after startup. Codex provided more detail. Its nested sandbox blocked Git in the first test. The existing Seatbelt wrapper and `--no-daemon` worked in a scratch clone. Actual billing and subscription usage were not compared.
- The manual Cricut run saved a gift-tag guide. Direct access to some Cricut help pages failed, so the guide was checked separately against the official tool documentation. Design Space accepted the accompanying SVG in the import preview. No physical test cut was performed.
