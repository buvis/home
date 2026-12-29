import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { backupReport, dependencies, echoReport, scanDependencies } from "../lib/briefings/local.mjs";
import { checkAnswer } from "../lib/briefings/codex.mjs";
import { collect, digests, checkCoverage, renderCurated, storeDigest } from "../lib/briefings/digests.mjs";
import { inventory } from "../lib/briefing-inputs.mjs";
import { resolveJob, reviewReport } from "../bin/run-briefing.mjs";

test("dependency review flags security suffixes, legacy CI and every old PR", () => {
  const prs = Array.from({length:36},(_,i) => ({
    number:i+1, title:"fix(deps): bump lib"+(i===0?" [security]":""), labels:[],
    createdAt:"2026-11-01", statusCheckRollup:i===1?[{state:"FAILURE",context:"lint"}]:[],
  }));
  const report = dependencies([{name:"a/b",prs}],Date.parse("2026-12-29"));
  assert.match(report,/36 dependency PRs, 1 security, 1 failing, 36 over 14 days/);
  assert.match(report,/a\/b#2 .*: lint/);
  for (const p of prs) assert.ok(report.includes("a/b#"+p.number+" "));
  assert.throws(()=>scanDependencies(()=>""),/No repositories/);
});

test("Cricut output distinguishes a clean copy, no offline data, errors and uncommitted changes", () => {
  const ok={status:0,stdout:"BACKUP: 2 projects",stderr:""};
  const error={status:1,stdout:"",stderr:"bad canvas"};
  assert.match(backupReport(ok,"",""),/^Status: nothing to do/);
  assert.match(backupReport(error,"",""),/^Status: action needed[\s\S]*bad canvas/);
  assert.match(backupReport({...error,stderr:"save the projects for offline use"},"",""),/^Status: nothing to do/);
  assert.match(backupReport(ok," M PROJECTS.md","| Project | ID |\n| Hat | 12 |"),/action needed[\s\S]*Hat[\s\S]*step 3/);
});

test("web reports require live search and linked evidence with no local tool use", () => {
  const turn={finalResponse:"News https://example.com/a",items:[{type:"web_search"}]};
  assert.equal(checkAnswer(turn,true).searches,1);
  assert.throws(()=>checkAnswer({...turn,items:[]},true));
  assert.throws(()=>checkAnswer({...turn,finalResponse:"UNVERIFIED"},true));
  for (const type of ["command_execution","file_change","mcp_tool_call","collab_tool_call"])
    assert.throws(()=>checkAnswer({...turn,items:[...turn.items,{type}]},true));
  const exec = {...turn,items:[...turn.items,{type:"tool_call",tool:"exec"}]};
  const call = input => ({type:"response_item",payload:{type:"custom_tool_call",name:"exec",input}});
  const search = call("text(await tools.web__run({}))");
  assert.throws(()=>checkAnswer(exec,true));
  assert.equal(checkAnswer(exec,true,[search]).searches,1);
  assert.throws(()=>checkAnswer(exec,true,[search,call("tools.exec_command({})")]));
  assert.throws(()=>checkAnswer(exec,false,[search]));
});

test("the Echo thresholds use exact overrides and distinguish historical skips", () => {
  const sample = "total echo events: 100\n=== Noise\ndeny_total=6 second-attempt-allow=3 (50%)\n  6x 2nd=3(50%)  load  file.py\n=== Skip distribution ===\n  ripgrep-timeout: 1";
  assert.match(echoReport(sample),/HIGH: review stopword candidate load/);
  assert.doesNotMatch(echoReport(sample),/latency/);
  assert.match(echoReport(sample.replace("timeout: 1","timeout: 2")),/latency/);
  assert.match(echoReport("LOW: no Echo events"),/^Status: nothing to do/);
  assert.throws(()=>echoReport("broken"));
});

test("only the scheduled digests and web jobs accept the Codex template and effort", () => {
  const template=readFileSync(new URL("../docs/dev/project-management/discovery/maintenance-automations/herdr-codex.md",import.meta.url),"utf8");
  assert.match(template,/run-agent .*prepare-agent-home codex .*node /);
  const args=template.match(/run-briefing\.mjs (.*)'/)[1].split(" ");
  for (const [name,repo] of Object.entries(digests)) {
    const task="Use the digest-github-repo skill to digest "+repo+" in "+(name==="weekly-superpowers"?"activity-digest":"curated-list")+" mode.";
    assert.equal(resolveJob(args,task).name,name);
    assert.throws(()=>resolveJob(["--local"],task));
  }
  for (const name of ["weekly-cricut-project","useful-local-ai-models","unattended-macos-agent-safety"]) {
    const task=process.env.HOME+"/.local/state/herdr-automations/briefings/"+name+".md";
    assert.equal(resolveJob(args,task).backend,"codex");
    assert.throws(()=>resolveJob([...args.slice(0,-1),"low"],task));
  }
  assert.throws(()=>resolveJob(args,"digest another/repo in curated-list mode."));
});

test("weekly reviews separate Codex token counts from Kiro credit samples and allow Codex trials", () => {
  const model="gpt-6.2-sol";
  const record={name:"a",backend:"codex",model,effort:"medium",usage:[{input_tokens:100,cached_input_tokens:75,output_tokens:8}]};
  const jobs=inventory([{name:"a",template:"codex"},{name:"b",template:"other"}],[],[record],[],
    t=>t==="codex"?"run-briefing.mjs --codex --model "+model+" --effort medium":"/bin/claude --model sonnet --effort medium",[model]);
  assert.equal(jobs[0].samples,0);
  assert.equal(jobs[0].missing,false);
  const report=reviewReport({jobs,codexModels:[model],catalog:{},changed:[]},
    JSON.stringify([{job:"b",model,effort:"medium",test:"Compare both against the frozen fixture."}]));
  assert.match(report,/1 on Claude Code/);
  assert.match(report,/100 input \(75 cached\), 8 output/);
  assert.match(report,/vs codex gpt-6.2-sol medium/);
});

test("curated lists get descriptions before classification, deduplicate known items and reject invalid handles", async () => {
  const config={sections:[{name:"Editing"}]};
  const inputs=["a/tool","b/known","c/..","d/deleted"].map((item,i)=>({id:String(i),title:"Add https://github.com/"+item,item}));
  const rows=inputs.map(i=>({item:i.item,ids:[i.id],reason:"ambiguous"}));
  const calls=[],notes=[];
  const body=await renderCurated(config,inputs,rows,new Set(["b/known"]),path=>{
    calls.push(path);
    return path==="repos/d/deleted"?null:{description:"Grammar checker",stargazers_count:2};
  },"own/list",notes,async prompt=>{
    assert.match(prompt,/Grammar checker/);
    return '[{"ids":["0"],"section":"Editing"}]';
  });
  assert.deepEqual(calls,["repos/a/tool","repos/d/deleted"]);
  assert.match(body,/Editing[\s\S]*Grammar checker ★2/);
  assert.match(body,/Dropped[\s\S]*repo not found/);
  assert.equal(notes.length,1);
  assert.throws(()=>checkCoverage(inputs,rows.slice(1)));
  assert.throws(()=>checkCoverage(inputs,[...rows,rows[0]]));
});

test("GitHub collection respects the cursor, rejects partial searches and propagates outages", () => {
  const cfg={last_check:"2026-12-27",mode:"activity-digest"};
  const api=path=>path.includes("/commits?")?[]:path.includes("search/")?
    {items:[{number:1,updated_at:"2026-12-26"}]}:{default_branch:"master"};
  assert.deepEqual(collect("a/b",cfg,api).inputs,[]);
  assert.throws(()=>collect("a/b",cfg,p=>p.includes("search/")?{incomplete_results:true}:api(p)));
  assert.throws(()=>collect("a/b",cfg,()=>{throw Error("403")}),/403/);
});

test("a vault write uses a new private note, preserves other dates and refuses a stale cursor", t => {
  const folder=mkdtempSync(tmpdir()+"/test-digest-");
  t.after(()=>rmSync(folder,{recursive:true,force:true}));
  const registry=folder+"/repos.yaml", date="2026-12-27",stamp="2026-12-29T11:00:00";
  const previous='repos:\n  a/b:\n    mode: curated-list\n    last_check: "2026-12-27"\n  c/d:\n    last_check: "2026-12-27"\n';
  writeFileSync(registry,previous);
  const note=storeDigest(folder,"a/b",date,stamp,"report");
  assert.equal(readFileSync(note,"utf8"),"report\n");
  assert.equal(readFileSync(registry,"utf8"),previous.replace(date,"2026-12-29"));
  assert.throws(()=>storeDigest(folder,"a/b",date,stamp,"stale"),/cursor/);
  assert.throws(()=>storeDigest(folder,"c/d",date,stamp,"overwrite"),/EEXIST/);
  assert.equal(readFileSync(note,"utf8"),"report\n");
});
