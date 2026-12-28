import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, renameSync, writeFileSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, resolve } from "node:path";
import { archiveFile, briefingFile, briefingForPrompt, latestFeedback, readReviews, reviewLedger } from "./briefing-reviews.mjs";

const home = homedir();
const terminal = process.env.HC_TERMINAL_ID;

function promptContext(event) {
  const name = briefingForPrompt(home, event.prompt ?? "");
  if (!name) return;
  let ledger = null;
  try { ledger = readFileSync(reviewLedger(home), "utf8"); }
  catch (error) { if (error.code !== "ENOENT") throw error; }
  const feedback = latestFeedback(readReviews(ledger), name);
  if (feedback) process.stdout.write(JSON.stringify({ hookSpecificOutput: {
    hookEventName: "UserPromptSubmit",
    additionalContext: `Your reader left this feedback on a previous ${name} briefing. Apply it where relevant to the scheduled task and its existing instructions.\n\n${feedback}`,
  } }));
}

function archiveBriefing(event) {
  const path = event.tool_input?.file_path;
  if (typeof path !== "string") return;
  const source = resolve(event.cwd, path);
  const name = source.split("/").at(-1)?.replace(/\.md$/, "");
  if (briefingForPrompt(home, source) !== name || source !== briefingFile(home, name)) return;
  const runs = JSON.parse(execFileSync(`${home}/.local/bin/herdr-automations`, ["history", name, "--json"], { encoding: "utf8", timeout: 5000 }));
  // The report file must be the one of the job that runs in this terminal.
  const active = runs.find((run) => run.automation === name && run.terminal === terminal && run.status === "running");
  const destination = active && archiveFile(home, active);
  if (!destination) return;
  mkdirSync(dirname(destination), { recursive: true, mode: 0o700 });
  const temp = `${destination}.${process.pid}.tmp`;
  const content = event.tool_name === "Write" && typeof event.tool_input.content === "string"
    ? event.tool_input.content : readFileSync(source);
  try {
    writeFileSync(temp, content, { flag: "wx", mode: 0o600 });
    renameSync(temp, destination);
  } finally {
    rmSync(temp, { force: true });
  }
}

if (terminal) {
  const event = JSON.parse(readFileSync(0, "utf8"));
  if (event.hook_event_name === "UserPromptSubmit") promptContext(event);
  if (event.hook_event_name === "PostToolUse") archiveBriefing(event);
}
