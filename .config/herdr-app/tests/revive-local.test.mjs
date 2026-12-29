import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { endAction } from "../mods/revive/lib/core.js";

test("Codex teardown checks whether the Herdr shell survived before forgetting the session", () => {
  assert.equal(endAction("codex", "other"), "settle");
  assert.equal(endAction("codex", "resume"), "ignore");
  assert.equal(endAction("claude", "other"), "keep");
});

test("Codex thread teardown keeps the recovery record while Codex is still running", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "revive-settle-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const hc = join(dir, "hc");
  const writes = join(dir, "writes");
  writeFileSync(hc, `#!/bin/sh
case "$1" in
  get) printf '%s' "$REVIVE_TEST_TERMINAL" ;;
  label) : > "$REVIVE_TEST_WRITES" ;;
esac
`, { mode: 0o700 });
  const session = "codex-session";
  const terminal = {
    state: "live", pid: process.pid,
    foreground: { pid: process.ppid, argv: ["codex"] },
    labels: { "revive.agent": "codex", "revive.session": session },
  };
  const engine = fileURLToPath(new URL("../mods/revive/revive.mjs", import.meta.url));
  execFileSync(process.execPath, [engine, "settle", "t1", session, String(process.pid), String(process.ppid)], {
    env: {
      ...process.env, HC_TERMINAL_SOCKET: "", REVIVE_HC: hc, REVIVE_SETTLE_MS: "0",
      REVIVE_TEST_TERMINAL: JSON.stringify(terminal), REVIVE_TEST_WRITES: writes,
    },
  });
  assert.equal(existsSync(writes), false);
});

// The agent sandbox refuses to run ps (setuid): the hook must still record.
test("the hook records a session when ps cannot run", { skip: process.platform !== "darwin" }, (t) => {
  const dir = mkdtempSync(join(tmpdir(), "revive-nops-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const hc = join(dir, "hc");
  const writes = join(dir, "writes");
  writeFileSync(hc, `#!/bin/sh
case "$1" in
  get) printf '%s' "$REVIVE_TEST_TERMINAL" ;;
  label) printf '%s\\n' "$@" > "$REVIVE_TEST_WRITES" ;;
esac
`, { mode: 0o700 });
  // A PATH with python3 and no ps.
  writeFileSync(join(dir, "python3"), '#!/bin/sh\nexec /usr/bin/python3 "$@"\n', { mode: 0o700 });
  const terminal = { state: "live", pid: process.ppid, foreground: { pid: process.pid, argv: ["claude"] }, labels: {} };
  const engine = fileURLToPath(new URL("../mods/revive/revive.mjs", import.meta.url));
  execFileSync(process.execPath, [engine, "hook"], {
    input: JSON.stringify({ hook_event_name: "SessionStart", session_id: "claude-session", cwd: dir }),
    env: {
      ...process.env, PATH: dir, HC_TERMINAL_ID: "t1", HC_TERMINAL_SOCKET: "", REVIVE_HC: hc,
      REVIVE_TEST_TERMINAL: JSON.stringify(terminal), REVIVE_TEST_WRITES: writes,
    },
  });
  assert.match(readFileSync(writes, "utf8"), /revive\.session=claude-session/);
});

// PRD 00014: the busy ring comes from the lib copy. Lost when an upstream merge restores upstream's own mark.
test("revive_ring_comes_from_the_lib", () => {
  const text = readFileSync(fileURLToPath(new URL("../mods/revive/main.js", import.meta.url)), "utf8");
  assert.ok(/^import \{ ring \} from "\.\/buvis-lib\.js";/m.test(text), "main.js lost the ring import");
  assert.ok(!text.includes("workspace-chrome/spinner.svg"), "main.js draws its own ring");
});
