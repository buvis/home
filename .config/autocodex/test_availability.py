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
