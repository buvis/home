#!/usr/bin/env node
// The worktree plan from a shell, written with the same parser as the Herdr panel, so that an
// agent never types a mark by hand. Run: node ~/.config/herdr-app/bin/plan.mjs <command>.
// It never creates a plan: the person asks for one.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";

const exec = async (cmd, args, { cwd } = {}) => {
  const r = spawnSync(cmd, args, { cwd, encoding: "utf8" });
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
N is a label ("2") or a line ("L52"). If a label names several steps,
the command lists their lines and changes nothing.`;

const fail = (msg) => { console.error(msg); process.exit(1); };
const [cmd, arg, ...options] = process.argv.slice(2);
if (!["show", "check", "fix", "done", "point", "add"].includes(cmd)) fail(USAGE);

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
else if (!options.length) save(P.add(text, arg ?? fail(USAGE)));
else {
  if (options.length !== 2 || options[0] !== "--before" || !options[1]) fail(USAGE);
  const before = find(options[1]), next = P.add(text, arg, before);
  if (next !== text && P.parse(next)[before].done) fail("plan: the new step would be finished. Check its text and parent step.");
  save(next, before);
}
