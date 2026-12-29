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

cli=/Users/bob/.local/bin/herdr-automations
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

# The job files are read before a job is removed: a missing file stops the run with no change.
for file in "$@"; do [ -r "$file" ] || { echo "install.sh: cannot read $file" >&2; exit 1; }; done
for name in $gone; do
  if [ -n "$dry" ]; then echo "would remove: $name"; else "$cli" rm "$name" </dev/null >/dev/null; echo "removed: $name"; fi
done
[ -n "$dry" ] || install -m 0644 "$template" "/Users/bob/.config/herdr-core/templates/$(basename "$template")"
for file in "$@"; do
  entry=$(cat "$file")
  if [ -n "$dry" ]; then "$cli" put --dry-run --entry "$entry" >/dev/null; else "$cli" put --entry "$entry" >/dev/null; fi
  echo "ok: $file"
done
"$cli" list
