# Copyright 2026
"""Herdr starts a command directly, without the interactive shell's Codex alias."""

from pathlib import Path

import pytest


def test_codex_handoff_uses_one_seatbelt_and_keeps_approval_prompts() -> None:
    rules = (Path.home() / ".claude/AGENTS.md").read_text(encoding="utf-8")
    handoff = rules.split("**Gate 2,", 1)[1].split("**Gate 3,", 1)[0]
    command = (
        "~/bin/run-agent codex --no-daemon "
        "--sandbox danger-full-access --ask-for-approval on-request"
    )
    if f"`{command}`" not in handoff:
        pytest.fail(f"Use `{command}` to prevent nested Seatbelt (exit 71).")


def test_workflow_handoff_gets_its_own_tab_in_the_checkout_space() -> None:
    rules = (Path.home() / ".claude/AGENTS.md").read_text(encoding="utf-8")
    gate = rules.split("**Gate 2,", 1)[1].split("**Gate 3,", 1)[0]
    launch = gate.split("`hc run ", 1)[1].split("`", 1)[0]
    for flag in ("--outlive-parent", "--label herdr.space=", "--label herdr.tab="):
        assert flag in launch
    assert "--label buvis.step=" in gate
