"""Exercise the actual installed Autopilot phase selector without launching an agent."""

import sys

import pytest

import agent_models
import driver
import guard_loop


def test_autoclaude_uses_the_shared_pair_without_losing_phase_policy(tmp_path, monkeypatch):
    monkeypatch.syspath_prepend(str(driver.skill_root()))
    from cli import routing

    route = getattr(sys.modules.get("adapter"), "_SOURCE_ROUTE", routing.route)
    for tier in ("OPUS", "SONNET"):
        monkeypatch.setattr(routing, tier, getattr(routing, tier))
    monkeypatch.setattr(
        agent_models,
        "roles",
        lambda: {
            "autoclaude.sonnet": ["claude-sonnet-9[1m]", "medium"],
            "autoclaude.opus": ["claude-opus-9[1m]", "medium"],
        },
    )
    env = {"_AUTOPILOT_EFFORT_REVIEW": "high"}
    guard_loop.configure_claude(routing, env)
    for phase, tier, effort in (
        ("build", "sonnet", "medium"),
        ("done", "sonnet", "medium"),
        ("review", "opus", "high"),
        ("unknown", "opus", "xhigh"),
    ):
        selected = route(phase, tmp_path, env)
        assert selected.model == f"claude-{tier}-9[1m]"
        assert selected.effort == effort
    env["_AUTOPILOT_COORDINATOR_EFFORT"] = "low"
    guard_loop.configure_claude(routing, env)
    assert route("build", tmp_path, env).effort == "low"


def test_rejects_small_context(monkeypatch):
    monkeypatch.setattr(agent_models, "pair", lambda role: ("claude-sonnet-9", "low"))
    with pytest.raises(ValueError, match="1M"):
        guard_loop.configure_claude(None, {})


@pytest.mark.parametrize(
    "role,model",
    [
        ("autocodex.review", "gpt-current"),
        ("autocodex.escalation", "gpt-current"),
        ("autocodex.coordinator", "opus"),
        ("copilot.opus", "claude-opus-9"),
    ],
)
def test_rejects_invalid_provider_or_effort(monkeypatch, role, model):
    monkeypatch.setattr(agent_models, "roles", lambda: {role: [model, "low"]})
    with pytest.raises(ValueError):
        agent_models.pair(role)


def test_loop_and_review_once_pass_role_snapshot_to_installed_runner(monkeypatch, tmp_path):
    root = driver.skill_root()
    monkeypatch.syspath_prepend(str(root))
    from cli import loop

    for key in ("SONNET", "OPUS"):
        monkeypatch.setattr(loop.routing, key, getattr(loop.routing, key))
    for key in ("_AUTOPILOT_COORDINATOR_EFFORT", "_AUTOPILOT_FALLBACK_MODEL"):
        monkeypatch.delenv(key, raising=False)
    monkeypatch.setattr(guard_loop.availability, "registry", lambda *args: "")
    monkeypatch.setattr(
        loop.runner,
        "spawn",
        lambda *args, prompt, **kwargs: loop.runner.prompt_for(tmp_path, prompt),
    )

    class FakeLoop:
        def __init__(self, spawn_fn):
            self.spawn = spawn_fn

        def run(self):
            return self.spawn("claude-opus-5[1m]", "low", env={})

        run_once = run

    monkeypatch.setattr(loop, "Loop", FakeLoop)
    for verb in ("loop", "review-once"):
        prompt = guard_loop.main(root, verb)
        assert prompt.startswith(loop.runner.DEFAULT_PROMPT)
        assert loop.runner.LOOP_SUFFIX in prompt
        for role in (
            "helper.codex",
            "autocodex.review",
            "kiro.opus",
            "copilot.opus",
            "visual.deep",
            "independent.standard",
        ):
            assert role + " = " + " ".join(agent_models.pair(role)) in prompt


def test_autopilot_cannot_fall_back_to_a_held_or_weaker_model(monkeypatch):
    from types import SimpleNamespace

    runner = SimpleNamespace(
        DEFAULT_PROMPT="test",
        spawn=lambda *args, env, **kw: env["_AUTOPILOT_FALLBACK_MODEL"],
    )
    spawn = guard_loop.guarded_spawn(runner)
    opus = agent_models.pair("autoclaude.opus")[0]
    assert spawn(opus, "low", env={}) == ""
    env = {"_AUTOPILOT_FALLBACK_MODEL": "claude-opus-8[1m]"}
    monkeypatch.setattr(guard_loop.availability, "until", lambda *args: 0)
    assert spawn(opus, "low", env=env) == "claude-opus-8[1m]"
    monkeypatch.setattr(guard_loop.availability, "until", lambda *args: 300)
    assert spawn(opus, "low", env=env) == ""
