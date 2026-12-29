#!/bin/sh
# Starts one maintenance job by hand, as its template would: usage: trial.sh <job name> [model]
# The agent gets the template's instructions and the job's prompt. No scheduler run exists,
# so the hook keeps no copy by run: the report file itself is the result to check.
# The model is the one of the job's template. Give another one (haiku, sonnet) to compare
# the reports of two models: move the report file away between the two runs, so that the
# second run does not read the first report.
set -eu
dir=/Users/bob/.config/herdr-app/docs/dev/project-management/discovery/maintenance-automations
job=$1
template="$dir/$(jq -r .template "$dir/jobs/$job.json").md"
model=${2:-$(sed -n 's/^command:.* --model \([a-z0-9.-]*\) .*/\1/p' "$template")}
[ -n "$model" ] || { echo "trial.sh: no model in $template" >&2; exit 1; }
body=$(awk 'n>=2{print} /^---$/{n++}' "$template")
task=$(jq -r .prompt "$dir/jobs/$job.json")
cwd=$(jq -r .repo "$dir/jobs/$job.json")
exec hc run --json --bg --cwd "$cwd" --name "trial-$job" --label trial=maintenance -- /bin/sh -lc 'exec /Users/bob/bin/run-agent /Users/bob/.local/bin/claude --settings /Users/bob/.config/herdr-app/mods/automations/briefing-hooks.json --model "$1" --effort medium --permission-mode auto --strict-mcp-config --mcp-config "{\"mcpServers\":{}}" -- "$0"' "$body

$task" "$model"
