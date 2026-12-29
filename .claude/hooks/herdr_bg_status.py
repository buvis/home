#!/usr/bin/env python3
"""Report background work to herdr-core, with waits for the user taking priority.

Claude Code reports idle/done over OSC 7501 when a turn ends, even with
background shells or agents still running. When the Stop input lists running
background tasks, write a root status report after Claude's turn-end report
lands. Check for an approval at that point. Claude reports "1 shell still running" once
more when its slower Stop hooks end, so a "blocked" is held for some seconds. After that
it stays until the next turn (a finished background task starts one).
"""

import json
import os
import re
import shutil
import subprocess
import sys
import time

# ponytail: fixed delay to land after Claude's own turn-end report; raise if
# herdr still shows idle with background work. Ceiling: a task killed without
# a new turn leaves "working" until the next prompt.
DELAY_S = 0.6
# How long to hold "blocked" from the start of the hook. The hook's own timeout in
# settings.json is 10 s.
HOLD_S = 8
PROBE_S = 1
REPORT = "\x1b]7501;state={state}:app=claude-code\x07"
# A shell task that only waits on a human verdict is not work.
WARRANT_WAIT = re.compile(r"\bwarrant\s+(request|wait)\b")
APPROVAL_PROMPTS = ("permission prompt", "sandbox request")
# The "Required" line of a report's "Call to action" block, unless it says none.
REQUIRED = re.compile(
    r"^\W*Required\b[^:\n]*:(?!\W*none\b)", re.MULTILINE | re.IGNORECASE
)


def asks_the_user(message: str) -> bool:
    _, heading, call = message.rpartition("Call to action")
    return bool(heading and REQUIRED.search(call))


def pick_state(hook_input: dict) -> str | None:
    """A request to the user or a warrant wait needs attention, whatever else runs."""
    if asks_the_user(hook_input.get("last_assistant_message") or ""):
        return "blocked"
    running = [
        t
        for t in hook_input.get("background_tasks") or []
        if t.get("status") in (None, "running", "pending")
    ]
    if not running:
        return None
    if any(WARRANT_WAIT.search(t.get("command") or "") for t in running):
        return "blocked"
    return "working"


def has_approval_prompt(session_id: str) -> bool:
    """Read Claude's live prompt state for the exact session that called Stop."""
    claude = shutil.which("claude")
    if claude is None:
        print("herdr_bg_status: cannot find the Claude CLI", file=sys.stderr)
        return False
    try:
        result = subprocess.run(
            [claude, "agents", "--json"],
            stdin=subprocess.DEVNULL,
            capture_output=True,
            text=True,
            timeout=2,
            check=True,
        )
        sessions = json.loads(result.stdout)
    except (OSError, subprocess.SubprocessError, ValueError) as exc:
        print(
            f"herdr_bg_status: cannot check Claude approval status: {exc}",
            file=sys.stderr,
        )
        return False
    if not isinstance(sessions, list):
        print("herdr_bg_status: expected a list of Claude sessions", file=sys.stderr)
        return False
    return any(
        isinstance(session, dict)
        and session.get("sessionId") == session_id
        and session.get("status") == "waiting"
        and session.get("waitingFor") in APPROVAL_PROMPTS
        for session in sessions
    )


def is_overwritten(terminal: str) -> bool | None:
    """True: Claude's turn-end report is back. None: a new turn runs, or herdr cannot tell."""
    try:
        result = subprocess.run(
            ["hc", "get", terminal, "--json"],
            stdin=subprocess.DEVNULL,
            capture_output=True,
            text=True,
            timeout=2,
            check=True,
        )
        status = json.loads(result.stdout)["status"]
        if status["state"] != "working":
            return status["state"] in ("done", "idle")
        return True if "still running" in (status.get("msg") or "") else None
    except (OSError, subprocess.SubprocessError, ValueError, KeyError, TypeError):
        return None


def write_report(tty_path: str, state: str) -> bool:
    try:
        with open(tty_path, "w") as tty:
            tty.write(REPORT.format(state=state))
    except OSError as exc:
        print(f"herdr_bg_status: cannot write {tty_path}: {exc}", file=sys.stderr)
        return False
    return True


def main() -> None:
    started = time.monotonic()
    terminal = os.environ.get("HC_TERMINAL_ID")
    if not terminal:
        return
    try:
        hook_input = json.load(sys.stdin)
    except ValueError:
        return
    state = (
        pick_state(hook_input) if hook_input.get("hook_event_name") == "Stop" else None
    )
    if state is None:
        return
    # Hooks run without a controlling tty (and the sandbox denies ps), so
    # write to the pty path the login shell exported as GPG_TTY.
    tty_path = os.environ.get("GPG_TTY", "")
    if not tty_path.startswith("/dev/"):
        print(
            "herdr_bg_status: GPG_TTY not set, cannot reach the terminal",
            file=sys.stderr,
        )
        return
    time.sleep(DELAY_S)
    session_id = hook_input.get("session_id")
    if (
        state == "working"
        and isinstance(session_id, str)
        and session_id
        and has_approval_prompt(session_id)
    ):
        state = "blocked"
    if not write_report(tty_path, state) or state != "blocked":
        return
    while time.monotonic() - started < HOLD_S:
        time.sleep(PROBE_S)
        overwritten = is_overwritten(terminal)
        if overwritten is None or (
            overwritten and not write_report(tty_path, "blocked")
        ):
            return


if __name__ == "__main__":
    main()
