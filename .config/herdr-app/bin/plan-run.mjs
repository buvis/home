#!/usr/bin/env node
// The plan runner from a shell and from the Notes panel: node ~/.config/herdr-app/bin/plan-run.mjs
// <command>, in a checkout with a worktree plan. How it works: docs/plan-runner.md.
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { P, exec, hash } from "../lib/plan-runner/plan.mjs";
import { Runner } from "../lib/plan-runner/engine.mjs";
import { openHost } from "../lib/plan-runner/host.mjs";
import { clock } from "../lib/plan-runner/limits.mjs";
import { live, openStore } from "../lib/plan-runner/store.mjs";
import { route } from "./sandbox.mjs";

const USAGE = `plan-run start [--space ID]  start the runner for this checkout, in a terminal of its own
plan-run status [--json]     what the runner does now, and its last decisions
plan-run pause | resume      start no new session | go on, with new limits
plan-run accept              accept the steps that are new or changed since the run started
plan-run stop                end the runner; the session of the current step runs on
plan-run stop-session        end the runner and that session
plan-run run                 the runner itself (in the agent sandbox only; "start" runs it)`;
const fail = (msg) => { console.error(msg); process.exit(1); };
const [cmd, ...options] = process.argv.slice(2);
const ORDERS = ["pause", "resume", "accept", "stop", "stop-session"];
if (!["start", "status", "run", ...ORDERS].includes(cmd)) fail(USAGE);
const spaceAt = options.indexOf("--space");
let space = spaceAt < 0 ? null : options[spaceAt + 1] ?? fail(USAGE);

const plan = await P.locate(process.cwd());
if (!plan) fail("plan-run: not inside a project checkout");
if (!existsSync(plan.file)) fail(`plan-run: no plan at ${plan.file}`);
const store = openStore(plan.root), ago = (at) => `${Math.max(0, Math.round((Date.now() - at) / 1000))} s ago`;

// The settings. A wrong one stops the start, not a run in the night.
function settings() {
  const file = join(import.meta.dirname, "../plan-runner.json"), config = JSON.parse(readFileSync(file, "utf8"));
  const pair = (p) => Array.isArray(p) && p.length === 2 && p.every((x) => typeof x === "string" && x);
  const wrong = [
    !(Array.isArray(config.judge) && config.judge.length && config.judge.every((j) => ["claude", "codex"].includes(j.agent) && pair([j.model, j.effort]))) && "judge: a list of { agent, model, effort }",
    ...["light", "standard", "deep"].map((l) => !(pair(config.profiles?.[l]?.claude) && pair(config.profiles?.[l]?.codex)) && `profiles.${l}: claude and codex, each [model, effort]`),
    ...["build", "build_hard", "review", "done"].map((k) => !pair(config.prd?.[k]) && `prd.${k}: [model, effort]`),
    ...["sessions", "hours", "tries", "replies", "prd_sessions", "session_hours", "judge_calls"].map((k) => !(config.limits?.[k] > 0) && `limits.${k}: a number above 0`),
    !Array.isArray(config.refuse_repos) && "refuse_repos: a list of names", typeof config.worktrees !== "string" && "worktrees: a folder",
  ].filter(Boolean);
  if (wrong.length) fail(`plan-run: ${file} is not right:\n${wrong.join("\n")}`);
  return config;
}

async function start() {
  settings();
  const state = store.read();
  if (live(state)) fail(`plan-run: a runner works here already (${state.terminal ?? `process ${state.pid}`})`);
  // The space of the terminal that asks, when it names none: the tabs of the sessions go there.
  if (!space && process.env.HC_TERMINAL_ID) {
    const r = await exec("hc", ["get", process.env.HC_TERMINAL_ID, "--json"]);
    if (r.code === 0) space = JSON.parse(r.stdout).labels?.["herdr.space"] ?? null;
  }
  const id = hash(`${plan.root} ${Date.now()}`).slice(0, 10), tab = `tbplan-run-${id}`;
  const r = await exec("hc", ["run", "--json", "--bg", "--no-parent", "--no-notify", "--cwd", plan.root, ...(space ? ["--label", `herdr.space=${space}`, "--label", `herdr.tab=${tab}`] : []),
    // However the runner ends, its space stays: from its sandbox the runner has no way to Herdr.
    "--", "/opt/homebrew/bin/bash", "-lc", '"${@:2}"; code=$?; node "$1"; exit "$code"', "bash", join(import.meta.dirname, "keep-space.mjs"),
    join(homedir(), "bin/run-agent"), "node", join(import.meta.dirname, "plan-run.mjs"), "run", ...(space ? ["--space", space] : [])]);
  if (r.code !== 0) fail(`plan-run: the terminal did not start: ${r.stderr.trim()}`);
  const { address } = JSON.parse(r.stdout);
  if (space) for (let i = 0; i < 4; i++) {
    if ((await exec("herdr-app", ["do", "tab.rename", "--id", tab, "--name", "plan-runner"], { timeout: 10000 }).catch(() => ({ code: 1 }))).code === 0) break;
    await new Promise((done) => setTimeout(done, 500));
  }
  console.log(address);
}

// An agent wrote the plan, and the config of a repo can name programs that git runs: so the runner
// works with the rights of an agent, never with those of the person.
function runner() {
  const how = route();
  if (!how.direct) fail('plan-run: this runs in the agent sandbox only. Use "plan-run start".');
  const config = settings(), r = new Runner({ plan, config, store, host: openHost({ plan, config, route: how, space, store }) });
  r.begin({ pid: process.pid, terminal: process.env.HC_TERMINAL_ID ?? null });
  return r;
}

async function run() {
  if (live(store.read())) fail("plan-run: a runner works here already");
  store.take(); // An order for the run before this one.
  const r = runner();
  r.save();
  // Two starts at the same moment: the last one that wrote its number stays.
  await new Promise((done) => setTimeout(done, 1500));
  if (store.read()?.pid !== process.pid) fail("plan-run: another runner started at the same moment");
  // A long look (a judge, a check) must not read as a dead runner in the panel.
  const beat = setInterval(() => r.save(), 15000);
  // The runner reads no text, so a key must not show in its terminal. Ctrl-C still ends it.
  if (process.stdin.isTTY) process.stdin.setRawMode(true).on("data", (keys) => { if (keys.includes(3)) process.exit(130); });
  process.on("exit", () => r.host.close());
  r.host.open();
  await r.loop();
  clearInterval(beat);
  // Herdr reads the last status before the terminal ends.
  setTimeout(() => process.exit(0), 3000);
}

function status() {
  const state = store.read();
  if (options.includes("--json")) return console.log(JSON.stringify({ live: live(state), state }));
  if (!state) return console.log("no run yet");
  const lines = [`${live(state) ? state.status : `not running (last: ${state.status})`}: ${state.line}`, `sessions: ${state.sessions}, calls to Dredd: ${state.judge_calls}, last look: ${ago(state.beat)}`,
    state.paused && `paused: ${state.paused}`, state.active && `session: ${state.active.terminal}, step ${state.active.label}, ${state.active.agent} ${state.active.model} ${state.active.effort}`,
    // A usage limit: no session starts on that agent, or on that model of it, before its reset.
    ...Object.entries(state.locked ?? {}).filter(([, lock]) => lock.until > Date.now()).map(([way, lock]) => `locked: ${way} until ${clock(lock.until, Date.now())} (${lock.why})`),
    ...state.held.map((t) => `held: ${t}`), ...state.log.slice(-12).map((e) => `- ${e.step ? `step ${e.step} ` : ""}${e.action}: ${e.why}`), `log: ${store.dir}/log.jsonl`];
  console.log(lines.filter(Boolean).map(P.unhidden).join("\n"));
}

if (cmd === "status") status();
else if (cmd === "start") await start();
else if (cmd === "run") await run();
else if (live(store.read())) { store.order(cmd); console.log(`${cmd}: sent`); }
else fail("plan-run: no runner works for this checkout");
