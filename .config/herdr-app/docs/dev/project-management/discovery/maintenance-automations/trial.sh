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
case "$job" in
  weekly-awesome-shell|weekly-awesome-claude-code|weekly-awesome-neovim|weekly-superpowers|weekly-cricut-project|useful-local-ai-models|unattended-macos-agent-safety)
    [ "$#" = 1 ] || { echo "trial.sh: use the pinned template" >&2; exit 2; }
    task=$(herdr-automations list --json | jq -er --arg name "$job" '.automations[]|select(.name==$name)|.prompt')
    exec "$HOME/bin/prepare-agent-home" codex node "$HOME/.config/herdr-app/bin/run-briefing.mjs" --trial --codex --model gpt-6.2-sol --effort medium "$task" ;;
esac
template="$dir/$(jq -r .template "$dir/jobs/$job.json").md"
body=$(awk 'n>=2{print} /^---$/{n++}' "$template")
task=$(jq -r .prompt "$dir/jobs/$job.json")
cwd=$(jq -r .repo "$dir/jobs/$job.json")
# Already inside run-agent. Print the result without updating reports, archives or the usage ledger.
if grep -q 'run-briefing.mjs' "$template"; then
  [ "$#" = 1 ] || { echo "trial.sh: use the pinned template" >&2; exit 2; }
  cd "$cwd"
  args=$(sed -n "s/^command:.*run-briefing.mjs \(.*\)'$/\1/p" "$template")
  case "$args" in
    --local) set -- --local ;;
    "--model "*' --effort medium') model=${args#--model }; set -- --model "${model% --effort medium}" --effort medium ;;
    *) echo "trial.sh: unknown briefing template" >&2; exit 1 ;;
  esac
  exec node /Users/bob/.config/herdr-app/bin/run-briefing.mjs --trial "$@" "$body

$task"
fi
model=${2:-$(sed -n 's/^command:.* --model \([a-z0-9.-]*\) .*/\1/p' "$template")}
[ -n "$model" ] || { echo "trial.sh: no model in $template" >&2; exit 1; }
exec hc run --json --bg --cwd "$cwd" --name "trial-$job" --label trial=maintenance -- /bin/sh -lc 'exec /Users/bob/bin/run-agent /Users/bob/.local/bin/claude --settings /Users/bob/.config/herdr-app/mods/automations/briefing-hooks.json --model "$1" --effort medium --permission-mode auto --strict-mcp-config --mcp-config "{\"mcpServers\":{}}" -- "$0"' "$body

$task" "$model"
