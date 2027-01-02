import { homedir } from "node:os";
import { join } from "node:path";
import { command, readRecord } from "../revive/lib/core.js";
import { agentDirs, snapshotSessionOnDisk } from "../revive/lib/sessions.js";

const HOME_VARIABLES = { claude: "CLAUDE_CONFIG_DIR", codex: "CODEX_HOME", copilot: "COPILOT_HOME" };

function resumeCommand(record) {
  if (record?.agent !== "kiro") return command(record, "resume", { unattended: true });
  const valid = /^sess_[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(record.session);
  return valid ? ["kiro-cli", "chat", "--resume-id", record.session] : null;
}

function launchArgs({ labels, launchers, machine }) {
  const record = readRecord(labels);
  const resume = resumeCommand(record);
  if (!resume) throw new Error("The saved session ID cannot be resumed.");
  const [bin] = resume;
  const launcher = launchers.find((argv) => argv.includes(bin));
  if (!launcher) throw new Error(`The configured ${bin} launcher is unavailable.`);
  const skip = bin === "kiro-cli" && launcher.includes("chat") ? 2 : 1;
  const argv = [...launcher, ...resume.slice(skip)];
  if (!record.needs.length) return argv;

  const home = homedir();
  const variable = HOME_VARIABLES[record.agent];
  const managed = !machine && record.needs.length === 1 && record.needs[0] === variable &&
    (launcher[0] === "run-agent" || launcher[0] === join(home, "bin", "run-agent")) && launcher[1] === bin;
  if (!managed || !record.cwd) throw new Error(`The session requires ${record.needs.join(", ")}.`);

  const dirs = agentDirs({ [variable]: join(home, ".local/state/run-agent", record.agent) });
  if (!snapshotSessionOnDisk(record, dirs, home)) throw new Error(`The saved session is missing from run-agent's ${bin} home.`);
  // Let run-agent prepare the verified home even if the shell exports a different one.
  return ["env", "-u", variable, ...argv];
}

try {
  process.stdout.write(JSON.stringify(launchArgs(JSON.parse(process.argv[2]))));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
