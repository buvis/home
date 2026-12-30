"""Shared quota checks for the two local Autopilot hosts."""

from __future__ import annotations

import json
import math
import re
import subprocess
import sys
import time
from pathlib import Path
from typing import Any


def registry(*args: str, notice: str = "") -> str:
    cli = Path.home() / ".config/herdr-app/bin/agent-off.mjs"
    result = subprocess.run(
        ["node", str(cli), *args], input=notice, text=True, capture_output=True, timeout=15
    )
    if result.returncode:
        raise ValueError(f"agent availability: {result.stderr.strip()}")
    return result.stdout.strip()


def until(agent: str, model: str) -> float:
    value = registry("until", agent, model)
    return math.inf if value == "never" else int(value) / 1000


def record(agent: str, reset: float, model: str = "-") -> None:
    if time.time() < reset <= 8640000000000:
        registry("record", agent, model, str(math.ceil(reset * 1000)))


def remember(result: Any, model: str) -> None:
    e = result.events
    if result.ok or result.stalled or e.permission_denied:
        return
    if e.api_status == 429 and e.quota_reset is not None:
        record(e.provider, e.quota_reset, model if e.model_limit else "-")
        return
    message = e.error.strip()
    if e.provider == "codex":
        try:
            error = json.loads(message)
        except ValueError:
            error = message
        message = str(error.get("message", "") if isinstance(error, dict) else error)
    if e.provider == "copilot" and re.match(r"You have exceeded your monthly quota", message):
        registry("notice", e.provider, model, notice=message)
    elif e.provider != "copilot" and re.match(
        r"You['’](?:ve (?:hit your (?:usage|weekly|session|opus|sonnet|haiku|fable) limit|"
        r"reached your (?:\w+ )?(?:usage|overage) limit)|re using credits faster than )", message
    ):
        registry("notice", e.provider, model, notice=message)
    elif e.api_status == 429:
        record(e.provider, time.time() + 3600, model if e.model_limit else "-")


class Unavailable(ValueError):
    """The host cannot start within the existing wait budget."""


def wait_open(agent: str, model: str, ap_dir: Path, budget: float) -> None:
    deadline = time.monotonic() + budget
    while True:
        reset = until(agent, model)
        if (ap_dir / "pause-requested").exists():
            raise Unavailable(f"{agent} {model} stopped by operator pause")
        remaining = reset - time.time()
        if remaining <= 0:
            return
        if remaining > deadline - time.monotonic():
            raise Unavailable(f"{agent} {model} unavailable, pause or wait cap reached")
        print(f"{agent} {model}: quota wait, {remaining:.0f}s left", file=sys.stderr)
        time.sleep(min(60, remaining))
