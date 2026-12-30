"""Resolve one snapshot per process through the same selector as the shell helpers."""

from __future__ import annotations

import json
import subprocess
from functools import cache
from pathlib import Path


@cache
def roles() -> dict[str, list[str]]:
    selector = Path.home() / ".config/herdr-app/bin/agent-model.mjs"
    result = subprocess.run(["node", str(selector)], text=True, capture_output=True, timeout=15)
    if result.returncode:
        raise ValueError(f"Cannot load agent models: {result.stderr.strip()}")
    return json.loads(result.stdout)


def pair(role: str) -> tuple[str, str]:
    if role not in roles():
        raise ValueError(f"Missing agent model role: {role}")
    model, effort = roles()[role]
    if role.startswith("autocodex.") and not model.startswith("gpt-"):
        raise ValueError(f"{role} requires a GPT model")
    if role.startswith(("claude.", "kiro.", "copilot.")) and effort != "xhigh":
        raise ValueError(f"{role} requires xhigh review effort")
    if role in {"autocodex.review", "autocodex.escalation", "autocodex.opus"} and effort not in {
        "high",
        "xhigh",
    }:
        raise ValueError(f"{role} requires at least high effort")
    if role == "claude.opus" and model != "opus" and not model.startswith("claude-opus-"):
        raise ValueError("Native Opus review requires a Claude Opus model")
    return model, effort
