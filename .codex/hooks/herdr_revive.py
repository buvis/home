"""Launch the herdr revive mod hook for Codex session events.

ponytail: exists only because the autopilot codex hook doctor reads a hook
command's last word as its script (an inline `bash -lc '...'` reads as a
missing file). Remove it, and point hooks.json back at
`bash -lc 'exec node "$HOME/.config/herdr-app/mods/revive/revive.mjs" hook'`,
once the doctor port in buvis/agent-plugins intake 00107 ships.
"""

import os

# A login shell, as before, so node resolves through the mise PATH.
os.execvp(
    "bash",
    ["bash", "-lc", 'exec node "$HOME/.config/herdr-app/mods/revive/revive.mjs" hook'],
)
