// Inside run-agent and prepare-agent-home. Keep Claude's TTY and the template's exact argument list.
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { briefingForPrompt } from "../mods/automations/briefing-reviews.mjs";
import { blocked, claudeStop, Deferred } from "../lib/briefings/recovery.mjs";
import { enqueue } from "./retry-briefings.mjs";
import { reportPair } from "../lib/load-models.mjs";
import { readScheduledTask } from "../lib/briefings/task.mjs";

const argv=process.argv.slice(2);
const raw=argv.at(-2)==="--mcp-config" ? [...argv,await readScheduledTask()] : argv;
const index=raw.indexOf("--role");
const role=raw[index+1];
const allowed=["maintenance.claude","maintenance.claude-light"];
if (index>=0 && (!allowed.includes(role) || raw.includes("--model") || raw.includes("--effort")))
  throw Error("Invalid maintenance role");
const pair=index<0 ? null : reportPair(role);
const args=pair ? [...raw.slice(0,index),"--model",pair[0],"--effort",pair[1],...raw.slice(index+2)] : raw;
const hook=args[0]==="--stop";
const name=hook ? process.env.HERDR_REPORT_NAME : briefingForPrompt(homedir(),args.at(-1));
const model=hook ? process.env.HERDR_REPORT_MODEL : args[args.indexOf("--model")+1];
const effort=hook ? process.env.HERDR_REPORT_EFFORT : args[args.indexOf("--effort")+1];
const job={name,model,backend:"claude",effort};

function defer(error) {
  console.error(error.message);
  if (!enqueue(name,error.until)) console.error("No separate retry scheduled.");
}

if (hook) {
  const event=JSON.parse(readFileSync(0,"utf8"));
  if (name && model && event.hook_event_name==="StopFailure" && event.error==="rate_limit" && !event.agent_id) {
    const error=claudeStop(job,readFileSync(event.transcript_path,"utf8"));
    if (error) defer(error);
    else console.error("Stopped during maintenance. Inspect the run before retrying.");
  }
} else {
  if (!name || (!pair && !allowed.some(key=>{const [m,e]=reportPair(key); return model===m && effort===e;})) ||
      args[0]!==homedir()+"/.local/bin/claude") throw Error("Unexpected maintenance task or command");
  const until=blocked(job);
  if (!until) process.execve(args[0],args,{...process.env,HERDR_REPORT_NAME:name,HERDR_REPORT_MODEL:model,HERDR_REPORT_EFFORT:effort});
  try { defer(new Deferred(until)); }
  finally {
    process.stdout.write("\x1b]7501;state=error:app=herdr-report\x07");
    process.exitCode=1;
  }
}
