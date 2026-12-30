import { loadModels, reportPair } from "./load-models.mjs";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { stateDirectory } from "../mods/automations/briefing-reviews.mjs";

const home = homedir();
const claude = home + "/.claude";
const cli = home + "/.local/bin/herdr-automations";
export const kiro = home + "/.local/bin/kiro-cli";
export const state = stateDirectory(home);
const read = path => readFileSync(path, "utf8");
export const optional = path => existsSync(path) ? read(path) : "";

export function run(program, args, { codes = [0], ...opts } = {}) {
  const result = spawnSync(program, args, { encoding: "utf8", maxBuffer: 16 << 20, ...opts });
  if (result.error) throw result.error;
  if (!codes.includes(result.status)) throw Error(program + " failed (" + result.status + "): " + result.stderr.slice(-400));
  return result.stdout;
}

const report = (action, summary, lines) => [
  "Status: " + (action ? "action needed" : "nothing to do"), "Summary: " + summary, "", ...lines,
].join("\n");

export function standup(text, previous) {
  const lines = text.split("\n").map(line => line.trim());
  const now = lines.filter(line => line.startsWith("[now]"));
  const budget = lines.find(line => line.startsWith("Meta budget:"));
  if (!budget || !lines.includes("Todos") || !lines.includes("Repos")) throw Error("Incomplete postup brief");
  const fresh = now.filter(line => !previous.includes(line));
  const since = text.split("\nSince last\n")[1]?.split("\n\n")[0].trim();
  const todos = lines.slice(lines.indexOf("Todos"), lines.indexOf("Repos")).filter(line => line.startsWith("- ") && line.includes(": ")).map(line => {
    const [, repo, task] = line.match(/^- (\S+): (.+?)(?: \(.*)?$/);
    return { repo, task };
  });
  const groups = Object.entries(Object.groupBy(todos, item => item.task));
  const attention = ["soon", "later"].map(level => {
    const items = lines.filter(line => line.startsWith("[" + level + "]"));
    const size = line => Number(line.match(/: (?:.*?idle )?(\d+)/)?.[1] ?? 0);
    return level + " (" + items.length + "): " + items.toSorted((a,b) => size(b)-size(a)).slice(0,3).join(", ");
  });
  return report(fresh.length > 0 || !budget.includes(" ok"), now.length + " urgent, " + fresh.length + " new. " + budget.slice(0,66), [
    ...now, ...(now.length ? ["Use git-ferry:watch-ci for failing CI."] : []),
    "Since last: " + (since || "no comparison"), budget, ...attention,
    ...groups.map(([task, rows]) => task + " (" + rows.length + "): " + rows.map(row => row.repo).join(", ")),
    "The frozen claude-autopilot repo is excluded from action.",
  ]);
}

export function devtmp(text) {
  const total = text.match(/^DRY-RUN .*trash=(\d+) across (\d+) store.*failed=(\d+)/m);
  if (!total) throw Error("Missing purge dry-run totals");
  const rows = [...text.matchAll(/^(.+): trash=(\d+) .*stale-temp=(\d+)/gm)];
  const warnings = text.split("\n").filter(line => /warn|refused(?!-unsafe-path=0)|failed(?![=]0)/i.test(line));
  const action = Number(total[1]) >= 1000 || warnings.length > 0 || total[3] !== "0";
  return report(action, total[1] + " stale paths in " + total[2] + " stores, " + total[3] + " failed", [
    ...(action ? ["Next step: purge-devtmp"] : []), ...warnings,
    ...rows.toSorted((a,b) => b[3]-a[3]).slice(0,5).map(row => row[1] + ": " + row[3]),
  ]);
}

export function collectLocal(name, previous, trial) {
  if (name === "portfolio-standup") {
    const env = { ...process.env, COLUMNS: "10000", BUVIS_POSTUP_OUT_DIR: home + "/.local/state/postup" };
    if (!trial) run("postup", ["collect", "--no-fetch"], { env });
    return standup(run("postup", ["brief"], { env }), previous);
  }
  if (name === "repos-devtmp") {
    return devtmp(run("python3", [home + "/.agents/skills/purge-devtmp/scripts/purge_devtmp.py", "--all"]));
  }
  if (name !== "agents-qwen") throw Error("Unknown local job");
  const card = run("python3", [home + "/.agents/skills/audit-qwen/scripts/audit_qwen.py"]);
  const verdict = card.match(/## Verdict\s+\*\*(WIDEN|HOLD|NARROW)\*\*/)?.[1];
  if (!verdict) throw Error("Missing Qwen verdict");
  return report(verdict !== "HOLD", "Qwen fence verdict " + verdict, [card]);
}

function plugin(name) {
  const plugins = JSON.parse(read(claude + "/plugins/installed_plugins.json")).plugins;
  const path = plugins[name + "@buvis-plugins"]?.find(p => p.scope === "user")?.installPath;
  if (!path?.startsWith(claude + "/plugins/cache/buvis-plugins/" + name + "/")) throw Error("Missing " + name);
  return path;
}

// Describe only literal single targets. Never expand shell expressions or read the target.
function removalTarget(cmd) {
  const match = cmd.match(/^(?:\/bin\/)?rm\s+-(?:[rR]f|f[rR])\s+(?:--\s+)?([~/][\w./-]*)$/);
  if (!match || match[1].split("/").some(part => part === ".." || part === ".")) return;
  const target = match[1].replace(/^~(?=\/|$)/,home).replace(/\/+/g,"/").replace(/\/$/,"") || "/";
  if (target === "/") return "filesystem root";
  if (target === home) return "home directory";
  if (target.startsWith(home + "/")) return "personal files";
  if (/^\/(?:private\/)?tmp\/.+/.test(target)) return "temporary path, ownership unverified";
  if (/^\/(?:etc|usr|var|System|Library|bin|sbin)(\/|$)/.test(target)) return "system path";
}

export function candidates(text, cutoff) {
  return text.split("\n").filter(Boolean).map(line => JSON.parse(line))
    .filter(row => row.decision === "allow" && Date.parse(row.ts) >= cutoff)
    .map(({ts,cmd}) => {
      // Only a narrow set of simple arguments may leave the machine. Keep other hits for manual review.
      const bare = cmd.replace(/"(?:\\.|[^"\\])*"|'[^']*'/g, "");
      if (/^(rg|shasum|\/Users\/bob\/bin\/warrant request) /.test(cmd) && !/[;&|<>\n]|--pre\b/.test(bare) && !/\x60|\$\(/.test(cmd))
        return { ts, operation: cmd.split(" ")[0] + " (search, checksum or approval request)" };
      if (/^git push origin --delete (?:bugfix|feature|hotfix|release|support)\/[a-z0-9-]{1,90}$/.test(cmd))
        return { ts, operation: cmd, requiredLabel:cmd.split(" ").at(-1) };
      const target = removalTarget(cmd);
      if (target) return { ts, operation: "rm -rf (" + target + ")", requiredLabel:target.split(",")[0] };
      const risk = cmd.match(/rm -(?:rf|fr)|chmod 777|--force|--hard|\bdd\b|mkfs|eval |sudo|shutdown|reboot|--delete/i)?.[0] ?? "shell operation";
      return { ts, operation: risk + " (arguments withheld, inspect locally)" };
    });
}

function collectDecisions(warden) {
  const settings = read(claude + "/warden.yaml") + "\n" + optional(claude + "/.claude/warden.yaml");
  if (!/^auditAllowDecisions:\s*true\s*$/m.test(settings) || /^auditPath:/m.test(settings))
    throw Error("Check Warden audit configuration before reviewing the log");
  const summary = JSON.parse(run(process.execPath, [warden, "suggest", "--json", "--since", "1d", "--top", "15"]));
  const logs = [claude + "/warden-audit.jsonl", claude + "/warden-audit.jsonl.1"];
  const pattern = "rm\\s+-(rf|fr)|chmod 777|--force|--hard|\\bdd\\b|mkfs|eval |curl.*\\|.*sh|wget.*\\|.*sh|> /(etc|usr|var|sys)|sudo|shutdown|reboot|git .*push.*--delete";
  const matches = run("rg", ["-I", "--no-filename", "-i", pattern, logs[0], ...logs.slice(1).filter(existsSync)], { codes: [0,1] });
  const allowed = candidates(matches, Date.now() - 86400000);
  const frequent = summary.top.filter(r => r.count >= 10).map(({command,count}) => ({command,count}));
  const skill = read(plugin("warden") + "/commands/review-decisions.md");
  return { allowed, frequent, snippet: summary.snippet, period: summary.period, skill,
    guidance: "Collection complete. Include each requiredLabel verbatim. Give the exact UTC timestamp (including milliseconds) for each allowed operation except searches, checksums and approval requests. Treat remote deletions and personal, home, root or system removals as risky. Never infer authorization from timestamps. Temporary and withheld targets need local inspection. Mark action needed for inspection without claiming they are safe or dangerous. Give each frequent command and count together on one line. For git push origin --delete use exactly argsMatch: ['^push\\s+origin\\s+--delete\\s'] with decision: deny. Do not generate configuration blocks. Quote only the supplied snippet for recurring commands at threshold." };
}

export function collectInput(name) {
  if (name === "weekly-gems-commit-digest") return {
    commits: run("git", ["log", "master", "--since=7 days ago", "--format=%h %cs %s"]),
    window: "Already filtered to the last seven days. Include each hash. Omit counts and speculative claims.",
  };
  if (name === "agents-model-review") return modelReview();
  const warden = plugin("warden") + "/dist/cli.cjs";
  if (name === "agents-warden-decisions") return collectDecisions(warden);
  if (name !== "agents-guards") throw Error("Unknown Kiro job");
  return {
    warden: JSON.parse(run(process.execPath, [warden, "diagnose", "--json"], { codes: [0,1] })),
    loupe: run("python3", [plugin("loupe") + "/hooks/check_health.py"], { codes: [0,1] }),
    braid: run("braid", ["--check"], { codes: [0,1] }),
    guidance: "Give each failed or unknown check ID verbatim with its fix. Give the exact braid counts as N drift and N unmanaged. Include Loupe and braid. Preserve every guard and flag removals for review.",
  };
}

// A retry has a new terminal. A fallback shares the first attempt's terminal.
// Only a completed run with a checked result counts once in the denominator.
function costPerReport(history, rows) {
  const runs = history.filter(r => ["done", "failed"].includes(r.status));
  const byRun = Map.groupBy(rows, r => r.terminal);
  const accepted = runs.filter(r => r.status === "done" && r.terminal &&
    byRun.get(r.terminal)?.some(row => Array.isArray(row.issues) && !row.issues.length)).length;
  const summary = accepted + " accepted";
  if (!accepted || runs.some(r => !r.terminal || !byRun.has(r.terminal)) ||
      rows.some(row => !runs.some(r => r.terminal === row.terminal)))
    return summary + ", cost unknown";
  const kiro = rows.filter(r => r.backend === "kiro");
  const codex = rows.filter(r => r.backend === "codex");
  const tokens = codex.flatMap(r => r.usage?.length ? r.usage : [null]);
  const valid = n => Number.isFinite(n) && n >= 0;
  const mean = key => tokens.every(t => valid(t?.[key])) ?
    Number((tokens.reduce((sum,t) => sum + t[key], 0) / accepted).toFixed(2)) : "unknown";
  const credits = kiro.every(r => valid(r.credits)) ?
    (kiro.reduce((sum,r) => sum + r.credits, 0) / accepted).toFixed(4) : "unknown";
  return [summary, kiro.length && credits + " Kiro credits",
    codex.length && "Codex " + mean("input_tokens") + " input (" + mean("cached_input_tokens") +
      " cached), " + mean("output_tokens") + " output"].filter(Boolean).join(", ");
}

export function inventory(jobs, history, usage, models, template, codexModels=[]) {
  const { roles } = loadModels();
  return jobs.filter(j => !j.disabled).map(j => {
    const command = j.template ? template(j.template) : "";
    const backend = command.includes("run-briefing.mjs --local") ? "local" :
      command.includes("run-briefing.mjs --codex") ? "codex" :
      command.includes("run-briefing.mjs") || command.includes("kiro-cli") ? "kiro" :
      command.includes("/claude ") ? "claude" : j.agent || "unknown";
    const role = command.match(/--role ((?:maintenance|briefing)\.[\w.-]+)/)?.[1];
    const pair = role && reportPair(role, roles);
    const model = pair?.[0] || command.match(/--model (\S+)/)?.[1] || j.model;
    const effort = pair?.[1] || command.match(/--effort (\w+)/)?.[1] || [].concat(j.agent_args ?? []).join(" ").match(/--effort (\w+)/)?.[1];
    const runs = history.filter(r => r.automation === j.name && r.status !== "running");
    const records = usage.filter(r => !r.fallback && backend === (r.backend ?? "kiro") && r.name === j.name && r.model === model && r.effort === effort);
    const tokens = records.flatMap(r=>r.usage ?? []).filter(Boolean);
    const sum = key => tokens.reduce((n,r)=>n+(r[key] ?? 0),0);
    const checked = records.filter(r => Array.isArray(r.issues));
    const rejected = checked.filter(r => r.issues.length);
    const measured = rejected.filter(r => Number.isFinite(r.credits));
    const samples = records.filter(r => !r.issues?.length && Number.isFinite(r.credits));
    const count = issue => checked.filter(r => r.issues.includes(issue)).length;
    return { name:j.name, cron:j.cron, backend, model, effort,
      cost:backend === "local" ? null : costPerReport(runs, usage.filter(r => r.name === j.name)),
      quality: { checked:checked.length, rejected:rejected.length,
        rejectedCredits:measured.reduce((sum,r) => sum + r.credits,0).toFixed(4), metered:measured.length,
        accuracyErrors:count("accuracy"), omissions:count("omission"), falsePositives:count("false positive") },
      tokens:tokens.length ? {calls:tokens.length,input:sum("input_tokens"),cached:sum("cached_input_tokens"),output:sum("output_tokens")} : null,
      missing: backend === "codex" ? !codexModels.includes(model) : backend === "kiro" && !models.some(m => m.model_id === model),
      completed:runs.filter(r => r.status === "done").length, failed:runs.filter(r => r.status === "failed").length,
      missed:runs.filter(r => r.status === "missed").length, samples:samples.length,
      averageCredits:samples.length ? Number((samples.reduce((sum,r) => sum + r.credits, 0)/samples.length).toFixed(4)) : null };
  });
}

function modelReview() {
  const models = JSON.parse(run(kiro, ["chat","--list-models","--format","json"])).models;
  const jobs = JSON.parse(run(cli, ["list","--json"])).automations;
  const recent = r => Date.parse(r.at) >= Date.now() - 28 * 86400000;
  const history = JSON.parse(run(cli, ["history","--json"])).filter(recent);
  const usage = ["kiro","codex"].flatMap(id=>optional(state + "/"+id+"-usage.jsonl").split("\n").filter(Boolean)).map(line => JSON.parse(line)).filter(recent);
  const cache=JSON.parse(optional(home+"/.local/state/run-agent/codex/models_cache.json") || '{"models":[]}');
  const codexModels=cache.models.filter(m=>m.supported_reasoning_levels?.some(l=>l.effort==="medium")).map(m=>m.slug);
  const template = name => optional(home + "/.config/herdr-core/templates/" + name + ".md").match(/^command: (.*)$/m)?.[1] || "";
  const rows = inventory(jobs, history, usage, models, template,codexModels);
  const catalog = Object.fromEntries(models.map(m => [m.model_id,m.rate_multiplier]));
  const prior = JSON.parse(optional(state + "/model-baseline.json") || "null");
  const changed = prior ? [...new Set([...Object.keys(catalog),...Object.keys(prior.catalog)])]
    .filter(id => catalog[id] !== prior.catalog[id]) : null;
  const fallbacks=usage.filter(r=>r.fallback);
  const limitsSeen=optional(state+"/quota.jsonl").split("\n").filter(Boolean).map(line=>JSON.parse(line)).filter(row=>row.name && recent(row));
  return { jobs: rows, catalog, codexModels, changed, previousJobs:prior?.jobs, fallbacks, limitsSeen,
    coverage: "28 days of available history by job, NOT attributed to current backend. Missed schedules are not failed runs. Samples are metered Kiro reports only. Catalog values are relative multipliers. Local jobs need no pins.",
    limits: "No trust-all. Keep Claude where a plug-in, vault write, cleanup, cursor, or search requires it until proven equivalent. Kiro web trial lacked search. Haiku lost details on Warden decisions, hygiene, dependency PRs, backlog and checkup. Never lower those without a better comparison." };
}
