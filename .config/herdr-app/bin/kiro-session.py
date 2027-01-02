#!/usr/bin/env python3
"""Find the saved local Kiro V3 conversation owned by a terminal process."""

import argparse
import ctypes
import ctypes.util
import json
import re
import subprocess
from datetime import datetime
from pathlib import Path


SESSION_ID = re.compile(r"sess_[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}")


def _libproc():
    name = ctypes.util.find_library("proc")
    return ctypes.CDLL(name, use_errno=True) if name else None


def children(pid):
    # pgrep -P lists nothing inside the agent sandbox (sysctl filtered), so
    # read the process table through libproc first.
    lib = _libproc()
    if lib is not None and hasattr(lib, "proc_listchildpids"):
        size = 4096
        while True:
            buf = (ctypes.c_int * size)()
            count = lib.proc_listchildpids(pid, buf, ctypes.sizeof(buf))
            if count < 0:
                raise OSError(ctypes.get_errno(), "proc_listchildpids failed")
            found = [item for item in buf if item > 0]
            if len(found) < size:
                return found
            size *= 4
    result = subprocess.run(
        ["pgrep", "-P", str(pid)], capture_output=True, text=True, timeout=3
    )
    if result.returncode == 1:
        return []
    result.check_returncode()
    return [int(line) for line in result.stdout.splitlines()]


def descendants(pid):
    processes = {pid}
    frontier = [pid]
    while frontier:
        pid = frontier.pop()
        found = set(children(pid)) - processes
        processes.update(found)
        frontier.extend(found)
    return processes


def load_json(path):
    if path.is_symlink() or not path.is_file():
        return {}
    try:
        value = json.loads(path.read_text(encoding="utf-8"))
    except (FileNotFoundError, UnicodeError, json.JSONDecodeError):
        return {}
    return value if isinstance(value, dict) else {}


def matches_lease(lease, processes, started):
    if not (
        lease.get("v") == 1
        and lease.get("clientName") == "kiro-cli"
        and isinstance(lease.get("pid"), int)
        and isinstance(lease.get("parentPid"), int)
        and lease["pid"] in processes
        and lease["parentPid"] in processes
    ):
        return False
    try:
        acquired = datetime.fromisoformat(lease["acquiredAt"])
    except (KeyError, TypeError, ValueError):
        return False
    return acquired.tzinfo is not None and acquired.timestamp() * 1000 >= started


def identify(base, pid, cwd, started):
    if pid <= 1 or started <= 0:
        return None
    leases = base / "session-leases"
    sessions = base / "sessions"
    if not leases.is_dir() or not sessions.is_dir():
        return None
    cwd = cwd.resolve(strict=True)
    processes = descendants(pid)
    matches = []
    for path in leases.glob("sess_*.lease"):
        session = path.stem
        if not SESSION_ID.fullmatch(session) or not matches_lease(load_json(path), processes, started):
            continue
        for folder in sessions.glob(f"*/{session}"):
            if folder.is_symlink() or folder.parent.is_symlink():
                continue
            metadata = load_json(folder / "session.json")
            workspaces = metadata.get("workspacePaths")
            transcript = folder / "messages.jsonl"
            if (metadata.get("id") == session and isinstance(workspaces, list)
                and any(isinstance(item, str) and Path(item).is_absolute()
                        and Path(item).resolve() == cwd for item in workspaces)
                and not transcript.is_symlink() and transcript.is_file()):
                matches.append({"session": session, "transcript": str(transcript)})
    return matches[0] if len(matches) == 1 else None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pid", type=int)
    parser.add_argument("cwd", type=Path)
    parser.add_argument("started", type=int)
    args = parser.parse_args()
    print(json.dumps(identify(Path.home() / ".kiro", args.pid, args.cwd, args.started)))


if __name__ == "__main__":
    main()
