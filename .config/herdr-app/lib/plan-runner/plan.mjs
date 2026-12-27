// The plan parser of the Notes panel (mods/tab-notes/plan.js) for node, and what the runner reads
// on top of it: how a step declares its run, and which steps a session added or changed.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { registerHooks } from "node:module";
import { AGENTS } from "./agents.mjs";

// Runs a program in a session of its own (`detached`), so a wait check that an agent wrote gets no
// controlling terminal. A program that does not start, or that is out of time, throws.
export function exec(cmd, args, { cwd, timeout = 60000, input = "", env } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd, env: env ? { ...process.env, ...env } : process.env, detached: true, stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "", stderr = "", late = false;
    const timer = setTimeout(() => { late = true; try { process.kill(-child.pid, "SIGKILL"); } catch { /* it ended */ } }, timeout);
    child.stdout.setEncoding("utf8").on("data", (d) => { stdout += d; });
    child.stderr.setEncoding("utf8").on("data", (d) => { stderr += d; });
    child.stdin.on("error", () => { /* the program did not read its input */ });
    child.on("error", (e) => { clearTimeout(timer); reject(e); });
    child.on("close", (code) => { clearTimeout(timer); if (late) reject(new Error(`${cmd}: no answer in ${Math.round(timeout / 1000)} seconds`)); else resolve({ code, stdout, stderr }); });
    child.stdin.end(input);
  });
}

// plan.js imports `herdr`, which only exists inside the app: give it this exec.
globalThis.planRunner = { exec };
const hooks = registerHooks({
  resolve: (name, context, next) => (name === "herdr"
    ? { url: `data:text/javascript,${encodeURIComponent("export const exec = (...a) => globalThis.planRunner.exec(...a);")}`, shortCircuit: true }
    : next(name, context)),
});
export const P = await import(new URL("../../mods/tab-notes/plan.js", import.meta.url));
hooks.deregister();

export const hash = (text) => createHash("sha256").update(text).digest("hex").slice(0, 16);

const COMMAND = /^`?\/autopilot:run-autopilot\s+(\d{5}[\w.-]*)/;
const PRD = /^\d{5}[\w.-]*$/;
export const EFFORTS = ["low", "medium", "high", "xhigh"];

// The declarations of a step: lines `run:`, `check:` and `agent:` of its details, in lower case at
// the outer indent. `Check: the PRD is in done/` is prose, so the case counts. Lines of a code
// fence declare nothing. `run:` and `check:` are the syntax of OVCAQ PRD 00071.
export function declare(title, details) {
  const found = { run: [], check: [], agent: [] }, faults = [];
  let fence = null;
  for (const line of details.split("\n")) {
    const mark = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (mark && !fence) { fence = mark; continue; }
    if (fence) { if (mark && mark[0] === fence[0] && mark.length >= fence.length) fence = null; continue; }
    const [, key, value] = /^(run|check|agent):[ \t]*(.*)$/.exec(line) ?? [];
    if (key) found[key].push(value.trim().replace(/^`(.*)`$/, "$1").trim());
  }
  for (const [key, list] of Object.entries(found)) if (list.length > 1) faults.push(`has ${list.length} "${key}:" lines: keep one`);
  const [run] = found.run, [check = null] = found.check, [agent] = found.agent, out = { kind: null, prd: null, check, agent: null, faults };
  if (run === "session") out.kind = "session";
  else if (/^prd\s+/.test(run ?? "") && PRD.test(run.replace(/^prd\s+/, ""))) [out.kind, out.prd] = ["prd", run.replace(/^prd\s+/, "")];
  else if (run !== undefined) faults.push('has an unknown "run:" value: write "run: session" or "run: prd <number>"');
  else if (COMMAND.test(title)) [out.kind, out.prd] = ["prd", COMMAND.exec(title)[1]];
  if (check !== null && out.kind === "prd") faults.push('has a "check:" line on a PRD step: the PRD itself is the evidence');
  if (check !== null && (!check || P.unfit(check))) faults.push(`has a "check:" line that cannot run: it ${check ? P.unfit(check) : "is empty"}`);
  if (agent !== undefined) {
    const [name, model, effort, ...rest] = agent.split(/\s+/);
    // A model of Pi has its provider in front: openrouter/anthropic/claude-opus-5.6, llamacpp/<id>:<quant>.
    if (AGENTS.includes(name) && /^[\w.[\]/:-]+$/.test(model ?? "") && EFFORTS.includes(effort) && !rest.length) out.agent = { agent: name, model, effort };
    else faults.push(`has an unknown "agent:" value: write "agent: claude opus high" (one of ${AGENTS.join(", ")}; a model; one of ${EFFORTS.join(", ")})`);
  }
  return out;
}

// The title of a step: its text without the words of a wait and without a `DONE <date>`, so a step
// keeps its title when it is ticked or when its wait ends.
const titleOf = (text, r) => (r.wait?.title ?? P.content(text, r.line).split("\n")[0].replace(/\s*\(waiting for\s[^]*\)$/i, "")).trim();

// The outer steps of a plan.
export const stepsOf = (text) => P.outline(text).filter((r) => r.step).map((r) => {
  const title = titleOf(text, r);
  return { line: r.line, label: r.label.replace(/[.)]$/, ""), title, details: r.details, done: r.done, here: r.here, wait: r.wait, decl: declare(title, r.details), id: hash(title) };
});

// What stops a run. The runner knows a step by its title, so an open step needs a title of its own.
export function faultsOf(text) {
  const all = stepsOf(text), twice = (s) => all.filter((x) => x.title === s.title).length > 1;
  return [...P.lint(text), ...all.filter((s) => !s.done).flatMap((s) => [...s.decl.faults, ...(twice(s) ? ["has the same text as another step: change one"] : [])].map((f) => `line ${s.line + 1}: step ${s.label} ${f}`))];
}

// The step of a title, or null when the title is gone or stands there twice.
export function byTitle(text, title) {
  const hits = stepsOf(text).filter((s) => s.title === title);
  return hits.length === 1 ? hits[0] : null;
}

// What must not change under the runner without the person: the title, the declarations, and the
// check of a wait. Details can change: sessions write their progress there.
const mark = (s) => JSON.stringify([s.title, s.decl.kind, s.decl.prd, s.decl.check, s.decl.agent]);
export const waitMark = (s) => (s.wait ? `${s.wait.who}\n${s.wait.check}` : null);
export const snapshot = (text) => stepsOf(text).map((s) => ({ title: s.title, mark: mark(s), done: s.done, wait: waitMark(s) }));

// The open steps that are new or changed since `before`, by title. A wait that a session adds only
// delays a step, so it is no change. A wait that it takes away or rewrites is one.
export function changedSteps(before, text) {
  return stepsOf(text).filter((s) => !s.done).filter((s) => {
    const was = before.find((b) => b.title === s.title && b.mark === mark(s));
    return !was || (was.wait !== null && was.wait !== waitMark(s));
  }).map((s) => s.title);
}

// The steps other than `own` that were open in `before` and are finished now, by title.
export const tickedSteps = (before, text, own) => stepsOf(text).filter((s) => s.title !== own && s.done && before.some((b) => b.title === s.title && !b.done)).map((s) => s.title);

