import { once } from "node:events";
import { readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { run } from "../briefing-inputs.mjs";

// hc 0.1.23 sends template body + prompt as a paste and Enter after the first status.
// Match the entire message before allowing a collector, model call or write.
export async function readScheduledTask() {
  const home = homedir(), id = process.env.HC_TERMINAL_ID;
  const { stdin, stdout } = process;
  if (!id || !stdin.isTTY) throw Error("Missing Herdr terminal");
  const cli = (name, ...args) => JSON.parse(run(home + "/.local/bin/" + name, args, { timeout: 5000 }));
  const terminal = cli("hc", "get", id);
  const job = cli("herdr-automations", "list", "--json").automations.find(j => j.name === terminal.labels.automation);
  if (!job || job.disabled || job.machine_scope !== "local" || realpathSync(job.repo) !== process.cwd() ||
      job.template !== terminal.template || !/^herdr-(local|codex|(?:maintenance|kiro)(?:-light)?)$/.test(job.template))
    throw Error("Unexpected scheduled job or template");
  const file = home + "/.config/herdr-core/templates/" + job.template + ".md";
  const body = readFileSync(file, "utf8").replaceAll("\r\n", "\n").split("\n---\n")[1]?.trim();
  if (!body || !job.prompt.trim()) throw Error("Empty scheduled instructions");
  const task = body + "\n\n" + job.prompt.trim();
  const expected = Buffer.from("\x1b[200~" + task + "\x1b[201~\r");
  const signal = AbortSignal.timeout(60000);
  stdin.setRawMode(true);
  try {
    stdout.write("\x1b[?2004h\x1b]7501;state=idle:app=herdr-report\x07");
    let offset = 0;
    while (offset < expected.length) {
      const [chunk] = await once(stdin, "data", { signal });
      if (!expected.subarray(offset, offset + chunk.length).equals(chunk))
        throw Error("Herdr input differs from scheduled task");
      offset += chunk.length;
    }
    return task;
  } finally {
    stdin.pause();
    stdin.setRawMode(false);
    stdout.write("\x1b[?2004l");
  }
}
