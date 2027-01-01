// The intent check for a machine that cannot run the local model: a Haiku-class model through an agent CLI.
// The request's command and script leave this computer, as the agents' own work does.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { arch, homedir, platform, totalmem } from "node:os";

// Qwen3.5 9B needs Metal and about 8 GB beside the agents. Smaller or other machines use the cloud.
export function localCapable(server, { os = platform(), cpu = arch(), memory = totalmem(), exists = existsSync } = {}) {
  return os === "darwin" && cpu === "arm64" && memory >= 16 * 2 ** 30 && exists(server);
}

const home = homedir();
// In order. kiro first: Haiku 5.5 costs 0.06x credits there. agent-off holds a route at its usage limit.
export const ROUTES = [
  { agent: "kiro", model: "claude-haiku-5.5", name: "Claude Haiku 5.5 (Kiro)" },
  { agent: "claude", model: "haiku", name: "Claude Haiku (Claude Code)" },
];

function run(command, args, input, timeout) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["pipe", "pipe", "pipe"], cwd: home });
    let out = "", err = "";
    const timer = setTimeout(() => { child.kill("SIGKILL"); reject(new Error(`${command} took longer than ${timeout / 1000}s`)); }, timeout);
    child.stdout.on("data", d => { out += d; });
    child.stderr.on("data", d => { err += d; });
    child.on("error", error => { clearTimeout(timer); reject(error); });
    child.on("close", code => { clearTimeout(timer); resolve({ code, out, err }); });
    child.stdin.end(input);
  });
}

async function held(route, exec) {
  const { code } = await exec("node", [`${home}/.config/herdr-app/bin/agent-off.mjs`, "check", route.agent, route.model], "", 10000);
  return code === 75;
}

// The first JSON object in the text, ignoring colour codes and words around it.
export function firstObject(text) {
  const plain = text.replace(/\u001b\[[0-9;?]*[A-Za-z]/g, "");
  const start = plain.indexOf("{");
  for (let end = plain.lastIndexOf("}"); start >= 0 && end > start; end = plain.lastIndexOf("}", end - 1)) {
    try {
      return JSON.parse(plain.slice(start, end + 1));
    } catch { /* a shorter span may parse */ }
  }
  return null;
}

async function ask(route, system, text, schema, exec) {
  if (route.agent === "kiro") {
    const prompt = `${system}\n\nAnswer with one JSON object and nothing else, of this JSON Schema: ${JSON.stringify(schema)}\n\n${text}`;
    const r = await exec(`${home}/.local/bin/kiro-cli`, ["chat", "--no-interactive", "--agent", "herdr-report",
      "--model", route.model, "--trust-tools="], prompt, 120000);
    if (r.code !== 0) throw new Error(`kiro-cli exit ${r.code}: ${r.err.trim().split("\n").at(-1) ?? ""}`);
    return firstObject(r.out);
  }
  const r = await exec(`${home}/.local/bin/claude`, ["-p", "--model", route.model, "--tools", "", "--no-session-persistence",
    "--setting-sources", "", "--disable-slash-commands", "--output-format", "json", "--system-prompt", system,
    "--json-schema", JSON.stringify(schema)], text, 120000);
  const out = firstObject(r.out);
  if (!out || out.is_error) throw new Error(`claude: ${out?.result ?? (r.err.trim() || `exit ${r.code}`)}`);
  return out.structured_output ?? firstObject(String(out.result ?? ""));
}

// Each route in turn. The error names every route that failed, so the dialog can say why.
export async function askCloud(system, text, schema, { exec = run } = {}) {
  const failures = [];
  for (const route of ROUTES) {
    try {
      if (await held(route, exec)) { failures.push(`${route.name}: at its usage limit`); continue; }
      const out = await ask(route, system, text, schema, exec);
      if (out && typeof out.verdict === "string") return { out, model: route.name };
      failures.push(`${route.name}: no verdict`);
    } catch (error) {
      failures.push(`${route.name}: ${error.message}`);
    }
  }
  throw new Error(`No cloud model answered. ${failures.join("; ")}`);
}
