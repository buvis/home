// One generation is one agent run in the background (`claude -p`, `codex exec` or `pi -p`),
// in a folder of its own: the prompt goes in as files, the answer comes out as
// a file. Nothing ties it to the window that asked, so closing the walkthrough
// (or Herdr) doesn't throw away a minute of paid work; the next look finds the
// answer.

import { parseJson } from "./walkthrough.js";

// Claude Code (default) and Codex accept a schema. pi gets it in the prompt.
export const BACKENDS = [
  { key: "claude", name: "Claude Code", program: "claude", writer: "Claude", about: "Written by `claude -p`, with structured output" },
  { key: "codex", name: "Codex", program: "codex", writer: "Codex", about: "Written by `codex exec`, with structured output" },
  { key: "pi", name: "pi", program: "pi", writer: "pi", about: "Written by `pi -p`, with any model pi is set up for" },
];
export const DEFAULT_BACKEND = "claude";
export const backendOf = (key) => BACKENDS.find((b) => b.key === key) ?? BACKENDS[0];

// Model keys are unique across backends: a walkthrough's cache key names its model, and so its backend.
export function walkthroughModels(config) {
  const pair = ([model, effort], backend, about) => ({
    key: model + "/" + effort, name: model + " · " + effort, model, effort, backend, about,
  });
  const choices = config ? {
    claude: ["haiku", "sonnet", "opus"].map(tier => pair(config.roles["helper." + tier], "claude", tier)),
    codex: [
      ...["light", "standard", "deep"].map(level => pair(config.profiles[level].codex, "codex", level)),
      { key: "codex-default", backend: "codex", model: "", name: "Codex default", about: "The CLI default without user config" },
    ],
    pi: [
      { key: "pi-default", backend: "pi", model: "", name: "pi's default", about: "The model pi is set up to use" },
      ...config.walkthrough_pi.map(model => ({ key: model, model, backend: "pi", name: model.split("/").pop(), about: model })),
    ],
  } : {};
  const modelsOf = backend => choices[backend] ?? [];
  const all = Object.values(choices).flat();
  return {
    modelsOf,
    modelOf: key => all.find(m => m.key === key || m.model === key) ?? { name: key || "Loading…" },
    modelFor: (backend, key) => {
      const models = modelsOf(backend);
      return (models.find(m => m.key === key || m.model === key || (m.effort && key?.startsWith(m.model + "/"))) ?? models[0])?.key;
    },
  };
}

// No tools, no MCP servers, no settings, hooks or skills: the model reads the
// prompt and answers. Each of those would otherwise ride along on every call
// (a full Claude Code setup can be hundreds of thousands of tokens).
export const CLAUDE_FLAGS = [
  "-p", "--output-format", "json", "--tools", "", "--no-session-persistence",
  "--strict-mcp-config", "--setting-sources", "", "--disable-slash-commands",
];
const CODEX_FLAGS = [
  "exec", "--ephemeral", "--skip-git-repo-check", "--sandbox", "read-only",
  "--ignore-user-config", "--disable", "shell_tool", "--disable", "apps", "--disable", "hooks",
  "-c", 'web_search="disabled"', "--output-schema", "schema.json", "--output-last-message", "out.json",
];
export const PI_FLAGS = ["-p", "--mode", "json", "--no-tools", "--no-extensions", "--no-mcp", "--no-skills", "--no-context-files", "--no-session"];

/** Whether a process's command line is a walkthrough run (its pid file may outlive it, and pids are reused). */
// Matched by the flags the run alone passes together: the program itself can show as claude, a
// versioned binary or node, depending on how it was installed. pi rewrites its process title, so
// for pi the start time run.sh records is what counts (engine.js runPid); this is the fallback.
export const isRunCommand = (command) =>
  ["--json-schema", "--no-session-persistence", "--strict-mcp-config", "--disable-slash-commands"].every((flag) => String(command).includes(flag))
  || ["--ephemeral", "--skip-git-repo-check", "--output-schema", "schema.json", "--output-last-message", "out.json"].every((flag) => String(command).includes(flag))
  || ["--mode", "--no-extensions", "--no-skills", "--no-session"].every((flag) => String(command).includes(flag));

const shellQuote = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

/** The command line of a run, in run.sh: $1 the program, $2 the model ("" for the default). */
function command(backend, effort) {
  const flags = effort ? " --effort " + shellQuote(effort) : "";
  if (backend === "codex") {
    return `"$1" ${CODEX_FLAGS.map(shellQuote).join(" ")} \${2:+--model "$2"}${flags} - < prompt.txt > /dev/null 2> err.txt &`;
  }
  if (backend === "pi") {
    return `"$1" ${PI_FLAGS.map(shellQuote).join(" ")} \${2:+--model "$2"} --system-prompt "$(cat system.txt)" < prompt.txt > out.json 2> err.txt &`;
  }
  return `"$1" ${CLAUDE_FLAGS.map(shellQuote).join(" ")} \${2:+--model "$2"}${flags} --json-schema "$(cat schema.json)" --system-prompt "$(cat system.txt)" < prompt.txt > out.json 2> err.txt &`;
}

/**
 * The script a job folder runs: `sh run.sh <program> <model> <seconds>`. A
 * watchdog stops the run after <seconds>, so a hung run ends even when no
 * window is open to notice; it checks every few seconds and leaves with it.
 * The run's start time is recorded beside its pid: pi rewrites its process
 * title, so the pid alone can't tell it from a process that reused the number.
 */
export function jobScript(backend = DEFAULT_BACKEND, effort) {
  return `#!/bin/sh
# One walkthrough generation. Written by the walkthrough mod for Herdr.
cd "$(dirname "$0")" || exit 1
${command(backend, effort)}
pid=$!
echo $pid > pid
ps -o lstart= -p "$pid" > started.tmp 2>/dev/null && mv -f started.tmp started
( waited=0
  while kill -0 $pid 2>/dev/null; do
    if [ $waited -ge "\${3:-900}" ]; then echo "Stopped after $3 seconds without an answer." >> err.txt; kill $pid; exit 0; fi
    sleep 3; waited=$((waited + 3))
  done ) &
wait $pid
echo $? > code.tmp && mv code.tmp code
`;
}

const loginLike = /api key|credential|log ?in|not logged in|auth/i;
const firstLine = (t) => String(t ?? "").split("\n").map((l) => l.trim()).find(Boolean) ?? "";
const fromErr = (err, code, program) => String(err ?? "").trim().split("\n").filter(Boolean).slice(-3).join(" ") || `${program} exited with ${String(code ?? "?").trim()}`;

/**
 * What a finished job left: the walkthrough's raw object and its cost, or an
 * error with a message a person can act on.
 * @param {{ backend?: string, out: string|null, err: string|null, code: string|null }} files
 * @returns {{ raw: any, cost: number|null }}
 */
export function readOutcome({ backend = DEFAULT_BACKEND, out, err, code }) {
  if (backend === "codex") {
    const failed = code != null && String(code).trim() !== "0";
    if (failed || !out?.trim()) {
      const why = failed || err?.trim() ? fromErr(err, code, "codex") : "Codex returned no final message in out.json.";
      throw Object.assign(new Error(why), { code: loginLike.test(why) || /401|sign in/i.test(why) ? "login" : "failed" });
    }
    return { raw: parseJson(out), cost: null };
  }
  return backend === "pi" ? piOutcome({ out, err, code }) : claudeOutcome({ out, err, code });
}

function claudeOutcome({ out, err, code }) {
  let answer = null;
  try { answer = out ? JSON.parse(out) : null; } catch { answer = null; }
  if (!answer) throw Object.assign(new Error(fromErr(err, code, "claude")), { code: "failed" });
  if (answer.is_error || (answer.subtype && answer.subtype !== "success")) {
    const why = typeof answer.result === "string" && answer.result.trim() ? answer.result.trim() : answer.subtype ?? "claude reported an error";
    throw Object.assign(new Error(why), { code: /log ?in/i.test(why) ? "login" : "failed" });
  }
  const raw = answer.structured_output ?? parseJson(answer.result);
  return { raw, cost: typeof answer.total_cost_usd === "number" ? answer.total_cost_usd : null };
}

/** pi prints one JSON event per line; the answer is the text of the last `turn_end`. */
function piOutcome({ out, err, code }) {
  let end = null, failed = null;
  for (const line of String(out ?? "").split("\n")) {
    if (!line.startsWith("{")) continue;
    let o;
    try { o = JSON.parse(line); } catch { continue; }
    if (o?.type === "turn_end" && o.message) end = o;
    else if (o?.type === "error") failed = o;
  }
  if (failed) {
    const why = firstLine(failed.message ?? failed.error ?? JSON.stringify(failed)) || "pi reported an error";
    throw Object.assign(new Error(why), { code: loginLike.test(why) ? "login" : "failed" });
  }
  if (!end) {
    const why = fromErr(err, code, "pi");
    throw Object.assign(new Error(why), { code: loginLike.test(why) ? "login" : "failed" });
  }
  const parts = Array.isArray(end.message.content) ? end.message.content : [];
  const answer = parts.filter((p) => p?.type === "text").map((p) => p.text ?? "").join("\n").trim();
  let raw = null;
  try { raw = answer ? parseJson(answer) : null; } catch { raw = null; }
  // A refusal or a question comes back as prose: it is the reason.
  if (!raw) throw Object.assign(new Error(firstLine(answer) || "pi gave no walkthrough that could be read"), { code: "failed" });
  const cost = end.message.usage?.cost?.total;
  return { raw, cost: typeof cost === "number" ? cost : null };
}
