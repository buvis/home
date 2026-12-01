"""Launch moshi-hook for Codex hook events.

ponytail: exists only because the autopilot codex hook doctor reads a hook
command's last word as its script (`... moshi-hook codex-hook` -> missing
~/.codex/codex-hook). Remove it, and point hooks.json back at
`moshi-hook codex-hook`, once the doctor port in
buvis/agent-plugins intake 00107 ships.
"""

import os
from pathlib import Path

BIN = str(Path.home() / ".local" / "bin" / "moshi-hook")
os.execv(BIN, [BIN, "codex-hook"])
