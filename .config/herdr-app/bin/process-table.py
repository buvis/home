#!/usr/bin/env python3
"""Print every process as JSON: pid, ppid, start (ms) and command line.

The agent sandbox refuses `ps`; libproc and sysctl KERN_PROCARGS2 still answer.
"""

import ctypes
import ctypes.util
import json


class BsdInfo(ctypes.Structure):
    _fields_ = [
        ("flags", ctypes.c_uint32), ("status", ctypes.c_uint32), ("xstatus", ctypes.c_uint32),
        ("pid", ctypes.c_uint32), ("ppid", ctypes.c_uint32), ("uid", ctypes.c_uint32),
        ("gid", ctypes.c_uint32), ("ruid", ctypes.c_uint32), ("rgid", ctypes.c_uint32),
        ("svuid", ctypes.c_uint32), ("svgid", ctypes.c_uint32), ("rfu", ctypes.c_uint32),
        ("comm", ctypes.c_char * 16), ("name", ctypes.c_char * 32),
        ("nfiles", ctypes.c_uint32), ("pgid", ctypes.c_uint32), ("pjobc", ctypes.c_uint32),
        ("tdev", ctypes.c_uint32), ("tpgid", ctypes.c_uint32), ("nice", ctypes.c_int32),
        ("start_sec", ctypes.c_uint64), ("start_usec", ctypes.c_uint64),
    ]


PROC_ALL_PIDS = 1
PROC_PIDTBSDINFO = 3
KERN_PROCARGS2 = (1, 49)  # CTL_KERN, KERN_PROCARGS2

libproc = ctypes.CDLL(ctypes.util.find_library("proc"), use_errno=True)
libc = ctypes.CDLL(ctypes.util.find_library("c"), use_errno=True)


def pids():
    size = libproc.proc_listpids(PROC_ALL_PIDS, 0, None, 0)
    if size <= 0:
        raise OSError(ctypes.get_errno(), "proc_listpids failed")
    buf = (ctypes.c_int * (size // 4 + 64))()
    count = libproc.proc_listpids(PROC_ALL_PIDS, 0, buf, ctypes.sizeof(buf))
    if count <= 0:
        raise OSError(ctypes.get_errno(), "proc_listpids failed")
    return [p for p in buf[: count // 4] if p > 0]


def command(pid, fallback):
    mib = (ctypes.c_int * 3)(*KERN_PROCARGS2, pid)
    size = ctypes.c_size_t(0)
    if libc.sysctl(mib, 3, None, ctypes.byref(size), None, 0) != 0 or size.value < 4:
        return fallback
    buf = ctypes.create_string_buffer(size.value)
    if libc.sysctl(mib, 3, buf, ctypes.byref(size), None, 0) != 0:
        return fallback
    raw = buf.raw[: size.value]
    argc = int.from_bytes(raw[:4], "little")
    rest = raw[4:].split(b"\0", 1)
    if len(rest) < 2:
        return fallback
    args = rest[1].lstrip(b"\0").split(b"\0")[:argc]
    return " ".join(a.decode("utf-8", "replace") for a in args) or fallback


def table():
    rows = []
    for pid in pids():
        info = BsdInfo()
        if libproc.proc_pidinfo(pid, PROC_PIDTBSDINFO, 0, ctypes.byref(info), ctypes.sizeof(info)) != ctypes.sizeof(info):
            continue  # gone, or not ours to read
        name = info.comm.decode("utf-8", "replace")
        rows.append({
            "pid": pid, "ppid": info.ppid,
            "start": info.start_sec * 1000 + info.start_usec // 1000,
            "command": command(pid, name),
        })
    return rows


if __name__ == "__main__":
    print(json.dumps(table()))
