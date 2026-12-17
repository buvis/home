"""The agent sandbox hides ~/.local/secrets, except the ntfy credential.

Runs the live profile over a throwaway home, so no real secret is touched.
Run: python3 -m unittest discover -s ~/bin/tests -t ~/bin/tests -p test_seatbelt_profile.py
"""

from __future__ import annotations

import subprocess
import tempfile
import unittest
from pathlib import Path

PROFILE = Path.home() / ".config" / "seatbelt" / "ai-agents.sb"
SANDBOX_EXEC = Path("/usr/bin/sandbox-exec")


@unittest.skipUnless(
    SANDBOX_EXEC.is_file() and PROFILE.is_file(),
    "needs macOS sandbox-exec and the profile",
)
class SecretsFolderTests(unittest.TestCase):
    def setUp(self) -> None:
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.home = Path(tmp.name).resolve()
        self.secrets = self.home / ".local" / "secrets"
        self.secrets.mkdir(parents=True)
        for name in ("claude-setup-token", "ntfy-credentials", "any-new-secret"):
            (self.secrets / name).write_text(f"dummy {name}\n", encoding="utf-8")

    def read(self, name: str) -> subprocess.CompletedProcess[str]:
        return subprocess.run(
            [
                str(SANDBOX_EXEC),
                "-f",
                str(PROFILE),
                "-D",
                f"_HOME={self.home}",
                "-D",
                f"_PROJECT_DIR={self.home}",
                "-D",
                f"_TMPDIR={self.home}",
                "/bin/cat",
                str(self.secrets / name),
            ],
            capture_output=True,
            text=True,
            timeout=10,
            check=False,
        )

    def test_agents_cannot_read_machine_secrets(self) -> None:
        for name in ("claude-setup-token", "any-new-secret"):
            with self.subTest(name=name):
                proc = self.read(name)
                self.assertNotEqual(proc.returncode, 0)
                self.assertEqual(proc.stdout, "")

    def test_notify_can_still_read_the_ntfy_credential(self) -> None:
        # Also the control: it proves the sandbox itself starts and can read.
        self.assertEqual(
            self.read("ntfy-credentials").stdout, "dummy ntfy-credentials\n"
        )


if __name__ == "__main__":
    unittest.main()
