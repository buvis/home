// Where a wait check of a worktree plan runs, for the tools that are no part of the app
// (plan.mjs, pocket.mjs). An agent wrote the check, and nobody reads it between the plan and
// the shell. So it runs in the sandbox of the agents only:
//   { direct: true }   this process is in that sandbox already: the check runs here
//   { through }        it is not: the check runs through the sandbox launcher, as the panel runs it
//   { why }            it is not, and the launcher is not here: no check runs; `why` says so
// The answer goes to probe() of mods/tab-notes/plan.js.
import { accessSync, constants } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

// The sign of the sandbox: it refuses a write to the home folder and to the folder of the
// launcher, each with EPERM. Outside it the person can write their home. Each other answer (a
// folder that can be written, no such folder, EACCES) is no proof, so the launcher is used.
// A sandbox that opens the home folder is not seen: there the launcher refuses, and no check runs.
export function route({ home = homedir(), launcher = join(home, "bin/run-agent"), access = accessSync } = {}) {
  const refused = (path) => { try { access(path, constants.W_OK); return false; } catch (e) { return e?.code === "EPERM"; } };
  if (refused(home) && refused(dirname(launcher))) return { direct: true };
  try { access(launcher, constants.X_OK); } catch { return { why: `this shell is outside the agent sandbox, and the sandbox launcher ${launcher} is not here` }; }
  return { through: launcher };
}
