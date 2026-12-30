#!/bin/bash
# Check the installed local defaults without loading weights or calling a provider.
set -euo pipefail
# Bash-it sources every nonempty */*.bash under its custom directory at login.
for startup in "$HOME"/.config/bash/tests/*.bash; do
  if [[ -s "$startup" ]]; then
    echo "Bash-it would source test $startup at login" >&2
    exit 1
  fi
done
cite() { :; }
about-plugin() { :; }
source "$HOME/.config/bash/plugins/development.plugin.bash"
llama-server() { printf '%s\n' "$*"; }
scripts="$HOME/.agents/skills/use-qwen/scripts"
model=$(awk 'NF && !/^#/ {print; exit}' "$scripts/default-model.txt")
grep -Fxq -- "$model" "$scripts/approved-models.txt"
pi="$HOME/.pi/agent"
jq -e --arg id "$model" '.defaultProvider == "llamacpp8002" and .defaultModel == $id' \
  "$pi/settings.json" >/dev/null || { echo "Pi must default to llamacpp8002/$model" >&2; exit 1; }

check_launch() {
  local id=$1 args
  shift
  args=$(start_qwen "$@")
  [[ " $args " == *" -hf $id "* && " $args " == *" --port 8002 "* && " $args " != *" --alias "* ]]
  jq -e --arg id "$id" '.providers.llamacpp8002 |
    .baseUrl == "http://127.0.0.1:8002/v1" and any(.models[]; .id == $id)' \
    "$pi/models.json" >/dev/null
}
check_launch "$model"
check_launch unsloth/Qwen4-35B-A3B-GGUF:UD-Q4_K_XL qwen4
if start_qwen invalid >/dev/null 2>&1; then exit 1; fi
sandbox=$(mktemp -d)
trap 'rm -rf -- "$sandbox"' EXIT
registry="$sandbox/.agents/skills/use-qwen/scripts"
mkdir -p "$registry"
cp "$scripts/default-model.txt" "$registry/"
: > "$registry/approved-models.txt"
if HOME="$sandbox" start_qwen >/dev/null 2>&1; then
  echo "Launcher accepted an unapproved default" >&2
  exit 1
fi
echo "Pi, start_qwen and the approved default agree on $model. Manual Qwen4 is available."
