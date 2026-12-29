// The sidebar renders the same Needs you items as the panel. It runs this file with node
// because mods cannot import from each other.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { failed, needsYou } from "./inbox.mjs";

const home = homedir();
const cli = (...args) => JSON.parse(execFileSync(`${home}/.local/bin/herdr-automations`, [...args, "--json"], { encoding: "utf8", timeout: 20000, maxBuffer: 64 << 20, stdio: ["ignore", "pipe", "pipe"] }));
const read = async (path) => {
  try { return readFileSync(path, "utf8"); } catch (e) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
};

try {
  const needs = await needsYou(home, cli("ls").automations, cli("history"), read);
  console.log(JSON.stringify(needs.map((run) => ({
    id: run.run_id,
    name: run.automation,
    machine: run.machine,
    status: failed(run) ? run.status : "review",
  }))));
} catch (e) {
  // The sidebar shows the last line of stderr. Node's own report of a thrown error ends with
  // its version, so the reason goes out here, as one line: the CLI's last word, else the error's.
  const lines = (text) => String(text ?? "").trim().split("\n");
  console.error(lines(e.stderr).pop() || lines(e.message)[0]);
  process.exitCode = 1;
}
