#!/usr/bin/env node
// The side panels (Plan, Runway, Ship) as plain screens for a phone. `~/bin/wicket` draws them.
//
// One JSON request on stdin, one JSON answer on stdout:
//   request  { folder, view, ...what the row of the last screen said, text?, terminals? }
//     folder    what the panel is for; this program does not start in it
//   screen   { title, notes: [text], rows: [row], at?, text? }
//   row      { text, look?, go?, act?, ask?, start?, tab?, right? }: at most one of go, act, ask, start for Enter
//     go     the request of the next screen
//     act    a request that changes something; its answer is { said, back?, way?, close? } or { error }.
//            With `near: true` it gets `terminals`, where the terminals are now
//     ask    the same, with a text that the person types as `text`. `given`: the text to change;
//            `drop: true`: no text at all is an answer too
//     start  { folder, name, task } or { folder, name, tasks: { <agent>: task } }: wicket starts the agent
//     tab    the `act` of the Tab key; right: the `start` of the right arrow
//   `back`   how many screens the person goes back
//   `way`    or all the screens from the first to the one to show: [{ request, screen? }]
//   `close`  the space is done
//
// Agents can write this file, and wicket stands in front of the warrant PIN. So wicket runs it
// through ~/bin/run-agent, in the sandbox of an agent, and takes its answer as text only. What it
// may not do (start an agent, close a space) it asks wicket for.
//
// The rules are the panels': this imports their modules, with a stand-in for the `herdr` host.
import { execFile } from "node:child_process";
import { isUtf8 } from "node:buffer";
import { createHash } from "node:crypto";
import { accessSync, constants, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { route } from "./sandbox.mjs";

// wicket sets it for run-agent alone: git must not choose the folder that the sandbox opens.
delete process.env.GIT_DIR;

const APP = dirname(dirname(fileURLToPath(import.meta.url)));
const MODS = new URL("../mods/", import.meta.url);

// ---- the host

const isWritable = (path) => { try { accessSync(path, constants.W_OK); return true; } catch { return false; } };

function exec(cmd, args = [], { cwd, on, timeout = 30000 } = {}) {
  if (on) return Promise.reject(new Error("The phone shows this computer only."));
  // Runway runs specflow's script from a folder that every agent can write. For a panel of Herdr's own
  // folder this process can write the mods, which run without a sandbox: then the specs stay unread.
  if (args[0]?.endsWith("/validate_spec.py") && isWritable(APP)) return Promise.reject(new Error("The specs are not read here."));
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { cwd, timeout, maxBuffer: 64 * 1024 * 1024 }, (e, stdout, stderr) => {
      if (e && typeof e.code !== "number") reject(new Error(e.killed ? `${cmd} took too long` : e.message));
      else resolve({ code: e?.code ?? 0, stdout, stderr });
    });
  });
}

function read(path) {
  try { return readFileSync(path, "utf8"); } catch (e) { if (e.code === "ENOENT") return null; throw e; }
}

// Only over the text that was read, as in the app: an agent's newer text is never replaced.
function write(path, text, expected) {
  if (read(path) !== expected) throw new Error("The file changed meanwhile. Look again.");
  // Other bytes were read as U+FFFD: to write them back would lose them everywhere in the file.
  if (expected !== null && !isUtf8(readFileSync(path))) throw new Error("This file is not UTF-8. Change it on the computer.");
  const temp = join(dirname(path), `.pocket-${process.pid}.tmp`);
  try {
    writeFileSync(temp, text, expected === null ? {} : { mode: statSync(path).mode });
  } catch (e) {
    throw e.code === "EPERM" ? new Error("The phone may only read this folder. Change it on the computer.") : e;
  }
  renameSync(temp, path);
}

globalThis.pocketHost = {
  exec, home: homedir, appHome: () => APP, shared: () => undefined, checking: () => true,
  readTextFile: async (path, { on } = {}) => { if (on) throw new Error("The phone shows this computer only."); return read(path); },
  writeTextFile: async (path, text, expected) => write(path, text, expected),
};
// The functions of a panel that it keeps to itself. strunk: a line added at load time, because
// moving them to a module of their own edits panels that PRD 00009 has open. pocket.test.mjs fails
// if one goes away.
const LENT = { "runway/main.js": ["buildCards"], "ship-it/data.js": ["prTask"], "tab-notes/main.js": ["commit", "commits", "put", "tidy", "today"] };
const HOST = ["herdr", "gpui-kit", "gpui-base"];

// A host module with just the names that the importing file asks for.
function standIn(host, importer) {
  const wanted = [...readFileSync(fileURLToPath(importer), "utf8").matchAll(/import\s*\{([^}]*)\}\s*from\s*"([^"]+)"/g)]
    .filter((m) => m[2] === host).flatMap((m) => m[1].split(",")).map((n) => n.trim().split(/\s+as\s+/)[0]).filter(Boolean);
  return [...new Set(wanted)].map((n) => (host === "herdr"
    ? `export const ${n} = globalThis.pocketHost.${n} ?? (() => { throw new Error("${n} is not there on the phone"); });`
    : `export const ${n} = class {};`)).join("\n") || "export {};";
}

registerHooks({
  resolve: (name, context, next) => (HOST.includes(name)
    ? { url: `data:text/javascript,${encodeURIComponent(standIn(name, context.parentURL))}`, shortCircuit: true }
    : next(name, context)),
  load(url, context, next) {
    if (!url.startsWith(MODS.href) || !url.endsWith(".js")) return next(url, context);
    const source = readFileSync(fileURLToPath(url), "utf8");
    const lent = (LENT[url.slice(MODS.href.length)] ?? []).filter((n) => !new RegExp(`export (?:async )?(?:function|const) ${n}\\b`).test(source));
    return { format: "module", shortCircuit: true, source: lent.length ? `${source}\nexport { ${lent.join(", ")} };\n` : source };
  },
});
const mod = (path) => import(new URL(path, MODS));

// ---- shared by the screens

const AGENTS = ["claude", "codex", "copilot", "kiro", "pi"].map((key) => ({ key, name: key, run: [key] }));
const everyone = (task) => Object.fromEntries(AGENTS.map((a) => [a.key, task]));
const plain = (text, look) => ({ text, ...(look ? { look } : {}) });
const head = (text) => plain(text, "head");
// A question before something that cannot be taken back. It starts on a row that does nothing, so
// that an Enter which was meant for the screen before does no harm.
const sure = (title, notes, rows) => ({ title, notes, rows, at: 0 });
const s = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const nothing = (title, text) => ({ title, notes: [], rows: [plain(text, "dim")] });
const failed = (r, what) => { if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim() || `${what} failed`); return r; };

// ---- Plan

const sumOf = (text) => createHash("sha256").update(text ?? "").digest("hex").slice(0, 16);

async function planHere() {
  const [P, N] = await Promise.all([mod("tab-notes/plan.js"), mod("tab-notes/main.js")]);
  const at = await P.locate(process.cwd());
  return { P, N, at, text: at && read(at.file) };
}

const stepText = (r) => `${"  ".repeat(Math.ceil(r.indent / 3))}${r.done ? "✓" : r.here ? "►" : "·"} ${r.label} ${r.text}${r.details?.trim() ? " …" : ""}`;
const stepLook = (r) => (r.here ? "now" : r.done ? "dim" : undefined);

const isEmpty = (text) => !text?.trim();
const numberOf = (r) => r.label.replace(/[.)]$/, "");
// The lines of the steps that hold this line, the outermost first.
function around(P, text, line) {
  const rows = P.parse(text), out = [];
  for (let i = line - 1, indent = rows[line]?.indent ?? 0; i >= 0 && indent > 0; i--) {
    if (rows[i].blank || rows[i].indent >= indent) continue;
    indent = rows[i].indent;
    if (rows[i].step) out.unshift(i);
  }
  return out;
}
// The person, 2026-12-24: the play icon of the panel was missed here. So each open step has it on a key.
function runOf(P, at, text, line) {
  const rows = P.parse(text), outer = rows[around(P, text, line)[0]], step = numberOf(outer ?? rows[line]);
  const which = `${outer ? "one sub-step of " : ""}step ${step}`; // a sub-step has a number of its own list
  return { folder: at.root, name: `☰ step-${step}`,
    task: `Work on ${which} of the worktree plan ${at.file.slice(at.root.length + 1)}:\n\n${P.content(text, line)}` };
}
// In a finished step each sub-step counts as done: a tick there would change nothing that shows.
const canTick = (P, text, r, line) => !r.done || (r.own && !around(P, text, line).some((l) => P.parse(text)[l].done));
// A step as a row of a list. `of`: the step whose screen shows it; none: the plan.
const stepRow = (P, at, text, r, line, of) => ({ text: stepText(r), look: stepLook(r), go: { view: "step", line, sum: sumOf(text) },
  ...(canTick(P, text, r, line) ? { tab: { view: "plan.toggle", line, sum: sumOf(text), of } } : {}), ...(r.done ? {} : { right: runOf(P, at, text, line) }) });

// `cursor`: the line to start on, or the step above it if that line went; none: the current step.
async function plan({ cursor } = {}) {
  const { P, N, at, text } = await planHere();
  if (!at) return nothing("Plan", "This folder is not in a project.");
  const add = { text: "+ Add a step", ask: { view: "plan.add", sum: sumOf(text) } };
  const title = `Plan · ${at.branch ?? at.root.split("/").pop()}`;
  if (!text) return { title, notes: [], rows: [plain("No plan for this checkout yet.", "dim"), add] };
  const info = await P.state(at), faults = P.lint(text);
  const all = P.outline(text).filter((r) => !r.blank), steps = all.filter((r) => r.step);
  const notes = [`${steps.filter((r) => r.done).length} of ${steps.length} done`];
  if (info?.stale) notes.push(`${s(info.behind, "commit")} since the plan changed`);
  if (info?.dirty && N.commits(at)) notes.push("not committed");
  const held = P.waits(text).length;
  if (held) notes.push(held === 1 ? "1 step waits" : `${held} steps wait`);
  const rows = all.map((r) => (r.step ? stepRow(P, at, text, r, r.line) : plain(r.text, r.head ? "head" : "dim")));
  const chosen = all.findLastIndex((r) => r.step && r.line <= cursor), now = chosen >= 0 ? chosen : all.findIndex((r) => r.here);
  if (faults.length) {
    rows.push(head(s(faults.length, "format problem")), ...faults.map((f) => plain(f, "bad")));
    if (P.repair(text) !== text) rows.push({ text: "Fix the pointer", act: { view: "plan.fix", sum: sumOf(text) } });
  }
  rows.push(add);
  return { title, notes, rows, ...(now >= 0 ? { at: now } : {}) };
}

// The text that the person saw, or no change at all: a line number says nothing about a newer text.
async function samePlan(sum) {
  const here = await planHere();
  if (!here.at || sumOf(here.text) !== sum) throw new Error("The plan changed meanwhile. Look again.");
  return here;
}

// `cursor`: the line of the details to start on, or the nearest one to press; none: the first row.
async function step({ line, sum, cursor }) {
  const { P, at, text } = await samePlan(sum);
  const rows = P.parse(text), r = rows[line];
  if (!r?.step) throw new Error("This step is gone.");
  const more = P.details(text, line);
  const act = (view, body) => ({ view, line, sum, ...body });
  const notes = [r.done ? "done" : r.here ? "the current step" : "open"], out = [];
  // A step that waits: who or what it waits for, and its check on a key. The row shows the
  // command, so the person reads it before the key that runs it.
  const wait = P.waits(text).find((w) => w.line === line), runs = Boolean(wait?.check) && !wait.hand && !wait.unfit;
  if (wait) {
    notes.push(`waits for ${wait.who}`);
    if (!runs && !wait.hand) notes.push(wait.unfit ? `the wait check does not run: it ${wait.unfit}` : "no wait check");
  }
  if (!r.done) out.push({ text: "Run it with an agent", start: runOf(P, at, text, line) });
  // Not the first row, and an action, which wicket takes from no key that came too early: an
  // Enter that was meant for the screen before must not run a check or change the plan.
  if (runs) out.push({ text: `Check the wait: ${P.visible(wait.check)}`, act: act("plan.check") });
  // A check that a person makes: the next screen gives its instructions and takes the answer.
  if (wait?.hand) out.push({ text: `Check the wait: ${told(P, wait)}`, go: act("step.ask") });
  else if (wait) out.push({ text: "End the wait", act: act("plan.unwait") });
  if (canTick(P, text, r, line)) out.push({ text: r.own ? "Open it again" : "Mark it done", act: act("plan.toggle") });
  out.push({ text: "Edit the text", ask: act("plan.text", { given: r.text.trim() }) });
  if (!r.done && !r.here) out.push({ text: "Make it the current step", act: act("plan.point") });
  out.push({ text: "Add a step before it", ask: act("plan.add") });
  for (const [name, by] of [["Move it up", -1], ["Move it down", 1]]) {
    if (P.moved(text, line, by).line !== line) out.push({ text: name, act: act("plan.move", { by }) });
  }
  out.push({ text: "Delete it", go: act("step.delete") });
  out.push(plain(""), plain(r.text, r.done ? "dim" : "now"));
  // Enter on a line of the details changes that line. A step below this one has its own screen.
  let start;
  if (more) {
    more.split("\n").forEach((l, i) => {
      const sub = rows[line + 1 + i];
      out.push(sub?.step ? stepRow(P, at, text, { ...sub, indent: sub.indent - r.indent - 1 }, line + 1 + i, line)
        : isEmpty(l) ? plain("") : { text: l, look: "plain", ask: act("plan.line", { at: i, given: l.trim(), drop: true }) });
      if (!isEmpty(l) && (start === undefined || line + 1 + i <= cursor)) start = out.length - 1;
    });
  }
  out.push({ text: "+ Add a line of details", ask: act("plan.line") });
  return { title: `Step ${numberOf(r)}`, notes, rows: out,
    ...(cursor === undefined ? {} : { at: start ?? out.length - 1 }) };
}

const told = (P, wait) => (wait.ask ? P.unhidden(wait.ask) : "no instructions in the plan, look yourself");
async function stepAsk({ line, sum }) {
  const { P, text } = await samePlan(sum), wait = P.waits(text).find((w) => w.line === line);
  if (!wait?.hand) throw new Error("This step has no check for a person.");
  return sure("Is the wait over?", [`waits for ${wait.who}`], [plain(told(P, wait)),
    { text: "Succeeded", look: "good", act: { view: "plan.unwait", line, sum } }, { text: "Not yet", act: { view: "plan.still" } }]);
}
const planStill = () => ({ said: "Still waiting", back: 1 });

async function stepDelete({ line, sum }) {
  const { P, text } = await samePlan(sum), r = P.parse(text)[line], more = P.details(text, line).split("\n").filter((l) => !isEmpty(l)).length;
  if (!r?.step) throw new Error("This step is gone.");
  return sure(`Delete step ${numberOf(r)}?`, [], [plain(r.text),
    { text: more ? `Delete it with ${s(more, "line")} below it` : "Delete it", look: "bad", act: { view: "plan.delete", line, sum } }]);
}

// The screens after a change, in the same answer: a phone should not wait for a second one. They
// replace all that the person had open, because each of those holds the sum of the older text.
// Esc goes out step by step, and each screen starts at the step that the person comes from.
const toPlan = async (cursor) => [{ request: { view: "plan", cursor }, screen: await plan({ cursor }) }];
async function toStep(P, text, line, { cursor, isAt = [] }) {
  const sum = sumOf(text), all = [...around(P, text, line), line], request = { view: "step", line, sum, cursor };
  const screen = await step(request);
  const at = [isAt].flat().map((is) => screen.rows.findIndex(is)).find((i) => i >= 0) ?? -1; // the first that is there
  return [{ request: { view: "plan", cursor: all[0] } },
    ...all.slice(0, -1).map((l, i) => ({ request: { view: "step", line: l, sum, cursor: all[i + 1] } })),
    { request, screen: at < 0 ? screen : { ...screen, at } }];
}
// To the list that shows a step: the step that holds it (`inside`), or the plan.
const toList = (P, text, inside, cursor) => (inside === undefined ? toPlan(cursor) : toStep(P, text, inside, { cursor }));

// One change of the plan, written and committed as the panel does it. `then`: the way from the new text.
async function changePlan({ sum }, said, change, then = () => toPlan()) {
  const { P, N, at, text } = await samePlan(sum);
  const next = N.tidy(change(P, N, text ?? ""));
  if (next === N.tidy(text ?? "")) throw new Error("Nothing changed.");
  await N.put(at, next, text);
  let kept = "";
  try { if (N.commits(at)) await N.commit(at); } catch (e) { kept = `, but not committed: ${e.message}`; }
  // The change is made. If an agent wrote the plan since, the person just gets the plan as it is now.
  const way = await then(next, P, text ?? "").catch(() => [{ request: { view: "plan" } }]);
  return { said: `${said}${kept}`, way };
}

// A tick on the current step goes on with the next one; any other tick stays where it is.
const planToggle = (q) => changePlan(q, "Marked", (P, N, text) => P.toggle(text, q.line, N.today()), (next, P, text) => {
  const inside = q.of ?? around(P, next, q.line).at(-1);
  const was = P.outline(text).find((r) => r.line === q.line);
  return toList(P, next, inside, inside === undefined && was?.here && P.current(next) ? undefined : q.line);
});
const planPoint = (q) => changePlan(q, "This is the current step now", (P, _N, text) => P.point(text, q.line),
  (next, P) => toList(P, next, around(P, next, q.line).at(-1), q.line));
const planFix = (q) => changePlan(q, "Fixed", (P, _N, text) => P.repair(text));
const planUnwait = (q) => changePlan(q, "The wait is ended", (P, _N, text) => P.endWait(text, q.line), (next, P) => toStep(P, next, q.line, {}));
// The wait check of a step, run once on the key of the person. It changes nothing: the answer
// says what the check shows, and the person stays on the step. An agent wrote the check, so it
// runs in the sandbox of the agents (sandbox.mjs), where wicket starts this program.
async function planCheck({ line, sum }) {
  const { P, at, text } = await samePlan(sum);
  const wait = P.waits(text).find((w) => w.line === line);
  if (!wait?.check || wait.hand || wait.unfit) throw new Error("This step has no check to run.");
  const how = route();
  const said = how.why ? `not run (${how.why})` : (await P.probe(at, wait.check, how)).text;
  return { said: `${said[0].toUpperCase()}${said.slice(1)}` };
}
const planAdd = (q) => changePlan(q, "Added", (P, _N, text) => P.add(text, String(q.text ?? ""), q.line),
  (next, P) => (q.line === undefined ? toPlan(P.outline(next).findLast((r) => r.step)?.line)
    : toList(P, next, around(P, next, q.line).at(-1), q.line)));
const planText = (q) => changePlan(q, "Changed", (P, _N, text) => P.retitle(text, q.line, String(q.text ?? "")),
  (next, P) => toStep(P, next, q.line, { isAt: (r) => r.ask?.view === "plan.text" }));
const planDelete = (q) => changePlan(q, "Deleted", (P, _N, text) => P.remove(text, q.line),
  (next, P, text) => toList(P, next, around(P, text, q.line).at(-1), q.line));

// One line of the details: a new text, no text (the line goes), or without `at` a line more. Not
// through `redetail`: it writes every line anew, and a tab or a blank line of the others would change.
const planLine = (q) => changePlan(q, "Changed", (P, _N, text) => {
  const lines = text.split("\n"), typed = String(q.text ?? "").trim(), had = P.details(text, q.line);
  const first = q.line + 1, count = had ? had.split("\n").length : 0;
  if (q.at !== undefined) {
    if (!(q.at >= 0 && q.at < count)) throw new Error("This line is gone.");
    const old = lines[first + q.at];
    lines.splice(first + q.at, 1, ...(typed ? [/^\s*/.exec(old)[0] + typed + /\s*$/.exec(old)[0]] : []));
    return lines.join("\n");
  }
  if (!count) return P.redetail(text, q.line, typed);
  // Below the last line, as deep as the outermost of them. A line with `>>>` has its indent behind it.
  const rows = P.parse(text).slice(first, first + count), depth = Math.min(...rows.filter((r) => !r.blank).map((r) => r.indent));
  const like = lines.slice(first, first + count).find((l, i) => rows[i].indent === depth && !/^\s*>>>/.test(l));
  lines.splice(first + count, 0, (like ? /^\s*/.exec(like)[0] : " ".repeat(depth)) + typed + (lines[q.line].endsWith("\r") ? "\r" : ""));
  return lines.join("\n");
}, (next, P) => toStep(P, next, q.line, q.at === undefined ? { isAt: (r) => r.ask?.view === "plan.line" && r.ask.at === undefined }
  : { cursor: q.line + 1 + q.at }));

// It stays on the step, so it can go on up or down; the words say where it is now.
function planMove(q) {
  let to = q.line;
  const by = q.by < 0 ? -1 : 1;
  return changePlan(q, "Moved", (P, _N, text) => { const m = P.moved(text, q.line, by); to = m.line; return m.text; }, async (next, P) => {
    const me = P.parse(next)[to].indent, above = P.parse(next).slice(0, to).findLast((r) => r.step && r.indent <= me);
    const way = await toStep(P, next, to, { isAt: [(r) => r.act?.view === "plan.move" && r.act.by === by, (r) => r.act?.view === "plan.move"] });
    way.at(-1).screen.notes.push(above && above.indent === me ? `now after: ${above.text}` : "now the first");
    return way;
  });
}

// ---- Runway

async function cardsHere() {
  const [R, M] = await Promise.all([mod("runway/read.js"), mod("runway/main.js")]);
  const snap = await R.snapshot(process.cwd(), null);
  return { R, snap, cards: snap ? await M.buildCards(snap) : [] };
}

const isWaiting = (c) => c.group === "prd" && (c.wait?.kind === "waits" || c.wait?.kind === "held");
const GROUPS = [["PRDs", (c) => c.group === "prd" && !isWaiting(c)], ["Specs", (c) => c.group === "spec"],
  ["Ideas", (c) => c.group === "idea"], ["Waiting", isWaiting], ["Parked", (c) => c.group === "parked"]];
const factsOf = (c) => [c.stage, c.detail, c.wait?.label, c.main ? null : c.checkout.split("/").pop()].filter(Boolean);

async function runway() {
  const { snap, cards } = await cardsHere();
  if (!snap) return nothing("Runway", "This folder is not in a repository.");
  const rows = GROUPS.flatMap(([name, holds]) => {
    const mine = cards.filter(holds);
    return mine.length ? [head(`${name} (${mine.length})`), ...mine.map((c) => ({
      text: `${c.number} ${c.title} · ${factsOf(c).join(" · ")}`, look: name === "Waiting" || name === "Parked" ? "dim" : undefined,
      go: { view: "card", id: c.id, checkout: c.checkout } }))] : [];
  });
  return { title: `Runway · ${snap.repo}`, notes: [], rows: rows.length ? rows : [plain("Nothing waits here.", "dim")] };
}

// `startOf(agent)`: how start.js or lane.js starts this agent. Gives one row for each way to start,
// and the reason of each agent that cannot take the first way.
function startRows(card, label, flow, startOf, plainOf) {
  const all = AGENTS.map((a) => ({ a, start: startOf(a) }));
  const row = (text, list) => (list.length ? [{ text, start: { folder: card.checkout, name: `${card.number} ${label.split(":")[0].split(",")[0]}`,
    tasks: Object.fromEntries(list.map(({ a, start }) => [a.key, start.task])) } }] : []);
  const gated = all.filter(({ start }) => start.gated);
  const direct = plainOf ? AGENTS.map((a) => ({ a, start: plainOf(a) })) : all.filter(({ start }) => !start.gated);
  const tips = [...new Set(gated.filter(({ start }) => start.disabled).map(({ start }) => start.tip))];
  return [...row(flow ? `${label}, with ${flow}` : label, gated.filter(({ start }) => !start.disabled)), ...tips.map((t) => plain(t, "dim")),
    ...row(plainOf ? `${label}, directly` : `${label}, with another agent`, direct)];
}

async function card(q) {
  const [{ R, snap, cards }, S, L] = await Promise.all([cardsHere(), mod("runway/start.js"), mod("runway/lane.js")]);
  const c = cards.find((c) => c.id === q.id && c.checkout === q.checkout);
  if (!c) throw new Error("This item moved. Look again.");
  let { wait } = c, notes = factsOf(c);
  if (q.check && wait?.kind === "check") {
    // As the Build button does: the PRD's own command, once, in its checkout.
    const r = await exec("/bin/sh", ["-c", wait.command], { cwd: c.checkout, timeout: 60000 });
    notes = [...notes.filter((n) => n !== wait.label), r.code === 0 ? "ready" : "not ready: its check failed"];
    wait = r.code === 0 ? null : { kind: "waits" };
  }
  const env = { on: null, pick: c.pick, specflow: await R.specflowHosts(null), git: snap.git };
  const rows = [], label = S.startLabel(c), action = L.actionFor(c, c.fm, { specflow: c.config });
  if (action?.kind === "agent") {
    rows.push(...startRows(c, action.label, action.task.startsWith("/specflow:") ? "specflow" : "", (a) => S.actionStartFor(action, c, a, env)));
  } else if (action?.disabled) rows.push(plain(action.tip, "dim"));
  else if (action) rows.push({ text: "Un-park: back to the backlog", act: { view: "unpark", id: c.id, checkout: c.checkout } });
  if (label && c.kind === "prd" && wait?.kind === "check") rows.push({ text: `${label}: check first if it is ready`, go: { ...q, check: true } });
  else if (label && !(c.kind === "prd" && (wait?.kind === "waits" || wait?.kind === "held"))) {
    rows.push(...startRows(c, label, c.kind === "spec" ? "specflow" : "autopilot", (a) => S.startFor(c, a, env), (a) => S.plainStartFor(c, a)));
  }
  if (c.reason) rows.push(plain(c.reason, "bad"));
  if (c.chips.length) rows.push(plain(c.chips.map((x) => `${x.type} ${x.label}`).join(" · "), "dim"));
  rows.push(plain(""));
  const text = (read(c.file) ?? "The file is gone.").replace(/^---\n[^]*?\n---\n+/, "");
  return { title: c.number, notes, rows, text };
}

async function unpark({ id, checkout }) {
  const { cards } = await cardsHere();
  const c = cards.find((c) => c.id === id && c.checkout === checkout && c.group === "parked" && c.kind === "prd");
  if (!c) throw new Error("This item moved. Look again.");
  const to = c.file.replace("/prds/hold/", "/prds/backlog/");
  if (read(to) !== null) throw new Error("It is in the backlog already. Nothing moved.");
  failed(await exec("mkdir", ["-p", dirname(to)]), "mkdir"); // git keeps no empty folder
  failed(await exec("mv", ["-n", "--", c.file, to]), "mv");
  if (read(c.file) !== null || read(to) === null) throw new Error("The file did not move.");
  return { said: `${c.number} is in the backlog`, back: 1 };
}

// ---- Ship

const GHX = join(APP, "bin/ghx");
const HOW = { squash: "Squash and merge", merge: "Merge", rebase: "Rebase and merge" };
const isOpen = (t) => !t.resolved;

async function shipHere() {
  const [D, B] = await Promise.all([mod("ship-it/data.js"), mod("ship-it/blocked.js")]);
  const git = await D.gitFacts(process.cwd(), null);
  if (!git) return { D, B, git };
  const found = await D.prFacts(git.root, null, D.PR_DETAIL), pr = found.kind === "ok" ? found.pr : null;
  const [checks, threads, base] = await Promise.all([pr ? D.checks(git.root, null) : null, pr ? D.threads(git.root, null, pr).catch(() => []) : [], D.baseRef(git.root, null, pr)]);
  return { D, B, git, found, pr, checks: checks ?? [], threads, base };
}

// Why the pull request cannot merge now, or null.
function blockOf({ B, pr, checks }) {
  if (pr.state !== "OPEN") return pr.state === "MERGED" ? "already merged" : "the pull request is closed";
  return pr.isDraft ? "a draft: mark it ready for review first" : B.mergeBlock(pr, checks);
}

const countsOf = (D, checks) => {
  const t = D.tally(checks);
  return [[t.fail + t.cancel, "failed"], [t.pending, "running"], [t.pass, "passed"], [t.skipping, "skipped"]].filter(([n]) => n).map(([n, w]) => `${n} ${w}`).join(", ");
};

async function ship() {
  const here = await shipHere(), { D, git, found, pr, checks, threads, base } = here;
  if (!git) return nothing("Ship", "This folder is not in a repository.");
  const title = `Ship · ${git.repo}`;
  const work = [git.dirty ? s(git.dirty, "uncommitted file") : "clean", git.ahead ? `${git.ahead} to push` : null, git.behind ? `${git.behind} to pull` : null,
    git.upstream || git.detached ? null : "not pushed yet"].filter(Boolean).join(", ");
  const notes = [git.branch ?? `detached at ${git.sha}`, work], rows = [];
  if (found.kind === "unavailable") rows.push(plain(`Pull request: ${found.reason}`, "bad"));
  if (found.kind === "none") {
    const isBase = [(base ?? "").replace(/^origin\//, ""), "main", "master"].includes(git.branch);
    rows.push(plain("No pull request for this branch.", "dim"));
    if (found.remote !== false && !git.detached && !isBase) {
      const origin = (await exec("git", ["remote", "get-url", "origin"], { cwd: git.root })).stdout;
      if (/bitbucket\.org|gitlab/.test(origin)) rows.push(plain("Create it on the computer: this host needs the web form.", "dim"));
      else rows.push({ text: "Create a pull request", start: { folder: git.root, name: "Create PR", tasks: everyone(D.prTask(git.branch)) } });
    }
  }
  if (pr) {
    const block = blockOf(here), review = D.reviewLook(pr.reviewDecision), open = threads.filter(isOpen).length, state = D.prLook(pr).label;
    rows.push({ text: `#${pr.number} ${state}: ${pr.title}`, look: "now", go: { view: "pr" } });
    if (checks.length) rows.push({ text: `Checks: ${countsOf(D, checks)}`, look: checks.some((c) => c.bucket === "fail" || c.bucket === "cancel") ? "bad" : undefined, go: { view: "checks" } });
    if (threads.length) rows.push({ text: `Review threads: ${open} open of ${threads.length}`, look: open ? "warn" : "dim", go: { view: "threads" } });
    if (review) rows.push(plain(`Review: ${review.label}`));
    if (!block) rows.push({ text: `Ship: merge into ${pr.baseRefName}`, look: "good", go: { view: "ship.ask" } });
    else if (pr.state === "MERGED" && git.worktree) rows.push({ text: "Clean up: remove this worktree and its branch", go: { view: "cleanup.ask" } });
    else rows.push(plain(`Cannot ship: ${block}`, "dim"));
  }
  return { title, notes, rows };
}

async function prOf() {
  const here = await shipHere();
  if (!here.pr) throw new Error("No pull request for this branch.");
  return here;
}

async function pr() {
  const { D, pr } = await prOf(), said = (list, at) => (list ?? []).filter((x) => x.body?.trim()).flatMap((x) => [`# ${x.author?.login ?? "ghost"}, ${D.ago(x[at])}`, x.body, ""]);
  return { title: `#${pr.number}`, notes: [`${s(pr.changedFiles, "file")}, +${pr.additions} -${pr.deletions}`, `${pr.headRefName} into ${pr.baseRefName}`],
    rows: [plain(pr.title, "now"), plain(pr.url, "dim"), plain("")],
    text: [pr.body?.trim() || "No description.", "", ...said(pr.reviews, "submittedAt"), ...said(pr.comments, "createdAt")].join("\n") };
}

async function checks() {
  const { D, checks } = await prOf(), order = ["fail", "cancel", "pending", "pass", "skipping"];
  const look = { fail: "bad", cancel: "bad", pending: "warn", pass: "good", skipping: "dim" };
  const word = { fail: "failed", cancel: "cancelled", pending: "running", pass: "passed", skipping: "skipped" };
  return { title: "Checks", notes: [countsOf(D, checks)], rows: [...checks].sort((a, b) => order.indexOf(a.bucket) - order.indexOf(b.bucket)).flatMap((c) => [
    plain(`${word[c.bucket] ?? c.bucket}: ${[c.workflow, c.name].filter(Boolean).join(" / ")}`, look[c.bucket]),
    ...(look[c.bucket] === "bad" ? [c.description, c.link].filter(Boolean).map((t) => plain(`  ${t}`, "dim")) : [])]) };
}

async function threads() {
  const { D, threads } = await prOf(), sorted = [...threads].sort((a, b) => Number(a.resolved) - Number(b.resolved));
  return { title: "Review threads", notes: [`${threads.filter(isOpen).length} open`], rows: sorted.flatMap((t) => [
    plain(`${t.path}:${t.line ?? t.originalLine ?? "?"}${t.resolved ? " (resolved)" : ""}`, t.resolved ? "dim" : "head"),
    ...t.comments.flatMap((c) => [plain(`${c.author}, ${D.ago(c.createdAt)}`, "dim"), ...c.body.split("\n").map((l) => plain(l, t.resolved ? "dim" : undefined))]), plain("")]) };
}

// What the person must know before a merge.
function warningsOf({ D, git, pr, checks, threads }) {
  const t = D.tally(checks), open = threads.filter(isOpen).length;
  return [t.fail + t.cancel ? `${s(t.fail + t.cancel, "check")} failing` : null, t.pending ? `${s(t.pending, "check")} still running` : null,
    { CHANGES_REQUESTED: "changes requested", REVIEW_REQUIRED: "not approved yet" }[pr.reviewDecision], open ? s(open, "open thread") : null,
    git.dirty ? `${s(git.dirty, "file")} not committed` : null, git.ahead ? `${s(git.ahead, "commit")} not pushed` : null].filter(Boolean);
}

async function shipAsk() {
  const here = await prOf(), { git, pr } = here, block = blockOf(here);
  if (block) throw new Error(`Cannot ship: ${block}`);
  const r = await exec(GHX, ["repo", "view", "--json", "squashMergeAllowed,mergeCommitAllowed,rebaseMergeAllowed"], { cwd: git.root }).catch(() => null);
  let allowed = {};
  try { allowed = JSON.parse(r?.stdout || "{}"); } catch { /* the default below */ }
  const method = allowed.squashMergeAllowed !== false ? "squash" : allowed.mergeCommitAllowed ? "merge" : "rebase";
  const warn = warningsOf(here);
  return sure(`Ship #${pr.number}?`, [`${pr.headRefName} into ${pr.baseRefName}`], [plain(pr.title), ...warn.map((w) => plain(`Note: ${w}`, "warn")),
    { text: `${HOW[method]} #${pr.number}`, look: "good", act: { view: "ship.merge", number: pr.number, sha: pr.headRefOid, base: pr.baseRefName, method, warn } }]);
}

// Exactly what the person saw, maybe hours ago: the same commit and base, and no newer reason to wait.
async function shipMerge({ number, sha, base, method, warn }) {
  const here = await prOf(), block = blockOf(here);
  if (block) throw new Error(`Cannot ship: ${block}`);
  if (!HOW[method] || !sha || here.pr.number !== number || here.pr.headRefOid !== sha || here.pr.baseRefName !== base || String(warningsOf(here)) !== String(warn))
    throw new Error("The pull request changed meanwhile. Look again.");
  failed(await exec(GHX, ["pr", "merge", String(number), `--${method}`, "--match-head-commit", sha], { cwd: process.cwd(), timeout: 60000 }), "The merge");
  return { said: `#${number} is merged`, back: 1 };
}

// The sandbox keeps some files from agents, such as .claude/settings.json. Git would remove the
// remote branch and its record of the worktree first, and then stop at such a file.
async function checkRemovable(root) {
  // By name, as the sandbox does: access() follows a link, and git lists no empty folder.
  const named = failed(await exec("find", [root, "(", "-path", "*/.claude/hooks", "-o", "-path", "*/.claude/settings*.json", "-o", "-name", ".codex",
    "-o", "-name", ".mcp.json", ")", "-print", "-quit"]), "find").stdout.trim();
  if (named) throw new Error(`Clean up on the computer: the phone may not remove ${named.slice(root.length + 1)}.`);
  const files = failed(await exec("git", ["ls-files", "-z", "--cached", "--others"], { cwd: root }), "git ls-files").stdout.split("\0");
  const kept = ["", ".git", ...files].find((f) => {
    try { accessSync(join(root, f), constants.W_OK); return false; } catch (e) { return e.code === "EPERM"; }
  });
  if (kept !== undefined) throw new Error(`Clean up on the computer: the phone may not remove ${kept || root}.`);
}

async function cleanupAsk() {
  const { git, pr } = await prOf();
  if (!git.worktree || pr.state !== "MERGED") throw new Error("Only a merged worktree can be cleaned up.");
  await checkRemovable(git.root);
  return sure(`Clean up #${pr.number}?`, [], [plain(git.root),
    { text: "Remove the worktree and its branch", look: "bad", act: { view: "cleanup", near: true, number: pr.number, sha: pr.headRefOid, branch: pr.headRefName } },
    plain(`Branch ${pr.headRefName}, here and on the remote. Uncommitted work or new commits stop it. The merged tip stays recoverable.`, "dim")]);
}

async function cleanup({ number, sha, branch, terminals }) {
  const C = await mod("ship-it/cleanup.js"), { git } = await shipHere(), target = { root: git.root, on: null, number };
  const first = await C.cleanupPlan(exec, GHX, target);
  if (first.sha !== sha || first.branch !== branch) throw new Error("The checkout changed. Look again.");
  if (!Array.isArray(terminals) || !terminals.some((t) => t.own)) throw new Error("The space of this worktree is not known.");
  await C.checkTerminals(exec, first.root, null, terminals);
  const fresh = await C.cleanupPlan(exec, GHX, target);
  if (["sha", "branch", "main", "remoteUrl", "remoteRef"].some((k) => fresh[k] !== first[k])) throw new Error("The checkout changed during the cleanup.");
  await checkRemovable(fresh.root);
  process.chdir(fresh.main); // the folder of this process goes away
  const done = await C.removeCheckout(exec, fresh);
  return { said: done.warning || `Removed. Recovery: ${done.recovery}`, close: true };
}

// ----

const VIEWS = { plan, step, "step.ask": stepAsk, "plan.still": planStill, "step.delete": stepDelete, "plan.toggle": planToggle, "plan.text": planText, "plan.line": planLine,
  "plan.move": planMove, "plan.delete": planDelete, "plan.point": planPoint, "plan.fix": planFix, "plan.add": planAdd, "plan.unwait": planUnwait, "plan.check": planCheck,
  runway, card, unpark, ship, pr, checks, threads, "ship.ask": shipAsk, "ship.merge": shipMerge, "cleanup.ask": cleanupAsk, cleanup };

let answer;
try {
  const request = JSON.parse(readFileSync(0, "utf8"));
  if (!Object.hasOwn(VIEWS, request.view)) throw new Error(`No panel "${request.view}"`);
  process.chdir(request.folder);
  answer = await VIEWS[request.view](request);
} catch (e) {
  answer = { error: String(e?.message || e) };
}
process.stdout.write(`${JSON.stringify(answer)}\n`);
