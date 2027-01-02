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


def test_unanswered_choices_survive_the_final_handoff() -> None:
    rules = (Path.home() / ".claude/AGENTS.md").read_text(encoding="utf-8")
    report = rules.split("## Final report and decisions", 1)[1].split("\n## ", 1)[0]
    audit = next(line for line in report.splitlines() if "every question" in line)
    for requirement in ("picker", "answered", "withdrawn", "pending", "user evidence"):
        assert requirement in audit
    pending = next(line for line in report.splitlines() if "Re-ask" in line)
    assert "`Required`" in pending and "Decide:" in pending
    assert "never `Required: none`" in pending


def test_plan_reviews_account_for_runway_items_missing_from_the_plan() -> None:
    rules = (Path.home() / ".claude/AGENTS.md").read_text(encoding="utf-8")
    plan = rules.split("### Worktree plan", 1)[1].split("\n## ", 1)[0]
    for requirement in ("every Runway item", "PRD", "intake", "spec", "open step", "reason"):
        assert requirement in plan


def test_required_actions_and_reminders_retain_the_steps() -> None:
    rules = (Path.home() / ".claude/AGENTS.md").read_text(encoding="utf-8")
    gate = rules.split("**Gate 2,", 1)[1].split("**Gate 3,", 1)[0]
    required = next(
        line for line in rules.splitlines() if line.startswith("  - `Required`")
    )
    if "Say a step once" in gate or "Handing work to the user" not in gate:
        pytest.fail("Gate 2 must apply the hand-off rules to repeated requests.")
    if "full numbered steps" not in required or "reminders" not in required:
        pytest.fail("Required must still explain how to act on a reminder.")


@pytest.mark.parametrize(
    "requirements",
    [
        ("How?", "first request", "never grants approval"),
        ("terminal commands", "terminal and folder", "no placeholders"),
        ("read-only command", "what to check", "link alone"),
        ("exact reply", "where to enter it", "keys to press"),
        ("expected result", "when to stop", "verify next"),
        ("Simplified Technical English", "one instruction", "20 words"),
    ],
)
def test_first_request_explains_how_to_act(requirements: tuple[str, ...]) -> None:
    rules = (Path.home() / ".claude/AGENTS.md").read_text(encoding="utf-8")
    handoff = rules.split("## Handing work to the user", 1)[1].split("\n## ", 1)[0]
    if not any(
        all(term.lower() in item for term in requirements)
        for item in handoff.lower().split("\n- ")
    ):
        pytest.fail(f"Missing hand-off guidance for {requirements}")
