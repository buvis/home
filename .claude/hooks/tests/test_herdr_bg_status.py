"""herdr_bg_status: report `working` to herdr only while background tasks run."""

import json
import os
import subprocess
import sys
from pathlib import Path

_SCRIPT = Path(__file__).resolve().parent.parent / "herdr_bg_status.py"
_WORKING = "\x1b]7501;state=working:app=claude-code\x07"
_BLOCKED = "\x1b]7501;state=blocked:app=claude-code\x07"


def _run(payload: str, tty: Path) -> str:
    """Run the hook with GPG_TTY pointing at a temp file standing in for the pty."""
    tty.write_text("")
    fd = os.open(tty, os.O_RDWR)
    try:
        env = {
            **os.environ,
            "HC_TERMINAL_ID": "t1",
            "GPG_TTY": f"/dev/fd/{fd}",
            "PATH": f"{tty.parent}{os.pathsep}{os.environ['PATH']}",
        }
        subprocess.run(
            [sys.executable, str(_SCRIPT)],
            input=payload,
            text=True,
            env=env,
            check=True,
            pass_fds=(fd,),
        )
    finally:
        os.close(fd)
    return tty.read_text()


def test_reports_working_while_background_task_runs(tmp_path: Path) -> None:
    payload = (
        '{"hook_event_name":"Stop","background_tasks":[{"id":"b1","status":"running"}]}'
    )
    assert _run(payload, tmp_path / "tty") == _WORKING


def _stop(*commands: str, session_id: str | None = None) -> str:
    tasks = [
        {"id": f"b{i}", "type": "shell", "status": "running", "command": c}
        for i, c in enumerate(commands)
    ]
    return json.dumps(
        {"hook_event_name": "Stop", "background_tasks": tasks, "session_id": session_id}
    )


def test_reports_blocked_when_only_waiting_for_warrant(tmp_path: Path) -> None:
    payload = _stop("~/bin/warrant wait 20261110-ab12")
    assert _run(payload, tmp_path / "tty") == _BLOCKED


def test_reports_blocked_when_real_work_runs_beside_a_warrant_wait(
    tmp_path: Path,
) -> None:
    payload = _stop("~/bin/warrant wait 20261110-ab12", "uv run pytest")
    assert _run(payload, tmp_path / "tty") == _BLOCKED


def _claude(tmp_path: Path, sessions: list[dict]) -> None:
    cli = tmp_path / "claude"
    response = json.dumps(sessions)
    cli.write_text(
        "#!/bin/sh\n"
        '[ "$*" = "agents --json" ] || exit 2\n'
        f"cat <<'EOF'\n{response}\nEOF\n"
    )
    cli.chmod(0o755)


def test_reports_blocked_for_this_sessions_permission_prompt(tmp_path: Path) -> None:
    _claude(
        tmp_path,
        [
            {
                "sessionId": "session-a",
                "status": "waiting",
                "waitingFor": "permission prompt",
            }
        ],
    )
    payload = _stop("uv run pytest", session_id="session-a")
    assert _run(payload, tmp_path / "tty") == _BLOCKED


def test_approval_in_another_session_leaves_background_work_visible(
    tmp_path: Path,
) -> None:
    _claude(
        tmp_path,
        [
            {
                "sessionId": "session-b",
                "status": "waiting",
                "waitingFor": "permission prompt",
            }
        ],
    )
    payload = _stop("uv run pytest", session_id="session-a")
    assert _run(payload, tmp_path / "tty") == _WORKING


def test_reports_working_on_a_stop_after_the_prompt_closes(tmp_path: Path) -> None:
    _claude(tmp_path, [{"sessionId": "session-a", "status": "busy"}])
    payload = _stop("uv run pytest", session_id="session-a")
    assert _run(payload, tmp_path / "tty") == _WORKING


def test_reports_working_when_the_status_probe_fails(tmp_path: Path) -> None:
    cli = tmp_path / "claude"
    cli.write_text("#!/bin/sh\nexit 2\n")
    cli.chmod(0o755)
    payload = _stop("uv run pytest", session_id="session-a")
    assert _run(payload, tmp_path / "tty") == _WORKING


def test_stays_silent_without_background_tasks(tmp_path: Path) -> None:
    payload = '{"hook_event_name":"Stop","background_tasks":[]}'
    assert _run(payload, tmp_path / "tty") == ""
