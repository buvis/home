#!/usr/bin/env node
// The worktree plan from a shell, written with the same parser as the Herdr panel, so that an
// agent never types a mark by hand. Run: node ~/.config/herdr-app/bin/plan.mjs <command>.
// It never creates a plan: the person asks for one.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { route } from "./sandbox.mjs";
import { openStore } from "../lib/plan-runner/store.mjs";

// Each command starts in a session of its own (`detached`), so it has no controlling terminal:
// `/dev/tty` does not open for a wait check that an agent wrote, also in the shell of a person.
// Ctrl-C ends this program alone: a check that still runs then runs on to its own end, and the
// time limit ends with this program.
const exec = async (cmd, args, { cwd, timeout } = {}) => {
  const r = spawnSync(cmd, args, { cwd, timeout, encoding: "utf8", detached: true });
  if (r.error) throw r.error;
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
};
globalThis.planCli = { exec };
// plan.js imports `herdr`, which only exists inside the app: give it this exec.
const hooks = registerHooks({
  resolve: (name, context, next) => (name === "herdr"
    ? { url: `data:text/javascript,${encodeURIComponent("export const exec = (...a) => globalThis.planCli.exec(...a);")}`, shortCircuit: true }
    : next(name, context)),
});
const P = await import(new URL("../mods/tab-notes/plan.js", import.meta.url));
hooks.deregister();

const USAGE = `plan show              the current step with its details, and the faults of the plan
plan check             list the faults; exit 1 when there are some
plan fix               move each ">>>" from behind a marker to before it, and put the
                       labels in order
plan done [N]          tick step N (default: the current step); ">>>" moves on
plan point N           make step N the current one
plan add "text"        add an open step after the last one
plan add "text" --before N
                       insert before N; later numbers move up, so labels stay in order
plan wait N "who or what" --check "command"
                       make step N wait; the command exits 0 when the wait is over
plan wait N "who or what" --ask "instructions"
                       the same when no command can see it: a person makes the check.
                       Say what to do or look at, and what shows that the wait is over
plan wait N --end      end the wait of step N
plan waits             run the check of each step that waits, and print what it says
                       (in the agent sandbox; from a shell outside it, through run-agent)
N is a label ("2") or a line ("L52"). If a label names several steps,
the command lists their lines and changes nothing.`;

const fail = (msg) => { console.error(msg); process.exit(1); };
const [cmd, arg, ...options] = process.argv.slice(2);
if (!["show", "check", "fix", "done", "point", "add", "wait", "waits"].includes(cmd)) fail(USAGE);

const where = await P.locate(process.cwd());
if (!where) fail("plan: not inside a project checkout");
if (!existsSync(where.file)) fail(`plan: no plan at ${where.file} (do not create one unasked)`);
const text = readFileSync(where.file, "utf8");
const rows = P.parse(text);
// A step is addressed by its line ("L52") or by its label ("2" or "2."). A label that names
// more than one step is refused: the caller picks one by its line.
const find = (n) => {
  const s = String(n), at = /^L(\d+)$/i.exec(s);
  if (at) return rows[at[1] - 1]?.step ? at[1] - 1 : fail(`plan: line ${at[1]} is not a step`);
  const label = `${s.replace(/\.$/, "")}.`;
  const hits = rows.flatMap((r, i) => (r.step && r.label === label ? [i] : []));
  if (hits.length > 1) fail(`plan: ${s} names ${hits.length} steps, nothing changed. Use a line:\n${hits.map((i) => `  L${i + 1}  ${rows[i].label} ${rows[i].text.trim()}`).join("\n")}`);
  return hits.length ? hits[0] : fail(`plan: no step ${n}`);
};
const here = () => rows.findIndex((r) => r.here && r.step);
// `added`: the line of a new step in `next`, which has no line in the old text.
const save = (next, added) => {
  if (next === text) return fail("plan: nothing changed");
  const batch = openStore(where.root).read()?.batch;
  if (batch) fail(`plan: the runner owns parallel group ${batch.name}. Check plan-run.mjs status before editing.`);
  writeFileSync(where.file, next);
  const now = P.parse(next).filter((_, i) => i !== added);
  const moved = rows.flatMap((r, i) => (r.step && r.label !== now[i]?.label ? [`${r.label} is ${now[i]?.label}`] : []));
  if (moved.length && (added !== undefined || cmd === "fix")) console.log(`new labels (correct each "step N" reference): ${moved.join(", ")}`);
  const left = P.lint(next);
  console.log(P.current(next) ?? "no open step");
  if (left.length) console.log(`faults:\n${left.join("\n")}`);
};

if (cmd === "show") {
  const i = here();
  console.log(i < 0 ? "no open step" : P.content(text, i));
  console.log(`file: ${where.file}`);
  for (const p of P.lint(text)) console.log(`fault: ${p}`);
} else if (cmd === "check") {
  const problems = P.lint(text);
  problems.forEach((p) => console.log(p));
  process.exit(problems.length ? 1 : 0);
} else if (cmd === "fix") save(P.tidy(P.repair(text)));
else if (cmd === "done") save(P.toggle(text, arg ? find(arg) : here() >= 0 ? here() : fail("plan: no open step"), new Date().toISOString().slice(0, 10)));
else if (cmd === "point") save(P.point(text, arg ? find(arg) : fail(USAGE)));
else if (cmd === "waits") {
  // An agent wrote each check, and nobody reads it between the plan and this shell. In the sandbox
  // of the agents it runs here. Outside it (the shell of the person, a session with no sandbox)
  // it runs through the sandbox launcher, as the panel runs it; with no launcher it does not run.
  const list = P.waits(text), how = route();
  if (!list.length) console.log("no step waits");
  else if (how.through) console.error(`plan: this shell is outside the agent sandbox: each check runs through ${how.through}`);
  for (const w of list) {
    const result = w.hand ? `ends by hand (no command can see it: look for the result yourself; if you find none, the wait stays and your report names it${w.ask ? "" : `. The plan has no instructions for the person, so write them: plan wait L${w.line + 1} "<who or what>" --ask "<instructions>"`})`
      : !w.check ? `no check (write one: plan wait L${w.line + 1} "<who or what>" --check "<command>")`
      : w.unfit ? `not run (the check ${w.unfit})`
      : how.why ? `not run (${how.why}: read the command, and run it yourself only if you would run it as your own command)`
      : (await P.probe(where, w.check, how)).text;
    // The words of the plan go to a terminal: a hidden character in them shows as its code.
    console.log(`${w.label} ${P.unhidden(w.title)}\n  waits for: ${P.unhidden(w.who)}\n  check: ${w.ask ? `ask: ${P.unhidden(w.ask)}` : w.check ? P.visible(w.check) : "none"}\n  result: ${result}`);
  }
} else if (cmd === "wait") {
  const i = find(arg ?? fail(USAGE));
  if (options.length === 1 && options[0] === "--end") save(P.endWait(text, i));
  else {
    const [who, flag, given] = options;
    if (options.length !== 3 || !["--check", "--ask"].includes(flag) || !who.trim() || !given.trim()) fail(USAGE);
    if (rows[i].done) fail("plan: a finished step cannot wait");
    const next = P.setWait(text, i, who, flag === "--ask" ? `ask: ${given}` : given);
    if (P.parse(next)[i].done) fail("plan: these words would finish the step. Write who or what it waits for without DONE.");
    if (next === text) fail('plan: nothing changed. The step has this wait already, or the words would not be read as a wait: close each "(" with a ")".');
    const made = P.waits(next).find((w) => w.line === i);
    // `false` shows the person a check with nothing to do: the plan must say what to look at.
    if (made?.hand && !made.ask) fail('plan: this check gives the person no instructions. Say what to do or look at, and what shows that the wait is over: plan wait N "who or what" --ask "instructions"');
    if (made?.unfit) fail(`plan: the check ${made.unfit}, so it would never run. Write one short command in printable ASCII characters; longer work goes in a script that the check calls.`);
    save(next);
  }
} else if (!options.length) save(P.add(text, arg ?? fail(USAGE)));
else {
  if (options.length !== 2 || options[0] !== "--before" || !options[1]) fail(USAGE);
  const before = find(options[1]), next = P.add(text, arg, before);
  if (next !== text && P.parse(next)[before].done) fail("plan: the new step would be finished. Check its text and parent step.");
  save(next, before);
}
