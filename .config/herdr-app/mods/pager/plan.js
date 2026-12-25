// The worktree plan: where its file is, what its lines mean, and how fresh it is.
// mods/pager/plan.js is a byte-for-byte copy, because a mod cannot import from another mod's
// folder. Edit this file, then copy it there: node --test mods/tab-notes/plan.test.mjs compares them.
import { exec } from "herdr";

export const PM = "docs/dev/project-management";
// A line: its indent, `>>>`, a list marker or heading marks, a checkbox, and the text.
const PARTS = /^(\s*)(>>>\s*)?((?:#{1,6}|\d+(?:[a-z]*\.|\))|[-*+])\s+)?(\[[ xX]\](?:\s+|$))?([^]*)$/;
// Breaks of the format, for lint: a box with no marker before it, and a box that is neither
// `[ ]` nor `[x]`. STRAY below is the third. A bad box is `[]`, one sign (`[-]`), a box with
// more blanks (`[x ]`, `[  ]`) or a box with no blank behind it (`[x]Run`): PARTS reads each of
// them as text, so the step that the author ticked stays open. `[x](link)` and `[1]` are text.
const BARE_BOX = /^\s*(?:>>>\s*)?\[[ xX]?\](?:\s|$)/;
const BAD_BOX = /^\s*(?:>>>\s*)?(?:\d+(?:[a-z]*\.|\))|[-*+])\s+(?:\[[^\]\w\s]?\](?:\s|$)|\[[ xX]\](?=[^\s(\[])|\[(?:\s{2,3}|\s+[xX]\s*|[xX]\s+)\])/;
// A step is marked done with `DONE <date>`, or with DONE at the end of its line. The word inside
// a sentence ("mark the PRD DONE in the tracker") finishes nothing.
const DONE = /\bDONE(?: \d{4}-\d{2}-\d{2}\b|[.!]?\s*$)/;
const STAMP = /\s*\bDONE(?: \d{4}-\d{2}-\d{2}\b[^]*|[.!]?\s*)$/;
// Takes the pointer off a line. Text that starts with `>>>` is not a pointer and stays.
const unmark = (line) => (shape(line).here ? line.replace(/^(\s*)>>>(\s*)/, (_m, before, after) => before + after.slice(1)) : line);
// `>>>` behind the marker of a step, with the indent, the marker and the box before it. It is
// text, not the pointer: lint reports it, repair moves it, and it is shown as written. The line
// can have the pointer too (`>>> 2. >>> text`).
const STRAY = /^(\s*(?:>>>\s*)?(?:\d+(?:[a-z]*\.|\))|[-*+])\s+(?:\[[ xX]\]\s+)?)>>>[ \t]*/;
// The text of a step for Markdown, which draws a leading `>>>` as three quotes, one inside the
// other (the person, 2026-12-13: "I saw verticals"). One `>` stays a quote of the author.
export const literal = (text) => text.replace(/^>{3,}/, (marks) => "\\>".repeat(marks.length));
// The lines of a code fence, with its two fence lines, are text: a `>>> ` prompt or a `- ` there is
// no pointer and no step. One flag for each line. A fence ends at a line of the same marks alone,
// at least as many: a `~~~` inside a ``` block ends nothing, and neither does "```js". A fence in
// the details of a step also ends where the details end (a line with less indent than the fence),
// so a fence that was not closed cannot hide the steps after it.
const FENCE = /^(\s*)(`{3,}|~{3,})(.*)$/;
function fenced(lines) {
  let open = null;
  return lines.map((line) => {
    const [, lead, mark, rest] = FENCE.exec(line) ?? [];
    if (open && line.trim() && width(/^\s*/.exec(line)[0]) < open.indent) open = null;
    if (!open) {
      if (mark) open = { mark, indent: width(lead) };
      return Boolean(mark);
    }
    if (mark && mark[0] === open.mark[0] && mark.length >= open.mark.length && !rest.trim()) open = null;
    return true;
  });
}
// Details as Markdown for the overview: without the pointer of a sub-step, and with each other
// `>>>` as written (behind a marker, or a Python prompt). A code block stays as it is: Markdown
// shows it as written, and an escape would show its backslashes.
export function unpointed(details) {
  const lines = details.split("\n"), code = fenced(lines);
  return lines.map((line, i) => (code[i] ? line
    : line.replace(/^(\s*)>>>\s?(?=(?:\d+(?:[a-z]*\.|\))|[-*+])\s)/, "$1").replace(STRAY, (_all, before) => `${before}\\>\\>\\> `)
      .replace(/^(\s*)(>{3,})/, (_all, lead, marks) => lead + "\\>".repeat(marks.length)))).join("\n");
}
// A line without each `>>>` behind its marker (`2. >>> >>> text` has two).
const unstray = (line) => { while (STRAY.test(line)) line = line.replace(STRAY, "$1"); return line; };
// Puts the pointer on a line. A `>>>` behind its marker was meant as the pointer and goes.
const mark = (line) => unstray(line).replace(/^\s*/, "$&>>> ");
const oneLine = (text) => text.replace(/\s+/g, " ").trim();
// A typed text as one line: a line break becomes one blank, and the blanks inside stay (a command).
const flat = (text) => text.replace(/\s*\n\s*/g, " ").trim();
// The width of an indent in columns: a tab goes to the next multiple of four, as in Markdown.
const width = (pad) => [...pad].reduce((n, c) => (c === "\t" ? n + 4 - (n % 4) : n + 1), 0);
// A line without its first `cols` columns of indent. The indent that stays is written as blanks:
// a tab would change its width at its new place.
function cut(line, cols) {
  const lead = /^[ \t]*/.exec(line)[0];
  return " ".repeat(Math.max(0, width(lead) - cols)) + line.slice(lead.length);
}

// feature/x -> <root>/docs/dev/project-management/plans/next-feature-x.md; no branch -> next.md.
export const planPath = (root, branch) => `${root}/${PM}/plans/next${branch ? `-${branch.replaceAll("/", "-")}` : ""}.md`;

// One line -> its parts; `prefix + text` is the line. `>>>` starts the line of the current step.
// One space after it belongs to the mark, and more spaces are indent: `>>>    1. x` is as deep
// as `   1. x`. `1. >>> x` is not the pointer (the person, 2026-12-13): agents wrote it to keep
// the list a list in Markdown. Its `>>>` is text, and lint reports the line.
// `code`: the line is in a code fence, so all of it behind the indent is text.
function shape(line, code = false) {
  if (!line.trim()) return { blank: true };
  let [, lead, arrow = "", tag = "", box = "", text] = code ? [line, /^\s*/.exec(line)[0], "", "", "", line.trimStart()] : PARTS.exec(line);
  // Indented text that starts with `>>>` is text (a Python prompt in the details of a step).
  if (arrow && lead && (!tag || tag[0] === "#")) [text, arrow, tag, box] = [arrow + tag + box + text, "", "", ""];
  const head = tag[0] === "#", marker = head ? "" : tag.trim();
  const own = !code && (/x/i.test(box) || (!head && DONE.test(text)));
  const here = Boolean(arrow);
  return { indent: width(lead) + Math.max(0, arrow.length - 4), marker, text, head, step: Boolean(marker), box: Boolean(box),
    prefix: lead + arrow + tag + box, here, current: here, own, done: own, code };
}

// The line after the last line of the block of row i: the row and the lines indented below it.
function end(rows, i) {
  let last = i + 1;
  for (let j = i + 1; j < rows.length; j++) {
    if (rows[j].blank) continue;
    if (rows[j].indent <= rows[i].indent) break;
    last = j + 1;
  }
  return last;
}

// One row for each line. A step is a list line: `own` says its box is ticked or it has DONE,
// `label` is its written number, or its place in the list for a bullet. `here` marks the current
// step: the `>>>` line, else the first open step. Lines below a step share its `current` and `done`.
export function parse(text) {
  const lines = text.split("\n"), code = fenced(lines), rows = lines.map((line, i) => shape(line, code[i])), above = [];
  let top = 0;
  for (const row of rows) {
    if (row.blank) continue;
    while (above.length && above.at(-1).indent >= row.indent) above.pop();
    const parent = above.at(-1);
    if (row.head && !parent) top = 0;
    row.kids = 0;
    // A suffixed label is extra: it must not change the numbers of the bullets below it.
    if (/[a-z]/.test(row.marker)) row.label = row.marker;
    else if (row.step) {
      const place = parent ? ++parent.kids : ++top;
      row.label = /\d/.test(row.marker) ? row.marker : `${place}.`;
    }
    row.current ||= Boolean(parent?.current);
    row.done ||= Boolean(parent?.done);
    above.push(row);
  }
  if (!rows.some((r) => r.here)) {
    const at = rows.findIndex((r) => r.step && !r.done);
    if (at >= 0) {
      rows[at].here = true;
      for (let i = at; i < end(rows, at); i++) if (!rows[i].blank) rows[i].current = true;
    }
  }
  return rows;
}

// The current step as one line (`3. Drain the backlog`), or null when no step is open.
export function current(text) {
  const row = parse(text).find((r) => r.here);
  return row ? (row.step ? `${row.label} ${row.text}` : row.text).trim() : null;
}

// What breaks the format, one sentence for each fault, [] for a sound plan. The pager counts
// faults. The Notes panel uses the sentences for its tooltip and the Ask agent button.
// The lines of a code fence are not judged. ponytail: a list line of the details that starts
// with `>>>` or `[-]` on purpose, outside a fence, is reported too.
export function lint(text) {
  const lines = text.split("\n"), rows = parse(text), out = [], { had, keep } = strays(lines, rows);
  lines.forEach((line, i) => {
    if (rows[i].code) return;
    if (had.includes(i)) {
      // The sentence asks for what repair does, so an agent that obeys leaves a sound plan.
      const [, before] = STRAY.exec(line), marker = `${oneLine(before.replace(/^\s*(?:>>>\s*)?/, ""))} `;
      out.push(i !== keep ? `line ${i + 1}: remove the ">>>" behind "${marker}" (there it is text, not the pointer)`
        : `line ${i + 1}: write ">>> ${marker}text", not "${marker}>>> text" (">>>" goes before the marker${/^\s/.test(line) ? ", keep the indent" : ""})`);
    } else if (BARE_BOX.test(line)) out.push(`line ${i + 1}: a box needs a list marker before it: write "- [ ] text"`);
    else if (BAD_BOX.test(line)) out.push(`line ${i + 1}: the box must be "[ ]" or "[x]", with one blank behind it`);
  });
  // Without `>>>` the first open step has `here` too: only a written pointer counts.
  const pointed = rows.flatMap((r, i) => (r.here && /^\s*>>>/.test(lines[i]) ? [i] : []));
  for (const i of pointed) {
    if (!rows[i].step) out.push(`line ${i + 1}: ">>>" must stand before a step, and a step is a list line ("1. text", "- [ ] text")`);
    else if (rows[i].done) out.push(`line ${i + 1}: ">>>" stands on a finished step: put it before the current open step, or remove it`);
  }
  if (pointed.length > 1) out.push(`lines ${pointed.map((i) => i + 1).join(", ")}: only one line can start with ">>>"`);
  return out;
}

// The lines with a `>>>` behind the marker (`had`), the text without those `>>>` (`clean`), and
// the one of the lines that takes the pointer (`keep`). Such a line was meant as the current
// step: the first of them that is an open step takes the pointer, unless the plan has a written
// pointer already. Open is judged without the `>>>`: `- >>> [x] a` is a finished step.
function strays(lines, rows) {
  const had = lines.flatMap((line, i) => (STRAY.test(line) && !rows[i].code ? [i] : []));
  const pointed = rows.some((r, i) => r.here && /^\s*>>>/.test(lines[i]));
  const clean = lines.map((line, i) => (rows[i].code ? line : unstray(line))).join("\n"), now = parse(clean);
  return { had, clean, keep: pointed ? undefined : had.find((i) => now[i].step && !now[i].done) };
}

// Puts each `>>>` from behind the marker of a step where it belongs (the Fix button of the panel).
export function repair(text) {
  const { had, clean, keep } = strays(text.split("\n"), parse(text));
  return !had.length ? text : keep === undefined ? clean : point(clean, keep);
}

// Where line `i` of `base` is in `fresh`, a newer text of the same file: the line of the same step
// (or other line), if its source and the lines below it are as they were. -1: it changed, it is
// gone, or equal ones came or went, so nobody can tell which one it is. The pointer is no part of
// a step: an agent that moves `>>>` onto the step does not change it.
export function follow(base, i, fresh) {
  const blocks = (text) => {
    const lines = text.split("\n"), rows = parse(text);
    return rows.map((r, j) => (r.blank ? "" : `${r.step ? "step" : r.code ? "code" : "line"}\n${[unmark(lines[j]), ...lines.slice(j + 1, end(rows, j))].join("\n")}`));
  };
  const was = blocks(base), all = (list) => list.flatMap((b, j) => (b === was[i] ? [j] : []));
  const before = all(was), after = all(blocks(fresh));
  return was[i] && before.length === after.length ? after[before.indexOf(i)] : -1;
}

// The functions below change one step and return the new text. `i` is the index of its line.

// Ticks a step (its box, else `DONE <date>`) or opens it again. A tick on the current step moves
// `>>>` to the next open step of the same list; none there: no `>>>` stays, and the first open
// step is the current one. A step that is opened again takes `>>>` back from a later step.
export function toggle(text, i, date) {
  const lines = text.split("\n"), rows = parse(text), me = rows[i];
  if (!me?.step) return text;
  if (me.own) {
    lines[i] = me.prefix.replace(/\[[xX]\]/, "[ ]") + me.text.replace(STAMP, "");
    const open = lines.join("\n"), now = parse(open);
    // Not inside a finished step: its sub-steps stay finished with it.
    return !now[i].done && now.findLastIndex((r) => r.here) > i ? point(open, i) : open;
  }
  // The pointer can stand on a sub-step: the step is the current one then, and its tick takes `>>>` along.
  const stop = end(rows, i), mine = rows.slice(i, stop).some((r) => r.here);
  for (let j = i + 1; j < stop; j++) if (rows[j].here) lines[j] = unmark(lines[j]);
  lines[i] = unmark(me.box ? me.prefix.replace("[ ]", "[x]") + me.text : `${lines[i].trimEnd()} DONE ${date}.`);
  for (let j = stop; mine && j < rows.length; j++) {
    const row = rows[j];
    if (row.blank || row.indent > me.indent) continue;
    if (row.indent < me.indent) break;
    if (!row.step || row.done) continue;
    lines[j] = mark(unmark(lines[j]));
    break;
  }
  return lines.join("\n");
}

// Makes a step the current one: `>>>` stands before it and nowhere else.
export function point(text, i) {
  const rows = parse(text);
  if (!rows[i]?.step) return text;
  return text.split("\n").map((line, j) => (rows[j].code ? line : j === i ? mark(unmark(line)) : unmark(line))).join("\n");
}

// New text for one line. Its indent, `>>>`, marker and box stay as they are.
export function retitle(text, i, body) {
  const lines = text.split("\n"), me = parse(text)[i], clean = flat(body);
  if (!me || me.blank || !clean) return text;
  // A box typed before the text of a step that has none would tick it: it stays text.
  lines[i] = me.prefix + (me.step && !me.box && /^\[[ xX]\](?:\s|$)/.test(clean) ? "\\" : "") + clean;
  return lines.join("\n");
}

// Labels that read in order (the person, 2026-12-25: "4b then 4a then 4" is confusing). In a list
// with written numbers each number is the place of its step, counted from the first one. A list
// with bullets has no numbers to keep, so a suffixed marker there ("4a.") becomes a bullet.
export function tidy(text) {
  const lines = text.split("\n"), rows = parse(text), lists = [], open = [];
  rows.forEach((row, i) => {
    if (row.blank || row.code) return;
    while (open.length && open.at(-1).indent > row.indent) open.pop();
    if (row.head && !row.indent) open.length = 0;
    if (!row.step) return;
    if (!(open.at(-1)?.indent === row.indent)) {
      const list = { indent: row.indent, at: [] };
      open.push(list);
      lists.push(list);
    }
    open.at(-1).at.push(i);
  });
  for (const { at } of lists) {
    const first = at.findIndex((i) => /\d/.test(rows[i].marker));
    if (first < 0) continue;
    const counted = at.some((i) => /^\d+[.)]$/.test(rows[i].marker)), start = parseInt(rows[at[first]].marker, 10);
    at.forEach((i, place) => {
      const { marker, prefix, text: body } = rows[i];
      if (!/\d/.test(marker)) return;
      const next = counted ? marker.replace(/\d+[a-z]*/, String(start + place - first)) : "-";
      lines[i] = prefix.replace(marker, next) + body;
    });
  }
  return lines.join("\n");
}

// Insert a sibling before the given line, else append like the last outer step. No list: `- [ ]`.
export function add(text, body, before) {
  const clean = flat(body), lines = text.split("\n"), rows = parse(text);
  if (!clean) return text;
  if (before !== undefined) {
    const target = rows[before];
    if (!target?.step) return text;
    lines.splice(before, 0, `${" ".repeat(target.indent)}${target.marker} ${target.box ? "[ ] " : ""}${clean}`);
    return tidy(lines.join("\n"));
  }
  const depth = Math.min(...rows.filter((r) => r.step).map((r) => r.indent));
  const at = rows.findLastIndex((r) => r.step && r.indent === depth), last = rows[at];
  if (!last) return `${text.trimEnd()}${text.trim() ? "\n" : ""}- [ ] ${clean}\n`;
  const marker = last.marker.replace(/\d+/, (n) => Number(n) + 1);
  lines.splice(end(rows, at), 0, `${" ".repeat(depth)}${marker} ${last.box ? "[ ] " : ""}${clean}`);
  return tidy(lines.join("\n"));
}

// The lines below row i that belong to it, the indent that they share, and them without it.
function below(lines, rows, i) {
  const block = lines.slice(i + 1, end(rows, i));
  const pads = block.filter((l) => l.trim()).map((l) => /^\s*/.exec(l)[0]);
  const pad = pads.reduce((a, b) => (width(b) < width(a) ? b : a), pads[0] ?? "");
  return { block, pad, text: block.map((l) => cut(l, width(pad))).join("\n") };
}

// The details of a step: the lines indented below it, without that indent. They hold what the
// step needs, such as the prompt for its session.
export function details(text, i) {
  const rows = parse(text);
  if (!rows[i] || rows[i].blank) return "";
  return below(text.split("\n"), rows, i).text;
}

// New details for a step. Each line goes below the step, indented like the old details, else
// under the text of the step: no line of the details can become a step of the outer list.
export function redetail(text, i, body) {
  const lines = text.split("\n"), rows = parse(text), me = rows[i];
  if (!me?.step) return text;
  const { block, pad } = below(lines, rows, i), under = pad || " ".repeat(me.indent + me.marker.length + 1);
  const fresh = body.replace(/^(?:[ \t]*\n)+/, "").trimEnd();
  // The blanks at the end of a line stay: two of them are a line break in Markdown.
  lines.splice(i + 1, block.length, ...(fresh ? fresh.split("\n").map((l) => (l.trim() ? under + l : "")) : []));
  return lines.join("\n");
}

// A step as text to paste into a session: its line without the marks, then its details.
export function content(text, i) {
  const me = parse(text)[i];
  if (!me || me.blank) return "";
  return [me.text.replace(STAMP, "").trim(), details(text, i)].filter(Boolean).join("\n\n");
}

// The plan as an overview: the rows outside the steps, and each step once, with `line` (its
// index in the text) and its `details`. A step that holds the pointer in a sub-step is current.
export function outline(text) {
  const lines = text.split("\n"), rows = parse(text), out = [];
  for (let i = 0; i < rows.length; i++) {
    const row = { ...rows[i], line: i };
    out.push(row);
    if (!row.step) continue;
    const stop = end(rows, i);
    row.details = below(lines, rows, i).text;
    row.here ||= rows.slice(i + 1, stop).some((r) => r.here);
    row.current ||= row.here;
    i = stop - 1;
  }
  return out;
}

// Removes a line and the lines indented below it.
export function remove(text, i) {
  const lines = text.split("\n"), rows = parse(text);
  if (!rows[i] || rows[i].blank) return text;
  lines.splice(i, end(rows, i) - i);
  return lines.join("\n");
}

// Moves a step, with the lines below it, before the step above it (by < 0) or after the step
// below it. Written numbers stay in their places: the two steps trade them.
export const shift = (text, i, by) => moved(text, i, by).text;

// The same move, with the line where the step is after it.
export function moved(text, i, by) {
  const lines = text.split("\n"), rows = parse(text), me = rows[i];
  if (!me?.step) return { text, line: i };
  let j = by < 0 ? i - 1 : end(rows, i);
  if (by < 0) while (j >= 0 && (rows[j].blank || rows[j].indent > me.indent)) j--;
  else while (j < rows.length && rows[j].blank) j++;
  if (!rows[j]?.step || rows[j].indent !== me.indent) return { text, line: i };
  const [a, b] = by < 0 ? [j, i] : [i, j];
  const upper = lines.slice(a, end(rows, a)), gap = lines.slice(end(rows, a), b), lower = lines.slice(b, end(rows, b));
  if (/\d/.test(rows[a].marker) && /\d/.test(rows[b].marker)) {
    upper[0] = rows[a].prefix.replace(rows[a].marker, rows[b].marker) + rows[a].text;
    lower[0] = rows[b].prefix.replace(rows[b].marker, rows[a].marker) + rows[b].text;
  }
  lines.splice(a, end(rows, b) - a, ...lower, ...gap, ...upper);
  return { text: lines.join("\n"), line: by < 0 ? a : a + lower.length + gap.length };
}

const sh = (script, args, cwd, on) =>
  exec("sh", ["-c", script, "sh", ...args], { cwd, on }).then((r) => (r.code === 0 ? r.stdout : null), () => null);

// The git checkout that holds $PWD, with its branch on a second line. Outside git: the nearest
// folder with the project-management tree (a subtree of the bare dotfiles repo, like this home).
const WHERE = `t=$(git rev-parse --show-toplevel 2>/dev/null) && { printf '%s\\n%s' "$t" "$(git branch --show-current)"; exit 0; }
d=$PWD; while :; do [ -d "$d/${PM}" ] && { printf %s "$d"; exit 0; }; [ "$d" = / ] && exit 1; d=$(dirname "$d"); done`;

// The plan of the checkout that holds cwd: { root, branch, git, on, file }. Null outside a project.
export async function locate(cwd, on = null) {
  const out = cwd ? await sh(WHERE, [], cwd, on) : null;
  if (!out) return null;
  const [root, branch] = out.split("\n");
  return { root, branch: branch || null, git: out.includes("\n"), on, file: planPath(root, branch) };
}

// Reads only: no index refresh, so a run never blocks a commit of an agent in the same checkout.
const STATE = `export GIT_OPTIONAL_LOCKS=0
c=$(git log -1 --format=%H -- "$1" 2>/dev/null)
if [ -n "$c" ]; then git rev-list --count "$c"..HEAD; else echo 0; fi
git status --porcelain -- "$1" 2>/dev/null | wc -l
git rev-parse HEAD 2>/dev/null || true`;

// { behind, dirty, head, stale }: commits since the plan last changed, whether the plan has
// uncommitted edits, and HEAD. Stale: commits came after a plan nobody is editing.
export async function state(plan) {
  const out = await sh(STATE, [plan.file], plan.root, plan.on);
  if (out === null) return null;
  const [behind, dirty, head] = out.split("\n").map((s) => s.trim());
  const count = (s) => Number(s) || 0;
  const info = { behind: count(behind), dirty: count(dirty) > 0, head: head || null };
  return { ...info, stale: info.behind > 0 && !info.dirty };
}

// What an agent is told about its plan: the lines that break the format (`problems`, from lint),
// and that commits came after the plan last changed (`stale`). One line of text: a terminal
// takes a line break for Enter and would send the words in parts. A plan outside git (this home)
// is not committed. `unsaved`: the plan has edits that no commit holds; with no other fault, the
// agent is asked to commit only.
export function nudge(plan, problems = [], stale = true, unsaved = false) {
  const name = `The worktree plan ${plan.file}`, rule = 'the "Worktree plan" rule in AGENTS.md';
  if (!problems.length && !stale && unsaved) return `${name} has changes that no commit holds. Commit it with the message "docs(plan): update worktree plan".`;
  const how = 'tick finished steps ("[x]"; without a box: "DONE <date>" at the end of the line), start the line of the current step with >>> (">>> 2. text", never "2. >>> text"), check the PRDs that the plan names against prds/, add follow-ups as steps';
  const commit = plan.git === false ? "" : " Then commit it.";
  if (!problems.length) return `${name} is older than HEAD. Update it as ${rule} says: ${how}.${commit} If the plan is still correct, say so and change nothing.`;
  return oneLine(`${name} breaks its format: ${problems.join("; ")}. Fix these lines as ${rule} says.${stale ? ` The plan is also older than HEAD: ${how}.` : ""}${commit}`);
}
