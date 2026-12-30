import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { recover, quota, claudeStop, blocked, Deferred } from "../lib/briefings/recovery.mjs";
import { enqueue, retryDue } from "../bin/retry-briefings.mjs";
import { kiroAnswer, reviewReport } from "../bin/run-briefing.mjs";

const now = Date.parse("2026-12-29T18:00Z");
const guards={backend:"kiro",model:"claude-haiku-5.5",name:"agents-guards",effort:"medium"};
const digest={backend:"codex",model:"gpt-6.2-sol",name:"weekly-superpowers",effort:"medium"};
const web={...digest,name:"weekly-cricut-project"};
const kLimit="You've reached your monthly usage limit. Please return next month to continue building.";
const cLimit="You’ve hit your usage limit. Try again at 11:35 PM.";
function fixture(t) {
  const dir=mkdtempSync(tmpdir()+"/herdr-retry-");
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  return {dir,now,off:{},plans:dir};
}
test("a Kiro account reset persists across jobs. A trial never switches models", async t=>{
  const opts=fixture(t),calls=[];
  const ask=async job=>{
    calls.push([job.backend,job.model,job.effort]);
    if(job.backend==="kiro") throw Error(kLimit);
    return "answer";
  };
  assert.equal(await recover(guards,ask,opts),"answer");
  await recover({...guards,name:"agents-warden-decisions",model:"claude-sonnet-5.5"},ask,opts);
  await assert.rejects(recover(guards,ask,{...opts,trial:true}),Deferred);
  assert.deepEqual(calls,[[ "kiro","claude-haiku-5.5","medium"],...Array(2).fill(["codex","gpt-6.2-sol","medium"])]);
  assert.equal(blocked(guards,opts),Date.UTC(2027,0,1));
  assert.equal(blocked(guards,{...opts,now:Date.UTC(2027,0,1)}),0);
});
test("Codex limits permit only tool-free Sonnet for digest calls. Web must wait",async t=>{
  const opts=fixture(t),calls=[];
  const ask=job=>{
    calls.push(job.backend);
    if(job.backend==="codex") throw Error(cLimit);
    assert.equal(job.model,"claude-sonnet-5.5");
    assert.equal(job.effort,"medium");
    return "ok";
  };
  assert.equal(await recover(digest,ask,opts),"ok");
  await assert.rejects(recover(web,ask,opts),Deferred);
  assert.deepEqual(calls,["codex","kiro"]);
});
test("skip manual holds, keep the earliest timed reset, and never retry a denial or rejected output",async t=>{
  const opts=fixture(t);
  const off={codex:{until:null},kiro:{until:now+20000}};
  await assert.rejects(recover(digest,assert.fail,{...opts,off}),e=>e instanceof Deferred && e.until===now+20000);
  for (const msg of ["Permission denied", "Unexpected Codex event: "+cLimit,"HTTP 429","401 authentication failed","Report rejected","timeout","You've hit your context limit"]) {
    let calls=0;
    await assert.rejects(recover(digest,()=>{calls++; throw Error(msg)},opts), e=>e.message===msg);
    assert.equal(calls,1);
  }
  assert.equal(blocked(digest,opts),0);
});
test("only provider errors carry quota. A later model limit must not suppress a different model",t=>{
  const opts=fixture(t);
  const stop={type:"assistant",error:"rate_limit",isApiErrorMessage:true,apiErrorParams:{limit_kind:"model",rate_limit_info:{resetsAt:(now+60000)/1000}}};
  const claude={name:"repos-hygiene-all",backend:"claude",model:"sonnet",effort:"medium"};
  const user={type:"user",message:{content:"Start"}};
  const log=(...rows)=>rows.map(r=>JSON.stringify(r)).join("\n");
  assert.equal(claudeStop(claude,log(user,{type:"assistant",message:{content:[{type:"tool_use"}]}},stop),opts),null);
  assert.equal(blocked(claude,opts),now+60000);
  assert.equal(blocked({...claude,model:"haiku"},opts),0);
  assert.equal(claudeStop(claude,log(user,stop),opts).until,now+60000);
  assert.equal(claudeStop(claude,log(user,stop,user),opts),null);
  assert.equal(claudeStop(claude,log(user,{type:"system",subtype:"compact_boundary"},stop),opts),null);
  assert.equal(quota("kiro",new Error("Permission denied: "+kLimit),now),null);
});
const run={automation:web.name,terminal:"t2",trigger:"cron",status:"running",run_id:web.name+"-4321"};
const job={name:web.name,repo:"/repo",template:"herdr-codex",machine_scope:"local",prompt:"report",cron:"* * * * 2",next:new Date(now+7200000).toISOString(),last:run};
test("queue only the active scheduled run. Retry once after reset and never chain a manual retry",t=>{
  const opts=fixture(t),calls=[];
  const pending={...opts,terminal:"t2",jobs:[job]};
  const due={...pending,now:now+60000,jobs:[{...job,last:{...run,status:"failed"}}],launch:name=>calls.push(name)};
  assert.equal(enqueue(web.name,now+60000,{...pending,terminal:"t3"}),false);
  assert.equal(enqueue(web.name,now+60000,{...pending,jobs:[{...job,last:{...run,trigger:"manual"}}]}),false);
  assert.equal(enqueue(web.name,now+60000,pending),true);
  retryDue({...due,now});
  assert.deepEqual(calls,[]);
  retryDue(due);
  retryDue(due);
  assert.deepEqual(calls,[web.name]);
});
test("a newer run, success, pause, edit, or next occurrence cancels the queued run",t=>{
  for (const change of [{last:{run_id:"other",status:"failed"}},{last:{...run,status:"done"}},{disabled:true},{prompt:"edited"},{machine_scope:"all"},{next:new Date(now+86400000).toISOString()}]) {
    const opts=fixture(t);
    enqueue(web.name,now+1,{...opts,terminal:"t2",jobs:[job]});
    const failed={...job,last:{...run,status:"failed"}};
    const due={...opts,now:now+1000,launch:assert.fail};
    retryDue({...due,jobs:[{...failed,...change}]});
    retryDue({...due,jobs:[failed]});
  }
});

test("the latest plan limit wins over earlier limits, ignoring stale manual holds",t=>{
  const opts=fixture(t);
  for (const n of [4,2]) {
    const file=opts.dir+"/"+n;
    mkdirSync(file);
    writeFileSync(file+"/state.json",JSON.stringify({locked:{
      "codex gpt-6.2-sol":{until:now+n},kiro:{manual:true,until:now+n},
    }}));
  }
  assert.equal(blocked(digest,opts),now+4);
  assert.equal(blocked(guards,opts),0);
});

test("Kiro failure events are separate from prompt or response text, with no reset guessed for overage",()=>{
  const stream={status:1,stdout:JSON.stringify({type:"runFinished",data:{status:"error",error:{message:kLimit}}}),stderr:""};
  assert.throws(()=>kiroAnswer(stream,guards),e=>quota("kiro",e,now)?.until===Date.UTC(2027,0,1));
  const tool=JSON.stringify({data:{update:{sessionUpdate:"tool_call"}}});
  assert.throws(()=>kiroAnswer({...stream,stdout:tool+"\n"+stream.stdout},guards),/Unexpected Kiro tool call/);
  assert.throws(()=>kiroAnswer({...stream,stdout:"",stderr:"• "+kLimit},guards),e=>!!quota("kiro",e,now));
  assert.throws(()=>kiroAnswer({...stream,status:0,stdout:JSON.stringify({type:"runFinished",data:{status:"success",finalText:kLimit}})},guards),
    e=>quota("kiro",e,now)===null);
  assert.equal(quota("kiro",Error("You've reached your overage limit."),now).until,null);
  assert.equal(quota("kiro",Error("You've reached your weekly usage limit."),now).until,now+7*86400000);
});

test("weekly reports show actual fallback pins, errors and spend separately",()=>{
  const result=reviewReport({jobs:[],catalog:{},limitsSeen:[{}],fallbacks:[
    {...digest,at:"today",issues:[],usage:[{input_tokens:19,cached_input_tokens:11,output_tokens:4}]},
    {...guards,at:"yesterday",issues:["omission"],credits:0.15}]},"[]");
  assert.match(result,/1 quota stops, 2 fallback/);
  assert.match(result,/codex gpt-6.2-sol medium checked 19 input, 11 cached, 4 output/);
  assert.match(result,/kiro claude-haiku-5.5 medium rejected \(omission\) 0.15 credits/);
});

function sandbox(t) {
  const {dir:home}=fixture(t);
  const bin=home+"/.local/bin", state=home+"/.local/state/herdr-automations";
  mkdirSync(bin,{recursive:true});
  mkdirSync(state+"/briefings",{recursive:true});
  const env={PATH:bin+":/bin:/usr/bin",HOME:home,HC_TERMINAL_ID:"t2"};
  const exec=(script,args=[],input)=>spawnSync(process.execPath,[new URL("../bin/"+script+".mjs",import.meta.url).pathname,...args],
    {env,encoding:"utf8",input:JSON.stringify(input)});
  const program=(name,text)=>writeFileSync(bin+"/"+name,"#!/bin/sh\n"+text+"\n",{mode:0o700});
  program("herdr-automations",'case "$1" in list) cat "$HOME/list";; run) echo "$@" >> "$HOME/launched";; history) echo "[]";; esac');
  const list=(entry,paused=false)=>writeFileSync(home+"/list",JSON.stringify({automations:[entry],backend:"hc",paused}));
  return {env,home,bin,state,program,list,exec};
}

test("a native Claude check keeps the CLI options, and a known hold prevents starting cleanup",t=>{
  const {env,bin,home,state,program,list,exec}=sandbox(t);
  const name="repos-hygiene-all", file=state+"/briefings/"+name+".md";
  const args=[bin+"/claude","--model","sonnet","--effort","medium","--permission-mode","auto",file];
  const last={...run,automation:name,run_id:name+"-415"};
  const entry={...job,name,template:"herdr-maintenance",last,next:new Date(Date.now()+3600000).toISOString()};
  list(entry);
  program("claude",'echo "$HERDR_REPORT_NAME $HERDR_REPORT_MODEL $@"');
  const ok=exec("start-maintenance",args);
  assert.equal(ok.status,0,ok.stderr);
  assert.equal(ok.stdout.trim(),name+" sonnet "+args.slice(1).join(" "));
  const byRole=exec("start-maintenance",[args[0],"--role","maintenance.claude",...args.slice(5)]);
  assert.equal(byRole.status,0,byRole.stderr);
  assert.equal(byRole.stdout,ok.stdout);
  const wrong=exec("start-maintenance",[args[0],"--role","briefing.codex",...args.slice(5)]);
  assert.notEqual(wrong.status,0);
  assert.doesNotMatch(wrong.stdout,/--permission-mode/);
  const transcript_path=home+"/session.jsonl";
  const reset=Math.ceil(Date.now()/1000)+900;
  const refusal={type:"assistant",isApiErrorMessage:true,error:"rate_limit",quotaLimits:{resetsAt:reset}};
  writeFileSync(transcript_path,[{type:"user",message:{content:"Start"}},refusal].map(r=>JSON.stringify(r)).join("\n"));
  env.HERDR_REPORT_NAME=name;
  env.HERDR_REPORT_MODEL="sonnet";
  const input={hook_event_name:"StopFailure",error:"rate_limit",transcript_path};
  const hook=exec("start-maintenance",["--stop"],input);
  assert.equal(hook.status,0,hook.stderr);
  const pending=state+"/pending/"+last.run_id+".json";
  assert.equal(JSON.parse(readFileSync(pending)).until,reset*1000);
  const held=exec("start-maintenance",args);
  assert.equal(held.status,1);
  assert.match(held.stdout,/state=error/);
  assert.doesNotMatch(held.stdout,/--permission-mode/);
});

test("the installed worker respects pause-all and invokes the scheduler only once, without a shell",t=>{
  for (const paused of [true,false]) {
    const {exec,state,home,list}=sandbox(t);
    const entry={...job,next:new Date(Date.now()+3600000).toISOString()};
    assert.ok(enqueue(web.name,Date.now()-1,{dir:state,now:0,terminal:"t2",jobs:[entry]}));
    list({...entry,last:{...run,status:"failed"}},paused);
    for(let i=0;i<2;i++){
      const worker=exec("retry-briefings");
      assert.equal(worker.status,0,worker.stderr);
    }
    const calls=()=>readFileSync(home+"/launched","utf8");
    if (paused) assert.throws(calls,{code:"ENOENT"});
    else assert.equal(calls(),"run "+web.name+" --bg\n");
  }
});

test("the runner keeps the last report when Kiro hits quota and Codex is also held",t=>{
  const {exec,home,state,program,list}=sandbox(t);
  const name="weekly-gems-commit-digest";
  const last={...run,automation:name,run_id:name+"-765"};
  list({...job,name,template:"herdr-kiro-light",last,next:new Date(Date.now()+86400000).toISOString()});
  const file=state+"/briefings/"+name+".md";
  writeFileSync(file,"old");
  mkdirSync(home+"/.local/state/herdr-app");
  const until=Date.now()+60000;
  writeFileSync(home+"/.local/state/herdr-app/agents-off.json",JSON.stringify({codex:{until}}));
  program("git","echo 'abcdef99 subject'");
  program("kiro-cli",'echo "You’ve reached your weekly usage limit." >&2; exit 1');
  const result=exec("run-briefing",["--model",guards.model,"--effort","medium","Summarize commits on master from the last seven days."]);
  assert.equal(result.status,1);
  assert.match(result.stdout,/state=error/);
  assert.equal(readFileSync(file,"utf8"),"old");
  assert.equal(JSON.parse(readFileSync(state+"/pending/"+last.run_id+".json")).until,until);
});

test("Kiro to Codex checks the SDK settings, verifies hashes, and accounts for rejected fallback output",t=>{
  for (const bad of [false,true]) {
    const {exec,state,home,program}=sandbox(t);
    const file=state+"/briefings/weekly-gems-commit-digest.md";
    writeFileSync(file,"old");
    program("git","echo 'abcdef99 subject'");
    program("kiro-cli",'echo "You’ve reached your weekly usage limit." >&2; exit 1');
    const shims=home+"/.local/share/mise/shims";
    mkdirSync(shims,{recursive:true});
    const answer=bad ? "missed the hash" : "abcdef99 subject";
    writeFileSync(shims+"/codex",`#!${process.execPath}
const fs=require("node:fs"),args=process.argv,home=process.env.HOME;
if (args.includes("--help")) process.exit(0);
if (process.env.CODEX_HOME!==home+"/.local/state/run-agent/codex" || !args.includes('web_search="disabled"')) process.exit(2);
fs.readFileSync(0);
const arg=k=>args[args.indexOf(k)+1];
const payload={cwd:arg("--cd"),model:arg("--model"),effort:args.includes('model_reasoning_effort="medium"')?"medium":"",
  sandbox_policy:{type:arg("--sandbox")},approval_policy:args.includes('approval_policy="never"')?"never":""};
const folder=home+"/.codex/sessions/2026/12/29";
fs.mkdirSync(folder,{recursive:true});
fs.writeFileSync(folder+"/roll-test.jsonl",JSON.stringify({type:"turn_context",payload}));
for (const event of [{type:"thread.started",thread_id:"test"},{type:"turn.started"},
  {type:"item.completed",item:{type:"agent_message",text:"${answer}"}},
  {type:"turn.completed",usage:{input_tokens:11,output_tokens:4}}]) console.log(JSON.stringify(event));
`,{mode:0o700});
    const result=exec("run-briefing",["--model",guards.model,"--effort","medium","Summarize commits on master from the last seven days. Save to "+file]);
    assert.equal(result.status,bad?1:0,result.stderr);
    assert.equal(readFileSync(file,"utf8").trim(),bad?"old":answer);
    const usage=JSON.parse(readFileSync(state+"/codex-usage.jsonl"));
    const first=JSON.parse(readFileSync(state+"/kiro-usage.jsonl"));
    assert.equal(first.terminal,"t2");
    assert.equal(usage.terminal,first.terminal);
    assert.equal(first.issues,undefined);
    assert.equal(first.credits,undefined);
    assert.deepEqual(usage.issues,bad?["omission"]:[]);
    assert.equal(usage.fallback,true);
    assert.equal(usage.usage[0].input_tokens,11);
    assert.equal(usage.model,"gpt-6.2-sol");
  }
});

test("a failed provider response keeps its measured credits",()=>{
  const stdout=JSON.stringify({type:"metadata",data:{meteringUsage:[{unit:"credit",value:0.03}]}});
  const measured=[];
  assert.throws(()=>kiroAnswer({status:1,stdout,stderr:"failed"},guards,n=>measured.push(n)),/failed/);
  assert.deepEqual(measured,[0.03]);
});
