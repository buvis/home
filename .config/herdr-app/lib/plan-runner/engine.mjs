// The runner: it takes the open steps of a plan one after the other, starts a session for each, and
// ticks a step when evidence shows that it is finished. It never works on two steps at a time.
// Code decides what code can decide, the judge (judge.mjs) decides the rest, and the person decides
// what is irreversible or changes the direction. This file picks and starts; watch.mjs supervises.
import { basename } from "node:path";
import { P, byTitle, changedSteps, faultsOf, hash, snapshot, stepsOf } from "./plan.mjs";
import { ask } from "./judge.mjs";
import { decideFacts, freeFacts, task } from "./facts.mjs";
import * as watch from "./watch.mjs";

export const MIN = 60000, POLL = 5000;
const RECHECK = 5 * MIN, LOGGED = 40, LEVELS = ["light", "standard", "deep"];
const REPORT = { running: "working", waiting: "working", person: "blocked", paused: "blocked", finished: "done", stopped: "done" };
export const clamp = (n, low, high) => Math.min(high, Math.max(low, n));
export const short = (text, max = 160) => { const line = String(text).replace(/\s+/g, " ").trim(); return line.length > max ? `${line.slice(0, max - 3)}...` : line; };
const same = (a, b) => Boolean(a && b) && a.replace(/\.md$/, "") === b.replace(/\.md$/, "");
// A limit of the run is reached: the run pauses, and the person decides if it goes on.
class Halt extends Error {}

export class Runner {
  constructor({ plan, config, host, store }) { Object.assign(this, { plan, config, host, store, over: false, misses: 0 }); }

  // Takes over what an earlier runner left: its session, the answers of the person, and the steps
  // that the person did not accept yet. The start itself accepts the rest of the plan as it is.
  begin(me) {
    const old = this.store.read(), text = this.host.readPlan(), now = this.host.now();
    if (text === null) throw new Error(`no plan at ${this.plan.file}`);
    const steps = Object.fromEntries(Object.entries(old?.steps ?? {}).map(([id, rec]) => [id, { ...rec, tries: 0, sessions: 0, retry_at: 0, dismissed: false }]));
    this.state = { version: 1, root: this.plan.root, branch: this.plan.branch, plan: this.plan.file, terminal: null, pid: null, ...me, status: "running", line: "Reading the plan", paused: null,
      started_at: now, beat: now, sessions: 0, judge_calls: 0, base: old?.active ? old.base : snapshot(text), held: old?.held ?? [], active: old?.active ?? null, steps, free: null, log: old?.log ?? [] };
  }

  save() { this.state.beat = this.host.now(); this.store.save(this.state); }
  // One line of the decisions that the panel shows, and of the log file.
  note(step, action, why, judge = null) {
    const entry = { at: this.host.now(), step: step?.label ?? null, title: step ? short(step.title, 100) : null, action, why: short(why, 400), judge };
    this.state.log = [...this.state.log, entry].slice(-LOGGED);
    this.store.log(entry);
    this.host.print(`${step ? `step ${step.label}: ` : ""}${action}: ${entry.why}${judge ? ` (${judge})` : ""}`);
  }
  show(status, line) {
    Object.assign(this.state, { status, line: short(line, 400) });
    this.save();
    this.host.report(REPORT[status], `Plan runner: ${short(line, 80)}`);
  }
  rest(status, line, ms) { this.show(status, line); return this.host.sleep(clamp(ms, 1000, RECHECK)); }
  finish(status, line) { this.over = true; this.note(null, status, line); this.show(status, line); }
  halt(why) { if (this.state.paused === why) return; this.state.paused = why; this.note(null, "paused", why); }
  rec(step) { return (this.state.steps[step.id] ??= { title: step.title, tries: 0, sessions: 0, answers: [], asked: false, note: null, stronger: false, helper: null, question: null, dismissed: false, retry_at: 0, why: null, seen: null }); }

  async loop() {
    this.note(null, "run", "The run started.");
    while (!this.over) await this.turn();
  }

  async turn() {
    try {
      await this.obey(this.store.take());
      if (this.over) return;
      if (this.state.active) await watch.supervise(this); else await this.pick();
      this.misses = 0;
    } catch (e) {
      if (e instanceof Halt) { this.halt(e.message); return this.rest("paused", e.message, POLL); }
      // A program that did not answer (git, hc, a model): look again later, and call the person when it stays.
      if (++this.misses === 1) this.note(null, "error", e.message);
      await this.rest(this.misses > 4 ? "person" : "waiting", `Trying again: ${e.message}`, 15000 * 2 ** Math.min(this.misses, 5));
    }
  }

  async obey(order) {
    const s = this.state;
    if (order === "pause") this.halt("You paused the run.");
    if (order === "accept") {
      // Only what the panel showed: a step that came after that is held now.
      const text = this.host.readPlan(), shown = s.held;
      if (text !== null) { this.hold(text); s.base = snapshot(text); }
      this.note(null, "accepted", shown.join("; ") || "Nothing was held.");
      s.held = s.held.filter((t) => !shown.includes(t));
    }
    if (order === "resume") {
      Object.assign(s, { paused: null, sessions: 0, judge_calls: 0, started_at: this.host.now(), free: null });
      for (const rec of Object.values(s.steps)) Object.assign(rec, { dismissed: false, retry_at: 0 });
      if (s.active) Object.assign(s.active, { sleep_until: 0, on_hold: false });
      this.note(null, "resumed", "You resumed the run.");
    }
    if (order === "stop" || order === "stop-session") {
      if (order === "stop-session" && s.active?.terminal) { await this.host.end(s.active.terminal); s.active = null; }
      this.finish("stopped", s.active ? "Stopped. The session of the current step runs on." : "Stopped.");
    }
  }

  async judge(kind, facts, step, avoid) {
    if (this.state.judge_calls >= this.config.limits.judge_calls) throw new Halt(`The run used its ${this.config.limits.judge_calls} judge calls. Resume gives it as many again.`);
    this.state.judge_calls++;
    this.show("running", `Step ${step.label}: the judge looks at it`);
    return ask(kind, facts, { chain: this.config.judge, call: this.host.judge, avoid });
  }

  // Changes the plan with `edit(text, step)`, on the newest text. The steps that a session changed
  // are held first, so the write of the runner does not accept them. null: the step is gone.
  async change(title, edit) {
    for (let i = 0; i < 5; i++) {
      const text = this.host.readPlan(), step = text !== null && byTitle(text, title);
      if (!step) return null;
      this.hold(text);
      const next = edit(text, step), done = next === text ? { saved: true } : await this.host.writePlan(next, text);
      if (done.error) this.note(step, "error", `The plan is written, but not committed: ${done.error}`);
      if (done.saved) { this.state.base = snapshot(next); return byTitle(next, title); }
    }
    throw new Error("the plan changes all the time, so it cannot be written");
  }
  hold(text) {
    const s = this.state, all = stepsOf(text), open = all.filter((x) => !x.done).map((x) => x.title), fresh = changedSteps(s.base, text).filter((t) => !s.held.includes(t));
    s.held = [...s.held.filter((t) => open.includes(t)), ...fresh];
    for (const title of fresh) this.note(all.find((x) => x.title === title), "held", "The step is new or changed. It runs when you accept it.");
  }

  // ---- No session runs: find the step that can start now.
  async pick() {
    const s = this.state, text = this.host.readPlan();
    if (text === null) return this.rest("person", "The plan file is gone.", 30000);
    const faults = faultsOf(text);
    if (faults.length) return this.rest("person", `The plan breaks its format: ${faults.slice(0, 3).join("; ")}`, 15000);
    this.hold(text);
    const all = stepsOf(text), at = Math.max(0, all.findIndex((x) => x.here)), open = [...all.slice(at), ...all.slice(0, at)].filter((x) => !x.done);
    if (!open.length) return this.finish("finished", "Every step of the plan is done.");
    if (s.paused) return this.rest("paused", s.paused, POLL);
    const blocked = [await this.consider(open[0], text)];
    if (!blocked[0]) return;
    // The first step is stuck for longer: a step that does not depend on it can go first.
    if (blocked[0].person || blocked[0].until - this.host.now() > MIN) {
      for (const step of await this.independent(text, open.slice(1), blocked[0])) {
        const why = await this.consider(step, text);
        if (!why) return;
        blocked.push(why);
      }
    }
    const lead = blocked.find((b) => b.person) ?? blocked[0], until = Math.min(...blocked.map((b) => b.until));
    await this.rest(lead.person ? "person" : "waiting", `Step ${lead.step.label}: ${lead.why}`, until - this.host.now());
  }

  async independent(text, later, first) {
    const s = this.state, rest = later.filter((x) => !s.held.includes(x.title));
    if (!rest.length) return [];
    const key = hash(JSON.stringify([first.step.title, rest.map((x) => x.title)]));
    if (s.free?.key !== key) {
      const answer = await this.judge("independent", freeFacts(text, first), first.step), all = stepsOf(text);
      const titles = [...new Set(answer.steps)].map((i) => all[i]?.title).filter((t) => rest.some((x) => x.title === t));
      s.free = { key, titles };
      this.note(first.step, "look past", `${answer.why}${titles.length ? ` Free: ${titles.map((t) => short(t, 60)).join("; ")}` : ""}`, answer.judge);
    }
    return s.free.titles.map((t) => rest.find((x) => x.title === t));
  }

  stuck(step, why, { until = this.host.now() + RECHECK, person = false } = {}) { return { step, why, until, person }; }

  // Starts a step, or changes the plan for it (null: look again). Else says why it cannot start:
  // { step, why, until, person }.
  async consider(step, text) {
    const now = this.host.now(), rec = this.rec(step);
    if (this.state.held.includes(step.title)) return this.stuck(step, "It is new or changed. Read it, then accept it.", { person: true, until: now + 15000 });
    if (rec.question) {
      const { state, reply } = await this.host.answer(rec.question.id);
      if (state === "pending") return this.stuck(step, `Your answer is needed (Decisions): ${rec.question.why}`, { person: true, until: now + 10000 });
      rec.question = null;
      // `asked`: the judge reads the answer before the step starts, because the answer can be a no.
      if (state === "answered") { Object.assign(rec, { asked: true, tries: 0, sessions: 0, retry_at: 0, answers: [...rec.answers, reply] }); this.note(step, "answered", reply); }
      else rec.dismissed = true;
    }
    if (rec.dismissed) return this.stuck(step, "You dismissed its question. Resume looks at it again.", { person: true });
    if (rec.retry_at > now) return this.stuck(step, rec.why, { until: rec.retry_at });
    let seen = null;
    if (step.wait?.check && !step.wait.hand && !step.wait.unfit) {
      seen = await this.host.probe(step.wait.check);
      if (seen.over) { this.note(step, "wait over", `${step.wait.who}: the check passed.`); await this.change(step.title, (t, x) => P.endWait(t, x.line)); return null; }
    }
    if (!step.wait) {
      const others = await this.host.others(this.plan.root, [this.state.terminal]);
      if (others.length) return this.stuck(step, `Another agent works in this checkout: ${others.join(", ")}`, { until: now + 30000 });
      if (step.decl.kind === "prd" && !rec.asked) return this.startPrd(step, rec, step.decl.prd, "The step names a PRD.");
      if (step.decl.kind === "session" && step.decl.agent && !rec.asked) return this.start(step, rec, { kind: "session", ...step.decl.agent, why: "The step names its agent." });
    }
    // A wait that its check still sees: the judge is asked again only when something else changed.
    const key = seen && hash(JSON.stringify([step.title, step.details, rec.answers, rec.helper, rec.tries]));
    if (key && rec.seen === key) return this.stuck(step, rec.why, { until: rec.retry_at = now + RECHECK });
    return this.follow(step, rec, await this.judge("decide", await this.facts(text, step, rec, seen), step), seen, key);
  }

  async facts(text, step, rec, seen) {
    return decideFacts({ root: this.plan.root, text, step, rec, seen, repos: [...this.host.repos().keys()], prds: this.host.prds(), autopilot: this.host.autopilot(), evidence: await this.host.evidence(this.plan.root, null) });
  }

  // Does what the judge decided, inside the limits that code knows.
  async follow(step, rec, answer, seen, key) {
    const { why, judge } = answer, foreign = answer.repo && answer.repo !== basename(this.plan.root) ? answer.repo : null;
    const later = (reason, minutes) => {
      Object.assign(rec, { why: reason, seen: key, retry_at: this.host.now() + clamp(minutes ?? 30, 5, 720) * MIN });
      this.note(step, "wait", reason, judge);
      return this.stuck(step, reason, { until: rec.retry_at });
    };
    if (answer.action === "person" || answer.irreversible || answer.direction_change) return this.askPerson(step, rec, answer.question ?? `The next action of this step needs your yes: ${why}`, why, judge);
    if (answer.action === "wait") return later(why, answer.minutes);
    if (foreign) {
      if (!this.host.repos().has(foreign)) return this.askPerson(step, rec, `This step needs work in ${foreign}, and the runner cannot start a session there (not registered in gita, or refused). ${why}`, why, judge);
      if (rec.helper) return later(`The part in ${rec.helper.repo} is on branch ${rec.helper.branch}. The wait goes on: ${why}`, 60);
    } else {
      // The judge cannot end a wait that its check still sees. An answer of the person can.
      if (seen && !rec.asked) return later(`${step.wait.who}: ${seen.text}`, 30);
      if (step.wait) {
        this.note(step, "wait over", why, judge);
        step = await this.change(step.title, (t, x) => P.endWait(t, x.line));
        if (!step) return null;
      }
      if (answer.kind === "prd") return this.startPrd(step, rec, answer.prd ?? step.decl.prd, why, judge);
    }
    const level = rec.stronger ? LEVELS[Math.min(2, LEVELS.indexOf(answer.profile) + 1)] : answer.profile, [model, effort] = this.config.profiles[level][answer.agent];
    return this.start(step, rec, { kind: "session", agent: answer.agent, model, effort, ...step.decl.agent, repo: foreign, note: answer.note, why, judge });
  }

  async askPerson(step, rec, question, why, judge = null) {
    rec.question = { id: await this.host.ask(`Plan step ${step.label}: ${step.title}`, `${question}\n\nPlan: ${this.plan.file}`), why: short(why) };
    this.note(step, "asked you", question, judge);
    return this.stuck(step, `Your answer is needed (Decisions): ${short(why)}`, { person: true, until: this.host.now() + 10000 });
  }

  // A PRD step takes several sessions: autopilot ends a session at each phase, and the next one
  // goes on. `rec.asked`: the person answered, and the judge read the answer.
  async startPrd(step, rec, id, why, judge = null) {
    const prd = id ? this.host.prd(id) : null, state = this.host.autopilot(), mine = same(state?.prd, prd?.file), limit = this.config.limits.prd_sessions;
    const person = (question) => this.askPerson(step, rec, question, question, judge);
    if (!prd) return person(`The step runs PRD ${id || "(no number)"}, but there is no such PRD in this checkout. What should the runner do?`);
    if (prd.bucket === "done") { await this.complete(step, `${prd.file} is in prds/done.`); return null; }
    if (!rec.asked) {
      if (prd.bucket === "hold") return person(`${prd.file} is in prds/hold. Should it go back to the backlog and run?`);
      if (state?.prd && !mine && this.host.prd(state.prd)?.bucket === "wip") return person(`Autopilot did not finish ${state.prd} in this checkout, so ${prd.file} cannot start. What should happen with ${state.prd}?`);
      if (mine && state.pause) return person(`Autopilot paused ${prd.file}: ${state.pause}. What is your answer?`);
    }
    if (rec.sessions >= limit) return person(`${prd.file} used ${rec.sessions} sessions and is not done. Should the runner go on? A yes gives it ${limit} more.`);
    const phase = mine ? state.phase : "build", [model, effort] = this.config.prd[phase === "build" && prd.hard ? "build_hard" : phase] ?? this.config.prd.build;
    const agent = step.decl.agent?.agent === "claude" ? step.decl.agent : { agent: "claude", model, effort };
    return this.start(step, rec, { kind: "prd", prd: prd.file, stamp: state?.stamp ?? null, ...agent, why: `${why} Phase: ${phase}.`, judge });
  }

  async start(step, rec, how) {
    const s = this.state, { limits } = this.config, now = this.host.now();
    if (s.sessions >= limits.sessions) throw new Halt(`The run started ${s.sessions} sessions, which is its limit. Resume gives it as many again.`);
    if (now - s.started_at > limits.hours * 60 * MIN) throw new Halt(`The run is older than ${limits.hours} hours, which is its limit. Resume starts the time again.`);
    let place = { cwd: this.plan.root, branch: null };
    if (how.repo) {
      try { place = await this.host.worktree(how.repo, step.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 40).replace(/^-+|-+$/g, "") || step.id); }
      catch (e) { return this.askPerson(step, rec, `The runner cannot make a worktree in ${how.repo}: ${e.message}. What should it do?`, e.message); }
    } else if ((await this.host.others(this.plan.root, [s.terminal])).length) return this.stuck(step, "Another agent works in this checkout.", { until: now + 30000 });
    const { agent, model, effort } = how, name = `plan-${hash(`${step.id} ${now}`).slice(0, 10)}`, words = task(this.plan, step, rec, { ...how, ...place });
    const argv = agent === "claude" ? ["claude", "--model", model, "--effort", effort, words]
      : ["codex", "--no-daemon", "--sandbox", "danger-full-access", "--ask-for-approval", "on-request", "-m", model, "-c", `model_reasoning_effort="${effort}"`, words];
    s.active = { name, terminal: null, title: step.title, label: step.label, kind: how.kind, prd: how.prd ?? null, stamp: how.stamp ?? null, repo: how.repo ?? null, ...place, agent, model, effort, why: how.why, started_at: now,
      head: await this.host.head(place.cwd), before: snapshot(this.host.readPlan() ?? ""), replies: 0, quiet: 0, sleep_until: 0, sleep_why: null, question: null, excused: false, on_hold: false };
    s.sessions++;
    rec.sessions++;
    // Saved before the start: a runner that dies here finds the session again by its name.
    this.show("running", `Step ${step.label}: starting ${agent} ${model}`);
    try { s.active.terminal = await this.host.launch({ name, cwd: place.cwd, title: `step-${step.label}`, argv }); }
    catch (e) {
      s.active = null;
      return this.failed(step, rec, `The session did not start: ${e.message}`);
    }
    rec.asked = false;
    this.note(step, "started", `${agent} ${model} ${effort}${how.repo ? ` in ${how.repo}` : ""}. ${how.why}`, how.judge);
    this.save();
    return null;
  }

  // A try that gave nothing. The next one starts later, and after the last one the person decides.
  async failed(step, rec, why) {
    Object.assign(rec, { tries: rec.tries + 1, note: why, why, retry_at: this.host.now() + MIN });
    this.note(step, "failed", why);
    if (rec.tries >= this.config.limits.tries) return this.askPerson(step, rec, `${rec.tries} sessions tried this step and did not finish it. The last reason: ${why}\n\nSay what the next session must do differently, or finish the step yourself and tick it.`, why);
    return this.stuck(step, why, { until: rec.retry_at });
  }

  async complete(step, why, judge = null) {
    const a = this.state.active, rec = this.rec(step);
    // The session did the part of another repository, and the step itself waits for it: it stays open.
    const part = Boolean(a?.repo && step.wait);
    if (part) rec.helper = { repo: a.repo, branch: a.branch, cwd: a.cwd, why: short(why, 400) };
    else await this.change(step.title, (t, x) => (x.done ? t : P.toggle(t, x.line, this.host.today())));
    this.note(step, part ? "part done" : "done", `${why}${a?.repo ? ` The work is on branch ${a.branch} of ${a.repo}. Nobody merged it yet.` : ""}`, judge);
    this.state.active = null;
    this.save();
    if (a) await watch.close(this, a);
  }
}

// What a run would do now with each open step. It starts nothing and writes nothing.
export async function foresee(runner, print) {
  const { host, config } = runner, text = host.readPlan(), short100 = (t) => short(t, 100);
  for (const f of faultsOf(text)) print(`fault: ${f}`);
  for (const step of stepsOf(text).filter((x) => !x.done)) {
    const { decl, wait } = step, seen = wait?.check && !wait.hand && !wait.unfit ? await host.probe(wait.check) : null, prd = decl.prd && host.prd(decl.prd);
    let line;
    if (decl.kind === "prd" && !wait) line = prd ? `autopilot for ${prd.file} (${prd.bucket})` : `asks you: PRD ${decl.prd} is not here`;
    else if (decl.kind === "session" && decl.agent && !wait) line = `session with ${Object.values(decl.agent).join(" ")}: the step names it`;
    else if (seen?.over) line = "the wait is over, so the step can start";
    else {
      const d = await runner.judge("decide", await runner.facts(text, step, runner.rec(step), seen), step), [model, effort] = config.profiles[d.profile][d.agent];
      const start = d.kind === "prd" && !d.repo ? `autopilot for PRD ${d.prd}` : `session with ${d.agent} ${model} ${effort}${d.repo ? ` in ${d.repo}` : ""}`;
      line = `${d.action === "person" || d.irreversible || d.direction_change ? `asks you: ${d.question ?? d.why}` : d.action === "wait" ? "waits" : start}\n   why: ${d.why} (${d.judge})`;
    }
    print(`${step.label} ${short100(step.title)}\n   ${line}${decl.check ? `\n   check: ${P.visible(decl.check)}` : ""}`);
  }
}
