// node --test lib/plan-runner/engine.test.mjs: the rules of the plan runner, on a stand-in for the
// machine with its own clock. `answers` holds what the judge says, in order.
import assert from "node:assert/strict";
import { loadModels } from "../load-models.mjs";
import { test } from "node:test";
import { byTitle, changedSteps, declare, faultsOf, snapshot, stepsOf } from "./plan.mjs";
import { SCHEMAS, ask, fits } from "./judge.mjs";
import { Runner } from "./engine.mjs";
import { choices, origin } from "../../mods/my-agents/question.js";

const CONFIG = loadModels();
const RUN = { action: "run", kind: "session", prd: null, repo: null, profile: "standard", agent: "claude", note: null, minutes: null, question: null, irreversible: false, direction_change: false, why: "ready" };
const DONE = { outcome: "done", reply: null, minutes: null, stronger: false, question: null, irreversible: false, direction_change: false, why: "the tests pass in commit abc" };
const NONE = { steps: [], why: "all depend on it" };

function world(text, { answers = [], limits = {}, ...more } = {}) {
  const w = { text, clock: 1e12, answers: [...answers], asked: [], judged: [], launched: [], replies: [], ended: [], saved: null, orders: [], prds: {}, ap: null, checks: {}, busy: [], logged: [], entries: [], shown: [], probed: [], report: null, screen: "screen", limit: null,
    session: { alive: true, state: "idle", kind: null, msg: "" }, on: {}, ...more };
  const host = {
    now: () => w.clock, off: () => w.marks ?? {}, today: () => "2026-12-27", async sleep(ms) { w.clock += ms; },
    readPlan: () => w.text, async writePlan(next, read) { if (w.text !== read) return { saved: false }; w.text = next; return { saved: true }; },
    head: async () => "abc", evidence: async () => "evidence", prd: (id) => w.prds[id] ?? Object.values(w.prds).find((p) => p.file === id) ?? null, prds: () => "", autopilot: () => w.ap,
    probe: async (command) => { const over = w.checks[command] ?? false; return { over, text: over ? "the wait is over" : "still waiting (exit 1)" }; },
    judge: async (model, prompt, schema) => {
      w.judged.push({ model, prompt });
      const next = w.answers.shift();
      if (!next) throw new Error("the test has no more answers");
      return next;
    },
    ask: async (title, question) => { w.asked.push({ title, question, state: "pending", reply: null }); return String(w.asked.length - 1); }, answer: async (id) => ({ revision: 1, ...w.asked[id] }),
    withdraw: async (id, revision) => { assert.deepEqual([w.asked[id].state, revision], ["pending", 1]); w.asked[id].state = "dismissed"; },
    launch: async (spec) => { w.launched.push(spec); w.session = { alive: true, state: "idle", kind: null, msg: "" }; w.on.launch?.(w); return `t${w.launched.length}`; },
    look: async (t) => ({ address: t, ...w.session }), screen: async () => w.screen, stopped: (agent, cwd, session) => { if (!session) return null; w.read = [agent, cwd, session]; return w.limit; },
    // `unready`: the providers of Pi that the person did not log in.
    unready: async (model) => ((w.unready ?? []).includes(model.split("/")[0]) ? "credentials_not_configured" : null),
    // `local`: what the probe says about the model of this machine. `probed`: each probe that ran.
    local: async (probe) => { w.probed.push(probe); return w.local ?? { why: "no llama-server responding" }; },
    reply: async (t, words, question) => { w.replies.push({ words, question }); w.session = { ...w.session, state: "idle" }; }, end: async (t) => { w.ended.push(t); w.session.alive = false; },
    peers: async () => w.peers ?? [], others: async () => w.busy, repos: () => new Map([["gems", "/git/gems"]]), worktree: async (repo, slug) => ({ cwd: `/trees/${repo}/${slug}`, branch: `feature/${slug}` }),
    report: (state) => { w.report = state; }, entry: (e) => { w.entries.push(e); }, status: (status, line) => { w.shown.push([status, line]); },
  };
  const store = { read: () => w.saved, save: (s) => { w.saved = structuredClone(s); }, take: () => w.orders.shift() ?? null, log: (e) => { w.logged.push(e); } };
  const r = new Runner({ plan: { root: "/repo/bim", branch: "feature/x", file: "/repo/bim/plan.md", git: true }, config: { ...CONFIG, ...more.config, limits: { ...CONFIG.limits, ...limits } }, host, store });
  r.begin({ pid: 1, terminal: "t0" });
  // Turns until `stop` is true, or until the run ends.
  w.go = async (stop = () => false, most = 200) => { for (let i = 0; i < most && !r.over && !stop(w, r.state); i++) await r.turn(); return r.state; };
  return Object.assign(w, { r });
}
const actions = (w) => w.r.state.log.map((e) => e.action);
const claude = (w, i = 0) => w.launched[i].argv.slice(0, 5).join(" ");

test("a step declares its run, check and agent in lower-case detail lines, and prose or a code fence declares nothing", () => {
  assert.deepEqual(declare("a", "run: session\ncheck: `npm test`\nagent: codex gpt-6.3-astra high"), { kind: "session", prd: null, check: "npm test", agent: { agent: "codex", model: "gpt-6.3-astra", effort: "high" }, faults: [] });
  assert.equal(declare("a", "run: prd 00071").prd, "00071");
  assert.equal(declare("/autopilot:run-autopilot 00231-x-v1.md", "").prd, "00231-x-v1.md");
  assert.deepEqual(declare("a", "Check: the PRD is in done/\nRun: the tests\n```\nrun: session\n```"), { kind: null, prd: null, check: null, agent: null, faults: [] });
  assert.deepEqual(declare("a", "agent: pi openrouter/anthropic/claude-opus-5.6 xhigh").agent, { agent: "pi", model: "openrouter/anthropic/claude-opus-5.6", effort: "xhigh" }, "a model of Pi has its provider in front");
  for (const bad of ["run: loop", "run: session\nrun: session", "agent: gemini pro high", "agent: claude opus", "check:", "run: prd 00071\ncheck: true"]) assert.equal(declare("a", bad).faults.length, 1, bad);
});

test("planned profiles pick the Codex pair and leave unplanned sessions to Dredd", async () => {
  for (const [profile, model, effort] of [["light", "gpt-6-luna", "medium"], ["standard", "gpt-6.2-sol", "medium"],
    ["deep", "gpt-6.3-astra", "high"], [null, "gpt-6.3-astra", "high"]]) {
    const w = world("1. A\n" + (profile ? "   profile: " + profile + "\n" : ""), { answers: [{ ...RUN, agent: "codex", profile: "deep" }, DONE] });
    await w.go();
    assert.deepEqual(w.launched[0].argv.slice(6, 10), ["-m", model, "-c", 'model_reasoning_effort="' + effort + '"']);
  }
  const plan = "1. A\n   profile: light\n";
  assert.deepEqual(changedSteps(snapshot(plan), plan.replace("light", "deep")), ["A"]);
  for (const bad of ["profile: typo", "profile: deep", "agent: claude opus high", "run: prd 00001"])
    assert.equal(faultsOf(plan + "   " + bad).length, 1, bad);
});

test("the runner uses updated profile pairs across providers, including the last fallback", async () => {
  const light = {
    claude: ["sonnet-next", "high"], codex: ["gpt-next", "medium"], kiro: ["claude-next", "xhigh"],
    copilot: ["claude-next", "high"], pi: ["openrouter/anthropic/claude-next", "high"],
  };
  const config = { profiles: { ...CONFIG.profiles, light } };
  const locked = {};
  for (const [agent, [model, effort]] of Object.entries(light)) {
    const w = world("1. Update headings\n   profile: light\n", { config, saved: { locked }, answers: [RUN] });
    await w.r.turn();
    const a = w.r.state.active;
    assert.deepEqual([a.agent, a.model, a.effort], [agent, model, effort]);
    locked[agent + " " + model] = { until: 2e12, why: "quota" };
  }
});

test("a step keeps its title when it is ticked in either style and when its wait ends", () => {
  for (const line of ["1. [ ] Ship it", "1. [x] Ship it", "1. Ship it DONE 2026-12-27.", "1. Ship it (waiting for CI)"]) assert.equal(stepsOf(line)[0].title, "Ship it", line);
  assert.equal(byTitle("1. a\n2. a\n", "a"), null, "two equal steps cannot be told apart");
});

test("a new step, a changed declaration and a wait that was taken away are changes; notes in the details and a new wait are not", () => {
  const text = "1. [ ] A\n   run: session\n2. [ ] B (waiting for CI)\n   Wait check: `false`\n", before = snapshot(text);
  assert.deepEqual(changedSteps(before, text.replace("session\n", "session\n   progress: half\n")), []);
  assert.deepEqual(changedSteps(before, text.replace("1. [ ] A", "1. [ ] A (waiting for X)")), []);
  assert.deepEqual(changedSteps(before, `${text}3. [ ] C\n`), ["C"]);
  assert.deepEqual(changedSteps(before, text.replace("session\n", "session\n   check: true\n")), ["A"]);
  assert.deepEqual(changedSteps(before, text.replace(" (waiting for CI)", "").replace("   Wait check: `false`\n", "")), ["B"]);
});

test("the judge falls back to the next model when an answer fails or does not fit, and the family that did the work judges last", async () => {
  const chain = [{ agent: "claude", model: "opus" }, { agent: "codex", model: "gpt" }], asked = [];
  const call = async (m) => { asked.push(m.agent); return m.agent === "codex" ? { steps: "none", why: "x" } : NONE; };
  assert.deepEqual(await ask("independent", "", { chain, call, avoid: { agent: "claude", model: "opus" } }), { ...NONE, judge: "claude opus" });
  assert.deepEqual(asked, ["codex", "claude"]);
  // Kiro, Copilot and Pi run models of Anthropic here: the name of the model says who made it, not the agent.
  const kiro = { agent: "kiro", model: "claude-opus-5.5" }, order = async (agent, model) => { const seen = []; await ask("independent", "", { chain: [...chain, kiro], avoid: agent && { agent, model }, call: async (m) => { seen.push(m.agent); throw new Error("no"); } }).catch(() => {}); return seen; };
  assert.deepEqual(await order("pi", "llamacpp/unsloth/Qwen3.6-27B-MTP-GGUF:UD-Q6_K_XL"), ["claude", "codex", "kiro"], "a model of this machine is of no maker of a judge");
  assert.deepEqual([await order("pi", "openrouter/anthropic/claude-opus-5.6"), await order("kiro", "claude-sonnet-5.5"), await order("codex", "gpt-6.3-astra"), await order(null)], [["codex", "claude", "kiro"], ["codex", "claude", "kiro"], ["claude", "kiro", "codex"], ["claude", "codex", "kiro"]]);
  // Claude and Codex each run the models of one maker, whatever the name of the model says.
  assert.deepEqual([await order("claude", "default"), await order("codex", "o9"), await order("kiro", "auto")], [["codex", "claude", "kiro"], ["claude", "kiro", "codex"], ["claude", "codex", "kiro"]]);
  await assert.rejects(ask("independent", "", { chain, call: async () => { throw new Error("quota"); } }), /claude: quota; codex: quota/);
  assert.equal(fits(SCHEMAS.decide, { ...RUN, action: "delete" }), false);
  assert.equal(fits(SCHEMAS.decide, { ...RUN, why: undefined }), false);
});

test("two open steps run one after the other, each in its own session, and the runner ticks both", async () => {
  const w = world(">>> 1. [ ] A\n   do a\n2. [ ] B\n", { answers: [RUN, DONE, { ...RUN, profile: "light" }, DONE] });
  assert.equal((await w.go()).status, "finished");
  assert.equal(w.text, "1. [x] A\n   do a\n2. [x] B\n");
  assert.deepEqual([claude(w), claude(w, 1)], ["claude --model opus --effort medium", "claude --model sonnet --effort medium"]);
  assert.match(w.launched[0].argv[5], /^Work on step 1 of the worktree plan .*\n\nA\n\ndo a/);
  assert.equal(w.judged[1].model.agent, "codex", "another family judges the work of Claude");
  assert.deepEqual(w.ended, [], "a tick is no permission to close a session");
  assert.match(w.launched[0].argv[5], /\/close/);
});

test("the agent line of a step wins over the judge, and its check is the evidence", async () => {
  const w = world("1. [ ] A\n   run: session\n   agent: codex gpt-6.3-astra high\n   check: make test\n", { checks: { "make test": true } });
  await w.go();
  assert.equal(w.judged.length, 0);
  assert.deepEqual(w.launched[0].argv.slice(0, 8), ["codex", "--no-daemon", "--sandbox", "danger-full-access", "--ask-for-approval", "on-request", "-m", "gpt-6.3-astra"]);
  assert.match(w.text, /\[x\] A/);
});

test("a check that fails again goes to the judge with its result, and the judge cannot finish the step over it", async () => {
  const w = world("1. [ ] A\n   run: session\n   agent: claude opus high\n   check: make test\n", { answers: [DONE] });
  await w.go((w) => w.asked.length > 0);
  assert.equal(w.replies.length, 1);
  assert.match(w.judged[0].prompt, /<evidence_from_git>\nThe check of this step fails: make test/);
  assert.match(w.asked[0].question, /But its check fails/);
  assert.equal(stepsOf(w.text)[0].done, false);
});

test("a failing check goes back to the session, then a stronger session tries, then the person decides", async () => {
  const retry = { ...DONE, outcome: "reply", reply: "The check of this step fails" };
  const w = world("1. [ ] A\n   check: make test\n", { answers: [RUN, retry, RUN, retry], limits: { replies: 1, tries: 2 } });
  const s = await w.go((w) => w.asked.length > 0);
  assert.deepEqual([claude(w), claude(w, 1)], ["claude --model opus --effort medium", "claude --model opus --effort xhigh"]);
  assert.equal(w.replies.length, 2);
  assert.match(w.replies[0].words, /The check of this step fails: make test\nResult: \(exit 1\)/);
  assert.match(w.asked[0].question, /2 sessions tried this step/);
  assert.equal(stepsOf(w.text)[0].done, false);
  assert.equal(s.active, null);
});

test("a tick of the session itself is no evidence: a try that fails opens the step again", async () => {
  const w = world("1. [ ] A\n2. [ ] B\n", { answers: [RUN, { ...DONE, outcome: "retry", why: "no commit" }], limits: { tries: 5 } });
  w.on.launch = (w) => { w.text = w.text.replace("[ ] A", "[x] A"); };
  await w.go((w, s) => s.log.at(-1)?.action === "failed");
  assert.equal(stepsOf(w.text)[0].done, false);
});

test("a session that ticks another step stops the run until the person resumes", async () => {
  const w = world("1. [ ] A\n2. [ ] B\n", { answers: [RUN, DONE] });
  w.on.launch = (w) => { w.text = w.text.replace("[ ] B", "[x] B"); };
  const s = await w.go((w, s) => s.status === "paused");
  assert.match(s.paused, /ticked while the session of step 1 worked: B/);
  await w.go(undefined, 5);
  assert.equal(w.judged.length, 1, "nothing goes on before the person");
  w.orders.push("resume");
  await w.go();
  assert.match(w.text, /\[x\] A/);
});

test("a step that a session adds is held until the person accepts it, also when the runner writes the plan in between", async () => {
  const w = world("1. [ ] A\n", { answers: [RUN, DONE, RUN, DONE] });
  w.on.launch = (w) => { if (w.launched.length === 1) w.text += "2. [ ] Delete the old data\n"; };
  const s = await w.go((w, s) => s.status === "person");
  assert.match(w.text, /\[x\] A/);
  assert.deepEqual(s.held, ["Delete the old data"]);
  assert.equal(w.launched.length, 1);
  w.orders.push("accept");
  assert.equal((await w.go()).status, "finished");
  assert.equal(w.launched.length, 2);
});

test("Accept takes only the steps that the panel showed: one that came after them stays held", async () => {
  const w = world("1. [ ] A\n", { answers: [RUN, DONE, RUN, DONE] });
  w.on.launch = (w) => { if (w.launched.length === 1) w.text += "2. [ ] B\n"; };
  await w.go((w, s) => s.held.length > 0 && s.status === "person");
  w.text += "3. [ ] C\n";
  w.orders.push("accept");
  const s = await w.go((w, s) => s.status === "person" && w.launched.length === 2);
  assert.deepEqual(s.held, ["C"]);
  assert.match(w.text, /\[x\] B/);
});

test("a check that the person corrects after the question finishes the step", async () => {
  const w = world("1. [ ] A\n   run: session\n   agent: claude opus high\n   check: wrong\n", { answers: [DONE], checks: { right: true } });
  await w.go((w) => w.asked.length > 0);
  w.text = w.text.replace("check: wrong", "check: right");
  w.asked[0].state = "dismissed";
  await w.go((w, s) => s.status === "paused");
  w.orders.push("resume");
  assert.match((await w.go((w) => /\[x\] A/.test(w.text))).log.map((e) => e.why).join("\n"), /Its check passed: right/);
});

test("a wait that its check sees as over ends, and the step starts", async () => {
  const w = world("1. [ ] A (waiting for CI)\n   Wait check: `ci`\n", { answers: [RUN, DONE], checks: { ci: true } });
  await w.go();
  assert.equal(w.text, "1. [x] A\n");
});

test("the judge cannot end a wait that its check still sees, and it is not asked twice about the same wait", async () => {
  const w = world("1. [ ] A (waiting for CI)\n   Wait check: `ci`\n", { answers: [RUN] });
  await w.go(undefined, 60);
  assert.equal(w.launched.length, 0);
  assert.equal(w.judged.length, 1);
  assert.match(w.text, /waiting for CI/);
});

// The person, 2026-12-27: "when a step is waiting, you need human operator to trigger recheck".
test("a wait ends soon after its check passes, also when the judge said to look again in 12 hours", async () => {
  const w = world("1. [ ] A (waiting for CI)\n   Wait check: `ci`\n", { answers: [{ ...RUN, action: "wait", minutes: 720, why: "CI is slow" }, RUN, DONE] });
  await w.go((w, s) => s.log.at(-1)?.action === "wait");
  const from = w.clock;
  w.checks.ci = true;
  assert.equal((await w.go()).status, "finished");
  assert.ok(w.clock - from < 10 * 60000, `${(w.clock - from) / 60000} minutes`);
});

test("a check runs at most once in 5 minutes, also while an open question makes the runner look every 10 seconds, and resume runs it at once", async () => {
  const w = world("1. [ ] A (waiting for the merge)\n   Wait check: `merged`\n", { answers: [{ ...RUN, action: "person", question: "Merge it" }] }), from = w.clock;
  let runs = 0;
  const probe = w.r.host.probe;
  w.r.host.probe = (command) => { runs++; return probe(command); };
  await w.go((w) => w.clock - from >= 9 * 60000);
  assert.equal(runs, 2);
  w.orders.push("resume");
  await w.go(undefined, 1);
  assert.equal(runs, 3);
});

test("when the person does what a question asked for, its check sees that, and the question closes without an answer", async () => {
  const w = world("1. [ ] A (waiting for the merge)\n   Wait check: `merged`\n", { answers: [{ ...RUN, action: "person", question: "Merge it" }, RUN, DONE] });
  await w.go((w) => w.asked.length === 1);
  await w.go(undefined, 5);
  assert.equal(w.asked[0].state, "pending");
  w.checks.merged = true;
  assert.equal((await w.go()).status, "finished");
  assert.equal(w.asked[0].state, "dismissed");
  assert.equal(w.asked.length, 1);
});

test("an answer that comes just before its wait is over still reaches the judge", async () => {
  const w = world("1. [ ] A (waiting for the merge)\n   Wait check: `merged`\n", { answers: [{ ...RUN, action: "person", question: "Merge it" }, { ...RUN, action: "wait", why: "the person said no" }] });
  await w.go((w) => w.asked.length === 1);
  Object.assign(w.asked[0], { state: "answered", reply: "merged, but do not start this step" });
  w.checks.merged = true;
  w.r.rec(stepsOf(w.text)[0]).probe = null;
  await w.go((w) => w.judged.length === 2);
  assert.match(w.judged[1].prompt, /merged, but do not start this step/);
  assert.equal(w.launched.length, 0);
});

test("while the first step is stuck, the wait of a later step ends when its check passes, and the judge looks again at what can go first", async () => {
  const w = world(">>> 1. [ ] Log in (waiting for the user)\n   Wait check: `false`\n2. [ ] B (waiting for CI)\n   Wait check: `ci`\n", { answers: [{ ...RUN, action: "person", question: "Log in" }, NONE, { steps: [1], why: "B is free now" }, RUN, DONE] });
  await w.go(undefined, 20);
  assert.deepEqual([w.judged.length, w.launched.length], [2, 0], "the judge is not asked again while nothing changed");
  w.checks.ci = true;
  await w.go((w) => stepsOf(w.text)[1].done);
  assert.equal(w.launched.length, 1);
  assert.equal(stepsOf(w.text)[0].wait.who, "the user", "the first step still waits");
});

test("a wait that was written while the check of the old one ran stays", async () => {
  const w = world("1. [ ] A (waiting for CI)\n   Wait check: `ci`\n");
  w.r.host.probe = async () => { w.text = "1. [ ] A (waiting for the merge)\n   Wait check: `merged`\n"; return { over: true, text: "" }; };
  await w.go(undefined, 1);
  assert.match(w.text, /waiting for the merge/);
});

test("the check of a step that nobody accepted does not run", async () => {
  const w = world(">>> 1. [ ] Log in (waiting for the user)\n   Wait check: `false`\n", { answers: [{ ...RUN, action: "person", question: "Log in" }] }), ran = [];
  w.r.host.probe = async (command) => { ran.push(command); return { over: true, text: "" }; };
  await w.go((w) => w.asked.length === 1);
  w.text += "2. [ ] B (waiting for CI)\n   Wait check: `ci`\n";
  const s = await w.go(undefined, 100);
  assert.deepEqual([s.held, ran], [["B"], []]);
});

const MANUAL = "1. [ ] Release (waiting for the look of the page)\n   Wait check: ask: Open the page. The new button must show.\n";
test("a manual check asks the person at once with its instructions, and no judge can wait or skip it", async () => {
  const w = world(MANUAL), s = await w.go((w, s) => s.status === "person");
  assert.deepEqual([w.judged.length, w.asked.length, w.report], [0, 1, "blocked"]);
  assert.match(w.asked[0].question, /Open the page\. The new button must show\.[^]*1\. Succeeded[^]*2\. Not yet/);
  assert.match(s.line, /Click Answer in the Plan panel, or Decisions in the sidebar: Make this check yourself: Open the page/);
  await w.go(undefined, 50);
  assert.deepEqual([w.asked.length, w.launched.length], [1, 0], "one question for one check");
});

test("Succeeded ends a manual check and the step starts, with no judge for the answer", async () => {
  for (const reply of ["Succeeded", "1", " succeeded. "]) {
    const w = world(MANUAL, { answers: [RUN, DONE] });
    await w.go((w) => w.asked.length === 1);
    Object.assign(w.asked[0], { state: "answered", reply });
    assert.equal((await w.go()).status, "finished", reply);
    assert.equal(w.text, "1. [x] Release\n");
    assert.match(w.judged[0].prompt, /The step does not wait/, "the first call of the judge is for the start of the step");
  }
});

test("Not yet asks again after an hour, and until then nothing says Needs you", async () => {
  const w = world(MANUAL);
  await w.go((w) => w.asked.length === 1);
  Object.assign(w.asked[0], { state: "answered", reply: "Not yet" });
  const from = w.clock, s = await w.go(undefined, 3);
  assert.deepEqual([s.status, w.report], ["waiting", "working"]);
  await w.go((w) => w.asked.length === 2);
  assert.ok(w.clock - from >= 60 * 60000);
  assert.equal(w.judged.length, 0);
  assert.match(w.text, /waiting for the look of the page/);
});

test("the_runner_says_waits_in_its_title_whenever_it_does_not_work", () => {
  const said = (status, session = null) => {
    let out;
    Runner.prototype.show.call({ state: {}, save() {}, host: { report: (state, title) => { out = [state, title.startsWith("Plan runner waits: ")]; }, status() {} } }, status, "line", { session });
    return out;
  };
  assert.deepEqual(said("running"), ["working", false]);
  assert.deepEqual(said("waiting"), ["working", true]);
  assert.deepEqual(said("person", "blocked"), ["working", true]);
  assert.deepEqual(said("person"), ["blocked", false]);
  assert.deepEqual(said("paused"), ["blocked", false]);
  assert.deepEqual(said("finished"), ["done", false]);
  assert.deepEqual(said("stopped"), ["done", false]);
});

test("other words about a manual check go to the judge, and when it says wait the person is asked again later", async () => {
  const w = world(MANUAL, { answers: [{ ...RUN, action: "wait", minutes: 30, why: "the page is down" }] });
  await w.go((w) => w.asked.length === 1);
  Object.assign(w.asked[0], { state: "answered", reply: "the page is down, look later" });
  await w.go((w) => w.asked.length === 2);
  assert.match(w.judged[0].prompt, /the page is down, look later/);
  assert.deepEqual([w.judged.length, w.launched.length], [1, 0]);
});

test("a wait with the check false goes to the person when the judge would wait for it or start the step over it", async () => {
  for (const answer of [{ ...RUN, action: "wait", why: "somebody does it" }, RUN]) {
    const w = world("1. [ ] A (waiting for the new key)\n   Wait check: `false`\n", { answers: [answer] });
    const s = await w.go((w, s) => s.status === "person");
    assert.match(w.asked[0]?.question ?? "", /The step waits for: the new key/);
    assert.deepEqual([w.launched.length, s.status], [0, "person"]);
  }
});

test("a manual check that ends in the plan closes its question, and the step waits for Accept, because an agent can take a wait away too", async () => {
  const w = world(MANUAL, { answers: [RUN, DONE] });
  await w.go((w) => w.asked.length === 1);
  w.text = "1. [ ] Release\n";
  const s = await w.go((w, s) => s.held.length === 1);
  assert.equal(w.launched.length, 0);
  assert.deepEqual(s.held, ["Release"]);
  w.orders.push("accept");
  assert.equal((await w.go()).status, "finished");
  assert.equal(w.asked[0].state, "dismissed");
});

test("an answer about something else is no answer to a manual check", async () => {
  const w = world("1. [ ] A (waiting for the new key)\n   Wait check: `false`\n", { answers: [{ ...RUN, action: "person", question: "Which account?" }, RUN] });
  await w.go((w) => w.asked.length === 1);
  Object.assign(w.asked[0], { state: "answered", reply: "the team account" });
  await w.go((w) => w.asked.length === 2);
  assert.equal(w.launched.length, 0);
  assert.match(w.asked[1]?.question ?? "", /Make this check yourself/);
});

test("Succeeded ends only the manual check that it was said about", async () => {
  for (const [before, after] of [["(waiting for the key)\n   Wait check: `false`", "(waiting for the legal review)\n   Wait check: `false`"], ["(waiting for the look)\n   Wait check: ask: Look at A", "(waiting for the look)\n   Wait check: ask: Look at B"]]) {
    const w = world(`1. [ ] A ${before}\n`, { answers: [RUN, RUN] });
    await w.go((w) => w.asked.length === 1);
    w.text = `1. [ ] A ${after}\n`;
    await w.go((w, s) => s.held.length === 1);
    Object.assign(w.asked[0], { state: "answered", reply: "Succeeded" });
    w.orders.push("accept");
    await w.go((w) => w.asked.length === 2);
    assert.deepEqual([w.launched.length, w.asked.length, stepsOf(w.text)[0].wait !== null], [0, 2, true], after);
  }
});

const DECLARED = "1. [ ] A (waiting for CI)\n   Wait check: `ci`\n   run: session\n   agent: claude opus high\n";
test("a question about an action that cannot be undone stays open when the wait ends first, and the step does not start without the answer", async () => {
  const w = world(DECLARED, { answers: [{ ...RUN, irreversible: true, question: "This publishes. Go?" }, { ...RUN, action: "wait", minutes: 60, why: "the person said no" }] });
  await w.go((w) => w.asked.length === 1);
  w.checks.ci = true;
  await w.go((w) => !stepsOf(w.text)[0].wait);
  await w.go(undefined, 20);
  assert.deepEqual([w.asked[0].state, w.launched.length], ["pending", 0]);
  Object.assign(w.asked[0], { state: "answered", reply: "no" });
  await w.go((w) => w.judged.length === 2);
  assert.equal(w.launched.length, 0);
});

test("when a question closes because its wait is over, the judge reads that question before a step that names its agent starts", async () => {
  const w = world(DECLARED, { answers: [{ ...RUN, action: "person", question: "Merge it, and say which account" }, { ...RUN, action: "wait", minutes: 60, why: "the account is not known" }] });
  await w.go((w) => w.asked.length === 1);
  w.checks.ci = true;
  await w.go((w) => w.judged.length === 2 || w.launched.length);
  assert.deepEqual([w.asked[0].state, w.launched.length], ["dismissed", 0]);
  assert.match(w.judged[1].prompt, /say which account/);
});

test("when the part in another repo is done, each look at a manual check asks the person, and the judge is not called again and again", async () => {
  const w = world("1. [ ] A (waiting for the merge)\n   Wait check: ask: Is the branch merged?\n", { answers: [{ ...RUN, repo: "gems" }, DONE, { ...RUN, repo: "gems" }] });
  for (const [i, reply] of ["do the part in gems first", "it is not merged yet, I look tomorrow"].entries()) {
    await w.go((w) => w.asked.length === i + 1);
    Object.assign(w.asked[i], { state: "answered", reply });
  }
  await w.go((w) => w.asked.length === 3);
  assert.deepEqual([w.asked.length, w.judged.length, w.launched.length], [3, 3, 1]);
});

test("a step does not start when its wait is rewritten while the judge looks", async () => {
  const w = world(MANUAL, { answers: [RUN] }), { judge } = w.r.host;
  w.r.host.judge = async (...args) => { w.text = w.text.replace("Open the page", "Open the other page"); return judge(...args); };
  await w.go((w) => w.asked.length === 1);
  Object.assign(w.asked[0], { state: "answered", reply: "it looks fine" });
  const s = await w.go(undefined, 20);
  assert.deepEqual([w.launched.length, s.held], [0, ["Release"]]);
  assert.match(w.text, /waiting for the look[^]*Open the other page/);
});

test("a manual wait that was added during the run and goes away again holds the step", async () => {
  const w = world("1. [ ] Release\n   run: session\n   agent: claude opus high\n", { busy: ["another agent"] }), before = w.text;
  await w.go(undefined, 1);
  w.text = MANUAL + before.slice(before.indexOf("\n") + 1);
  w.busy = [];
  await w.go((w) => w.asked.length === 1);
  assert.deepEqual([w.asked.length, w.r.state.held], [1, []], "an added wait does not hold the step");
  w.text = before;
  const s = await w.go(undefined, 20);
  assert.deepEqual([w.launched.length, s.held], [0, ["Release"]]);
});

test("the answer to a later question does not end a manual check that the person did not pass", async () => {
  const w = world(MANUAL, { answers: [{ ...RUN, action: "person", question: "Should a session fix it first?" }, RUN] });
  for (const [i, reply] of ["the button is missing", "yes"].entries()) {
    await w.go((w) => w.asked.length === i + 1);
    Object.assign(w.asked[i], { state: "answered", reply });
  }
  await w.go((w) => w.asked.length === 3);
  assert.deepEqual([w.asked.length, w.launched.length], [3, 0]);
  assert.match(w.asked[2].question, /Make this check yourself/);
});

test("a step that the person accepts starts soon, also after a Not yet to the check that it had", async () => {
  const w = world(MANUAL, { answers: [RUN, DONE] });
  await w.go((w) => w.asked.length === 1);
  Object.assign(w.asked[0], { state: "answered", reply: "Not yet" });
  await w.go(undefined, 3);
  w.text = "1. [ ] Release\n";
  await w.go((w, s) => s.held.length === 1);
  w.orders.push("accept");
  const from = w.clock;
  assert.equal((await w.go()).status, "finished");
  assert.ok(w.clock - from < 10 * 60000, `${(w.clock - from) / 60000} minutes`);
});

test("a step that waits for work in another repo starts a session in a worktree there, and stays open for its own part", async () => {
  const w = world("1. [ ] A (waiting for a session in gems)\n   Wait check: `merged`\n", { answers: [{ ...RUN, repo: "gems" }, DONE, { ...RUN, repo: "gems" }, RUN, DONE] });
  await w.go((w, s) => s.log.at(-1)?.action === "wait");
  assert.equal(w.launched[0].cwd, "/trees/gems/a");
  assert.match(w.launched[0].argv[5], /^Work in gems, in this new worktree \(branch feature\/a\)[^]*Do not merge\.$/);
  assert.equal(stepsOf(w.text)[0].done, false, "the part in gems does not finish the step");
  assert.equal(w.launched.length, 1, "one helper for a step");
  w.checks.merged = true;
  assert.equal((await w.go()).status, "finished");
  assert.equal(w.launched[1].cwd, "/repo/bim");
});

test("a repo that is not registered never gets a session", async () => {
  const w = world("1. [ ] A\n", { answers: [{ ...RUN, repo: "claude-autopilot" }] });
  await w.go((w) => w.asked.length);
  assert.equal(w.launched.length, 0);
});

test("an irreversible message to a session is not sent: the person is asked", async () => {
  const w = world("1. [ ] A\n   run: session\n   agent: claude opus high\n", { answers: [{ ...DONE, outcome: "reply", reply: "push it", irreversible: true }] });
  await w.go((w) => w.asked.length);
  assert.equal(w.replies.length, 0);
});

test("an irreversible step asks the person, and the judge reads the answer before the step starts, because it can be a no", async () => {
  const w = world("1. [ ] Force push\n", { answers: [{ ...RUN, irreversible: true }, { ...RUN, action: "wait", minutes: 60, why: "the person said no" }] });
  await w.go((w) => w.asked.length);
  Object.assign(w.asked[0], { state: "answered", reply: "no, never" });
  await w.go((w) => w.judged.length === 2);
  assert.match(w.judged[1].prompt, /<the_person_said>\n- no, never/);
  assert.equal(w.launched.length, 0);
});

// 2026-12-27, seen live: the session got "option A" and could not know what that was.
test("the judge and the session read an answer together with its question", async () => {
  const w = world("1. [ ] A\n", { answers: [{ ...RUN, action: "person", question: "Which tests?\n\n1. A: the three safe ones" }, RUN, DONE] });
  await w.go((w) => w.asked.length);
  Object.assign(w.asked[0], { state: "answered", reply: "option A" });
  await w.go();
  for (const words of [w.judged[1].prompt, w.launched[0].argv[5]]) assert.match(words, /- option A \(the answer to this question of the runner: Which tests\? 1\. A: the three safe ones\)/);
});

test("a permission prompt is never answered, and a question of a session goes to the judge or to the person", async () => {
  const w = world("1. [ ] A\n", { answers: [RUN, { ...DONE, outcome: "reply", reply: "Take B" }, { ...DONE, outcome: "person", question: "Which one?" }, DONE] });
  w.on.launch = (w) => { w.session = { alive: true, state: "blocked", kind: "permission", msg: "approve Bash: rm" }; };
  await w.go((w, s) => s.status === "person");
  const s = await w.go(undefined, 20);
  assert.deepEqual([w.replies.length, w.judged.length], [0, 1]);
  assert.match(s.line, /asks you for a permission/);
  w.session = { alive: true, state: "blocked", kind: "question", msg: "A or B?" };
  await w.go((w) => w.replies.length === 1);
  assert.deepEqual(w.replies[0], { words: "Take B", question: true });
  await w.go((w) => w.asked.length === 1);
  await w.go(undefined, 5);
  assert.equal(w.replies.length, 1, "nothing is sent before the person answers");
  Object.assign(w.asked[0], { state: "answered", reply: "The first" });
  await w.go();
  assert.match(w.replies[1].words, /^The person answered .*: The first$/);
  assert.match(w.text, /\[x\] A/);
});

// The person, 2026-12-27: a click on "Needs you" went to the runner, where nothing said what to do.
test("a prompt on the screen of a session marks that session alone, so that Needs you leads to the prompt", async () => {
  const w = world("1. [ ] A\n", { answers: [RUN, { ...DONE, outcome: "person", question: "Which one?" }] });
  w.on.launch = (w) => { w.session = { alive: true, state: "blocked", kind: "permission", msg: "approve Bash: rm" }; };
  let s = await w.go((w, s) => s.status === "person");
  assert.deepEqual([w.report, s.in_session], ["working", true]);
  assert.equal(s.line, "The session of step 1 (t1) asks you for a permission. Answer in its tab: approve Bash: rm");
  w.session = { alive: true, state: "blocked", kind: "question", msg: "A or B?" };
  await w.go((w) => w.asked.length === 1);
  s = await w.go(undefined, 2);
  assert.deepEqual([w.report, s.status, s.in_session], ["working", "person", true]);
  assert.match(s.line, /^The session of step 1 \(t1\) waits for your answer, in Decisions or in its tab: /);
  // It only ended its turn: nothing marks the session once the person saw it, so the runner stays marked.
  w.session = { alive: true, state: "idle", kind: null, msg: "" };
  s = await w.go(undefined, 1);
  assert.deepEqual([w.report, s.in_session], ["blocked", true]);
  w.session = { alive: false, state: null };
  s = await w.go(undefined, 1);
  assert.deepEqual([w.report, s.in_session], ["blocked", false]);
  assert.match(s.line, /click Decisions/);
});

test("the terminal of the runner says what the person must do, and that a pause lets the session of this step end its work", async () => {
  const w = world("1. [ ] A\n", { answers: [{ ...RUN, action: "person", question: "Which one?", why: "two ways" }, RUN, DONE] });
  await w.go((w, s) => s.status === "person");
  assert.equal(w.report, "blocked");
  assert.deepEqual(w.shown.at(-1), ["person", "Step 1: Your answer is needed. Click Answer in the Plan panel, or Decisions in the sidebar: two ways"]);
  Object.assign(w.asked[0], { state: "answered", reply: "The first" });
  await w.go((w, s) => s.active?.terminal);
  w.session.state = "working";
  w.orders.push("pause");
  await w.go(undefined, 2);
  assert.equal(w.shown.at(-1)[0], "pausing");
});

test("a decision shows as whole sentences, and the log file keeps all its words", async () => {
  const question = `**Merge now?** ${"The branch is ready and all checks pass. ".repeat(12)}\n\n1. Merge (recommended)\n2. Wait`;
  const w = world("1. [ ] A\n2. [ ] B\n", { answers: [{ ...RUN, action: "person", question }, { steps: [1], why: "B is free" }, RUN, DONE, NONE] });
  await w.go((w) => w.judged.length === 5);
  const [entry] = w.entries.filter((e) => e.action === "asked you");
  assert.match(entry.why, /^Merge now\? The branch .* pass\. \.\.\.$/);
  assert.ok(entry.why.length <= 404);
  assert.equal(w.logged.find((e) => e.action === "asked you").why, question);
  assert.equal(w.entries.find((e) => e.action === "set aside").why, "Can go first: step 2 (B). B is free");
});

// A session that shows as a tab gets no text from the sandbox: Herdr types the answer there, on the
// click of the person (mods/my-agents/decisions.js, deliver).
const inTab = (w) => {
  w.on.launch = (w) => { w.session.kept = true; };
  w.r.host.reply = async () => { throw new Error("hc send: hc-relay: t1 is a kept terminal, and those get no text from the sandbox"); };
};

// 2026-12-27, seen live: the person answered "option 1", and the next question told them to paste that answer.
test("an answer about a session in a tab is not asked for a second time", async () => {
  const w = world("1. [ ] A\n", { answers: [RUN, { ...DONE, outcome: "person", question: "Which one?" }, DONE] });
  inTab(w);
  await w.go((w) => w.asked.length === 1);
  const { terminal, step, messages } = origin({ title: w.asked[0].title, messages: [w.asked[0].question] });
  assert.deepEqual([terminal, step, messages], ["t1", "1", ["Which one?"]], "Decisions can read whose answer it is");
  Object.assign(w.asked[0], { state: "answered", reply: "1" });
  w.session.state = "working";
  await w.go(undefined, 3);
  w.session.state = "done";
  assert.equal((await w.go()).status, "finished");
  assert.equal(w.asked.length, 1);
  assert.match(w.judged.at(-1).prompt, /- 1 \(the answer to this question of the runner: Which one\?\)/);
});

test("a question closes when its session goes on without the answer", async () => {
  const w = world("1. [ ] A\n", { answers: [RUN, { ...DONE, outcome: "person", question: "Which one?" }, DONE] });
  inTab(w);
  await w.go((w) => w.asked.length === 1);
  w.session.state = "working";
  const s = await w.go(undefined, 2);
  assert.deepEqual([w.asked[0].state, s.status], ["dismissed", "running"]);
});

test("a dismissed session question leaves the plan paused but the runner checks the closed worker", async () => {
  const question = { ...DONE, outcome: "person", question: "Trust this workspace?" };
  for (const result of [DONE, { ...DONE, outcome: "retry", why: "The work is missing" }]) {
    const w = world("1. [ ] A\n2. [ ] B\n", { answers: [RUN, question, result] });
    inTab(w);
    await w.go((w) => w.asked.length === 1);
    w.asked[0].state = "dismissed";
    assert.equal((await w.go((w, s) => s.status === "paused", 5)).status, "paused");
    assert.equal(w.judged.length, 2, "the question can still be answered while the tab is open");

    w.session = { alive: true, state: "working", kept: true };
    await w.r.turn();
    w.session = { alive: false, state: null };
    const s = await w.go((w, s) => s.status === "paused" && !s.active, 5);
    assert.equal(s.active, null);
    assert.equal(stepsOf(w.text)[0].done, result.outcome === "done");
    assert.match(w.judged.at(-1).prompt, /its terminal has ended/);
    assert.match(s.line, /Resume to continue the plan/);
    assert.deepEqual([w.launched.length, w.replies.length, w.asked.length], [1, 0, 1]);
  }
});

// 2026-12-27, seen live: three refused replies, and the runner ended a session that the person worked with.
test("words of the judge for a session in a tab are a choice for the person, and never end the session", async () => {
  const tell = { ...DONE, outcome: "reply", reply: "Take B:\n1. first\n2. second" };
  const w = world("1. [ ] A\n", { answers: [RUN, tell, tell, tell, DONE] });
  inTab(w);
  for (let i = 1; i <= 3; i++) {
    const s = await w.go((w, s) => w.asked.length === i && s.status === "person");
    const { before, options } = choices(origin({ title: w.asked[i - 1].title, messages: [w.asked[i - 1].question] }).messages[0]);
    assert.match(before, /Tell the session[^]*Take B:[^]*second/);
    assert.doesNotMatch(before, /paste/i);
    assert.deepEqual(options.map((o) => o.text.slice(0, 7)), ["**Yes**", "**No.**"], "the numbers of the words are no options");
    assert.deepEqual([s.in_session, w.ended], [true, []]);
    Object.assign(w.asked[i - 1], { state: "answered", reply: "1" });
    w.session.state = "working";
    await w.go(undefined, 2);
    w.session.state = "idle";
  }
  assert.equal((await w.go()).status, "finished");
  assert.equal(w.launched.length, 1);
});

// 2026-12-28, seen live: each yes gave the session three new replies, so the follow-ups had no end.
test("after the replies of a session in a tab, the person says if the step is done", async () => {
  const tell = { ...DONE, outcome: "reply", reply: "Show the checks" };
  for (const [reply, ticked] of [["1", true], ["2", false]]) {
    const w = world("1. [ ] A\n", { answers: [RUN, tell, tell, tell, DONE], limits: { replies: 1 } });
    inTab(w);
    await w.go((w) => w.asked.length === 1);
    Object.assign(w.asked[0], { state: "answered", reply: "1" });
    w.session.state = "working";
    await w.go(undefined, 2);
    w.session.state = "idle";
    await w.go((w) => w.asked.length === 2);
    assert.match(w.asked[1].question, /\*\*Is this step done\?\*\*[^]*Show the checks/);
    assert.match(w.judged.at(-1).prompt, /runner can still send: 1\b/, "with none left, Dredd would end the session with a retry");
    Object.assign(w.asked[1], { state: "answered", reply });
    await w.go((w, s) => !s.active || !s.active.question);
    assert.equal(stepsOf(w.text)[0].done, ticked);
    assert.equal(w.launched.length, 1);
  }
});

test("a session that goes on by itself is no answer of the person, and gives no new replies", async () => {
  const w = world("1. [ ] A\n", { answers: [RUN, { ...DONE, outcome: "reply", reply: "Show the checks" }] });
  inTab(w);
  await w.go((w) => w.asked.length === 1);
  w.session.state = "working";
  const s = await w.go(undefined, 2);
  assert.equal(s.active.replies, 1);
  assert.ok(!actions(w).includes("you answered"));
});

test("plan tabs number repeated phases separately within a step", async () => {
  const file = "00066-x.md", w = world("5. [ ] Run it\n   run: prd 00066\n", { prds: { "00066": { file, bucket: "backlog" } } });
  const phases = ["build", "review", "review", "done"];
  w.on.launch = () => {
    const phase = phases.shift();
    w.prds["00066"].bucket = phase ? "wip" : "done";
    w.ap = { prd: file, phase, stamp: String(w.launched.length) };
  };
  assert.equal((await w.go()).status, "finished");
  assert.deepEqual(w.launched.map(l => l.phase), ["build", "build 2", "review", "review 2", "done"]);
  assert.ok(w.launched.every(l => l.title === "step-5"));
});

test("a PRD step runs one session for each phase, with the model of the phase, and is done when its PRD is in done/", async () => {
  const file = "00231-x-v1.md", w = world(`1. [ ] /autopilot:run-autopilot ${file}\n`, { prds: { [file]: { bucket: "backlog", file, hard: true } } });
  const phases = [() => { w.ap = { prd: file, phase: "review", pause: null, stamp: "1" }; w.prds[file].bucket = "wip"; }, () => { w.ap = { prd: file, phase: "done", pause: null, stamp: "2" }; }, () => { w.prds[file].bucket = "done"; }];
  w.on.launch = () => phases.shift()();
  assert.equal((await w.go()).status, "finished");
  assert.deepEqual(w.launched.map((l) => l.argv.slice(2, 5).join(" ")), ["opus --effort medium", "opus --effort high", "sonnet --effort medium"]);
  assert.match(w.launched[0].argv[5], /^\/autopilot:run-autopilot 00231-x-v1\.md\n\n/);
  assert.deepEqual(w.ended, [], "neither a phase hand-off nor PRD completion ends a terminal");
  assert.match(w.launched[0].argv[5], /\/close/);
  assert.equal(w.judged.length, 0);
});

test("a session with a saved Autopilot handoff consumes no retry but unchanged state still does", async () => {
  const review = { prd: "00208-x.md", phase: "review", stamp: "review|1" };
  const retry = { ...DONE, outcome: "retry", reply: "Continue the saved review" };
  const w = world("1. [ ] A\n   run: session\n   agent: claude opus high\n   Continue with drive-autopilot resume.\n", {
    ap: review, answers: [retry, retry], limits: { tries: 1 },
  });
  w.on.launch = () => { w.ap = { ...review, stamp: "review|2" }; };
  await w.go(() => w.asked.length);
  assert.equal(w.launched.length, 2);
  assert.deepEqual(w.launched.map(l => l.phase), ["review", "review 2"]);
  assert.match(w.launched[1].argv[5], /Continue the saved review/);
  assert.equal(actions(w).filter((a) => a === "failed").length, 1);
  assert.equal(w.asked.length, 1);
});

for (const dismissed of [false, true]) test(`a new wait replaces an obsolete retry prompt (dismissed: ${dismissed})`, async () => {
  const w = world("1. [ ] A\n   run: session\n   agent: claude opus high\n", {
    answers: [{ ...DONE, outcome: "retry", reply: "Finalize the old PRD" }, { ...RUN, action: "wait", why: "Quota" }],
    limits: { tries: 1 },
  });
  await w.go(() => w.asked.length);
  if (dismissed) {
    w.asked[0].state = "dismissed";
    await w.go(undefined, 2);
    assert.equal(w.saved.status, "person");
  }
  w.text = w.text.replace("A\n", "A (waiting for quota)\n   Wait check: `quota`\n");
  const s = await w.go((w, s) => s.status === "waiting" && s.line.includes("Quota"), 6);
  assert.equal(s.status, "waiting");
  assert.equal(w.asked[0].state, "dismissed");
  assert.equal(w.launched.length, 1);
  assert.equal(Object.values(s.steps)[0].note, null);
});

test("an answer to the old retry prompt reaches Dredd but cannot clear a new quota wait", async () => {
  const w = world("1. [ ] A\n   run: session\n   agent: claude opus high\n", {
    answers: [{ ...DONE, outcome: "retry" }, RUN], limits: { tries: 1 },
  });
  await w.go(() => w.asked.length);
  Object.assign(w.asked[0], { state: "answered", reply: "Resume the review" });
  w.text = w.text.replace("A\n", "A (waiting for quota)\n   Wait check: `quota`\n");
  await w.go(() => w.judged.length === 2);
  assert.match(w.judged[1].prompt, /Resume the review/);
  assert.equal(w.launched.length, 1);
  assert.ok(stepsOf(w.text)[0].wait);
});

test("resuming a paused review hands off even when the cycle and phase match launch", async () => {
  const file = "00231-x.md", review = { prd: file, phase: "review", stamp: "review|4" };
  const w = world("1. [ ] A\n   run: prd 00231\n", {
    prds: { "00231": { bucket: "wip", file } }, ap: review, answers: [DONE], limits: { tries: 1 },
  });
  w.on.launch = () => { w.ap = { ...review, stamp: "paused|4", pause: "Review limit reached" }; };
  await w.go(() => w.asked.length);
  Object.assign(w.asked[0], { state: "answered", reply: "Resume" });
  w.ap = review;
  await w.go(() => w.launched.length === 2 || w.asked.length > 1);
  assert.equal(w.launched.length, 2);
  assert.equal(w.asked.length, 1);
  assert.equal(w.judged.length, 0);
  assert.ok(!actions(w).includes("failed"));
});

test("the retry question shows the reason and keeps repair instructions for the worker", async () => {
  const reply = "Repair every output path. ".repeat(100);
  const w = world("1. [ ] A\n   run: session\n   agent: claude opus high\n", {
    answers: [{ ...DONE, outcome: "retry", why: "The audit failed.", reply }], limits: { tries: 1 },
  });
  await w.go(() => w.asked.length);
  assert.match(w.asked[0].question, /The audit failed/);
  assert.doesNotMatch(w.asked[0].question, /Repair every/);
  assert.equal(Object.values(w.r.state.steps)[0].note, reply);
});

test("the word of the judge does not finish a PRD, and a paused PRD asks the person", async () => {
  const file = "00231-x.md", prds = { "00231": { bucket: "wip", file, hard: false } };
  const w = world("1. [ ] A\n   run: prd 00231\n", { prds, answers: [DONE], limits: { tries: 1 } });
  await w.go((w) => w.asked.length);
  assert.equal(stepsOf(w.text)[0].done, false);
  const x = world("1. [ ] A\n   run: prd 00231\n", { prds, ap: { prd: file, phase: "build", pause: "needs a key", stamp: "1" } });
  await x.go((w) => w.asked.length);
  assert.match(x.asked[0].question, /Autopilot paused 00231-x\.md: needs a key/);
  assert.equal(x.launched.length, 0);
});

test("while the first step waits for the person, a step that the judge finds independent runs", async () => {
  const w = world(">>> 1. [ ] Log in (waiting for the user)\n   Wait check: `false`\n2. [ ] B\n3. [ ] Push\n", { answers: [{ ...RUN, action: "person", question: "Log in" }, { steps: [1], why: "B is free" }, RUN, DONE, NONE] });
  await w.go((w) => w.judged.length === 5);
  assert.deepEqual(stepsOf(w.text).map((s) => s.done), [false, true, false]);
});

test("no session starts while another agent works in the checkout", async () => {
  const w = world("1. [ ] A\n", { answers: [RUN, DONE], busy: ["gems / fix"] });
  const s = await w.go(undefined, 10);
  assert.deepEqual([w.launched.length, w.judged.length, s.status], [0, 0, "waiting"]);
  w.busy = [];
  assert.equal((await w.go()).status, "finished");
});

test("pause starts nothing new, a limit pauses the run, and resume gives new limits", async () => {
  const w = world("1. [ ] A\n2. [ ] B\n", { answers: [RUN, DONE, RUN, RUN, DONE], limits: { sessions: 1 } });
  w.orders.push("pause");
  await w.go(undefined, 5);
  assert.equal(w.launched.length, 0);
  w.orders.push("resume");
  const s = await w.go((w, s) => s.paused && !w.orders.length);
  assert.match(s.paused, /started 1 sessions, which is its limit/);
  w.orders.push("resume");
  assert.equal((await w.go()).status, "finished");
});

test("stop leaves the session alone, and the next runner takes it over", async () => {
  const w = world("1. [ ] A\n", { answers: [RUN] });
  await w.go((w, s) => s.active?.terminal);
  w.orders.push("stop");
  await w.go();
  assert.deepEqual(w.ended, []);
  const x = world(w.text, { saved: w.saved, answers: [DONE] });
  assert.equal((await x.go()).status, "finished");
  assert.equal(x.launched.length, 0);
});

test("the old stop-session order cannot bypass the close review", async () => {
  const w = world("1. [ ] A\n", { answers: [RUN] });
  await w.go((w, s) => s.active?.terminal);
  w.orders.push("stop-session");
  const s = await w.go();
  assert.deepEqual([s.status, w.ended, s.active?.terminal], ["stopped", [], "t1"]);
});

test("a retry leaves the old session open and continues", async () => {
  const w = world("1. [ ] A\n", { answers: [RUN, { ...DONE, outcome: "retry", why: "no commit" }, RUN, DONE] });
  const s = await w.go();
  assert.deepEqual([s.status, w.launched.length], ["finished", 2]);
  assert.deepEqual(w.ended, []);
});

test("a program that fails does not end the run, and the person is called when it goes on failing", async () => {
  const w = world("1. [ ] A\n");
  const s = await w.go((w, s) => s.status === "person", 20);
  assert.match(s.line, /Trying again: Dredd did not answer/);
  assert.deepEqual([s.fault, w.shown.at(-1)[0]], [true, "fault"], "this is a failure, not a question");
  w.answers = [RUN, DONE];
  assert.equal((await w.go()).status, "finished");
});

// The person, 2026-12-27: red is for an error. So the state says which of the lines that call the person is one.
test("a plan that is gone or broken is a failure, and a question or a prompt of a session is none", async () => {
  for (const text of [null, "1. [ ] A\n   run: loop\n"]) {
    const w = world("1. [ ] A\n");
    w.text = text;
    const s = await w.go((w, s) => s.status === "person", 5);
    assert.deepEqual([s.fault, w.shown.at(-1)[0]], [true, "fault"], s.line);
    w.text = "1. [ ] A\n";
    w.answers = [{ ...RUN, action: "person", question: "Which one?" }];
    await w.go((w) => w.asked.length === 1);
    await w.go(undefined, 1);
    assert.deepEqual([s.status, s.fault, w.shown.at(-1)[0]], ["person", false, "person"]);
  }
  const w = world("1. [ ] A\n", { answers: [RUN] });
  w.on.launch = (w) => { w.session = { alive: true, state: "blocked", kind: "permission", msg: "approve Bash: rm" }; };
  const s = await w.go((w, s) => s.status === "person");
  assert.deepEqual([s.fault, s.own, w.shown.at(-1)[0]], [false, false, "session"]);
});

test("when the run itself asks about a session, the run is the one that waits, and the way to the tab stays", async () => {
  const w = world("1. [ ] A\n   check: make test\n", { answers: [RUN, { ...DONE, why: "all is there" }] });
  await w.go((w) => w.asked.length === 1);
  const s = await w.go(undefined, 1);
  assert.match(w.asked[0].question, /Is the check wrong\?/);
  assert.deepEqual([s.status, s.in_session, s.own, w.shown.at(-1)[0]], ["person", true, true, "person"]);
  assert.match(s.line, /^Step 1 needs your answer in the tab of its session \(t1\): The step looks finished, but its check fails/, "the sidebar finds the tab by these words");
  // The person answered in the tab, and the session went on to a prompt: now it is the session that waits.
  w.session = { alive: true, state: "blocked", kind: "permission", msg: "approve Bash: rm" };
  const prompt = await w.go(undefined, 1);
  assert.deepEqual([prompt.own, w.shown.at(-1)[0]], [false, "session"]);
  w.session = { alive: true, state: "idle", kind: null, msg: "" };
  w.asked[0].state = "dismissed";
  assert.match((await w.go((w, s) => s.status === "paused", 5)).line, /^You dismissed the question about the check of step 1\. Resume runs the check again\.$/);
});

// 2026-12-28, seen live: a session waited for its answer over the night, the person gave it, and the run
// still said "works for more than 4 hours. Look at its tab."
const MINUTES = 60000, busyWorld = async () => {
  const w = world("1. [ ] A\n", { answers: [RUN, { ...DONE, outcome: "person", question: "Which one?" }] });
  w.on.launch = (w) => { Object.assign(w.session, { state: "working", turn: 0 }); };
  await w.go((w, s) => s.active?.terminal);
  return w;
};
test("the time that a session waited for the person is no work: after the answer the run does not call the person", async () => {
  const w = await busyWorld();
  w.session.state = "idle";
  await w.go((w) => w.asked.length === 1);
  const from = w.clock;
  await w.go((w) => w.clock - from > 14 * 60 * MINUTES, 6000);
  Object.assign(w.session, { state: "working", turn: 1 });
  const s = await w.go(undefined, 5);
  assert.deepEqual([s.status, w.report], ["running", "working"], s.line);
});

test("a session that works for 4 hours without a stop calls the person, and a look at its tab or a new message ends that", async () => {
  for (const act of [(w) => w.orders.push("looked"), (w) => { w.session.turn = 1; }]) {
    const w = await busyWorld(), from = w.clock;
    let s = await w.go((w, s) => s.status === "person", 4000);
    assert.deepEqual([s.status, s.long, w.report], ["person", true, "blocked"]);
    assert.ok(w.clock - from >= 4 * 60 * MINUTES);
    act(w);
    s = await w.go(undefined, 2);
    assert.deepEqual([s.status, s.long, w.report], ["running", false, "working"]);
    s = await w.go((w, s) => s.status === "person", 4000);
    assert.equal(s.long, true, "it calls again after 4 more hours");
  }
});

test("a plan with a format fault or a wrong declaration starts nothing", async () => {
  assert.equal(faultsOf("1. [ ] A\n   run: loop\n").length, 1);
  assert.match(faultsOf("1. [x] A\n2. [ ] A\n").join(), /line 2: step 2 has the same text as another step/);
  const w = world("1. [ ] A\n   run: loop\n");
  assert.equal((await w.go(undefined, 5)).status, "person");
  assert.equal(w.judged.length, 0);
});

// ---- A usage limit. `w.limit`: what the record of the Claude session says. `w.screen`: its screen.
const HOUR = 3600000, WEEKLY = (w, hours = 5) => ({ line: "You've hit your weekly limit · resets 10am (Europe/Prague)", model: false, until: w.clock + hours * HOUR });
// The first session stops at the limit, and the sessions after it do not.
const first = (limit) => (w) => { w.limit = w.launched.length === 1 ? limit(w) : null; };
const PRDS = { "00231": { bucket: "backlog", file: "00231-x-v1.md", hard: false } };
// The settings of a person who has Claude and Codex only.
const TWO = { judge: CONFIG.judge.slice(0, 2), turns: ["claude", "codex"], profiles: Object.fromEntries(Object.entries(CONFIG.profiles).map(([level, named]) => [level, { claude: named.claude, codex: named.codex }])) };
// The end of the screen of a session that stopped at a limit, with what each program draws under its notice.
const KIRO = `  Work on step 1\n\n• You've reached your monthly usage limit. Please return next month to continue building. (Request ID: 1f0c)\n\n${"─".repeat(60)}\n Trust All Tools active, confirmations are off · /quit to exit\n${"─".repeat(60)}\nDefault · claude-opus-5.5 · xhigh · ◔ 7%   ~/repo\n\n›  ask a question or describe a task ↵\n   /sessions to resume · /copy to clipboard\n[hc] incomplete: older output may be missing`;
// Seen on this machine, 2026-12-27, in a terminal of 120 rows, with a model of GitHub Copilot: Pi keeps its
// last lines at the bottom, and the rows between its error and them are empty.
const PI = `${"─".repeat(60)}\n\n Error: 429 quota exceeded\n\n If this looks like a pi bug, use /bug to send a report to the developers.\n${"\n".repeat(77)}${"─".repeat(60)}\n\n${"─".repeat(60)}\n~/repo\n$0.000 4.0%/1.0M (auto)   (openrouter) anthropic/claude-opus-5.6 • medium\n[hc] only its screen: it is error; history is not scrolled in this state`;
// A step that names its agent, with a check that passes: no judge is asked.
const agentStep = (agent) => world(`1. [ ] A\n   run: session\n   agent: ${agent}\n   check: make test\n`, { checks: { "make test": true } });

test("each agent starts with its model, its effort and the task as its first message", async () => {
  const started = async (agent) => { const w = agentStep(agent); await w.go(); return w.launched[0].argv; };
  const kiro = await started("kiro claude-opus-5.5 high"), copilot = await started("copilot claude-opus-5.6 xhigh"), pi = await started("pi openrouter/anthropic/claude-opus-5.6 medium");
  assert.deepEqual(kiro.slice(0, -1), ["kiro-cli", "chat", "--trust-all-tools", "--model", "claude-opus-5.5", "--effort", "high"]);
  assert.deepEqual(pi.slice(0, -1), ["pi", "--model", "openrouter/anthropic/claude-opus-5.6", "--thinking", "medium"]);
  assert.equal((await started("pi llamacpp/unsloth/Qwen3.6-27B-MTP-GGUF:UD-Q6_K_XL medium"))[2], "llamacpp/unsloth/Qwen3.6-27B-MTP-GGUF:UD-Q6_K_XL", "a model of this machine, with its quant after the colon");
  assert.deepEqual([...copilot.slice(0, 7), copilot[8]], ["copilot", "--allow-all", "--model", "claude-opus-5.6", "--reasoning-effort", "xhigh", "--session-id", "-i"]);
  assert.match(copilot[7], /^[0-9a-f-]{36}$/, "Copilot writes its record under an id of the runner");
  for (const argv of [kiro, copilot, pi]) assert.match(argv.at(-1), /^Work on step 1 of the worktree plan /);
});

test("when Claude and Codex are both at a limit, the step goes to the next agent that its level names, and Kiro answers for the judge", async () => {
  const w = world("1. [ ] A\n", { answers: [RUN, RUN, RUN, DONE] });
  w.on.launch = (w) => { first(WEEKLY)(w); w.screen = w.launched.length === 2 ? "■ You’ve hit your usage limit. Try again at Sep 10th, 2001 11:00 PM.\n\n› " : "screen"; };
  const s = await w.go();
  assert.equal(s.status, "finished");
  assert.deepEqual(w.launched.map((l) => l.argv[0]), ["claude", "codex", "kiro-cli"]);
  assert.deepEqual(w.launched[2].argv.slice(3, 7), ["--model", "claude-opus-5.5", "--effort", "high"], "the level of the first session: Kiro takes no medium, so its route is not weaker");
  assert.deepEqual(w.judged.map((j) => j.model.agent), ["claude", "codex", "kiro", "kiro"], "a locked agent is no judge");
  assert.equal(Object.values(s.steps)[0].tries, 0);
});

test("the notice of Kiro counts with the lines that Kiro draws under it, and the step goes to Claude at the same level", async () => {
  const w = agentStep("kiro claude-opus-5.5 xhigh");
  w.on.launch = (w) => { w.screen = w.launched.length === 1 ? KIRO : "screen"; };
  const s = await w.go();
  assert.deepEqual([w.launched[0].argv[0], claude(w, 1)], ["kiro-cli", "claude --model opus --effort xhigh"]);
  assert.deepEqual([Object.keys(s.locked), new Date(s.locked.kiro.until).toISOString()], [["kiro"], "2001-10-01T00:00:00.000Z"], "the month of the notice ends at the first of the next one");
  assert.match(w.text, /\[x\] A/);
});

test("a Copilot session that its record shows at a limit gives its step to the next agent, also while it asks to change the model", async () => {
  const w = agentStep("copilot claude-opus-5.6 medium");
  w.on.launch = (w) => { if (w.launched.length === 1) w.session.state = "blocked"; first((w) => ({ line: "You have exceeded your monthly quota", model: false, until: w.clock + 100 * HOUR }))(w); };
  const s = await w.go(undefined, 40);
  assert.deepEqual([s.status, w.launched[0].argv[0], claude(w, 1), Object.keys(s.locked)], ["finished", "copilot", "claude --model opus --effort medium", ["copilot"]]);
  assert.deepEqual(w.read.slice(0, 2), ["claude", "/repo/bim"], "the record of each session is read under its own agent");
});

test("a Pi session that stops at a limit of its provider locks that provider, and the step goes to Claude at the same level", async () => {
  const w = agentStep("pi openrouter/anthropic/claude-opus-5.6 medium");
  w.on.launch = (w) => { w.screen = w.launched.length === 1 ? PI : "screen"; };
  const s = await w.go();
  assert.deepEqual([w.launched[0].argv[0], claude(w, 1), Object.keys(s.locked)], ["pi", "claude --model opus --effort medium", ["pi openrouter"]]);
});

// OpenRouter was not logged in on this machine (2026-12-27): a session there cannot work, and it would count as a failed try.
test("a provider of Pi that the person did not log in is no route: no session starts there, and the step goes to the next agent", async () => {
  const w = agentStep("pi openrouter/anthropic/claude-opus-5.6 medium");
  w.unready = ["openrouter"];
  const s = await w.go();
  const lock = s.locked["pi openrouter/anthropic/claude-opus-5.6"];
  assert.deepEqual([w.launched.length, claude(w), lock.until - 1e12, Object.values(s.steps)[0].tries], [1, "claude --model opus --effort medium", HOUR, 0]);
  assert.equal(lock.why, 'Pi is not ready for openrouter/anthropic/claude-opus-5.6: "pi auth check" says credentials_not_configured');
  // Each other agent is at a limit too: the step waits, and it starts in Pi when the person logged in.
  const all = agentStep("pi openrouter/anthropic/claude-opus-5.6 medium");
  all.unready = ["openrouter"];
  Object.assign(all.r.state.locked, Object.fromEntries(["claude", "codex", "kiro", "copilot"].map((agent) => [agent, { until: 1e12 + 3 * HOUR, why: agent }])));
  assert.deepEqual([(await all.go((w, s) => s.status === "waiting")).status, all.launched.length], ["waiting", 0]);
  all.unready = [];
  await all.go((w) => w.launched.length === 1);
  assert.deepEqual([all.launched[0].argv[0], all.clock - 1e12 >= HOUR], ["pi", true], "the lock of one hour is over");
});

test("a model of GitHub Copilot that Pi cannot use locks that model of Pi only: Copilot itself stays a route", async () => {
  const w = agentStep("pi github-copilot/claude-opus-5.5 xhigh");
  w.unready = ["github-copilot"];
  const s = await w.go();
  assert.deepEqual(Object.keys(s.locked), ["pi github-copilot/claude-opus-5.5"], "the login of Copilot is another one");
  assert.equal(claude(w), "claude --model opus --effort xhigh", "the level of the step. The model of OpenRouter that the settings give Pi there is the last route: it costs money");
});

test("a usage limit is no failed try: the step starts again on the other agent, never below its level", async () => {
  const w = world("1. [ ] A\n", { answers: [RUN, { ...RUN, profile: "light" }, DONE] });
  w.on.launch = first(WEEKLY);
  const s = await w.go();
  assert.equal(s.status, "finished");
  assert.deepEqual(w.launched.map((l) => l.argv[0]), ["claude", "codex"]);
  assert.deepEqual([w.launched[1].argv[7], w.launched[1].argv[9]], ["gpt-6.2-sol", 'model_reasoning_effort="medium"'], "the level of the stopped session, though the judge said light then");
  assert.match(w.launched[1].argv.at(-1), /A usage limit stopped an earlier session of this step \(claude opus\)\. Its commits and its changes in the work tree are still there/, "the next session knows of the work that is there");
  assert.deepEqual(w.ended, [], "a usage limit is no permission to close");
  assert.match(w.launched[0].argv.at(-1), /^[0-9a-f-]{36}$/);
  assert.deepEqual([w.launched[0].argv.at(-2), w.read], ["--session-id", ["claude", "/repo/bim", w.launched[0].argv.at(-1)]], "the record that is read is the record of this session");
  assert.equal(Object.values(s.steps)[0].tries, 0);
  assert.deepEqual(actions(w).filter((a) => ["limit", "moved", "failed"].includes(a)), ["limit", "moved"]);
  assert.equal(w.judged[1].model.agent, "codex", "a locked agent is no judge");
});

test("a Claude session that Herdr still shows as working is stopped by the limit in its record", async () => {
  const w = world("1. [ ] A\n", { answers: [RUN, RUN] });
  w.on.launch = (w) => { w.session.state = "working"; first(WEEKLY)(w); };
  await w.go((w) => w.launched.length === 2, 20);
  assert.deepEqual(w.launched.map((l) => l.argv[0]), ["claude", "codex"]);
});

test("a session that ticked another step and then stopped at a limit still stops the run for the person", async () => {
  const w = world("1. [ ] A\n2. [ ] B\n", { answers: [RUN] });
  w.on.launch = (w) => { w.session.state = "working"; w.text = w.text.replace("[ ] B", "[x] B"); first(WEEKLY)(w); };
  const s = await w.go((w, s) => s.status === "paused", 20);
  assert.match(s.paused, /These steps were ticked while the session of step 1 worked: B/);
  assert.deepEqual([w.launched.length, w.ended.length, actions(w).includes("limit")], [1, 0, false], "nothing moves before the person looked");
  w.orders.push("resume");
  await w.go((w) => actions(w).includes("limit"), 20);
  assert.deepEqual(w.ended, []);
  assert.equal(actions(w).includes("limit"), true);
});

test("the notice of Codex counts at the end of its turn, and the step goes to Claude at the same level", async () => {
  const w = world("1. [ ] A\n   run: session\n   agent: codex gpt-6.3-astra high\n   check: make test\n", { checks: { "make test": true } });
  w.on.launch = (w) => { w.screen = w.launched.length === 1 ? "work\n■ You’ve hit your usage limit. Upgrade to Pro\n  or try again at 3:05 PM.\n\n› " : "screen"; };
  await w.go();
  assert.deepEqual([w.launched[0].argv[0], claude(w, 1)], ["codex", "claude --model opus --effort xhigh"]);
  assert.match(w.text, /\[x\] A/);
  assert.equal(w.judged.length, 0, "code decides all of it");
});

test("a limit of one model moves the step to the model of its level on the same agent", async () => {
  const w = world("1. [ ] A\n   run: session\n   agent: claude fable high\n   check: make test\n", { checks: { "make test": true } });
  w.on.launch = first((w) => ({ ...WEEKLY(w), line: "You've hit your Fable limit · resets 10am (Europe/Prague)", model: true }));
  const s = await w.go();
  assert.deepEqual([claude(w), claude(w, 1)], ["claude --model fable --effort high", "claude --model opus --effort xhigh"]);
  assert.deepEqual(Object.keys(s.locked), ["claude fable"]);
});

test("a PRD stays with Claude: at a limit of the account it waits for the reset, asks no judge, and starts again then", async () => {
  const w = world("1. [ ] A\n   run: prd 00231\n", { prds: PRDS });
  w.on.launch = first(WEEKLY);
  const s = await w.go((w, s) => s.status === "waiting" && !s.active);
  assert.match(s.line, /^Step 1: You've hit your weekly limit .* it waits until /);
  await w.go((w) => w.launched.length === 2);
  assert.deepEqual([claude(w, 1), w.judged.length], ["claude --model sonnet --effort medium", 0]);
  assert.ok(w.clock - 1e12 >= 5 * HOUR, "not before the reset");
  assert.equal(actions(w).filter((a) => a === "wait").length, 1, "one line for the wait, not one for each look");
});

test("while each agent is at a limit no judge is called: the run waits for the first reset and goes on then", async () => {
  const w = world("1. [ ] A\n", { answers: [RUN, RUN, RUN, DONE], config: TWO });
  // The first session (Claude) stops at a limit of 5 hours. The second (Codex) stops at a limit that ends later.
  w.on.launch = (w) => { first(WEEKLY)(w); w.screen = w.launched.length === 2 ? "■ You’ve hit your usage limit. Try again at Sep 10th, 2001 11:00 PM.\n\n› " : "screen"; };
  await w.go((w, s) => Object.keys(s.locked).length === 2 && !s.active);
  const s = await w.go((w, s) => s.status === "waiting", 5);
  assert.match(s.line, /^Each model of Dredd is at a usage limit, so the run waits until /);
  assert.deepEqual([w.judged.length, s.judge_calls], [2, 2], "a judge that cannot answer is not called and not counted");
  assert.equal((await w.go()).status, "finished");
  assert.deepEqual(w.launched.map((l) => l.argv[0]), ["claude", "codex", "claude"]);
  assert.ok(w.clock - 1e12 >= 5 * HOUR, "not before the first reset");
  assert.deepEqual([w.judged.length, actions(w).includes("error"), actions(w).filter((a) => a === "wait").length], [4, false, 1], "one line for the wait");
});

test("a reason of an earlier failed try stays for the next session when a limit stops the try after it", async () => {
  const w = world("1. [ ] A\n", { answers: [RUN, { ...DONE, outcome: "retry", reply: "the importer still loses rows", why: "no commit" }, RUN, RUN, DONE], limits: { tries: 3 } });
  w.on.launch = (w) => { w.limit = w.launched.length === 2 ? WEEKLY(w) : null; };
  await w.go();
  const words = w.launched[2].argv.at(-1);
  assert.match(words, /An earlier session did not finish this step: the importer still loses rows/);
  assert.match(words, /A usage limit stopped an earlier session of this step \(claude opus\)/);
});

test("a stronger try that a limit stopped starts again at its own level, not one level higher", async () => {
  const w = world("1. [ ] A\n", { answers: [{ ...RUN, profile: "light" }, { ...DONE, outcome: "retry", stronger: true, why: "too weak" }, { ...RUN, profile: "light" }, { ...RUN, profile: "light" }, DONE], limits: { tries: 3 } });
  w.on.launch = (w) => { w.limit = w.launched.length === 2 ? WEEKLY(w) : null; };
  await w.go();
  assert.deepEqual([claude(w, 0), claude(w, 1)], ["claude --model sonnet --effort medium", "claude --model opus --effort medium"]);
  assert.deepEqual([w.launched[2].argv[0], w.launched[2].argv[9]], ["codex", 'model_reasoning_effort="medium"'], "standard again");
});

test("resume tries a locked agent again, and a new runner keeps only the locks that are not over", async () => {
  const w = world("1. [ ] A\n   run: prd 00231\n", { prds: PRDS });
  w.on.launch = first(WEEKLY);
  await w.go((w, s) => s.status === "waiting" && !s.active);
  assert.deepEqual(Object.keys(world(w.text, { prds: PRDS, saved: w.saved }).r.state.locked), ["claude"]);
  assert.deepEqual(world(w.text, { prds: PRDS, saved: w.saved, clock: w.clock + 6 * HOUR }).r.state.locked, {});
  w.orders.push("resume");
  await w.go((w) => w.launched.length === 2);
  assert.ok(w.clock - 1e12 < HOUR, "long before the reset");
});

// The person, 2026-12-28: a model of this machine is preferred when it is likely to finish the task
// without issues, because it costs nothing.
const LOCAL = "llamacpp8002/unsloth/Qwen4-35B-A3B-GGUF:UD-Q4_K_XL", SMALL = { ...RUN, profile: "local" }, SONNET = "claude --model sonnet --effort medium";
const LOST = { ...DONE, outcome: "retry", stronger: true, reply: "the test still fails", why: "no commit" };

test("a step that a model of this machine can do runs in Pi with the model that the probe names", async () => {
  // The effort is the one of `local`, not the one of the level "light".
  const w = world("1. [ ] A\n", { answers: [SMALL, DONE], local: { model: LOCAL }, config: { local: { ...CONFIG.local, effort: "high" } } });
  assert.equal((await w.go()).status, "finished");
  assert.deepEqual(w.launched[0].argv.slice(0, 5), ["pi", "--model", LOCAL, "--thinking", "high"]);
  assert.deepEqual(w.probed, [CONFIG.local.probe], "the command of the settings");
});

test("with no model of this machine ready, such a step runs at the level light, and the log says why", async () => {
  const w = world("1. [ ] A\n", { answers: [SMALL, DONE] });
  await w.go();
  assert.equal(claude(w), SONNET);
  assert.equal(w.r.state.log.find((e) => e.action === "moved").why, 'No model of this machine is ready, so the step runs at the level "light": no llama-server responding');
  // The agent that the judge named does the step.
  const other = world("1. [ ] A\n", { answers: [{ ...SMALL, agent: "codex" }, DONE] });
  await other.go();
  assert.deepEqual(other.launched[0].argv.slice(6, 10), ["-m", "gpt-6-luna", "-c", 'model_reasoning_effort="medium"']);
  // Settings with no probe: nothing is asked, and nothing is said.
  const off = world("1. [ ] A\n", { answers: [SMALL, DONE], local: { model: LOCAL }, config: { local: undefined } });
  await off.go();
  assert.deepEqual([claude(off), off.probed, actions(off).includes("moved")], [SONNET, [], false]);
});

test("a step that names its agent or a command of Claude never goes to a model of this machine", async () => {
  const w = world("1. [ ] Run /catchup for the branch\n2. [ ] B\n   run: session\n   agent: codex gpt-6.3-astra high\n", { answers: [SMALL, DONE], local: { model: LOCAL } });
  await w.go((w) => w.launched.length === 1);
  assert.equal(claude(w), SONNET, "Pi has no slash command of Claude");
  assert.equal(await w.r.local(stepsOf(w.text)[1]), null, "the agent line wins, also when the judge is asked about the step");
  assert.deepEqual(w.probed, []);
  // Through the judge to the launch: the agent line wins over the level "local".
  const named = world("1. [ ] B\n   agent: codex gpt-6.3-astra high\n", { answers: [SMALL, DONE], local: { model: LOCAL } });
  await named.go();
  assert.deepEqual([named.launched[0].argv.slice(6, 10), named.probed], [["-m", "gpt-6.3-astra", "-c", 'model_reasoning_effort="high"'], []]);
});

test("a second try that must be stronger runs one level above light, also when the judge says local again", async () => {
  // No model of this machine is ready, so the first try ran at "light".
  const w = world("1. [ ] A\n", { answers: [SMALL, LOST, SMALL, DONE] });
  await w.go();
  assert.deepEqual([claude(w), claude(w, 1)], [SONNET, "claude --model opus --effort medium"]);
});

test("a model of this machine that does not finish a step is no failed try: the next session runs at light", async () => {
  // One counted failure would call the person here. `stronger` is the move to "light" itself, not one level more.
  const w = world("1. [ ] A\n", { answers: [SMALL, LOST, { ...RUN, profile: "light" }, DONE], local: { model: LOCAL }, limits: { tries: 1 } });
  const s = await w.go();
  assert.deepEqual([s.status, w.launched[0].argv[0], claude(w, 1)], ["finished", "pi", SONNET]);
  assert.deepEqual([Object.values(s.steps)[0].tries, w.asked.length, w.ended], [0, 0, []], "no try is counted, the person is not asked, and the session stays open");
  assert.match(w.launched[1].argv[5], /An earlier session did not finish this step: the test still fails/);
  assert.deepEqual(actions(w).filter((a) => ["moved", "failed"].includes(a)), ["moved"]);
  // The judge says "local" again: the step does not go back there, and no probe runs.
  const again = world("1. [ ] A\n", { answers: [SMALL, LOST, SMALL, DONE], local: { model: LOCAL } });
  await again.go();
  assert.deepEqual([claude(again, 1), again.probed.length], [SONNET, 1]);
  // In a tab only the person can type. A reply that the judge proposes ends the session: the person is not asked.
  const tab = world("1. [ ] A\n", { answers: [SMALL, { ...DONE, outcome: "reply", reply: "run the tests" }, { ...RUN, profile: "light" }, DONE], local: { model: LOCAL } });
  inTab(tab);
  const t = await tab.go();
  assert.deepEqual([t.status, tab.asked.length, tab.launched[0].argv[0], claude(tab, 1)], ["finished", 0, "pi", SONNET]);
});

test("a model of this machine whose route is locked gives its step to the level light, not to the highest one", async () => {
  // Pi shows the error of a provider: that locks the provider of this machine for one hour.
  const w = world("1. [ ] A\n2. [ ] B\n", { answers: [SMALL, SMALL, DONE, SMALL, DONE], local: { model: LOCAL } });
  w.on.launch = (w) => { w.screen = w.launched.length === 1 ? PI : "screen"; };
  const s = await w.go();
  assert.deepEqual([s.status, w.launched.map((l) => l.argv[0]), claude(w, 1), claude(w, 2), Object.keys(s.locked)], ["finished", ["pi", "claude", "claude"], SONNET, SONNET, ["pi llamacpp8002"]]);
  assert.match(w.r.state.log.findLast((e) => e.action === "moved").why, /No model of this machine is ready.*a lock holds that route/);
  // Pi itself cannot use the model: that model is locked, and the session of the step is not one of this machine.
  const u = world("1. [ ] A\n", { answers: [SMALL, DONE], local: { model: LOCAL }, unready: ["llamacpp8002"] });
  u.on.launch = (w) => { u.free = w.r.state.active.local; };
  await u.go();
  assert.deepEqual([u.launched.length, claude(u), u.free], [1, SONNET, false]);
});

// The person, 2026-12-28: "I'm noticing Claude being selected in all the cases. You seem biased". The
// judge named Claude by default. Now it names an agent only when the step needs that one.
// The tests have a list of their own: the list of the settings is the person's to change.
const ANY = { ...RUN, agent: "any" }, who = (w) => w.launched.map((l) => l.argv[0]), THREE = { turns: ["claude", "codex", "kiro"] };

test("steps that name no agent take turns in the order of the settings, and the next run goes on from the last one", async () => {
  const w = world("1. [ ] A\n2. [ ] B\n3. [ ] C\n4. [ ] D\n", { answers: [ANY, DONE, ANY, DONE, ANY, DONE, ANY, DONE], config: THREE });
  await w.go();
  assert.deepEqual(who(w), ["claude", "codex", "kiro-cli", "claude"]);
  assert.deepEqual(w.launched[2].argv.slice(3, 7), ["--model", CONFIG.profiles.standard.kiro[0], "--effort", CONFIG.profiles.standard.kiro[1]], "the model of its level");
  const next = world("1. [ ] E\n", { answers: [ANY, DONE], saved: w.saved, config: THREE });
  await next.go();
  assert.deepEqual(who(next), ["codex"]);
  // The person takes the agent of the last turn out of the list: the first one of the list goes on.
  const fewer = world("1. [ ] E\n", { answers: [ANY, DONE], saved: { turn: "kiro" }, config: { turns: ["claude", "codex"] } });
  await fewer.go();
  assert.deepEqual(who(fewer), ["claude"]);
});

test("a step that needs one agent takes no turn: a slash command, an agent line, an agent that the judge names, a model of this machine", async () => {
  const text = "1. [ ] Run /catchup for the branch\n2. [ ] B\n   agent: claude fable high\n3. [ ] C\n4. [ ] D\n5. [ ] E\n";
  const w = world(text, { answers: [ANY, DONE, ANY, DONE, { ...RUN, agent: "codex" }, DONE, ANY, DONE, ANY, DONE], config: THREE });
  await w.go();
  assert.deepEqual(who(w), ["claude", "claude", "codex", "claude", "codex"], "the two last steps have the first and the second turn");
  assert.deepEqual(w.launched[1].argv.slice(1, 5), ["--model", "fable", "--effort", "high"], "the model and the effort of the agent line");
  const free = world("1. [ ] A\n2. [ ] B\n", { answers: [{ ...SMALL, agent: "any" }, DONE, ANY, DONE], local: { model: LOCAL }, config: THREE });
  await free.go();
  assert.deepEqual(who(free), ["pi", "claude"]);
  // No model of this machine is ready: the agent whose turn it is does the step at "light".
  const off = world("1. [ ] A\n2. [ ] B\n", { answers: [{ ...SMALL, agent: "any" }, DONE, { ...SMALL, agent: "any" }, DONE], config: THREE });
  await off.go();
  assert.deepEqual([claude(off), off.launched[1].argv.slice(6, 10)], [SONNET, ["-m", "gpt-6-luna", "-c", 'model_reasoning_effort="medium"']]);
});

test("an agent that a usage limit locks loses its turn, so that the step does not go to the first agent of the settings", async () => {
  const lock = { until: 2e12, why: "You've hit your usage limit." };
  // The lock of the account of Codex, then the lock of its model of the level only.
  for (const key of ["codex", `codex ${CONFIG.profiles.standard.codex[0]}`]) {
    const w = world("1. [ ] A\n2. [ ] B\n3. [ ] C\n", { answers: [ANY, DONE, ANY, DONE, ANY, DONE], saved: { locked: { [key]: lock } }, config: THREE });
    await w.go();
    assert.deepEqual(who(w), ["claude", "kiro-cli", "claude"], key);
  }
  // Each agent of the list is locked at the level "light": the step goes on to a route of that level that
  // is no part of the list. (The locks are of models, so that a judge stays open.)
  const light = { ...ANY, profile: "light" }, locked = Object.fromEntries(THREE.turns.map((a) => [`${a} ${CONFIG.profiles.light[a][0]}`, lock]));
  const all = world("1. [ ] A\n", { answers: [light, DONE], saved: { locked }, config: THREE });
  await all.go();
  assert.deepEqual(who(all), ["copilot"]);
});

test("Claude turns keep an available Anthropic model at the planned tier during a hold", async () => {
  const lock = { until: 2e12, why: "quota" };
  const text = "1. A\n   profile: light\n2. B\n   profile: light\n3. C\n   profile: deep\n";
  const run = async (extra) => {
    const w = world(text, { answers: [ANY, DONE, ANY, DONE, ANY, DONE], saved: { locked: { claude: lock, ...extra } } });
    await w.go();
    return w;
  };
  const w = await run({});
  assert.deepEqual(who(w), ["kiro-cli", "codex", "kiro-cli"]);
  assert.deepEqual(w.launched[0].argv.slice(3, 7), ["--model", "claude-sonnet-5.5", "--effort", "high"]);
  assert.equal(w.launched[1].argv[7], "gpt-6-luna");
  assert.deepEqual(w.launched[2].argv.slice(3, 7), ["--model", "claude-opus-5.5", "--effort", "xhigh"]);
  assert.equal(w.r.state.turn, "claude");
  assert.deepEqual(who(await run({ "kiro claude-sonnet-5.5": lock })), ["copilot", "codex", "kiro-cli"]);
  assert.deepEqual(who(await run({ kiro: lock, copilot: lock })), ["codex", "codex", "codex"], "OpenRouter stays last");
});

test("Dredd can require an Anthropic model or native Claude tools even for a planned local step", async () => {
  const plan = "1. Review the change\n   profile: local\n";
  for (const agent of ["anthropic", "claude-only"]) {
    const w = world(plan, { answers: [{ ...RUN, agent }], marks: { claude: { until: null } }, local: { model: LOCAL } });
    await w.r.turn();
    assert.deepEqual(w.probed, []);
    assert.deepEqual(who(w), agent === "anthropic" ? ["kiro-cli"] : []);
    if (agent === "claude-only") assert.match(w.r.state.line, /Only claude/);
  }
});

test("a step that does not start takes no turn: the same agent has the turn when the run goes on", async () => {
  const w = world("1. [ ] A\n2. [ ] B\n", { answers: [ANY, DONE, ANY, ANY, DONE], limits: { sessions: 1 }, config: THREE });
  const s = await w.go((w, s) => s.paused);
  assert.match(s.paused, /which is its limit/);
  w.orders.push("resume");
  await w.go();
  assert.deepEqual(who(w), ["claude", "codex"], "Codex had the turn at the limit of the run, and it has it after");
});

test("an agent the person marked unavailable gets no session and no call, and takes work again when the mark is cleared", async () => {
  const w = world("1. [ ] A\n2. [ ] B\n", { marks: { claude: { since: 1, until: null } }, answers: [RUN, DONE, { ...RUN, profile: "light" }, DONE] });
  await w.go((_, st) => st.sessions >= 1);
  assert.deepEqual(w.launched.map((l) => l.argv[0]), ["codex"], "the step goes to the next agent of its level");
  assert.ok(w.judged.every((j) => j.model.agent !== "claude"), "Dredd does not ask the marked agent either");
  w.marks = {};
  await w.r.turn();
  assert.equal(w.r.state.locked.claude, undefined, "a cleared mark leaves no lock");
});

test("a refusal in one checkout protects a fresh checkout, including its first turn after Resume", async () => {
  const limits = {};
  const a = world("1. [ ] Work\n", { answers: [RUN] });
  a.r.host.record = (key, until) => { limits[key] = { until, why: "quota" }; };
  a.on.launch = first(WEEKLY);
  await a.go((w) => actions(w).includes("limit"));
  const b = world("1. [ ] Other\n", { answers: [RUN], orders: ["resume"] });
  b.r.host.limits = () => limits;
  await b.go(w => w.launched.length);
  assert.deepEqual([b.judged[0].model.agent, b.launched[0].argv[0]], ["codex", "codex"]);
});

test("Dredd publishes a rejected route before the worker starts in the same turn", async () => {
  const w = world("1. [ ] Work\n"), recorded = [];
  w.r.host.record = (key, until) => recorded.push([key, until]);
  w.r.host.judge = async ({agent}) => {
    if (agent === "claude") throw Object.assign(Error("refused"), { limit: WEEKLY(w) });
    return RUN;
  };
  await w.go(w => w.launched.length);
  assert.equal(w.launched[0].argv[0], "codex");
  assert.deepEqual(recorded, [["claude", WEEKLY(w).until]]);
});

test("a named PRD uses only a preflighted drive-autopilot session when Claude is unavailable", async () => {
  for (const ready of [true, false]) {
    const w = world("1. [ ] A\n   run: prd 00231\n", { prds: PRDS, marks: {claude:{until:null}} });
    w.r.host.canDrive = async file => ready && file === PRDS["00231"].file;
    await w.r.turn();
    assert.equal(w.launched.length, Number(ready));
    if (ready) {
      assert.equal(w.launched[0].argv[0], "codex");
      assert.match(w.launched[0].argv.at(-1), /^Use drive-autopilot .*00231-x-v1.md/);
    }
  }
});

test("clearing a manual mark wakes a waiting step on its next turn without bypassing quota", async () => {
  const w = world("1. [ ] Run /close\n   run: session\n   agent: claude opus high\n", { marks: {claude:{until:null}} });
  const reset = w.clock + 15 * 60000;
  w.r.host.limits = () => w.clock < reset ? {claude:{until:reset,why:"weekly limit"}} : {};
  await w.r.turn();
  w.marks = {};
  await w.r.turn();
  assert.equal(w.launched.length, 0);
  assert.match(w.r.state.line, /weekly limit/);
  w.clock = reset;
  await w.r.turn();
  assert.equal(w.launched.length, 1);
  assert.equal(w.judged.length, 0);
});

test("clearing a mark wakes a named PRD without waiting a day or resuming", async () => {
  const w = world("1. [ ] A\n   run: prd 00231\n", {prds:PRDS, marks:{claude:{until:null}}});
  await w.r.turn();
  assert.equal(w.launched.length, 0);
  w.marks = {};
  await w.r.turn();
  assert.equal(w.launched.length, 1);
  assert.equal(w.launched[0].argv[0], "claude");
});

test("a busy checkout after a mark clears cannot revive the old retry time", async () => {
  const w = world("1. [ ] A\n   run: prd 00231\n", {prds:PRDS, marks:{claude:{until:null}}});
  await w.r.turn();
  w.marks = {};
  w.busy = ["another session"];
  await w.r.turn();
  assert.equal(w.launched.length, 0);
  w.busy = [];
  await w.r.turn();
  assert.equal(w.launched.length, 1);
});

test("Dredd can choose a visual or independent session at its planned level", async () => {
  for (const [agent, backend, model, effort, profile] of [
    ["visual","copilot","gemini-4-carbon","medium","standard"],
    ["visual","copilot","gemini-4-carbon","high","deep"],
    ["independent","kiro-cli","grok-4.7","high","standard"],
    ["independent","kiro-cli","grok-4.7","xhigh","deep"],
  ]) {
    const w = world("1. Check work\n   profile: " + profile + "\n", { answers: [{ ...RUN, agent }] });
    await w.r.turn();
    assert.deepEqual(who(w), [backend]);
    const argv = w.launched[0].argv;
    assert.ok(argv.includes(model) && argv.includes(effort));
    assert.equal(w.r.state.active.level, profile);
  }
});

test("specialist preferences respect holds, native workflows and cheaper plans", async () => {
  for (const [title, agent, marks, expected] of [
    ["Review a layout", "visual", {copilot:{until:null}}, "opus"],
    ["Check a patch", "independent", {kiro:{until:null}}, "opus"],
    ["/autopilot:plan-tasks", "visual", {}, "opus"],
    ["Make an edit\n   profile: light", "independent", {}, "sonnet"],
  ]) {
    const w = world("1. " + title + "\n", { answers: [{ ...RUN, agent }], marks });
    await w.r.turn();
    assert.ok(w.launched[0].argv.includes(expected), title);
    assert.ok(!w.launched[0].argv.some(word => word.startsWith("openrouter/")));
  }
});

test("a linked merge wait cannot start a second implementation while the check fails", async () => {
  const w = world("1. [ ] Verify change (waiting for feature/filter into master)\n   Wait check: `merged`\n   Plan: ~/git/src/worktrees/example/filter/docs/dev/project-management/plans/next-feature-filter.md\n",
    { answers: [{ ...RUN, repo: "gems" }] });
  await w.r.turn();
  assert.equal(w.launched.length, 0);
  assert.equal(w.judged.length, 0);
  assert.match(w.r.state.line, /feature\/filter/);
  w.checks.merged = true;
  w.clock += 300000;
  await w.r.turn();
  assert.doesNotMatch(w.text, /waiting for/);
});
