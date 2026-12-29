#!/bin/sh
# Installs maintenance automations: the hc template, then each job file.
# Usage: install.sh [--dry-run] [--remove <job name>]... <template file> <job file>...
#   --dry-run: the scheduler checks each job and writes nothing; the template is not copied
#     and no job is removed.
#   --remove: deletes that job from the scheduler first (a job that another job replaces).
# Each input is an argument, so that warrant hashes it with the request.
# A job that exists is replaced by its file. The groups of the panel are in
# ~/.local/state/herdr-automations/groups.json and are not written here.
set -eu

# The two variables are for the test, which gives a stand-in scheduler and a temp folder.
cli=${HERDR_AUTOMATIONS_CLI:-/Users/bob/.local/bin/herdr-automations}
templates=${HERDR_TEMPLATES_DIR:-/Users/bob/.config/herdr-core/templates}
jq=/usr/bin/jq
usage() { echo "usage: install.sh [--dry-run] [--remove <job name>]... <template file> <job file>..." >&2; exit 2; }
dry=""
gone=""
if [ "${1:-}" = "--dry-run" ]; then dry=1; shift; fi
while [ "${1:-}" = "--remove" ]; do
  [ $# -ge 2 ] || usage
  gone="$gone $2"
  shift 2
done
[ $# -ge 2 ] || usage
template=$1
shift

# The names of the jobs that the scheduler holds, one in each line.
names() { "$cli" list --json </dev/null | "$jq" -r '.automations[].name'; }

# Gives one job file to the scheduler: put <file> [--dry-run]. The scheduler takes a name that
# it holds only with --original. It reports a refusal as a JSON "problem" with exit 0, so the
# answer is read here: a run that threw it away printed "ok" for six refused jobs (2026-12-29).
# `have` is the list of names at the time of the call: it is read again after the removals.
put() {
  entry=$(cat "$1")
  name=$(printf '%s' "$entry" | "$jq" -r .name)
  if printf '%s\n' "$have" | grep -qxF -- "$name"; then
    answer=$("$cli" put ${2:-} --original "$name" --entry "$entry")
  else
    answer=$("$cli" put ${2:-} --entry "$entry")
  fi
  problem=$(printf '%s' "$answer" | "$jq" -r '.problem // empty') || problem="no JSON answer: $answer"
  [ -z "$problem" ] || { echo "install.sh: $1: $problem" >&2; exit 1; }
}

# Each job is checked before a job is removed or written: a missing file or a refused job
# stops the run with no change.
for file in "$@"; do [ -r "$file" ] || { echo "install.sh: cannot read $file" >&2; exit 1; }; done
have=$(names)
for file in "$@"; do put "$file" --dry-run; done

for name in $gone; do
  if [ -n "$dry" ]; then echo "would remove: $name"; else "$cli" rm "$name" </dev/null >/dev/null; echo "removed: $name"; fi
done
[ -n "$dry" ] || have=$(names)
[ -n "$dry" ] || install -m 0644 "$template" "$templates/$(basename "$template")"
for file in "$@"; do
  [ -n "$dry" ] || put "$file"
  echo "ok: $file"
done
"$cli" list
