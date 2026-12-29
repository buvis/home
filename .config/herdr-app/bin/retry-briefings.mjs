// launchd runs an installed copy. Use built-ins only. Queue files supply no commands or arguments.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { pathToFileURL } from "node:url";

const home=homedir(), state=home+"/.local/state/herdr-automations";
const cli=(...args)=>execFileSync(home+"/.local/bin/herdr-automations",args,{encoding:"utf8",timeout:10000});
function list() {
  const status=JSON.parse(cli("list","--json"));
  return status.backend==="hc" && status.paused===false ? status.automations : [];
}
const scheduled=r=>["cron","catchup"].includes(r?.trigger);
const eligible=j=>j && !j.disabled && j.machine_scope==="local" && /^herdr-(codex|kiro(-light)?|maintenance(-light)?)$/.test(j.template);
const fingerprint=({last,line,...job})=>createHash("sha256").update(JSON.stringify(job)).digest("hex");

export function enqueue(name,until,{dir=state,terminal=process.env.HC_TERMINAL_ID,jobs,now=Date.now()}={}) {
  if (!terminal || !Number.isFinite(until) || until<=now) return false;
  const j=(jobs??list()).find(j=>j.name===name && j.last?.terminal===terminal);
  const r=j?.last, next=Date.parse(j?.next);
  if (!eligible(j) || !scheduled(r) || r.automation!==name || !["running","failed"].includes(r.status) ||
      !/^[a-z0-9-]+$/.test(r.run_id) || !(next>until)) return false;
  const file=dir+"/pending/"+r.run_id+".json";
  mkdirSync(dir+"/pending",{recursive:true,mode:0o700});
  const data={until,next,job:fingerprint(j)};
  writeFileSync(file+"."+process.pid,JSON.stringify(data),{mode:0o600,flag:"wx"});
  renameSync(file+"."+process.pid,file);
  console.error(name+" deferred until "+new Date(until).toISOString());
  return true;
}

export function retryDue({dir=state,now=Date.now(),jobs,launch=name=>cli("run",name,"--bg")}={}) {
  const queue=dir+"/pending";
  if (!existsSync(queue)) return;
  for (const entry of readdirSync(queue).filter(f=>/^[a-z0-9-]+\.json$/.test(f))) {
    const file=queue+"/"+entry;
    try {
      const row=JSON.parse(readFileSync(file,"utf8"));
      if (row.until>now) continue;
      const j=(jobs??list()).find(j=>j.last?.run_id+".json"===entry);
      const current=eligible(j) && scheduled(j.last) && j.last.automation===j.name &&
        row.job===fingerprint(j) && row.next===Date.parse(j.next) && row.next>now && Number.isFinite(row.until);
      if (current && j.last.status==="running") continue;
      // Claim before launch. A manual run cannot enqueue another retry.
      const retry=current && j.last.status==="failed";
      renameSync(file,file+(retry?".claimed":".cancelled"));
      console.log(new Date(now).toISOString(),entry,retry?"claimed":"cancelled");
      if (retry) launch(j.name);
    } catch (error) {
      console.error(entry,error.message);
      process.exitCode=1;
    }
  }
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) retryDue();
