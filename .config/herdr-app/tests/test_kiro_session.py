import importlib.util
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch


SPEC = importlib.util.spec_from_file_location(
    "kiro_session", Path(__file__).resolve().parents[1] / "bin/kiro-session.py"
)
kiro = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(kiro)


class KiroSessionTest(unittest.TestCase):
    def test_requires_a_single_recent_lease_from_the_terminal_process(self):
        processes = {10: [11], 11: [12], 12: []}
        with tempfile.TemporaryDirectory() as temp, patch.object(kiro, "children", processes.get):
            root = Path(temp)
            cwd = root / "work"
            cwd.mkdir()
            leases = root / "session-leases"
            leases.mkdir()
            lease = {
                "v": 1, "pid": 12, "parentPid": 11, "clientName": "kiro-cli",
                "acquiredAt": "2026-12-31T12:00:00Z",
            }
            started = 1798718399000

            def save(suffix, owner):
                session = f"sess_01234567-89ab-cdef-0123-456789abcde{suffix}"
                (leases / f"{session}.lease").write_text(json.dumps(owner))
                folder = root / "sessions" / "workspace" / session
                folder.mkdir(parents=True)
                (folder / "session.json").write_text(json.dumps({"id": session, "workspacePaths": [str(cwd)]}))
                transcript = folder / "messages.jsonl"
                transcript.touch()
                return {"session": session, "transcript": str(transcript)}

            owned = save("1", lease)
            save("2", {**lease, "pid": 24, "parentPid": 22})
            save("3", {**lease, "acquiredAt": "2026-12-30T12:00:00Z"})
            self.assertEqual(kiro.identify(root, 10, cwd, started), owned)
            self.assertIsNone(kiro.identify(root, 10, root, started))
            save("4", lease)
            self.assertIsNone(kiro.identify(root, 10, cwd, started))
