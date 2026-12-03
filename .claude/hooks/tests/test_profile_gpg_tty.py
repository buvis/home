"""~/.profile must never export GPG_TTY as the text "not a tty".

In a shell with no terminal, `tty` prints "not a tty" and fails. The profile
once exported that text. `warrant` reports the agent's status to `$GPG_TTY`,
so it wrote the report to a file of that name in the current folder (found
2026-12-01 in two work trees).
"""

import os
import subprocess
from pathlib import Path

import pytest

START, END = "# Use gpg with ssh", "# Lazy-load SSH socket"


def read_gpg_tty_block() -> str:
    """The profile's GPG_TTY lines, closed so that they run on their own."""
    text = (Path.home() / ".profile").read_text(encoding="utf-8")
    return text[text.index(START) : text.index(END)] + "\nfi\n"


@pytest.mark.parametrize(
    ("inherited", "expected"),
    [
        ("not a tty", "__unset__"),
        ("/dev/ttys999", "/dev/ttys999"),
        (None, "__unset__"),
    ],
    ids=["bogus-text-is-dropped", "inherited-device-is-kept", "unset-stays-unset"],
)
def test_shell_without_a_terminal_exports_only_a_device_as_gpg_tty(
    inherited: str | None,
    expected: str,
) -> None:
    env = {"PATH": os.environ["PATH"], "IS_MAC": "true"}
    if inherited is not None:
        env["GPG_TTY"] = inherited
    script = read_gpg_tty_block() + 'printf %s "${GPG_TTY-__unset__}"'
    result = subprocess.run(
        ["bash", "-c", script],
        stdin=subprocess.DEVNULL,
        env=env,
        capture_output=True,
        text=True,
        check=True,
    )
    assert result.stdout == expected
