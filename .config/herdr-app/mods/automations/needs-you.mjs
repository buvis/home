// For the sidebar's Automations line: how many runs the panel lists under Needs you, printed
// as {"failed": n, "reports": n}. A mod cannot import from another mod, so the sidebar runs
// this file with node. The rules are the panel's (inbox.mjs), so the two counts agree.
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
  const failures = needs.filter(failed).length;
  console.log(JSON.stringify({ failed: failures, reports: needs.length - failures }));
} catch (e) {
  // The sidebar shows the last line of stderr. Node's own report of a thrown error ends with
  // its version, so the reason goes out here, as one line: the CLI's last word, else the error's.
  const lines = (text) => String(text ?? "").trim().split("\n");
  console.error(lines(e.stderr).pop() || lines(e.message)[0]);
  process.exitCode = 1;
}
