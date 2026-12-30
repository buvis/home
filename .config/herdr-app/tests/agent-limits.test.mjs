import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { blocked } from "../lib/briefings/recovery.mjs";

import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../bin/agent-off.mjs", import.meta.url));

function fixture(t) {
  const home = mkdtempSync(tmpdir() + "/limits-");
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const cli = (...args) => {
    const p = spawnSync(process.execPath, [script, ...args], {encoding:"utf8",env:{ HOME:home }});
    assert.equal(p.status, 0, p.stderr);
    return p.stdout.trim();
  };
  return { home, cli, dir:home + "/.local/state/herdr-automations" };
}

test("import only live refusals and share them with scheduled jobs, without retaining session text", t => {
  const {home, cli, dir} = fixture(t), reset = Date.now()+600000;
  const path = home + "/.claude/projects/demo";
  mkdirSync(path, {recursive:true});
  const stop = {type:"assistant",isApiErrorMessage:true,error:"rate_limit",message:{content:[{text:"private"}]},
    apiErrorParams:{limit_kind:"weekly",rate_limit_info:{resetsAt:reset/1000}}};
  writeFileSync(path+"/1.jsonl", JSON.stringify(stop));
  assert.match(cli("sync"), /claude: unavailable/);
  assert.equal(blocked({backend:"claude",model:"opus"}, {dir,off:{},plans:home}), reset);
  cli("sync");
  const rows=readFileSync(dir+"/quota.jsonl","utf8");
  assert.doesNotMatch(rows,/private/);
  assert.equal(rows.trim().split("\n").length,1);
});

test("concurrent limits keep the latest reset, manual clear cannot erase quota, and only the named model stops", t => {
  const {cli} = fixture(t), until = Date.now()+600000;
  cli("record","claude","opus",String(until));
  cli("record","claude","opus",String(until-1000));
  cli("off","claude");
  assert.equal(cli("until","claude","opus"),"never");
  cli("on","claude");
  assert.equal(+cli("until","claude","opus"),until);
  assert.equal(+cli("until","claude","sonnet"),0);
});

test("Dredd reads the provider failure and ignores a quoted prompt, denial or ordinary answer", async () => {
  const {judgeLimit} = await import("../lib/plan-runner/host.mjs");
  const said = "You've hit your weekly limit · resets 10am (Europe/Prague)";
  assert.ok(judgeLimit("claude", JSON.stringify({is_error:true,result:said}), ""));
  assert.equal(judgeLimit("claude", JSON.stringify({is_error:false,result:said}), ""), null);
  assert.equal(judgeLimit("codex", "", said+"\nERROR: permission denied"), null);
  assert.ok(judgeLimit("codex", "", "ERROR: You’ve hit your usage limit. Try again at 3:05 PM."));
});

test("a Pi mark skips OpenRouter but leaves local models on numbered servers available", async () => {
  const {lockedUntil,routeFor} = await import("../lib/plan-runner/limits.mjs");
  const marks={pi:{until:10,why:"marked unavailable"}};
  assert.equal(lockedUntil(marks,{agent:"pi",model:"llamacpp8002/qwen"}),0);
  const way={agent:"pi",model:"openrouter/test",effort:"high",level:"deep"};
  assert.equal(routeFor({deep:{codex:["gpt","high"]}},marks,way,1,false).agent,"codex");
});

test("the installed loop and planner share Claude tier aliases", t => {
  const {cli} = fixture(t), until = Date.now()+600000;
  cli("record","claude","opus",String(until));
  assert.equal(+cli("until","claude","claude-opus-5[1m]"),until);
  assert.equal(+cli("until","claude","claude-sonnet-5[1m]"),0);
});

test("the CLI does not turn quoted messages into a shared hold", t => {
  const {cli, home} = fixture(t);
  const p = spawnSync(process.execPath, [script,"notice","codex","gpt-test"], {
    env:{HOME:home}, encoding:"utf8", input:"Example: You’ve hit your usage limit."
  });
  assert.equal(p.status,1);
  assert.equal(cli("list"),"all agents available");
});

test("preflight finds a new account refusal between runs, ignoring unrelated reset fields", t => {
  const {home, cli} = fixture(t), folder = home + "/.claude/projects/demo";
  mkdirSync(folder, {recursive:true});
  const stop = {type:"assistant",isApiErrorMessage:true,error:"rate_limit"};
  const reset = Date.now()+600000;
  writeFileSync(folder+"/1.jsonl", JSON.stringify({resetsAt:reset})+"\n"+JSON.stringify(stop));
  assert.equal(+cli("until","claude","opus"),0);
  writeFileSync(folder+"/2.jsonl", JSON.stringify({...stop,quotaLimits:{resetsAt:reset/1000}}));
  assert.equal(+cli("until","claude","opus"),reset);
});
