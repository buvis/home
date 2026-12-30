"""Run the installed Claude loop with the machine's shared availability check."""

from __future__ import annotations

import sys
from pathlib import Path

import availability


def guarded_loop(base):
    class SharedLoop(base):
        def _launch(self, plan, ap_dir, phase):
            availability.wait_open(
                "claude", plan.model, ap_dir, self._int("_AUTOPILOT_LIMIT_WAIT_MAX", 21600)
            )
            self._quota_route = (plan.model, ap_dir / "last-session.log")
            return super()._launch(plan, ap_dir, phase)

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


def main(root: Path, verb: str) -> int:
    sys.path.insert(0, str(root))
    from cli import loop

    if verb not in {"loop", "review-once"}:
        raise ValueError(f"unknown loop command {verb}")
    availability.registry("sync")
    host = guarded_loop(loop.Loop)()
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
