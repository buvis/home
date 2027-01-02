// Steps run in order. Only a declared parallel group can have more than one live session.
// Code decides what code can decide, Dredd (judge.mjs) decides the rest, and the person decides
// what is irreversible or changes the direction. This file picks and starts; watch.mjs supervises.
import { randomUUID } from "node:crypto";
import { basename } from "node:path";
import { P, byTitle, changedSteps, faultsOf, hash, snapshot, stepsOf, waitMark } from "./plan.mjs";
import { ask } from "./judge.mjs";
import { decideFacts, freeFacts, task } from "./facts.mjs";
import { bound, clock, levelOf, lockKey, lockedUntil, routeFor } from "./limits.mjs";
import { brief } from "./terminal.mjs";
import * as watch from "./watch.mjs";
import * as parallel from "./parallel.mjs";
import { conflict, describePeers } from "./peers.mjs";
import { RECORDED, START, makerOf } from "./agents.mjs";

export const MIN = 60000, POLL = 5000;
const RECHECK = 5 * MIN, ASK_AGAIN = 60 * MIN, LOGGED = 40, LEVELS = ["local", "light", "standard", "deep"];
// The answers to a manual check that need no judge: the words of the Plan panel, and the numbers of the question.
const SAID = new Map([["succeeded", true], ["1", true], ["not yet", false], ["2", false]]);
const REPORT = { running: "working", waiting: "working", person: "blocked", paused: "blocked", finished: "done", stopped: "done" };
export const clamp = (n, low, high) => Math.min(high, Math.max(low, n));
export const short = (text, max = 160) => { const line = String(text).replace(/\s+/g, " ").trim(); return line.length > max ? `${line.slice(0, max - 3)}...` : line; };
// An answer with its question: "option A" alone says nothing to the judge and to the next session.
export const answerTo = (question, reply) => (question.text ? `${reply} (the answer to this question of the runner: ${short(question.text, 2000)})` : reply);
const same = (a, b) => Boolean(a && b) && a.replace(/\.md$/, "") === b.replace(/\.md$/, "");
// The step names a slash command, which only Claude has.
const slash = (step) => bound({ kind: "session", agent: "claude" }, `${step.title}\n${step.details}`);
// A limit of the run is reached: the run pauses, and the person decides if it goes on.
class Halt extends Error {}
// Each model of Dredd is at a usage limit until `until`: the run waits, and calls none that cannot answer.
class Locked extends Error { constructor(until) { super("each model of Dredd is at a usage limit"); this.until = until; } }

export class Runner {
  constructor({ plan, config, host, store }) { Object.assign(this, { plan, config, host, store, over: false, misses: 0 }); }

  // One supervisor visits sessions in turn. Run limits, decisions and locks stay shared.
  get slot() { return this.job ?? this.state; }

  // Takes over what an earlier runner left: its session, the answers of the person, and the steps
  // that the person did not accept yet. The start itself accepts the rest of the plan as it is.
  begin(me) {
    const old = this.store.read(), text = this.host.readPlan(), now = this.host.now();
    if (text === null) throw new Error(`no plan at ${this.plan.file}`);
    if (old?.batch && (old.root !== this.plan.root || old.plan !== this.plan.file)) throw new Error(`A parallel group still belongs to ${old.plan}.`);
    const steps = Object.fromEntries(Object.entries(old?.steps ?? {}).map(([id, rec]) => [id, { ...rec, tries: 0, sessions: 0, retry_at: 0, dismissed: false, probe: null }]));
    this.state = { version: 1, root: this.plan.root, branch: this.plan.branch, plan: this.plan.file, terminal: null, pid: null, ...me, status: "running", line: "Reading the plan", paused: null,
      started_at: now, beat: now, sessions: 0, judge_calls: 0, base: old?.active || old?.batch ? old.base : snapshot(text), held: old?.held ?? [], active: old?.active ?? null, steps, free: null, log: old?.log ?? [], turn: old?.turn ?? null,
      batch: old?.batch ?? null, limited: old?.limited ?? {},
      // The agents and models that a usage limit locked, each until its reset (watch.mjs, limited).
      locked: Object.fromEntries(Object.entries(old?.locked ?? {}).filter(([, lock]) => lock.until > now)) };
  }

  save() { this.state.beat = this.host.now(); this.store.save(this.state); }
  // One decision, for the panel and the terminal of the runner. The log file keeps all its words.
  note(step, action, why, judge = null) {
    const entry = { at: this.host.now(), step: step?.label ?? null, title: step ? short(step.title, 100) : null, action, why: brief(why, 400), judge };
    this.state.log = [...this.state.log, entry].slice(-LOGGED);
    this.store.log({ ...entry, why });
    this.host.entry(entry);
  }
  // `session`: the state of the session when the person must act in its tab, else null. A blocked one
  // has the mark of Herdr itself. The runner is not blocked then, so that a click on "Needs you" goes
  // to the prompt and not to the terminal of the runner. `own`: the run asks there, not its session.
  // `fault`: something is broken, so this line is red. A wait or a question is not.
  // `long`: a session works for long, and a look at its tab is all that the person must do.
  show(status, line, { session = null, own = false, fault = false, long = false } = {}) {
    if (this.job) {
      Object.assign(this.job, { status, line: short(line, 400), in_session: session !== null, own, fault, long });
      return this.save();
    }
    Object.assign(this.state, { status, line: short(line, 400), in_session: session !== null, own, fault, long });
    this.save();
    // It reports work while it only waits too (Herdr makes "idle" a "done" dot): the title says "waits".
    const waits = status === "waiting" || session === "blocked";
    this.host.report(waits ? "working" : REPORT[status], `Plan runner${waits ? " waits" : ""}: ${short(line, 80)}`);
    // The last lines in the terminal of the runner: what happens now, or what the person must do. They
    // say which of the two waits for the person: the runner, or the session.
    this.host.status(fault ? "fault" : session !== null && !own ? "session" : status === "running" && this.state.paused && this.state.active ? "pausing" : status, this.state.line);
  }
  rest(status, line, ms, as) { this.show(status, line, as); if (!this.job) return this.host.sleep(clamp(ms, 1000, RECHECK)); }
  finish(status, line) { this.over = true; this.note(null, status, line); this.show(status, line); }
  halt(why) { if (this.state.paused === why) return; this.state.paused = why; this.note(null, "paused", why); }
  rec(step) { return (this.state.steps[step.id] ??= { title: step.title, tries: 0, sessions: 0, answers: [], asked: false, note: null, stronger: false, helper: null, question: null, dismissed: false, retry_at: 0, why: null, seen: null, probe: null, told: null, unanswered: false }); }

  async loop() {
    this.note(null, "run", "Started.");
    while (!this.over) await this.turn();
  }

  // The agents the person marked unavailable lock like a usage limit, for as long as the mark holds.
  // Marks are read each turn, so a click in the sidebar acts at once and a cleared mark leaves no lock.
  applyOff() {
    const now = this.host.now(), locked = this.state.locked, off = this.host.off?.() ?? {};
    for (const [way, lock] of Object.entries(locked)) if (lock.manual) delete locked[way];
    for (const [key, limit] of Object.entries(this.host.limits?.() ?? {}))
      if (limit.until > (locked[key]?.until ?? 0)) locked[key] = limit;
    for (const [agent, mark] of Object.entries(off)) {
      const until = mark.until ?? now + 86400000;
      if (until > (locked[agent]?.until ?? 0)) locked[agent] = { until, why: "marked unavailable", manual: true };
    }
  }

  remember(way, limit) {
    if (limit.until <= this.host.now()) return;
    const key = lockKey(limit, way);
    this.host.record?.(key, limit.until);
    if (limit.until > (this.state.locked[key]?.until ?? 0))
      this.state.locked[key] = { until: limit.until, why: limit.line };
  }

  async turn() {
    try {
      await this.obey(this.store.take());
      this.applyOff();
      if (this.over) return;
      if (this.state.batch) await parallel.advance(this);
      else if (this.state.active) await watch.supervise(this);
      else await this.pick();
      this.misses = 0;
    } catch (e) {
      if (e instanceof Halt) { this.halt(e.message); return this.rest("paused", e.message, POLL); }
      if (e instanceof Locked) {
        const now = this.host.now(), line = `Each model of Dredd is at a usage limit, so the run waits until ${clock(e.until, now)}.`;
        // One line in the log for one wait.
        if (this.waits !== e.until) this.note(null, "wait", line);
        this.waits = e.until;
        return this.rest("waiting", line, e.until - now);
      }
      if (this.state.batch) return parallel.pause(this, e);
      // A program that did not answer (git, hc, a model): look again later, and call the person when it stays.
      if (++this.misses === 1) this.note(null, "error", e.message);
      await this.rest(this.misses > 4 ? "person" : "waiting", `Trying again: ${e.message}`, 15000 * 2 ** Math.min(this.misses, 5), { fault: this.misses > 4 });
    }
  }

  async obey(order) {
    const s = this.state;
    if (order === "detach-group" && s.batch && s.paused) {
      for (const tree of [...s.batch.jobs, s.batch.integration]) if (tree.gitDir) this.note(tree.title ? tree : null, "kept", tree.cwd);
      s.batch = null;
      return this.finish("stopped", "Detached. Sessions and worktrees stay. Reconcile the plan before starting again.");
    }
    if (order === "pause") this.halt("You paused the run. The play icon in the Plan panel goes on.");
    // The person looked at a session that works for long (watch.mjs, supervise).
    if (order === "looked" && s.active) s.active.busy_since = this.host.now();
    if (s.batch && order?.startsWith("looked:")) {
      const job = s.batch.jobs.find((j) => j.active?.terminal === order.slice(7));
      if (job) job.active.busy_since = this.host.now();
    }
    if (order === "accept") {
      // Only what the panel showed: a step that came after that is held now.
      const text = this.host.readPlan(), shown = s.held;
      if (text !== null) { this.hold(text); s.base = snapshot(text); }
      this.note(null, "accepted", shown.join("; ") || "Nothing was held.");
      s.held = s.held.filter((t) => !shown.includes(t));
      // The time to look again was for the step as it was before.
      for (const rec of Object.values(s.steps).filter((x) => shown.includes(x.title))) rec.retry_at = 0;
    }
    if (order === "resume") {
      // Drop local readiness failures. applyOff restores shared limits and manual marks.
      Object.assign(s, { paused: null, sessions: 0, judge_calls: 0, started_at: this.host.now(), free: null, locked: {} });
      for (const rec of Object.values(s.steps)) Object.assign(rec, { dismissed: false, retry_at: 0, probe: null });
      if (s.active) Object.assign(s.active, { sleep_until: 0, on_hold: false });
      for (const j of s.batch?.jobs ?? []) if (j.active) Object.assign(j.active, { sleep_until: 0, on_hold: false });
      this.note(null, "resumed", "You resumed the run.");
    }
    if (order === "stop" || order === "stop-session") {
      if (s.batch) return parallel.stop(this);
      this.finish("stopped", s.active ? "Stopped. The session of the current step runs on." : "Stopped.");
    }
  }

  async judge(kind, facts, step, avoid) {
    // A judge whose agent a usage limit locked cannot answer: the others are asked. None is open: no
    // call and no count, and the run waits for the first reset (turn).
    const now = this.host.now(), until = (j) => lockedUntil(this.state.locked, j), open = this.config.judge.filter((j) => until(j) <= now);
    if (!open.length) throw new Locked(Math.min(...this.config.judge.map(until)));
    if (this.state.judge_calls >= this.config.limits.judge_calls) throw new Halt(`The run used its ${this.config.limits.judge_calls} calls to Dredd. Resume gives it as many again.`);
    this.state.judge_calls++;
    this.show("running", `Step ${step.label}: Dredd looks at it`);
    const call = async (way, prompt, schema) => {
      this.applyOff();
      if (until(way) > this.host.now()) throw Error("unavailable");
      try { return await this.host.judge(way, prompt, schema); }
      catch (e) {
        if (e.limit) this.remember(way, e.limit);
        throw e;
      }
    };
    try { return await ask(kind, facts, { chain: open, call, avoid }); }
    catch (e) {
      const next = Math.min(...this.config.judge.map(until));
      if (next > this.host.now()) throw new Locked(next);
      throw e;
    }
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
    // A wait that somebody added holds no step, but from now on it cannot go away unseen.
    s.base = s.base.map((b) => ({ ...b, wait: b.wait ?? waitMark(all.find((x) => x.title === b.title) ?? {}) }));
  }

  // ---- No session runs: find the step that can start now.
  async pick() {
    const s = this.state, text = this.host.readPlan();
    if (text === null) return this.rest("person", "The plan file is gone. Put it back, or stop the run.", 30000, { fault: true });
    const faults = faultsOf(text);
    if (faults.length) return this.rest("person", `The plan breaks its format. Correct it in the Plan panel: ${faults.slice(0, 3).join("; ")}`, 15000, { fault: true });
    this.hold(text);
    const all = stepsOf(text), at = Math.max(0, all.findIndex((x) => x.here)), open = [...all.slice(at), ...all.slice(0, at)].filter((x) => !x.done);
    if (!open.length) return this.finish("finished", "Every step of the plan is done.");
    if (s.paused) return this.rest("paused", s.paused, POLL);
    if (open[0].decl.parallel) return parallel.begin(this, all, open[0], text);
    const peers = await this.checkoutWork(text);
    const blocked = [await this.consider(open[0], text, peers)];
    if (!blocked[0]) return;
    // The first step is stuck for longer: a step that does not depend on it can go first.
    if (blocked[0].person || blocked[0].until - this.host.now() > MIN) {
      // A later step whose wait is over can be free now: the judge reads the plan without that wait.
      if (await this.recheckAll(open.slice(1))) return;
      for (const step of await this.independent(text, open.slice(1), blocked[0], peers)) {
        const why = await this.consider(step, text, peers);
        if (!why) return;
        blocked.push(why);
      }
    }
    const lead = blocked.find((b) => b.person) ?? blocked[0], until = Math.min(...blocked.map((b) => b.until));
    await this.rest(lead.person ? "person" : "waiting", `Step ${lead.step.label}: ${lead.why}`, until - this.host.now());
  }

  async checkoutWork(text, source) {
    const peers = await this.host.peers(text, source);
    const owned = new Set(this.state.batch?.jobs.map(j => j.cwd));
    return peers.filter(p => !owned.has(p.root));
  }

  async independent(text, later, first, peers) {
    const neighbours = describePeers(peers);
    const barrier = later.findIndex((x) => x.decl.parallel);
    const s = this.state, rest = later.slice(0, barrier < 0 ? later.length : barrier).filter((x) => !s.held.includes(x.title));
    if (!rest.length) return [];
    const key = hash(JSON.stringify([first.step.title, neighbours, rest.map((x) => [x.title, Boolean(x.wait)])]));
    if (s.free?.key !== key) {
      const answer = await this.judge("independent", freeFacts(text, first) + "\n" + neighbours, first.step), all = stepsOf(text);
      const titles = [...new Set(answer.steps)].map((i) => all[i]?.title).filter((t) => rest.some((x) => x.title === t));
      s.free = { key, titles };
      const free = titles.map((t) => rest.find((x) => x.title === t)).map((x) => `step ${x.label} (${short(x.title, 100)})`).join(", ");
      this.note(first.step, "set aside", `${free ? `Can go first: ${free}.` : "No later step can go first."} ${answer.why}`, answer.judge);
    }
    return s.free.titles.map((t) => rest.find((x) => x.title === t));
  }

  stuck(step, why, { until = this.host.now() + RECHECK, person = false } = {}) { return { step, why, until, person }; }

  // Runs the command of a wait, at most once in RECHECK: { over, text }, or null when the step has no
  // command that can run. It runs also while the step rests or its question is open, so nobody has to
  // tell the runner that a wait is over.
  async recheck(step, rec) {
    const { wait } = step, now = this.host.now();
    if (!wait?.check || wait.hand || wait.unfit) return null;
    if (rec.probe?.check !== wait.check || now - rec.probe.at >= RECHECK) rec.probe = { check: wait.check, at: now, ...(await this.host.probe(wait.check)) };
    return rec.probe;
  }
  // The steps behind the one that is stuck. true: a wait ended, so the plan is another one now.
  async recheckAll(steps) {
    let ended = false;
    for (const step of steps.filter((x) => x.wait && !this.state.held.includes(x.title))) {
      const rec = this.rec(step);
      if (!(await this.recheck(step, rec))?.over) continue;
      await this.endWait(step, rec, `${step.wait.who}: the check passed.`);
      ended = true;
    }
    return ended;
  }
  // Takes the wait off a step, and gives the step as it is then (null: it is gone). A wait that somebody
  // wrote while the check of the old one ran stays.
  async endWait(step, rec, why, judge = null) {
    // The time to look again was for the wait, and so were the words of the person about its check.
    Object.assign(rec, { probe: null, retry_at: 0, told: null });
    let ended = false;
    const next = await this.change(step.title, (t, x) => { ended = waitMark(x) === waitMark(step); return ended ? P.endWait(t, x.line) : t; });
    if (ended) this.note(step, "wait over", why, judge);
    if (rec.question?.wait) await this.closeQuestion(step, rec);
    return next;
  }
  // The wait that a question was about is over, so the person need not answer it. An answer that is
  // there already stays: it is read before the step starts.
  async closeQuestion(step, rec) {
    const { state, revision } = await this.host.answer(rec.question.id);
    if (state !== "pending") return;
    await this.host.withdraw(rec.question.id, revision);
    // `unanswered`: the judge had a reason to ask, so it looks again before the step starts.
    if (!rec.question.manual) Object.assign(rec, { unanswered: true, answers: [...rec.answers, answerTo(rec.question, "No answer: the wait of the step ended first.")] });
    rec.question = null;
    this.note(step, "question closed", "The step does not wait for it any more, so it needs no answer.");
  }

  // Takes in an answer of the person. true: it ended the wait of the step, so the plan is another one now.
  async hear(step, rec, question, reply) {
    this.note(step, "you answered", reply);
    // The two answers to a manual check are clear without a judge, while the step still has that wait.
    const said = question.manual && question.wait === waitMark(step) ? SAID.get(reply.trim().toLowerCase().replace(/\.$/, "")) : undefined;
    if (said === false) {
      Object.assign(rec, { why: "You said that its manual check did not succeed yet. The runner asks again in an hour.", retry_at: this.host.now() + ASK_AGAIN });
      return false;
    }
    rec.retryPrompt = false;
    rec.answers = [...rec.answers, answerTo(question, reply)];
    if (said) { await this.endWait(step, rec, `${step.wait.who}: you made the check, and it succeeded.`); return true; }
    // `asked`: the judge reads the answer before the step starts, because the answer can be a no.
    Object.assign(rec, { asked: true, tries: 0, sessions: 0, retry_at: 0 });
    // `told`: the manual check that these words are about. Only for that one can the judge go by them.
    rec.told = question.manual ? question.wait : null;
    return false;
  }

  // Starts a step, or changes the plan for it (null: look again). Else says why it cannot start:
  // { step, why, until, person }.
  async consider(step, text, peers) {
    const now = this.host.now(), rec = this.rec(step);
    if (this.state.held.includes(step.title)) return this.stuck(step, "It is new or changed. Read it, then click Accept in the Plan panel.", { person: true, until: now + 15000 });
    // A new plan wait supersedes the old retry prompt only. Keep decisions and actual answers.
    if (step.wait && rec.retryPrompt) {
      const current = rec.question && await this.host.answer(rec.question.id);
      if (current?.state === "pending") await this.host.withdraw(rec.question.id, current.revision);
      if (current?.state === "answered") {
        await this.hear(step, rec, rec.question, current.reply);
        // Dredd must read the answer. It grants no override of the new wait.
        Object.assign(rec, { asked: false, unanswered: true });
      } else this.note(step, "question closed", "The plan now waits for " + step.wait.who + ".");
      Object.assign(rec, { dismissed: false, question: null, tries: 0, note: null, retry_at: 0, retryPrompt: false });
    }
    const seen = await this.recheck(step, rec);
    if (seen?.over) { await this.endWait(step, rec, `${step.wait.who}: the check passed.`); return null; }
    // Somebody ended the wait of an open question in the plan.
    if (rec.question?.wait && rec.question.wait !== waitMark(step)) await this.closeQuestion(step, rec);
    if (rec.question) {
      const question = rec.question, { state, reply } = await this.host.answer(question.id);
      if (state === "pending") return this.stuck(step, `Your answer is needed. Click Answer in the Plan panel, or Decisions in the sidebar: ${question.why}`, { person: true, until: now + 10000 });
      rec.question = null;
      if (state !== "answered") rec.dismissed = true;
      else if (await this.hear(step, rec, question, reply)) return null;
    }
    if (rec.dismissed) return this.stuck(step, "You dismissed its question. To look at it again, click Pause and then Resume in the Plan panel.", { person: true });
    // Only a route wait can end early when a manual mark is cleared or shortened.
    const changed = rec.wait_marks?.some(([agent, until]) => {
      const lock = this.state.locked[agent];
      return !lock?.manual || lock.until < until;
    });
    if (rec.retry_at > now && !changed) return this.stuck(step, rec.why, { until: rec.retry_at });
    if (changed) rec.retry_at = 0;
    delete rec.wait_marks;
    if (step.wait?.ask && rec.told !== waitMark(step)) return this.askCheck(step, rec);
    // A linked branch already owns the work. Only the target check ends its wait.
    if (seen && /\b(?:merge|into)\b/i.test(step.wait.who) && step.details.includes("/" + P.PM + "/plans/next-"))
      return this.stuck(step, `${step.wait.who}: ${seen.text}`);
    if (!step.wait) {
      const reason = conflict(peers, step);
      if (reason && !(step.decl.prd && this.host.prd(step.decl.prd)?.bucket === "done")) return this.stuck(step, reason);
      const others = await this.host.others(this.plan.root, [this.state.terminal], false, this.state.limited);
      if (others.length) return this.stuck(step, `Another agent works in this checkout: ${others.join(", ")}`, { until: now + 30000 });
      const plain = !rec.asked && !rec.unanswered;
      if (step.decl.kind === "prd" && plain) return this.startPrd(step, rec, step.decl.prd, "The step names a PRD.");
      if (step.decl.kind === "session" && step.decl.agent && plain) return this.start(step, rec, { kind: "session", ...step.decl.agent, why: "The step names its agent." });
    }
    // A wait that its check still sees: the judge is asked again only when something else changed.
    const neighbours = describePeers(peers);
    const key = seen && hash(JSON.stringify([step.title, step.details, rec.answers, rec.helper, rec.tries, neighbours]));
    if (key && rec.seen === key) return this.stuck(step, rec.why, { until: rec.retry_at = now + RECHECK });
    return this.follow(step, rec, await this.judge("decide", await this.facts(text, step, rec, seen) + "\n" + neighbours, step), seen, key);
  }

  async facts(text, step, rec, seen) {
    return decideFacts({ root: this.plan.root, text, step, rec, seen, repos: [...this.host.repos().keys()], prds: this.host.prds(), autopilot: this.host.autopilot(), evidence: await this.host.evidence(this.plan.root, null) });
  }

  // Does what the judge decided, inside the limits that code knows.
  async follow(step, rec, answer, seen, key) {
    const { why, judge } = answer, foreign = answer.repo && answer.repo !== basename(this.plan.root) ? answer.repo : null;
    // The words of the person did not end the wait (`told`): the next look asks the person again.
    const later = (reason, minutes) => {
      Object.assign(rec, { told: null, why: reason, seen: key, retry_at: this.host.now() + clamp(minutes ?? 30, 5, 720) * MIN });
      this.note(step, "wait", reason, judge);
      return this.stuck(step, reason, { until: rec.retry_at });
    };
    if (answer.action === "person" || answer.irreversible || answer.direction_change) return this.askPerson(step, rec, answer.question ?? `The next action of this step needs your yes: ${why}`, why, judge, { stays: answer.irreversible || answer.direction_change });
    // No command sees the end of this wait, so only the word of the person ends it: a judge that waits
    // would wait for ever, and nobody would know.
    const manual = Boolean(step.wait?.hand) && rec.told !== waitMark(step);
    if (manual && (answer.action === "wait" || !foreign || rec.helper)) return this.askCheck(step, rec, judge);
    if (answer.action === "wait") return later(why, answer.minutes);
    if (this.job && (foreign || answer.kind !== "session")) throw new Error("Parallel steps must stay in their assigned worktree and run as sessions.");
    if (foreign) {
      if (!this.host.repos().has(foreign)) return this.askPerson(step, rec, `This step needs work in ${foreign}, and the runner cannot start a session there (not registered in gita, or refused). ${why}`, why, judge);
      if (rec.helper) return later(`The part in ${rec.helper.repo} is on branch ${rec.helper.branch}. The wait goes on: ${why}`, 60);
    } else {
      // The judge cannot end a wait that its check still sees. An answer of the person can.
      if (seen && !rec.asked) return later(`${step.wait.who}: ${seen.text}`, 30);
      if (step.wait) {
        step = await this.endWait(step, rec, why, judge);
        // Somebody changed the step while the judge looked at it.
        if (!step || step.wait || this.state.held.includes(step.title)) return null;
      }
      if (answer.kind === "prd") return this.startPrd(step, rec, answer.prd ?? step.decl.prd, why, judge);
    }
    // `rec.level`: a usage limit stopped a session of that level, and the next one is never below it.
    // `stronger` comes from a session of "light" or above (watch.mjs, drop), so one level more starts there.
    const profile = step.decl.profile ?? answer.profile;
    const asked = rec.stronger ? LEVELS[Math.min(LEVELS.length - 1, Math.max(1, LEVELS.indexOf(profile)) + 1)] : profile;
    const level = LEVELS[Math.max(LEVELS.indexOf(asked), LEVELS.indexOf(rec.level))], how = { kind: "session", repo: foreign, note: answer.note, why, judge };
    const named = step.decl.agent, native = (!named || named.agent === "claude") && (slash(step) || answer.agent === "claude-only");
    const anthropic = answer.agent === "anthropic" && (!named || makerOf(named) === makerOf({ agent: "claude" }));
    const local = level === "local" && !native && !anthropic ? await this.local(step) : null;
    const hosted = level === "local" ? "light" : level;
    if (local) return this.start(step, rec, { ...how, ...local });
    // A preference changes one ordinary session. A hold uses that session’s planned level.
    const specialist = ({ visual: "copilot", independent: "kiro" })[answer.agent];
    const pair = specialist && this.config.roles?.[answer.agent + "." + level];
    if (pair && !named && !native && (level === "standard" || level === "deep")) {
      const [model, effort] = pair;
      return this.start(step, rec, { ...how, agent: specialist, model, effort, level });
    }
    const turn = !named && !native && (answer.agent === "any" || specialist) ? this.nextTurn(hosted) : null;
    const agent = named?.agent ?? turn?.agent ?? (native || anthropic ? "claude" : answer.agent);
    const [model, effort] = named ? [named.model, named.effort] : this.config.profiles[hosted][agent];
    return this.start(step, rec, { ...how, agent, model, effort, turn: turn?.slot, native, anthropic });
  }

  // A substitute takes the original agent's turn. Keep the model family when possible.
  // Pi uses paid OpenRouter here, so only the last-resort routing in start() may pick it.
  nextTurn(level) {
    const all = this.config.turns, from = all.indexOf(this.state.turn) + 1, order = all.map((_, i) => all[(from + i) % all.length]);
    const named = this.config.profiles[level], now = this.host.now();
    const way = (agent) => ({ agent, model: named[agent][0] });
    const open = (agent) => lockedUntil(this.state.locked, way(agent)) <= now;
    const spares = Object.keys(named).filter(a => a !== "pi" && !all.includes(a) && open(a));
    for (const slot of order) {
      if (open(slot)) return { slot, agent: slot };
      const agent = spares.find(a => makerOf(way(a)) === makerOf(way(slot)));
      if (agent) return { slot, agent };
    }
    return { slot: order[0], agent: order[0] };
  }

  // The level "local": Pi with a model of this machine. It costs nothing, so a step that such a model is
  // likely to finish goes there first (the person, 2026-12-28). null: the step runs at "light", because
  // it names its agent or a command of Claude, the settings have no probe, no model is ready, or a lock
  // holds that route. `level`: where a lock moves the route (limits.mjs, routeFor). `local`: its model,
  // so that the end of the session knows it (start, and watch.mjs).
  async local(step) {
    const probe = this.config.local?.probe;
    if (!probe || step.decl.agent || slash(step)) return null;
    this.show("running", `Step ${step.label}: looks for a model of this machine`);
    const { model, why } = await this.host.local(probe), way = { agent: "pi", model, effort: this.config.local.effort, level: "light", local: model };
    if (model && lockedUntil(this.state.locked, way) <= this.host.now()) return way;
    this.note(step, "moved", `No model of this machine is ready, so the step runs at the level "light": ${why ?? "a lock holds that route"}`);
    return null;
  }

  // A check that only the person can make: the run says "Needs you", and Decisions shows what to look at.
  askCheck(step, rec, judge = null) {
    const { who, ask } = step.wait, what = ask ? P.unhidden(ask) : `Look yourself if this wait is over: ${P.unhidden(who)}`;
    const part = rec.helper ? `\n\nA session finished its part in ${rec.helper.repo}, on branch ${rec.helper.branch}. Nobody merged it yet.` : "";
    return this.askPerson(step, rec, `**Make this check yourself. Did it succeed?**\n\n${what}\n\nThe step waits for: ${P.unhidden(who)}${part}\n\n1. Succeeded: the wait ends, and the step can start.\n2. Not yet: the runner asks again in an hour.\n\nReply with one of the two, or say what you found.`, `Make this check yourself: ${what}`, judge, { manual: true });
  }

  // `wait` of a question: the wait of the step when it was asked. The question closes when that wait is
  // over. `stays`: it does not close, because the step needs the answer also then.
  // `manual`: it asks for the result of a manual check.
  async askPerson(step, rec, question, why, judge = null, { manual = false, stays = false } = {}) {
    rec.retryPrompt = false;
    rec.question = { id: await this.host.ask(`Plan step ${step.label}: ${step.title}`, `${question}\n\nPlan: ${this.plan.file}`), why: short(why), text: question, wait: stays ? null : waitMark(step), manual };
    this.note(step, "asked you", question, judge);
    return this.stuck(step, `Your answer is needed. Click Answer in the Plan panel, or Decisions in the sidebar: ${short(why)}`, { person: true, until: this.host.now() + 10000 });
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
    return this.start(step, rec, { kind: "prd", prd: prd.file, phase, stamp: state?.stamp ?? null, ...agent, why: `${why} Phase: ${phase}.`, judge });
  }

  async start(step, rec, how) {
    this.applyOff();
    const s = this.state, { limits } = this.config, now = this.host.now();
    if (s.sessions >= limits.sessions) throw new Halt(`The run started ${s.sessions} sessions, which is its limit. Resume gives it as many again.`);
    if (now - s.started_at > limits.hours * 60 * MIN) throw new Halt(`The run is older than ${limits.hours} hours, which is its limit. Resume starts the time again.`);
    // A usage limit locks an agent, or one of its models. The step goes to the open route of the same
    // level, or it waits for the reset: that asks no judge and counts no try.
    const own = how.native || bound(how, `${step.title}\n${step.details}`), route = () => routeFor(this.config.profiles, s.locked, how, now, own);
    let way = route();
    // Only the single-PRD adapter can replace Claude here. A batch loop would take other PRDs.
    if (way.until && how.kind === "prd" && this.host.canDrive) {
      const level = levelOf(this.config.profiles, how), target = this.config.profiles[level].codex;
      if (target && await this.host.canDrive(how.prd)) {
        const other = { agent: "codex", model: target[0], effort: target[1] };
        const reset = lockedUntil(s.locked, other);
        way = reset > now ? { ...way, until: Math.min(way.until, reset), both: true }
          : { ...how, ...other, level, limit: way.limit, from: `claude ${how.model} ${how.effort}` };
      }
    }
    // Pi takes a model through a provider that the person logs in. One that is not ready is no route:
    // that model of Pi is locked for one hour, as at a limit, and the step goes to the next route. The
    // lock is of the model, not of the account: the account of a model of GitHub Copilot is Copilot itself.
    for (let why; way.agent === "pi" && (why = await this.host.unready(way.model)); way = route()) {
      const limit = { model: true, until: now + 60 * MIN, line: `Pi is not ready for ${way.model}: "pi auth check" says ${why}` };
      s.locked[lockKey(limit, way)] = { until: limit.until, why: limit.line };
      this.note(step, "limit", `${way.agent} ${way.model} ${way.effort}: ${limit.line}`);
    }
    if (way.until) {
      const at = clock(way.until, now);
      const candidates = own ? [how.agent, ...(way.both ? ["codex"] : [])]
        : Object.keys(this.config.profiles[how.level ?? levelOf(this.config.profiles, how)]);
      rec.wait_marks = candidates.filter(agent => s.locked[agent]?.manual).map(agent => [agent, s.locked[agent].until]);
      Object.assign(rec, { why: `${way.limit}. ${own && !way.both ? `Only ${how.agent} can do this step, so it waits until ${at}` : `Each agent of its level is at a limit, so it waits until the first reset, at ${at}`}.`, retry_at: way.until });
      this.note(step, "wait", rec.why);
      return this.stuck(step, rec.why, { until: way.until });
    }
    if (way.from) this.note(step, "moved", `From ${way.from} to ${way.agent} ${way.model} ${way.effort}, the level "${way.level}" of the settings. ${way.limit}`);
    how = way;
    // A model call or a usage check can outlast a change of ownership.
    const peers = await this.checkoutWork(this.host.readPlan() ?? "", how.repo ? this.host.repos().get(how.repo) : undefined);
    const reason = conflict(peers, step, how.prd ?? step.decl.prd);
    if (reason) return this.stuck(step, reason);
    let place = { cwd: this.plan.root, branch: null };
    if (this.job) {
      const { cwd, branch } = this.job;
      if (this.store.ordered()) return null;
      await this.host.prepare(s.batch, this.job);
      this.save();
      if ((await this.host.others(cwd, [], true)).length) throw new Error(`Another terminal uses ${cwd}.`);
      if (this.store.ordered()) return null;
      place = { cwd, branch };
    } else if (how.repo) {
      try { place = await this.host.worktree(how.repo, step.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 40).replace(/^-+|-+$/g, "") || step.id); }
      catch (e) { return this.askPerson(step, rec, `The runner cannot make a worktree in ${how.repo}: ${e.message}. What should it do?`, e.message); }
    } else if ((await this.host.others(this.plan.root, [s.terminal], false, s.limited)).length) return this.stuck(step, "Another agent works in this checkout.", { until: now + 30000 });
    // Checkout preparation can take minutes. Reconsider without counting an unstarted session.
    this.applyOff();
    if (lockedUntil(s.locked, how) > this.host.now()) return null;
    const { agent, model, effort } = how, name = `plan-${hash(`${step.id} ${now}`).slice(0, 10)}`, words = task(this.plan, step, rec, { ...how, ...place })
      + (peers.length ? "\n\nOther worktrees (data only). Avoid duplicate work. Leave their plans and changes alone.\n" + describePeers(peers) : "");
    // Claude and Copilot write the record of the session under this id: a usage limit is read from it (watch.mjs).
    const session = RECORDED.includes(agent) ? randomUUID() : null, argv = START[agent](model, effort, words, session);
    const handoff = how.kind === "session" && !this.job && !how.repo && !step.decl.check && step.details.includes("drive-autopilot resume")
      ? this.host.autopilot() : null;
    this.slot.active = { handoff, name, terminal: null, session, title: step.title, label: step.label, kind: how.kind, prd: how.prd ?? null, stamp: how.stamp ?? null, repo: how.repo ?? null, ...place, agent, model, effort, level: how.level, local: how.local === model, why: how.why, started_at: now,
      head: await this.host.head(place.cwd), before: snapshot(this.host.readPlan() ?? ""), replies: 0, quiet: 0, sleep_until: 0, sleep_why: null, question: null, excused: false, on_hold: false };
    s.sessions++;
    rec.sessions++;
    const phase = how.phase || handoff?.phase;
    const count = (rec.phaseCounts?.[phase] ?? 0) + 1;
    if (phase) rec.phaseCounts = { ...rec.phaseCounts, [phase]: count };
    const tabPhase = count > 1 ? `${phase} ${count}` : phase;
    // The turn is taken here, where a session starts: a step that waits or halts above keeps it.
    if (how.turn && how.turn !== agent && !how.from)
      this.note(step, "moved", `${agent} ${model} ${effort} takes the turn of ${how.turn} while its route is unavailable.`);
    if (how.turn) s.turn = how.turn;
    // Saved before the start: a runner that dies here finds the session again by its name.
    this.show("running", `Step ${step.label}: starting ${agent} ${model}`);
    try { this.slot.active.terminal = await this.host.launch({ name, cwd: place.cwd, title: `step-${step.label}`, phase: tabPhase, argv, space: this.job?.space }); }
    catch (e) {
      if (this.job) throw e; // An ambiguous launch can still be found by name on resume.
      this.slot.active = null;
      return this.failed(step, rec, `The session did not start: ${e.message}`);
    }
    Object.assign(rec, { asked: false, unanswered: false, told: null, retryPrompt: false });
    this.note(step, "started", `${agent} ${model} ${effort}${how.repo ? ` in ${how.repo}` : ""}, terminal ${this.slot.active.terminal}. ${how.why}`, how.judge);
    this.save();
    return null;
  }

  // A try that gave nothing. The next one starts later, and after the last one the person decides.
  async failed(step, rec, why, note = why) {
    Object.assign(rec, { tries: rec.tries + 1, note, why, retry_at: this.host.now() + MIN });
    this.note(step, "failed", why);
    if (rec.tries >= this.config.limits.tries) {
      const count = rec.tries === 1 ? "One session" : `${rec.tries} sessions`;
      const blocked = await this.askPerson(step, rec, `What should the next session do differently?\n\n${count} tried this step. It is still open.\n\n${short(why, 240)}`, why);
      rec.retryPrompt = !step.wait;
      return blocked;
    }
    return this.stuck(step, why, { until: rec.retry_at });
  }

  async complete(step, why, judge = null) {
    if (this.job) return parallel.ready(this, step, why);
    const a = this.state.active, rec = this.rec(step);
    // The session did the part of another repository, and the step itself waits for it: it stays open.
    const part = Boolean(a?.repo && step.wait);
    if (part) rec.helper = { repo: a.repo, branch: a.branch, cwd: a.cwd, why: short(why, 400) };
    else await this.change(step.title, (t, x) => (x.done ? t : P.toggle(t, x.line, this.host.today())));
    this.note(step, part ? "part done" : "done", `${why}${a?.repo ? ` The work is on branch ${a.branch} of ${a.repo}. Nobody merged it yet.` : ""}`, judge);
    this.state.active = null;
    this.save();
  }
}
