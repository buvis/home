"""Keep simulated quota stops and real machine limits out of each other's state."""
from pathlib import Path

import pytest

import driver


@pytest.fixture(autouse=True)
def isolated_home(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    root = driver.skill_root()
    home = tmp_path / "home"
    config = home / ".config"
    config.mkdir(parents=True)
    (config / "herdr-app").symlink_to(Path.home() / ".config/herdr-app")
    monkeypatch.setenv("AUTOCODEX_SKILL_ROOT", str(root))
    monkeypatch.setenv("HOME", str(home))
