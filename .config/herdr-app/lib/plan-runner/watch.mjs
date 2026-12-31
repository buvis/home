// A session runs: the runner waits for it, answers it, or judges its work. `r`: the Runner.
import { P, byTitle, hash, tickedSteps } from "./plan.mjs";
import { reviewFacts } from "./facts.mjs";
import { levelOf, limitOf } from "./limits.mjs";
import { MIN, POLL, answerTo, clamp, short } from "./engine.mjs";
import { RECORDED } from "./agents.mjs";

// The lines with text at the end of a screen where a limit notice counts. Kiro and Pi draw up to 10
// lines of their own under the notice, and Pi leaves the rest of a tall screen empty between the two
// (80 empty lines on this machine, 2026-12-27): so empty lines do not count.
const SEEN = 20;
const SESSION_DISMISSED = "You dismissed the question of a session. Answer it in its tab, then resume.";

export async function supervise(r) {
  const a = r.slot.active, seen = await r.host.look(a.terminal ?? a.name), now = r.host.now(), { limits } = r.config;
  if (r.job && seen.alive && seen.name !== a.name) throw new Error(`The terminal of step ${a.label} changed.`);
  if (!r.job && byTitle(r.host.readPlan() ?? "", a.title)?.decl.parallel) {
    r.halt(`Step ${a.label} already has a serial session. Restore its original plan before resuming.`);
    return r.rest("paused", r.state.paused, POLL);
  }
  if (!a.terminal) {
    // The runner before this one died between its note and the start.
    if (!seen.alive) {
      r.slot.active = null;
      if (r.job) await r.failed(r.job, r.rec({ ...r.job, id: hash(a.title) }), "No terminal after launch.");
      return;
    }
    a.terminal = seen.address;
  }
  const step = { label: a.label, title: a.title, id: hash(a.title) }, rec = r.rec(step), here = `Step ${a.label}, ${a.agent} ${a.model}`, asks = seen.alive && seen.state === "blocked";
  // Since when it works without a stop. The time that it waited for the person is no work, and a new
  // message (`turn`) or a look of the person (engine.mjs, obey) starts the time again.
  if (!a.busy_since || seen.state !== "working" || seen.turn !== a.turn) Object.assign(a, { busy_since: now, turn: seen.turn });
  if (a.question) return answered(r, a, step, rec, seen);
  // The record of a session has the usage limit that stopped it. Herdr can go on showing a Claude session
  // as working then, and Copilot can ask to change the model: the turn ended all the same.
  const limit = seen.alive ? r.host.stopped(a.agent, a.cwd, a.session) : null;
  if (limit) return ended(r, a, rec, seen, limit);
  if (seen.alive && seen.state === "working") {
    Object.assign(a, { quiet: 0, sleep_until: 0 });
    const long = now - a.busy_since > limits.session_hours * 60 * MIN;
    return r.rest(long ? "person" : "running", long ? `${here}: works for more than ${limits.session_hours} hours without a stop. Look at its tab.` : `${here}: ${seen.msg || "works"}`, POLL, { long });
  }
  // A permission is the person's to give: nobody else answers such a prompt.
  if (asks && seen.kind !== "question") return r.rest("person", `The session of step ${a.label} (${a.terminal}) asks you for a permission. Answer in its tab: ${seen.msg}`, POLL, { session: seen.state });
  if (seen.alive && seen.state === null && now - a.started_at < 3 * MIN) return r.rest("running", `${here}: starts`, POLL);
  if (seen.alive && now < a.sleep_until) return r.rest("waiting", `${here}: ${a.sleep_why}`, a.sleep_until - now);
  // A session can end its turn for a moment only: the third quiet look counts.
  if (seen.alive && ++a.quiet < 3) return r.rest("running", `${here}: ${asks ? "asks a question" : "ended its turn"}`, POLL);
  return ended(r, a, rec, seen);
}

// A question of a session is with the person.
async function answered(r, a, step, rec, seen) {
  const question = a.question, { state, reply, revision } = await r.host.answer(question.id);
  if (state === "pending") {
    // The sidebar reads the start of these words in the title (mods/my-space-folders/attention.js, answerSession).
    const own = Boolean(question.own) && seen.state !== "blocked", who = own ? `Step ${a.label} needs your answer in the tab of its session (${a.terminal})` : `The session of step ${a.label} (${a.terminal}) waits for your answer, in Decisions or in its tab`;
    if (seen.alive && seen.state !== "working") return r.rest("person", `${who}: ${question.why}`, 10000, { session: seen.state ?? "idle", own });
    if (!seen.alive) return r.rest("person", `Step ${a.label} needs your answer. Its session ended: click Decisions in the sidebar. ${a.question.why}`, 10000);
    // An answer that came at this moment makes this fail, and the next look reads it.
    await r.host.withdraw(question.id, revision);
    // Nothing says that the person did it: a session also goes on by itself.
    Object.assign(a, { question: null, quiet: 0, replies: question.proposal ? a.replies : 0 });
    return r.note(step, "question closed", "The session works again, so the question needs no answer.");
  }
  a.question = null;
  if (state === "dismissed") {
    a.on_hold = question.own || r.job ? true : "session-question";
    return r.halt(question.own ? `You dismissed the question about the check of step ${a.label}. Resume runs the check again.` : SESSION_DISMISSED);
  }
  r.note(step, "you answered", reply);
  rec.answers = [...rec.answers, answerTo(question, reply)];
  // A yes to words of Dredd does not give new replies, else its follow-ups have no end.
  Object.assign(a, { quiet: 0, replies: question.proposal && !question.finish ? a.replies : 0 });
  const done = question.finish && /^(1|yes)\.?$/i.test(reply.trim()) && byTitle(r.host.readPlan() ?? "", a.title);
  if (done && r.job) return; // Check the commit again. A yes cannot skip the group checks.
  if (done) return r.complete(done, "You said that this step is done.");
  // Decisions typed the answer into the tab itself, on the click of the person.
  if (seen.alive && seen.kept) return;
  // The message comes from the terminal of the runner, so it says whose words these are.
  if (seen.alive) return say(r, a, step, seen, `The person answered your question in the decision inbox: ${reply}`);
  await reopen(r, a);
  rec.asked = true;
  r.slot.active = null;
}

// `limit`: the usage limit that the record of a working session shows. Else it is looked for here.
async function ended(r, a, rec, seen, limit = null) {
  const text = r.host.readPlan(), step = text !== null && byTitle(text, a.title);
  if (r.job && (!text || hash(text) !== r.state.batch.digest)) throw new Error("The plan changed during the group.");
  if (!step) {
    r.slot.active = null;
    return r.halt(`The step "${short(a.title, 80)}" is not in the plan any more, or it is there twice. Put the plan right, then resume.`);
  }
  // The runner ticks, not a session: a tick on another step has no evidence.
  const ticked = tickedSteps(a.before, text, a.title);
  if (ticked.length && !a.excused) {
    Object.assign(a, { excused: true, on_hold: true });
    r.halt(`These steps were ticked while the session of step ${a.label} worked: ${ticked.map((t) => short(t, 60)).join("; ")}. Open them again if they are not done, then resume.`);
  }
  // The tab can finish after the answer was given there. Check its work, and keep new steps paused.
  if (a.on_hold === "session-question" && !seen.alive) {
    a.on_hold = false;
    if (r.state.paused === SESSION_DISMISSED) r.halt(`The session of step ${a.label} closed. Resume to continue the plan.`);
  }
  if (a.on_hold) return r.rest("paused", r.state.paused ?? "Paused", POLL);
  // Claude and Copilot keep the stop in the record of the session. Codex, Kiro and Pi print a notice and
  // end the turn: the last lines of the screen have it.
  limit ??= RECORDED.includes(a.agent) ? r.host.stopped(a.agent, a.cwd, a.session) : limitOf((await r.host.screen(a.terminal)).split("\n").filter((line) => line.trim()).slice(-SEEN).join("\n"), r.host.now(), a.started_at, a.agent);
  if (limit) return limited(r, a, step, rec, limit, seen.turn);
  const asks = seen.state === "blocked";
  if (a.kind === "prd") {
    const state = r.host.autopilot(), prd = r.host.prd(a.prd);
    if (prd?.bucket === "done") return r.complete(step, `${prd.file} is in prds/done.`);
    if (!asks && state?.pause) {
      // Resume can return to the same phase and cycle as launch.
      a.stamp = state.stamp;
      return put(r, a, step, `Autopilot paused ${a.prd}: ${state.pause}. What is your answer?`, "Autopilot paused the PRD.");
    }
    // The state changed since launch or the last pause: autopilot handed off, or put the PRD on hold.
    if (!asks && (prd?.bucket === "hold" || (state && state.stamp !== a.stamp))) {
      r.note(step, "next session", prd?.bucket === "hold" ? `Autopilot put ${a.prd} on hold.` : `Autopilot handed off. Next phase: ${state.phase}.`);
      r.slot.active = null;
      return;
    }
  } else if (step.decl.check && !a.repo && !asks) {
    r.show("running", `Step ${a.label}: its check runs`);
    const tip = r.job && await r.host.workerHead(r.state.batch, r.job);
    const check = await r.host.probe(step.decl.check, { long: true, cwd: a.cwd });
    if (r.job && check.over) a.checked = tip;
    if (check.over) return r.complete(step, `Its check passed: ${step.decl.check}`);
    const fault = `The check of this step fails: ${step.decl.check}\nResult: ${check.text.replace(/^still waiting /, "")}`;
    // It fails again after a reply: the session can have a reason (a check that cannot pass), so
    // the judge reads its screen.
    return a.replies ? review(r, a, step, rec, seen, text, fault) : tell(r, a, step, rec, seen, `${fault}\nFind the cause and finish the step. If the check itself is wrong, say why and stop.`);
  }
  return review(r, a, step, rec, seen, text);
}

// `fault`: the check of the step failed, so the word of the judge does not finish the step.
async function review(r, a, step, rec, seen, text, fault = null) {
  const [screen, git] = await Promise.all([r.host.screen(a.terminal), r.host.evidence(a.cwd, a.head)]), spare = Math.max(seen.kept && !a.local ? 1 : 0, r.config.limits.replies - a.replies), evidence = [fault, git].filter(Boolean).join("\n\n");
  const answer = await r.judge("review", reviewFacts({ text, step, rec, active: a, seen, screen, evidence, spare }), step, a), { why, judge } = answer;
  const gated = (answer.irreversible || answer.direction_change) && ["reply", "retry"].includes(answer.outcome), outcome = gated ? "person" : answer.outcome;
  if (outcome === "person") return put(r, a, step, answer.question ?? (seen.state === "blocked" && seen.msg ? seen.msg : why), why, judge);
  if (outcome === "wait" && seen.alive) {
    Object.assign(a, { quiet: 0, sleep_why: why, sleep_until: r.host.now() + clamp(answer.minutes ?? 10, 1, 120) * MIN });
    return r.note(step, "wait", why, judge);
  }
  if (outcome === "done" && fault) return put(r, a, step, `Dredd finds this step finished: ${why}\nBut its check fails. ${fault}\n\nIs the check wrong? Then correct its "check:" line in the plan, dismiss this question and click Resume. Or answer with what the session must do.`, "The step looks finished, but its check fails.", judge, true);
  // The evidence of a PRD is its folder, so the word of the judge does not finish it.
  if (outcome === "done" && r.job) return put(r, a, step, seen.msg || why, "The session needs an answer before its check.", judge);
  if (outcome === "done" && a.kind !== "prd") return r.complete(step, why, judge);
  if (outcome === "reply") return tell(r, a, step, rec, seen, answer.reply ?? why, judge);
  // A session step can span several Autopilot gates. A retry alone proves no progress.
  if (outcome === "retry" && a.handoff?.prd && seen.state !== "blocked" && !step.wait) {
    const next = r.host.autopilot();
    if (next?.prd === a.handoff.prd && !next.pause && next.stamp !== a.handoff.stamp) {
      await reopen(r, a);
      r.slot.active = null;
      rec.note = answer.reply ?? why;
      return r.note(step, "next session", `Autopilot handed off ${next.prd}. Next phase: ${next.phase}.`, judge);
    }
  }
  return drop(r, a, step, rec, why, answer.stronger, answer.reply ?? why);
}

// Puts a question to the person. The session stays open for the answer. `own`: the run asks it, and the
// session waits for nothing. Decisions reads the last line (mods/my-agents/question.js, origin): it shows
// the project, and types the answer into the tab of that session. The inbox takes 8000 characters, and a
// question that is longer must not lose that line.
async function put(r, a, step, question, why, judge = null, own = false) {
  a.question = { id: await r.host.ask(`Plan step ${a.label}: ${a.title}`, `${question.slice(0, 7500)}\n\nSession: ${a.terminal}. Plan: ${r.plan.file}`), why: short(why), text: question, own };
  r.note(step, "asked you", question, judge);
}

// Types words into an open session. The relay of the sandbox refuses that for a terminal that shows as
// a tab. That is no failed try: the session stays, and the person decides. Their answer goes into the tab
// with the id of this question, where the session reads the words.
async function say(r, a, step, seen, words, judge = null) {
  if (!seen.kept) { await r.host.reply(a.terminal, words, seen.state === "blocked"); return true; }
  const quoted = words.split("\n").map((line) => `> ${line}`).join("\n");
  await put(r, a, step, `**Tell the session what Dredd proposes?** Dredd cannot type into its tab. Your answer goes there.\n\n${quoted}\n\n1. **Yes** (recommended). The session does this.\n2. **No.** The session does not do this, and waits.`, `Dredd proposes: ${words}`, judge);
  a.question.proposal = true;
  return false;
}

// The replies of a session in a tab are used up. Only the person can end the follow-ups.
async function askDone(r, a, step, words, judge) {
  const quoted = words.split("\n").map((line) => `> ${line}`).join("\n");
  await put(r, a, step, `**Is this step done?** Dredd asked the session for more ${r.config.limits.replies} times. It asks again:\n\n${quoted}\n\n1. **Yes**, it is done. The runner ticks the step and ends the session.\n2. **No.** The session does what Dredd asks.`, `Is this step done? Dredd asks again: ${words}`, judge);
  Object.assign(a.question, { proposal: true, finish: true });
}

// A model of this machine in a tab gets no reply: only the person can type there, and their time costs
// more than a session of the level "light".
async function tell(r, a, step, rec, seen, words, judge = null) {
  const spent = a.replies >= r.config.limits.replies;
  // A session in a tab does not end for its count: the person works with it.
  if (!seen.alive || (seen.kept ? a.local : spent)) return drop(r, a, step, rec, words, true);
  a.replies++;
  a.quiet = 0;
  // The folder of a PRD is its evidence, so no word of the person finishes it here.
  if (spent && r.job) return put(r, a, step, words, "The session needs your answer. The group still requires a passing check.", judge);
  if (spent && a.kind === "session") return askDone(r, a, step, words, judge);
  if (await say(r, a, step, seen, words, judge)) r.note(step, "replied", words, judge);
}

// Leaves an unfinished session open. Its commits stay, and a new session goes on from them.
async function drop(r, a, step, rec, why, stronger, note = why) {
  await reopen(r, a);
  r.slot.active = null;
  // A model of this machine did not finish the step. That cost nothing, so it is no failed try: the next
  // session is one of the level "light" or above, and it gets the reason.
  if (a.local) {
    Object.assign(rec, { level: "light", note });
    return r.note(step, "moved", `The model of this machine did not finish the step, so the next session runs at the level "light" or above: ${why}`);
  }
  rec.stronger ||= Boolean(stronger);
  await r.failed(step, rec, why, note);
}

// A usage limit stopped the session. That is no failed try, and no model judges it: the agent, or its
// model, is locked until the reset, and the step starts again on the open route of the same level
// (engine.mjs, start). The commits and the work tree of the session stay for the next one.
async function limited(r, a, step, rec, limit, turn) {
  // A stopped Claude or Copilot can still look busy. The host checks the same turn and record again.
  if (a.session && Number.isInteger(turn)) r.state.limited[a.terminal] = { name: a.name, agent: a.agent, session: a.session, cwd: a.cwd, turn };
  r.remember(a, limit);
  // `limited` goes to the next session (facts.mjs, task). `note` stays: it is the reason of a failed try.
  Object.assign(rec, { level: a.local ? "light" : a.level ?? levelOf(r.config.profiles, a), limited: `A usage limit stopped an earlier session of this step (${a.agent} ${a.model}). Its commits and its changes in the work tree are still there: look at them first, and go on from them.` });
  r.note(step, "limit", `${a.agent} ${a.model} ${a.effort}: ${limit.line}`);
  await reopen(r, a);
  r.slot.active = null;
}

// A step that its session ticked without evidence is open again.
const reopen = (r, a) => !r.job && r.change(a.title, (t, x) => (x.done ? P.toggle(t, x.line, r.host.today()) : t));
