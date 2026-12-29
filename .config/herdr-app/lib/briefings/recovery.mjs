import { appendFileSync, globSync, mkdirSync } from "node:fs";
import { readOff } from "../agent-availability.mjs";
import { limitOf, lockedUntil, lockKey, recordLimit } from "../plan-runner/limits.mjs";
import { base } from "../plan-runner/store.mjs";
import { optional, state } from "../briefing-inputs.mjs";
import { digests } from "./digests.mjs";

const summaries=["agents-guards","weekly-gems-commit-digest","agents-model-review","agents-warden-decisions"];
function routes(job,trial) {
  if (trial || job.effort!=="medium") return [job];
  if (job.backend==="kiro" && summaries.includes(job.name))
    return [job,{...job,backend:"codex",model:"gpt-6.2-sol"}];
  if (job.backend==="codex" && Object.hasOwn(digests,job.name))
    return [job,{...job,backend:"kiro",model:"claude-sonnet-5.5"}];
  return [job];
}

export class Deferred extends Error {
  constructor(until) {
    super(Number.isFinite(until) ? "No equivalent route before "+new Date(until).toISOString() :
      "No equivalent route. Check unavailable agents and quota notices without a reset.");
    this.until=until;
  }
}

// Only exact provider failures, never the prompt, ordinary output, or collector errors.
export function quota(backend,error,now) {
  const text=error.message.trim().replace(/^(?:Error: |[■•] )/,"");
  if (!/^You['’](?:ve (?:hit|reached) your |re using credits faster than )/i.test(text)) return null;
  if (backend==="codex" && !/^You['’]ve hit your (?:usage|weekly|session) limit\b/i.test(text)) return null;
  const limit=limitOf(text,now,now,backend);
  if (!limit) return null;
  // Do not turn the interactive runner's estimated one-hour cooldown into a scheduled retry.
  // Where no boundary is given, wait a full named period instead of guessing the day of reset.
  const period=backend==="kiro" && /\b(weekly|daily|hourly) usage limit/i.exec(limit.line)?.[1].toLowerCase();
  if (period) return {...limit,until:now+{weekly:168,daily:24,hourly:1}[period]*3600000};
  const timed=/\b(?:resets|try again at|reset on)\b/i.test(limit.line) ||
    /monthly usage limit|wait up to (?:an?|\d+) (?:hours?|minutes?)/i.test(limit.line);
  return {...limit,until:timed ? limit.until : null};
}

const way=job=>({agent:job.backend,model:job.model});
function remember(job,limit,{dir=state,now=Date.now()}) {
  const key=lockKey(limit,way(job));
  const row={key,until:limit.until,at:new Date(now).toISOString(),name:job.name};
  mkdirSync(dir,{recursive:true,mode:0o700});
  appendFileSync(dir+"/quota.jsonl",JSON.stringify(row)+"\n",{mode:0o600});
  console.error("Usage limit",JSON.stringify(row));
}

export function blocked(job,{dir=state,now=Date.now(),off=readOff(now),plans=base()}={}) {
  const locks={};
  // Use current sidebar marks, never an old copy of a manual hold in a stopped plan.
  for (const file of globSync(plans+"/*/state.json")) {
    const saved=JSON.parse(optional(file)||"{}").locked;
    for (const [key,lock] of Object.entries(saved??{})) {
      if (!lock.manual && lock.until>now && lock.until>(locks[key]?.until??0)) locks[key]=lock;
    }
  }
  for (const line of optional(dir+"/quota.jsonl").split("\n").filter(Boolean)) {
    const {key,until}=JSON.parse(line);
    if (until===null || until>now) locks[key]={until:Math.max(locks[key]?.until??0,until??Infinity)};
  }
  const mark=off[job.backend];
  return Math.max(mark ? mark.until??Infinity : 0,lockedUntil(locks,way(job)));
}

// One model call at a time. Never put collection, validation, publication or a cursor change in ask.
export async function recover(job,ask,opts={}) {
  const choices=routes(job,opts.trial);
  for (const choice of choices) {
    if (blocked(choice,opts)) continue;
    if (choice!==job) console.error("Quota fallback",JSON.stringify(choice));
    try { return await ask(choice); }
    catch (error) {
      const limit=quota(choice.backend,error,opts.now??Date.now());
      if (!limit || opts.trial) throw error;
      remember(choice,limit,opts);
    }
  }
  throw new Deferred(Math.min(...choices.map(choice=>blocked(choice,opts))));
}

export function claudeStop(job,lines,opts={}) {
  const now=opts.now??Date.now();
  const limit=recordLimit(lines,now);
  if (!limit) return null;
  const rows=lines.trim().split("\n").map(line=>JSON.parse(line));
  const turns=rows.filter(r=>["user","assistant"].includes(r.type));
  const stop=turns.at(-1);
  const numeric=stop.apiErrorParams?.rate_limit_info?.resetsAt??stop.quotaLimits?.resetsAt;
  const until=Number.isFinite(numeric) ? limit.until : quota("claude",Error(limit.line),now)?.until??null;
  remember(job,{...limit,until},opts);
  // Only an initial refusal proves that no tool ran. Incomplete/compacted history is unsafe.
  if (turns.length!==2 || turns[0].type!=="user" || !turns[0].message?.content || rows.some(r=>r.subtype==="compact_boundary") ||
      turns.some(r=>Array.isArray(r.message?.content) && r.message.content.some(b=>b.type!=="text"))) return null;
  return new Deferred(until??Infinity);
}
