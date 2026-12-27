// local (not from upstream; GALLERY.md): the walkthrough never waits without a word.
//
// Herdr ends a task with no error in two cases: a task that throws ends
// silently, and one piece of script work that runs longer than about 0.5 s is
// stopped (lib/local-pieces.js). Upstream's start was one such task, drawn as
// "Reading…" until its first read of the diff, so a start that ended early left
// that screen for good (the person, 2026-12-27: five minutes). Here each stage
// of the start is named and drawn, a start that fails says why, and the 1 s
// timer (a callback of its own: it outlives a stopped task) reports a stage or
// a read that does not end. Rules: tests/walkthrough-start-local.test.mjs.

import { exec, notify } from "herdr";

/**
 * How long one stage of the start, or a later read of the diff, may run before
 * the view says that it is stuck. Herdr stops a command by itself after 30 s,
 * with an error that says which; this limit is for what that does not end.
 */
export const STUCK_AFTER = 40_000;
/** A wait longer than this shows its seconds. */
const SECONDS_AFTER = 3000;
/**
 * A wait longer than this is slow. The first stage (a few short commands, 0.2 s
 * together) then runs once more by itself: on 2026-12-27 its commands got no
 * answer in the dialog that Ship's dialog opened, twice, and the same commands
 * answered in every other run. A plain command is asked too, so that a stuck
 * stage can say whether Herdr runs commands for this view at all.
 */
export const SLOW_AFTER = 4000;
const FIRST = "Finding the repository";

class Superseded extends Error {}

/**
 * Runs `view.startUp(cx, at)`: upstream's start, where `at(name, cx)` begins a
 * stage. `view.wait` is `{ name, since }` while a stage runs. A run that was
 * given up (stuck, then tried again) stops at its next stage.
 */
export async function runStart(view, cx) {
  const run = (view.startRun = (view.startRun ?? 0) + 1);
  view.problem = null;
  view.firstAsked = {}; // the first stage's commands of this run: name -> answered (see `seen`)
  const at = (name, cx) => {
    if (run !== view.startRun) throw new Superseded();
    view.wait = name ? { name, since: Date.now(), plain: null } : null;
    cx.notify();
  };
  try {
    at(FIRST, cx);
    await view.startUp(cx, at);
    at(null, cx);
  } catch (e) {
    if (e instanceof Superseded || run !== view.startRun) return;
    report(view, cx, { title: "Couldn't open the walkthrough", text: String(e?.message ?? e) || "No reason was given.", again: "start" });
  }
}

/** Marks one command of the first stage, so that a stage with no answer can name the command. */
export function seen(view, name, promise) {
  const asked = view.firstAsked;
  asked[name] = false;
  return promise.then((value) => { asked[name] = true; return value; });
}

function firstResult(view) {
  const names = Object.keys(view.firstAsked);
  if (!names.length) return "The stage did not ask its commands: its task did not run.";
  const silent = names.filter((name) => !view.firstAsked[name]);
  return silent.length ? `No answer from: ${silent.join(", ")}.` : "";
}

/** Errors go to the alert log (AGENTS.local.md); the view shows the state and the way on. */
function report(view, cx, problem) {
  view.wait = null;
  view.problem = problem;
  notify({
    title: `Walkthrough: ${problem.title}`, body: problem.text, level: "error",
    ...(view.from ? { action: { name: "pane.focus", args: { terminal: view.from } } } : {}),
  });
  cx.notify();
}

/** Called by the 1 s timer before anything else: redraws the seconds of a long wait, and reports one that does not end. */
export function watchWaits(view, cx) {
  const now = Date.now();
  const w = view.wait;
  if (w) {
    const waited = now - w.since;
    if (waited >= STUCK_AFTER) {
      view.startRun++; // a late answer of this run changes nothing
      const facts = [w.name === FIRST ? firstResult(view) : "", plainResult(w)].filter(Boolean).join(" ");
      report(view, cx, { title: `${w.name} got stuck`, text: `No answer after ${STUCK_AFTER / 1000} seconds${view.secondTry ? ", also on a second try" : ""}. ${facts}`.trim(), again: "start" });
      return;
    }
    if (waited >= SLOW_AFTER && !w.plain) askPlain(w);
    if (waited >= SLOW_AFTER && w.name === FIRST && !view.secondTry) {
      view.secondTry = true; // once for each time the view opens
      // Said once, also when the second try works: the cause is not known yet, and this line is how it gets found.
      notify({ title: "Walkthrough: the first try got no answer", body: `${firstResult(view)} A second try runs now.`.trim(), level: "warning", timeout: 8000 });
      cx.spawn(async (cx) => runStart(view, cx));
      return;
    }
    if (waited >= SECONDS_AFTER) cx.notify();
    return;
  }
  // A new read began (a scope was picked): the last problem is history.
  if (view.problem?.again === "read" && view.loading) view.problem = null;
  // After the start: a read of the diff that does not end.
  if (!view.loading) { view.readSince = null; return; }
  if (view.readSince?.seq !== view.seq) { view.readSince = { seq: view.seq, at: now }; return; }
  if (now - view.readSince.at < STUCK_AFTER) return;
  view.seq++; // the read's answer, if it ever comes, is dropped (reload checks seq)
  view.loading = false;
  view.readSince = null;
  report(view, cx, { title: "Reading the diff got stuck", text: `No answer after ${STUCK_AFTER / 1000} seconds. A very large diff can do this. Try again, or pick a narrower scope.`, again: "read" });
}

/** A plain command, asked while a stage is slow: its answer, or the lack of one, goes into the stuck report. */
function askPlain(w) {
  const asked = Date.now();
  const plain = (w.plain = { answered: null, refused: null });
  exec("true", []).then(() => { plain.answered = Date.now() - asked; }, (e) => { plain.refused = String(e?.message ?? e); });
}

function plainResult(w) {
  const p = w.plain;
  if (!p) return "";
  if (p.refused) return `A plain command, asked meanwhile, was refused: ${p.refused}`;
  if (p.answered === null) return "A plain command, asked meanwhile, got no answer either: Herdr runs no commands for this view.";
  return `A plain command, asked meanwhile, answered in ${p.answered} ms: Herdr runs commands, and a command of this stage does not end.`;
}

async function tryAgain(view, cx) {
  if (view.problem?.again !== "read") return runStart(view, cx);
  view.problem = null;
  view.ticking = false; // the timer's own read may be the one that was stopped: a stopped task runs no finally
  await view.reload(cx);
}

/**
 * What the body shows in place of upstream's states: the problem with Try
 * again, or the stage that runs (with its seconds when it is slow). Null when
 * upstream's own states apply. `center` and `button` are the view's own.
 */
export function waitView(view, t, { center, button }) {
  const p = view.problem;
  if (p && !(p.again === "read" && view.loading)) {
    return center(p.title, p.text, { icon: "!", color: t.ansi1, actions: [
      button(t, "start-again", "↻ Try again", (_e, cx) => cx.spawn(async (cx) => tryAgain(view, cx)), { kind: "solid", small: true, tooltip: "Run this step again" }),
    ] });
  }
  const w = view.wait;
  if (!w) return null;
  const waited = Date.now() - w.since;
  const second = view.secondTry && w.name === FIRST ? "Second try: the first got no answer. " : "";
  return center(`${w.name}…`, `${second}${waited >= SECONDS_AFTER ? `${Math.floor(waited / 1000)} s` : ""}`.trim());
}

/** Opened by Ship's "Read walkthrough" (`generate` in the props): the writing starts with the first read, when there is something to write and no walkthrough of exactly this code. */
export async function generateAsAsked(view, cx) {
  if (!view.generateAsked || view.shown?.exact || !view.canGenerate()) return;
  try { await view.generate(cx); } catch (e) { view.genError = String(e?.message ?? e); cx.notify(); }
}
