#!/bin/sh
# Starts one maintenance job by hand, as the template would: usage: trial.sh <job name>
# The agent gets the template's instructions and the job's prompt. No scheduler run exists,
# so the hook keeps no copy by run: the report file itself is the result to check.
set -eu
dir=/Users/bob/.config/herdr-app/docs/dev/project-management/discovery/maintenance-automations
job=$1
body=$(awk 'n>=2{print} /^---$/{n++}' "$dir/herdr-maintenance.md")
task=$(jq -r .prompt "$dir/jobs/$job.json")
cwd=$(jq -r .repo "$dir/jobs/$job.json")
exec hc run --json --bg --cwd "$cwd" --name "trial-$job" --label trial=maintenance -- /bin/sh -lc 'exec /Users/bob/bin/run-agent /Users/bob/.local/bin/claude --settings /Users/bob/.config/herdr-app/mods/automations/briefing-hooks.json --model sonnet --effort medium --permission-mode auto --strict-mcp-config --mcp-config "{\"mcpServers\":{}}" -- "$0"' "$body

$task"
