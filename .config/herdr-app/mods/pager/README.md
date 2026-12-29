# Pager

Herdr owns the presence probes, notification routing, and ntfy client here.
No Claude hooks or settings are needed by the migrated sender.

The selected layout must load `pager`. It sends desktop notifications while
present, or phone notifications after more than 300 seconds idle, while the
screensaver runs, or when the lid angle is below 70 degrees. Failed deliveries
use the existing bounded retries in `main.js`.

A blocked helper of an agent that still works notifies only after 5 minutes.
The plan runner's sessions notify at once.

`python3 -B mods/pager/sender.py --presence` runs the same probes and prints
them as JSON without notifying (`"channel": "desktop"` means present). The
`reaper` mod uses it, so both mods agree on when you are away.

## Credentials

The mod reads `~/.local/secrets/ntfy-credentials`: one line, HTTP Basic
credentials in `username:password` form. sysup and `~/.claude/hooks/notify.py`
read the same file, so a new password goes in one place. Only `~/.local` is
carried to a new machine. Keep the file mode `0600` and never put it in
dotfiles. An empty file is supported for servers that deliberately allow
anonymous publishing.

The server and topic are constants in `notifications.py`. `NTFY_URL` and
`NTFY_TOPIC` environment variables override them. A missing credentials file
fails phone delivery without logging or falling back to Claude files. Desktop
delivery does not need the file.

## Machine dependencies

Python 3.10+, macOS `ioreg` and `pgrep`, `terminal-notifier`, mise, and a
mise-managed `pipx:pybooklid` installation with supported lid-sensor hardware.
The sender reports failure if the lid sensor cannot be read; this migration
does not add support for other operating systems or hardware.

Runtime delivery and presence diagnostics stay in `data/pager/`, outside this
mod. Keep that directory out of dotfiles.

## Verification

From the Herdr config directory:

```sh
python3 -B -m unittest discover -s mods/pager
herdr-app check mods/pager
```

Tests mock notifications and do not send messages. The import regression check
blocks reads under `.claude` to detect accidental reintroduction of that dependency.
