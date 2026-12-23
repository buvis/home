"""Print the user's processes as `ps -o pid= -o ppid= -o lstart= -o args=` does.

Local addition (not upstream): for macOS sandboxes that refuse to run the setuid
/bin/ps. libproc and sysctl give the same facts without privilege.
Arguments: pids, or none for all.
"""

import ctypes
import struct
import sys
import time

libc = ctypes.CDLL(None)
PROC_ALL_PIDS, PROC_PIDTBSDINFO, BSDINFO_SIZE = 1, 3, 136
CTL_KERN, KERN_PROCARGS2 = 1, 49


def all_pids():
    buf = (ctypes.c_int * 65536)()
    size = libc.proc_listpids(PROC_ALL_PIDS, 0, buf, ctypes.sizeof(buf))
    return [p for p in buf[: max(size, 0) // 4] if p > 0]


def argv(pid):
    mib = (ctypes.c_int * 3)(CTL_KERN, KERN_PROCARGS2, pid)
    size = ctypes.c_size_t(1 << 20)
    buf = ctypes.create_string_buffer(size.value)
    if libc.sysctl(mib, 3, buf, ctypes.byref(size), None, 0) != 0:
        return []
    data = buf.raw[: size.value]
    argc = struct.unpack_from("i", data)[0]
    # argc, the executable path, NUL padding, then argc strings, then the environment.
    rest = data[4:].split(b"\0", 1)[1].lstrip(b"\0")
    return [a.decode(errors="replace") for a in rest.split(b"\0")[:argc]]


def line(pid):
    info = ctypes.create_string_buffer(BSDINFO_SIZE)
    if (
        libc.proc_pidinfo(pid, PROC_PIDTBSDINFO, ctypes.c_uint64(0), info, BSDINFO_SIZE)
        != BSDINFO_SIZE
    ):
        return None  # gone, or another user's
    ppid = struct.unpack_from("I", info, 16)[0]
    started = struct.unpack_from("Q", info, 120)[0]
    words = " ".join(argv(pid)).replace("\n", " ")
    return f"{pid} {ppid} {time.strftime('%a %b %e %H:%M:%S %Y', time.localtime(started))} {words}"


pids = [int(p) for p in sys.argv[1:]] or all_pids()
print("\n".join(filter(None, map(line, pids))))
