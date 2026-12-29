#!/bin/sh
# Installs maintenance automations: the hc template, then each job file.
# Usage: install.sh [--dry-run] <template file> <job file>...
#   --dry-run: the scheduler checks each job and writes nothing; the template is not copied.
# Each input is an argument, so that warrant hashes it with the request.
# A job that exists is replaced by its file. The groups of the panel are in
# ~/.local/state/herdr-automations/groups.json and are not written here.
set -eu

cli=/Users/bob/.local/bin/herdr-automations
dry=""
if [ "${1:-}" = "--dry-run" ]; then dry=1; shift; fi
[ $# -ge 2 ] || { echo "usage: install.sh [--dry-run] <template file> <job file>..." >&2; exit 2; }
template=$1
shift

[ -n "$dry" ] || install -m 0644 "$template" /Users/bob/.config/herdr-core/templates/herdr-maintenance.md
for file in "$@"; do
  entry=$(cat "$file")
  if [ -n "$dry" ]; then "$cli" put --dry-run --entry "$entry" >/dev/null; else "$cli" put --entry "$entry" >/dev/null; fi
  echo "ok: $file"
done
"$cli" list
