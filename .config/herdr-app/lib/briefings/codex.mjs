import { Codex } from "@openai/codex-sdk";
import { globSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { readOff } from "../agent-availability.mjs";

export function checkAnswer(turn, web, log=[]) {
  const allowed = ["reasoning","agent_message","todo_list"];
  if (web) allowed.push("web_search");
  // The SDK also emits a generic exec event for a hosted search. Verify its calls in the rollout.
  const calls=log.filter(e=>e.type==="response_item" && e.payload.type==="custom_tool_call").map(e=>e.payload);
  const searchOnly = web && calls.length && calls.every(c=>c.name==="exec" && c.input.includes("tools.web__run(") &&
    !/tools\s*(?:\[|\.(?!web__run\())/.test(c.input));
  const unexpected = turn.items.find(i => !allowed.includes(i.type) &&
    !(i.type==="error" && i.severity==="warning" && i.message.startsWith("`[features].multi_agent` is deprecated")) &&
    !(searchOnly && i.type==="tool_call" && i.tool==="exec"));
  if (unexpected) throw Error("Unexpected Codex event: " + JSON.stringify(unexpected).slice(0,350));
  const text = turn.finalResponse.trim();
  if (!text || text === "UNVERIFIED") throw Error("Codex could not verify the report");
  const searches = turn.items.filter(i => i.type === "web_search").length;
  if (web && (!searches || !/https:\/\//.test(text))) throw Error("Missing Codex web search or sources");
  return {text,searches};
}

// The runner supplies all local evidence. Only hosted web search is needed for research.
export async function askCodex(job, prompt, web, recordUsage) {
  if (readOff().codex) throw Error("Codex is marked unavailable");
  const dir = mkdtempSync(tmpdir() + "/herdr-report-");
  try {
    const client = new Codex({
      env:{...process.env,CODEX_HOME:homedir()+"/.local/state/run-agent/codex"},
      codexPathOverride:homedir()+"/.local/share/mise/shims/codex",
      config:{agents:{enabled:false},features:{shell_tool:false,multi_agent_v2:false,js_repl:false},check_for_update_on_startup:false},
      configOverrides:["mcp_servers={}","plugins={}"],
    });
    const thread = client.startThread({
      model:job.model, modelReasoningEffort:job.effort, sandboxMode:"read-only", approvalPolicy:"never",
      workingDirectory:dir, skipGitRepoCheck:true, webSearchMode:web ? "live" : "disabled",
    });
    const turn = await thread.run(prompt,{signal:AbortSignal.timeout(600000)});
    recordUsage(turn.usage);
    console.error(JSON.stringify({...job,thread:thread.id,usage:turn.usage}));
    const files=globSync("????/??/??/*-"+thread.id+".jsonl",{cwd:homedir()+"/.codex/sessions",withFileTypes:true});
    if (files.length!==1) throw Error("Cannot verify Codex session");
    const log=readFileSync(files[0].parentPath+"/"+files[0].name,"utf8").trim().split("\n").map(line=>JSON.parse(line));
    const ctx=log.find(e=>e.type==="turn_context")?.payload;
    if (ctx?.model!==job.model || ctx.effort!==job.effort || ctx.cwd!==dir ||
        ctx.sandbox_policy?.type!=="read-only" || ctx.approval_policy!=="never") throw Error("Unexpected Codex settings");
    return checkAnswer(turn,web,log);
  } finally { rmSync(dir,{recursive:true,force:true}); }
}
