import time
from pathlib import Path
from unittest.mock import Mock

import pytest

import availability
import driver
import guard_loop


def test_claude_loop_shares_reset_and_skips_next_launch(tmp_path: Path) -> None:
    launch = Mock()

    class Base:
        _launch = launch
        _decide_limit_wait = Mock()

        def _int(self, name, default):
            return 0

    host = guard_loop.guarded_loop(Base)()
    host._decide_limit_wait({}, int(time.time()) + 600)
    with pytest.raises(availability.Unavailable):
        host._launch(Mock(model="claude-opus-5[1m]"), tmp_path, "review")
    launch.assert_not_called()


def test_codex_failure_holds_only_the_named_model(tmp_path: Path) -> None:
    event = driver.Events("codex")
    event.accept(b'''{"type":"turn.failed","error":{"message":"You've hit your usage limit for gpt-test"}}''')
    availability.remember(driver.Result(1, tmp_path / "log", event, False), "gpt-test")
    assert availability.until("codex", "gpt-test") > time.time()
    assert not availability.until("codex", "gpt-other")


def test_copilot_quota_is_shared_across_models(tmp_path: Path) -> None:
    event = driver.Events("copilot")
    event.accept(b'{"type":"session.error","data":{"errorType":"quota","message":"You have exceeded your monthly quota"}}')
    availability.remember(driver.Result(1, tmp_path / "log", event, False), "claude-opus")
    assert availability.until("copilot", "gpt-test") > time.time()


def test_pause_during_shared_wait_prevents_launch(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    availability.record("codex", time.time() + 120)
    monkeypatch.setattr(time, "sleep", lambda _: (tmp_path / "pause-requested").touch())
    with pytest.raises(availability.Unavailable):
        availability.wait_open("codex", "gpt-test", tmp_path, 200)


def test_wait_for_first_available_reviewer(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("AUTOCODEX_ANTHROPIC_BACKENDS", "kiro,claude")
    holds = {"kiro": time.time() + 300, "claude": time.time() + 60}
    monkeypatch.setattr(availability, "until", lambda agent, model: holds.get(agent, 0))
    monkeypatch.setattr(time, "sleep", lambda _: holds.pop("claude"))
    run = Mock(return_value=driver.Result(0, tmp_path / "ok", driver.Events("claude", success=True), False))
    monkeypatch.setattr(driver, "run_process", run)
    driver.run_reviewer("review", tmp_path / "out", "opus", tmp_path, "claude")
    assert run.call_args.kwargs["provider"] == "claude"


def test_installed_loop_preserves_model_only_reset(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    import json
    monkeypatch.syspath_prepend(str(driver.skill_root()))
    monkeypatch.setenv("GIT_COMMITTER_NAME", "test")
    from cli import loop

    reset = int(time.time()) + 600
    info = {"status": "rejected", "limit_kind": "model", "resetsAt": reset}
    event = {"type": "rate_limit_event", "rate_limit_info": info}
    (tmp_path / "last-session.log").write_text(json.dumps(event))
    spawn = Mock()
    host = guard_loop.guarded_loop(loop.Loop)(cwd=tmp_path, env={}, spawn_fn=spawn)
    host._cleanup_orphans = Mock()
    host._launch(Mock(model="claude-opus-5[1m]"), tmp_path, "build")
    assert host._limit_wait_for(tmp_path, {"signal": "continue"})
    assert availability.until("claude", "opus") == reset
    assert availability.until("claude", "sonnet") == 0
    spawn.assert_called_once()


def test_hold_during_slot_wait_releases_slot_before_waiting(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.syspath_prepend(str(driver.skill_root()))
    monkeypatch.setenv("GIT_COMMITTER_NAME", "test")
    from cli import loop

    events = []
    holds = {}

    def acquire(*args, **kwargs):
        if not events:
            holds["claude"] = time.time() + 120
        events.append("acquire")
        return tmp_path

    def sleep(seconds):
        events.append("sleep")
        holds.clear()

    monkeypatch.setattr(loop.wave_slots, "acquire", acquire)
    monkeypatch.setattr(loop.wave_slots, "release", lambda *_: events.append("release"))
    monkeypatch.setattr(availability, "until", lambda agent, model: holds.get(agent, 0))
    monkeypatch.setattr(time, "sleep", sleep)
    spawn = Mock(side_effect=lambda *a, **k: events.append("spawn"))
    env = {"_AUTOPILOT_REVIEW_SLOTS_DIR": str(tmp_path)}
    host = guard_loop.guarded_loop(loop.Loop)(cwd=tmp_path, env=env, spawn_fn=spawn)
    host._cleanup_orphans = Mock()
    host._launch(Mock(model="opus"), tmp_path, "review")
    assert events == ["acquire", "release", "sleep", "acquire", "spawn", "release"]


def test_last_reviewer_rejected_waits_for_earliest_eligible_route(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("AUTOCODEX_ANTHROPIC_BACKENDS", "kiro,copilot,claude")
    holds = {"copilot": time.time() + 900, "claude": time.time() + 1200}
    monkeypatch.setattr(availability, "until", lambda agent, model: holds.get(agent, 0))
    monkeypatch.setattr(availability, "remember", lambda *_: holds.update(kiro=time.time() + 60))
    monkeypatch.setattr(time, "sleep", lambda _: holds.pop("kiro"))
    failed = driver.Events("kiro", api_status=429, error="quota")
    good = driver.Events("kiro", success=True, models={"claude-opus-5.5"}, efforts={"xhigh"})
    run = Mock(side_effect=[driver.Result(1, tmp_path / "bad", failed, False),
                            driver.Result(0, tmp_path / "ok", good, False)])
    monkeypatch.setattr(driver, "run_process", run)
    assert driver.run_reviewer("review", tmp_path / "out", "opus", tmp_path, "claude").ok
    assert [call.kwargs["provider"] for call in run.call_args_list] == ["kiro", "kiro"]


def test_slot_pause_releases_without_dispatch(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.syspath_prepend(str(driver.skill_root()))
    monkeypatch.setenv("GIT_COMMITTER_NAME", "test")
    from cli import loop

    def acquire(*args, **kwargs):
        (tmp_path / "pause-requested").touch()
        return tmp_path

    release, spawn = Mock(), Mock()
    monkeypatch.setattr(loop.wave_slots, "acquire", acquire)
    monkeypatch.setattr(loop.wave_slots, "release", release)
    env = {"_AUTOPILOT_REVIEW_SLOTS_DIR": str(tmp_path)}
    host = guard_loop.guarded_loop(loop.Loop)(cwd=tmp_path, env=env, spawn_fn=spawn)
    with pytest.raises(availability.Unavailable, match="pause"):
        host._launch(Mock(model="opus"), tmp_path, "review")
    spawn.assert_not_called()
    release.assert_called_once_with(tmp_path, host.loop_pid)
    assert host._spawn is spawn


def test_reviewer_rechecks_other_routes_when_earliest_reset_moves(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("AUTOCODEX_ANTHROPIC_BACKENDS", "kiro,claude")
    holds = {"kiro": time.time() + 120, "claude": time.time() + 300}

    def change(seconds):
        assert 0 < seconds <= 60
        holds["kiro"] += 600
        del holds["claude"]

    monkeypatch.setattr(availability, "until", lambda agent, model: holds.get(agent, 0))
    monkeypatch.setattr(time, "sleep", change)
    run = Mock(return_value=driver.Result(0, tmp_path / "ok", driver.Events("claude", success=True), False))
    monkeypatch.setattr(driver, "run_process", run)
    assert driver.run_reviewer("review", tmp_path / "out", "opus", tmp_path, "claude").ok
    assert [call.kwargs["provider"] for call in run.call_args_list] == ["claude"]
