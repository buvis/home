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

## Verification

- The source build and Go tests passed. An isolated cron test fired on schedule and skipped before starting an agent. The production login service was running with eight enabled jobs when checked on December 3, 2026.
- A manual GitHub digest wrote an inbox note and advanced its registry cursor. The source Claude schedules were verified paused in the app. The owner confirmed pausing the two original research briefings in ChatGPT.
- The manual web briefing saved a cited report. A separate sandbox probe confirmed that the report directory was writable and both the schedule and template directories were protected.
- Haiku and Codex both covered the main findings from the same 37-commit week in manual tests. Haiku took 15 seconds and Codex took 26 seconds after startup. Codex provided more detail. Its nested sandbox blocked Git in the first test. The existing Seatbelt wrapper and `--no-daemon` worked in a scratch clone. Actual billing and subscription usage were not compared.
- The manual Cricut run saved a gift-tag guide. Direct access to some Cricut help pages failed, so the guide was checked separately against the official tool documentation. Design Space accepted the accompanying SVG in the import preview. No physical test cut was performed.
