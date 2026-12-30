"""Run the installed Claude loop with the machine's shared availability check."""

from __future__ import annotations

import os
import re
import sys
import time
from pathlib import Path

import agent_models
import availability


class SlotBlocked(Exception):
    """Leave the installed loop's slot before waiting for a newly reported hold."""


def guarded_loop(base):
    class SharedLoop(base):
        def _launch(self, plan, ap_dir, phase):
            deadline = time.monotonic() + self._int("_AUTOPILOT_LIMIT_WAIT_MAX", 21600)
            self._quota_route = (plan.model, ap_dir / "last-session.log")
            while True:
                availability.wait_open("claude", plan.model, ap_dir, deadline - time.monotonic())
                if phase != "review" or not self.env.get("_AUTOPILOT_REVIEW_SLOTS_DIR"):
                    return super()._launch(plan, ap_dir, phase)
                spawn = self._spawn

                def checked_spawn(*args, **kwargs):
                    if availability.until("claude", plan.model) > time.time():
                        raise SlotBlocked
                    if (ap_dir / "pause-requested").exists():
                        raise availability.Unavailable("review stopped by operator pause")
                    return spawn(*args, **kwargs)

                self._spawn = checked_spawn
                try:
                    return super()._launch(plan, ap_dir, phase)
                except SlotBlocked:
                    if time.monotonic() >= deadline:
                        raise availability.Unavailable("Claude review wait cap reached") from None
                finally:
                    self._spawn = spawn

        def _decide_limit_wait(self, decision, reset):
            model = "-"
            if route := getattr(self, "_quota_route", None):
                from cli import usage_limit

                selected, log = route
                tail = usage_limit._read_tail(log)
                for info in usage_limit._rate_limit_infos(tail[0] if tail else ""):
                    if info.get("status") == "rejected" and info.get("resetsAt") == reset:
                        model = selected if info.get("limit_kind") == "model" else "-"
            availability.record("claude", reset, model)
            return super()._decide_limit_wait(decision, reset)

    return SharedLoop


def configure_claude(routing, env: dict[str, str]) -> None:
    """Supply defaults before upstream chooses its phase, promotion, rework and cap."""
    sonnet, effort = agent_models.pair("autoclaude.sonnet")
    opus, opus_effort = agent_models.pair("autoclaude.opus")
    for tier, model in (("sonnet", sonnet), ("opus", opus)):
        if not re.fullmatch(rf"claude-{tier}-[0-9][a-z0-9.-]*\[1m\]", model):
            raise ValueError(f"Autopilot requires a 1M Claude {tier} model: {model}")
    if effort != opus_effort:
        raise ValueError("Autopilot uses one coordinator effort across both model tiers")
    routing.SONNET, routing.OPUS = sonnet, opus
    env.setdefault("_AUTOPILOT_COORDINATOR_EFFORT", effort)


def guarded_spawn(runner):
    prompt = dispatch_prompt(runner.DEFAULT_PROMPT)

    def spawn(model, effort, *, env, **kwargs):
        # The plugin's built-in fallback is a fixed Sonnet version, even on Opus.
        fallback = env.get("_AUTOPILOT_FALLBACK_MODEL", agent_models.pair("autoclaude.sonnet")[0])
        if fallback == model or ("opus" in model and "opus" not in fallback):
            fallback = ""
        if fallback and availability.until("claude", fallback):
            fallback = ""
        return runner.spawn(
            model,
            effort,
            prompt=prompt,
            env={**env, "_AUTOPILOT_FALLBACK_MODEL": fallback},
            **kwargs,
        )

    return spawn


def dispatch_prompt(prompt: str) -> str:
    """Pass the same snapshot to the coordinator for isolated nested dispatches."""
    names = (
        "helper.haiku",
        "helper.sonnet",
        "helper.opus",
        "helper.codex",
        "helper.copilot",
        "helper.gemini",
        "visual.standard",
        "visual.deep",
        "independent.standard",
        "independent.deep",
        "autocodex.review",
        "claude.opus",
        "kiro.opus",
        "copilot.opus",
    )
    pairs = ", ".join(f"{name} = {' '.join(agent_models.pair(name))}" for name in names)
    return (
        prompt + "\nLoad ~/.claude/AGENTS.md. For worker and reviewer dispatch, use these "
        "host defaults unless the task requires a specific setting. Where the workflow "
        "already permits it, prefer visual roles on Copilot for UI work and independent "
        "roles on Kiro for second opinions. Never replace mandatory reviewers or add "
        "dispatches for variety. Preserve tier, family, "
        "effort floors, guards, review evidence and explicit overrides. Pass both model "
        "and effort when supported. Use the matching ~/.agents/skills/use-*/scripts "
        "launcher when it supports the required guards and flags. " + pairs + "."
    )


def main(root: Path, verb: str) -> int:
    sys.path.insert(0, str(root))
    from cli import loop

    if verb not in {"loop", "review-once"}:
        raise ValueError(f"unknown loop command {verb}")
    configure_claude(loop.routing, os.environ)
    availability.registry("sync")
    spawn = guarded_spawn(loop.runner)
    host = guarded_loop(loop.Loop)(spawn_fn=spawn)
    try:
        return host.run_once() if verb == "review-once" else host.run()
    except (OSError, ValueError):
        host._teardown()
        raise


if __name__ == "__main__":
    try:
        raise SystemExit(main(Path(sys.argv[1]), sys.argv[2]))
    except (OSError, ValueError) as error:
        print(f"autoclaude: {error}", file=sys.stderr)
        raise SystemExit(1) from error
