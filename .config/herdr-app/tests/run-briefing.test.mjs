import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import test from "node:test";
import { parseTurn, resolveJob, reviewReport } from "../bin/run-briefing.mjs";
import { candidates, devtmp, inventory, standup } from "../lib/briefing-inputs.mjs";

const base = new URL("../docs/dev/project-management/discovery/maintenance-automations/",import.meta.url);
const file = name => readFileSync(new URL(name,base),"utf8");
const sonnet = "claude-sonnet-5.5";
const haiku = "claude-haiku-5.5";

test("the scheduler sees completion only after a report and run archive, and a failure preserves both", t => {
  const home = mkdtempSync(tmpdir()+"/briefing-");
  t.after(() => rmSync(home,{recursive:true,force:true}));
  const bin = home+"/.local/bin", state = home+"/.local/state/herdr-automations";
  mkdirSync(bin,{recursive:true});
  const run = {automation:"agents-qwen",run_id:"agents-qwen-42",terminal:"t42",status:"running"};
  writeFileSync(bin+"/herdr-automations","#!/bin/sh\necho '"+JSON.stringify([run])+"'\n",{mode:0o700});
  writeFileSync(bin+"/python3","#!/bin/sh\necho '## Verdict\n\n**HOLD**'\n",{mode:0o700});
  const file = state+"/briefings/agents-qwen.md";
  const launch = () => spawnSync(process.execPath,[new URL("../bin/run-briefing.mjs",import.meta.url).pathname,"--local",file],{
    env:{HOME:home,PATH:bin+":/bin:/usr/bin",HC_TERMINAL_ID:run.terminal},encoding:"utf8",
  });
  const good = launch();
  assert.equal(good.status,0,good.stderr);
  assert.match(good.stdout,/state=working.*Status: nothing to do[\s\S]*state=done/);
  const original = readFileSync(file,"utf8");
  assert.equal(readFileSync(state+"/archive/agents-qwen-42.md","utf8"),original);
  writeFileSync(bin+"/python3","#!/bin/sh\nexit 1\n");
  const bad = launch();
  assert.equal(bad.status,1);
  assert.match(bad.stdout,/state=error/);
  assert.equal(readFileSync(file,"utf8"),original);
});

test("the seven new routes bind the sandboxed command to the intended job", () => {
  for (const [name,model] of Object.entries({
    "weekly-gems-commit-digest":haiku, "agents-guards":haiku, "agents-model-review":haiku,
    "agents-warden-decisions":sonnet, "agents-qwen":null, "portfolio-standup":null, "repos-devtmp":null,
  })) {
    const job = JSON.parse(file("jobs/" + name + ".json"));
    const template = file(job.template + ".md");
    const args = template.match(/^command: .*\/bin\/run-agent .*\/node .*\/run-briefing\.mjs (.*)'$/m)[1].split(" ");
    assert.deepEqual(args,model ? ["--model",model,"--effort","medium"] : ["--local"]);
    assert.equal(resolveJob(args,job.prompt).name,name);
    if (name === "agents-model-review") assert.equal(job.cron,"30 9 * * 6");
    if (model) assert.throws(() => resolveJob(["--local"],job.prompt));
  }
  assert.throws(() => resolveJob(["--local"],"run anything"));
  const agent = JSON.parse(file("kiro/herdr-report.json"));
  assert.deepEqual(agent.tools,["thinking"]);
  assert.equal(agent.includeMcpJson,false);
});

test("accept only a complete turn with confirmed model, effort and no tool calls", () => {
  const turn = (model,effortLevel) => [
    {data:{update:{configOptions:Object.entries({mode:"herdr-report", model, effortLevel}).map(([id,currentValue]) => ({id,currentValue}))}}},
    {type:"metadata",data:{meteringUsage:[{unit:"credit",value:0.03}]}},
    {type:"runFinished",data:{status:"success",stopReason:"end_turn",finalText:"report"}},
  ];
  const job = {model:haiku,effort:"medium"};
  const good = turn(haiku,"medium");
  assert.deepEqual(parseTurn(good,job),{text:"report",credits:0.03});
  for (const bad of [turn("auto","medium"),turn(haiku,"high"),good.slice(0,2),
    [...good,{data:{update:{sessionUpdate:"tool_call"}}}]]) assert.throws(() => parseTurn(bad,job));
});

test("the review reads template pins, ignores disabled jobs and separates misses from failures", () => {
  const jobs = [{name:"a",template:"herdr-kiro"}, {name:"b",template:"herdr-local"}, {name:"c",disabled:true}];
  const runs = ["missed","failed","done","running"].map(status => ({automation:"a",status}));
  const usage = [1,2].map(credits => ({name:"a",model:sonnet,effort:"medium",credits}));
  const rows = inventory(jobs,runs,[...usage,{...usage[0],model:haiku}],[],name => file(name+".md"));
  assert.equal(rows.length,2);
  assert.equal(rows[0].averageCredits,1.5);
  assert.equal(rows[0].missing,true);
  assert.equal(rows[1].backend,"local");
  const report = reviewReport({jobs:rows,changed:["new"]},"Status: nothing to do\nSummary: wrong\n\nTrial");
  assert.match(report,/^Status: action needed\nSummary: 2 jobs, 0 on Claude Code. 28 days: 1 failed, 1 missed./);
  assert.match(report,/catalog changes: new/);
  assert.doesNotMatch(report,/wrong|Check model and effort: b/);
});

test("the dry run reports the threshold, highest stores and refusals", () => {
  const line = n => "store-" + n + ": trash=" + n + " fresh=0 stale-temp=" + n + " refused-unsafe-path=0";
  const sample = n => [line(1),line(n-1),"DRY-RUN (use --apply): trash=" + n + " across 2 store(s), failed=0"].join("\n");
  assert.match(devtmp(sample(999)),/^Status: nothing to do/);
  assert.match(devtmp(sample(1000)),/^Status: action needed[\s\S]+store-999: 999\nstore-1: 1/);
  assert.match(devtmp(sample(2)+"\nrepo: refused-outward-store"),/^Status: action needed/);
  assert.throws(() => devtmp("no data"));
});

test("the standup alerts only for new urgent items or a budget warning", () => {
  const text = "Meta budget: ok\nAttention\n[now] a: CI\n[soon] b: 4 PRs\nTodos\n  mechanical:\n- a: fix failing CI (one)\nRepos\nSince last\n+4";
  const first = standup(text,"");
  assert.match(first,/^Status: action needed/);
  assert.match(first,/fix failing CI \(1\): a/);
  assert.match(standup(text,first),/^Status: nothing to do/);
  assert.match(standup(text.replace("ok","over"),first),/^Status: action needed/);
});

test("do not send arbitrary command text to Kiro or hide a remote deletion among search hits", () => {
  const log = ["git push origin --delete feature/old","rg 'sudo|shutdown' file","sudo secret-value"].map(cmd =>
    JSON.stringify({ts:"2026-12-29T00:00:00Z",decision:"allow",cmd})).join("\n");
  const rows = candidates(log,0);
  assert.match(rows[0].operation,/--delete feature\/old/);
  assert.match(rows[1].operation,/search/);
  assert.match(rows[2].operation,/withheld/);
  assert.doesNotMatch(JSON.stringify(rows),/secret-value/);
  assert.deepEqual(candidates(log,Date.parse("2026-12-30")),[]);
});
