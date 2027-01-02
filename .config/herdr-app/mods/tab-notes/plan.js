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
const STAMP = /\bDONE(?: \d{4}-\d{2}-\d{2}\b[^]*|[.!]?\s*)$/;
// The text of a step without its DONE stamp and the blanks before it. The blanks are cut after
// the match: a pattern that starts with them looks from each blank of a long run of blanks.
const unstamp = (text) => { const found = STAMP.exec(text); return found ? text.slice(0, found.index).trimEnd() : text; };
// A step that waits says so at the end of its line: `(waiting for <who or what>)`. One line of
// its details, `Wait check: <command>`, holds the command that tells if the wait is over.
// The readers below go over a line once: a plan comes from agents and from cloned repos, and a
// long line must not hold up the panel, which reads the plan at each draw.
const WAITS = /^\(waiting for\s$/i;
const CHECK = /^wait check:[ \t]*([^]*)$/i;
// The wait of a step line, or null: `who` or what it waits for, and `title`, the text before the
// wait. The wait is the parenthesis that closes the line, so `(waiting for B (the second one))`
// is one wait, and `Ask (waiting for A) to confirm (see 12)` has none: lint reports its words.
function waitAt(text) {
  const line = text.trimEnd();
  if (!line.endsWith(")")) return null;
  let depth = 0, open = -1;
  for (let i = line.length - 1; i >= 0; i--) {
    if (line[i] === ")") depth++;
    else if (line[i] === "(" && --depth === 0) { open = i; break; }
  }
  if (open < 0 || !WAITS.test(line.slice(open, open + 13))) return null;
  const who = oneLine(line.slice(open + 13, -1));
  return who ? { who, title: line.slice(0, open).trimEnd() } : null;
}
// The text without its code spans: in a span, words are a quote. A span opens with a run of
// backticks and ends at the next run of the same length; a run with no partner is text.
function spanless(text) {
  const runs = [], mark = /`+/g;
  for (let m; (m = mark.exec(text));) runs.push({ at: m.index, size: m[0].length });
  // The next run of the same length, for each run: one pass from the end.
  const seen = new Map(), partner = [];
  for (let i = runs.length - 1; i >= 0; i--) { partner[i] = seen.get(runs[i].size) ?? -1; seen.set(runs[i].size, i); }
  let out = "", from = 0;
  for (let a = 0; a < runs.length; a++) {
    const b = partner[a];
    if (b < 0) continue;
    out += text.slice(from, runs[a].at);
    from = runs[b].at + runs[b].size;
    a = b;
  }
  return out + text.slice(from);
}
// A check that a person makes, `ask: <instructions>`: no command can see the end of the wait, so
// the person follows the instructions and says if it succeeded. It is no command and never runs.
const ASK = /^ask:\s*([^]*)$/i;
const told = (check) => ASK.exec(check ?? "")?.[1] ?? null;
// A check of `false` is the older form of it, with no instructions.
const HAND = /^(?:\/usr\/bin\/|\/bin\/)?false$/;
// The command of a check line. A code span of Markdown is taken out of its backticks: the same
// run of backticks at both ends, and no run of that length between them. Backticks alone, in
// two equal runs, are an empty span: no command.
function bare(written) {
  const text = written.trim();
  let fence = 0, tail = 0;
  while (text[fence] === "`") fence++;
  if (fence === text.length) return fence % 2 ? text : "";
  while (text[text.length - 1 - tail] === "`") tail++;
  if (!fence || fence !== tail) return text;
  const inner = text.slice(fence, text.length - fence);
  return (inner.match(/`+/g) ?? []).some((run) => run.length === fence) ? text : inner.trim();
}
// A person reads a check before the click that runs it. So a check that runs is one short line
// of the ASCII characters that print (a blank to "~"). Each other character can deceive the eyes:
// a control character, a mark that takes no room, a turn of the writing direction, a blank that
// sh reads as a letter (`ok # note; cmd` with such blanks runs cmd), a letter of another script
// that looks like a Latin one. A list of the bad ones is never complete, so the good ones are
// listed. null: the check can run; else what is wrong with it.
export const CHECK_MAX = 300;
export function unfit(command) {
  return command.length > CHECK_MAX ? `is longer than ${CHECK_MAX} characters` : /[^ -~]/.test(command) ? "holds a character that is not printable ASCII" : null;
}
const coded = (c) => `<U+${c.codePointAt(0).toString(16).toUpperCase().padStart(4, "0")}>`;
// A check as text for the eyes: each character that a check must not hold shows as its code
// (one code for the two halves of a character above U+FFFF), and a long check is cut.
export function visible(command) {
  return (command.length > CHECK_MAX ? `${command.slice(0, CHECK_MAX)} ...` : command).replace(/[\ud800-\udbff][\udc00-\udfff]|[^ -~]/g, coded);
}
// Other words of a plan, and what a command wrote, as text for a terminal or the panel: letters
// of each script stay, and a control character or a hidden character shows as its code. No
// escape sequence passes (each control character is on the list); a hidden one can be missing.
const HIDDEN = /[\u0000-\u001f\u007f-\u00a0\u00ad\u034f\u061c\u115f\u1160\u1680\u17b4\u17b5\u180b-\u180f\u2000-\u200f\u2028-\u202f\u205f-\u206f\u2800\u3000\u3164\ufe00-\ufe0f\ufeff\uffa0]|\udb40[\udc00-\uddef]/g;
export const unhidden = (text) => text.replace(HIDDEN, coded);
// A command as a code span: Markdown shows it as written, also with `*`, `_` or backticks in it.
function span(command) {
  const fence = "`".repeat(Math.max(0, ...(command.match(/`+/g) ?? []).map((run) => run.length)) + 1);
  return /^`|`$/.test(command) ? `${fence} ${command} ${fence}` : fence + command + fence;
}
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
// so a fence that was not closed cannot hide the steps after it. The rest of the line is any
// character: with `.`, a line that ends with a carriage return was no fence, and a long run of
// marks before it was tried at each of its lengths.
const FENCE = /^(\s*)(`{3,}|~{3,})([^]*)$/;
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
// A line without each `>>>` behind its marker (`2. >>> >>> text` has two). A run of them goes in
// one pass, whatever blanks stand between them, so a long run costs no pass for each `>>>`; a
// second pass takes those behind the box. A space or a tab behind a `>>>` goes with it, and each
// other blank stays (a carriage return).
const STRAYS = /^(\s*(?:>>>\s*)?(?:\d+(?:[a-z]*\.|\))|[-*+])\s+(?:\[[ xX]\]\s+)?)((?:>>>\s*)+)/;
const unstray = (line) => {
  while (STRAYS.test(line)) line = line.replace(STRAYS, (_all, before, run) => before + run.replace(/>>>[ \t]*/g, ""));
  return line;
};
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
// A step that waits has `waits` (who or what it waits for). `checks` are the lines of its details
// that hold a wait check, and such a line has `check` (its command). A check line belongs to the
// nearest step that it is indented under; with no such step it is an `orphan`.
export function parse(text) {
  const lines = text.split("\n"), code = fenced(lines), rows = lines.map((line, i) => shape(line, code[i])), above = [];
  let top = 0;
  for (const [i, row] of rows.entries()) {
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
    if (row.step) {
      row.checks = [];
      const wait = waitAt(row.text);
      if (wait) row.waits = wait.who;
    } else if (!row.code && !row.head && CHECK.test(row.text)) {
      row.check = bare(CHECK.exec(row.text)[1]);
      const owner = above.findLast((r) => r.step);
      if (owner) owner.checks.push(i); else row.orphan = true;
    }
    above.push(row);
  }
  if (!rows.some((r) => r.here)) {
    const at = rows.findIndex((r) => r.step && !r.done);
    if (at >= 0) {
      rows[at].here = true;
      const stop = end(rows, at);
      for (let i = at; i < stop; i++) if (!rows[i].blank) rows[i].current = true;
    }
  }
  return rows;
}

// The current step as one line (`3. Drain the backlog`), or null when no step is open.
export function current(text) {
  const row = parse(text).find((r) => r.here);
  return row ? (row.step ? `${row.label} ${row.text}` : row.text).trim() : null;
}

// The panel, pager and runner must agree on which lines declare work. A fenced example is prose.
export function runnerLines(details) {
  const found = { run: [], check: [], agent: [], profile: [], parallel: [] };
  let fence = null;
  for (const line of details.split("\n")) {
    const mark = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (mark && !fence) { fence = mark; continue; }
    if (fence) { if (mark && mark[0] === fence[0] && mark.length >= fence.length) fence = null; continue; }
    const [, key, value] = /^(run|check|agent|profile|parallel):[ \t]*(.*)$/.exec(line) ?? [];
    if (key) found[key].push(value.trim().replace(/^`(.*)`$/, "$1").trim());
  }
  return found;
}

// The runner and the single-step picker read the same model instructions.
export function stepModels({ agent, profile, run }) {
  if (agent.length > 1 || profile.length > 1 || (agent.length && profile.length))
    throw new Error('use only one "agent:" or "profile:" line');
  if (agent.length) {
    const [key, model, effort, ...rest] = agent[0].split(/\s+/);
    if (!["claude", "codex", "kiro", "copilot", "pi"].includes(key) || !/^\w[\w.[\]/:-]*$/.test(model ?? "")
      || !["low", "medium", "high", "xhigh"].includes(effort) || rest.length)
      throw new Error('has an unknown "agent:" value: write "agent: codex gpt-6.2-sol medium"');
    return { agent: { agent: key, model, effort } };
  }
  if (!profile.length) return {};
  if (!["local", "light", "standard", "deep"].includes(profile[0]) || /^prd\s/.test(run[0]))
    throw new Error('use "profile: local", "light", "standard" or "deep" on a session step only');
  return { profile: profile[0] };
}

export function parallel(details) {
  const [line] = runnerLines(details).parallel;
  if (line === undefined) return null;
  const [name, ...paths] = line.split(/\s+/);
  return { name, paths };
}

// Literal files or directories, including on case-insensitive filesystems. No glob or pathspec.
export const covers = (path, file) => file === path || file.startsWith(path + "/");
const overlaps = (a, b) => covers(a, b) || covers(b, a);
const validPath = (p) => p.split("/").every((s) => /^[\w.-]+$/.test(s) && ![".", "..", ".git"].includes(s))
  && !overlaps(p, PM + "/plans");

function parallelFaults(text) {
  const groups = new Map(), faults = [];
  const all = outline(text).filter((row) => row.step);
  const here = all.findIndex((row) => row.here);
  for (const [i, row] of all.entries()) {
    const group = parallel(row.details);
    if (!group || row.done) continue;
    const { name, paths } = group, { run, check, parallel: lines } = runnerLines(row.details);
    const fault = (why) => faults.push(`line ${row.line + 1}: parallel: ${why}`);
    if (!groups.size && here > i) fault("keep >>> on or before the first open group member");
    if (lines.length !== 1 || !/^[a-z][a-z0-9-]{0,31}$/.test(name) || !paths.length || !paths.every((p) => validPath(p.toLowerCase()))) {
      fault("use one group name and relative file or directory paths outside plans/");
      continue;
    }
    if (row.wait || run.length !== 1 || run[0] !== "session" || check.length !== 1 || !check[0] || unfit(check[0]) || /\/autopilot:run-autopilot\b/.test(row.text)) {
      fault("use run: session and one check: command, without a PRD or a wait");
    }
    const earlier = groups.get(name) ?? [];
    if (earlier.length && earlier.at(-1).i !== i - 1) fault(`keep the steps of ${name} together`);
    for (const path of paths) {
      const other = earlier.find((x) => x.paths.some((p) => overlaps(p.toLowerCase(), path.toLowerCase())));
      if (other) fault(`${path} overlaps line ${other.line}`);
    }
    groups.set(name, [...earlier, { i, paths, line: row.line + 1 }]);
  }
  for (const [name, rows] of groups) if (rows.length === 1) faults.push(`line ${rows[0].line}: parallel: ${name} needs at least two open steps`);
  return faults;
}

// What breaks the format, one sentence for each fault, [] for a sound plan. The pager counts
// faults. The Notes panel uses the sentences for its tooltip and the Ask agent button.
// The lines of a code fence are not judged. ponytail: a list line of the details that starts
// with `>>>` or `[-]` on purpose, outside a fence, is reported too.
export function lint(text, { models = true } = {}) {
  const lines = text.split("\n"), rows = parse(text), out = [], { had, keep } = strays(lines, rows), stray = new Set(had);
  lines.forEach((line, i) => {
    if (rows[i].code) return;
    if (stray.has(i)) {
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
  // A step that waits names its check, and a check belongs to a step that waits. A finished step
  // is not judged: its wait ended with it.
  rows.forEach((r, i) => {
    if (r.blank || r.code || r.done) return;
    if (r.orphan) out.push(`line ${i + 1}: "Wait check:" belongs in the details of a step that waits`);
    if (!r.step) return;
    const at = r.checks.map((j) => j + 1);
    if (CHECK.test(r.text)) return out.push(`line ${i + 1}: "Wait check:" is a line of the details of a step: write it without a list marker`);
    // The words before the end of the line are no wait. In a code span they are a quote
    // ("skip each step that says `(waiting for ...)`").
    const title = r.waits === undefined ? r.text : waitAt(r.text).title;
    if (/\(waiting for\b/i.test(title) && /\(waiting for\b/i.test(spanless(title))) {
      // A line that ends with ")" and has no wait: the name is empty, its parentheses do not pair,
      // or another parenthesis closes the line.
      out.push(r.waits !== undefined ? `line ${i + 1}: the line says "(waiting for" before its end too: keep one "(waiting for <who or what>)", at the end`
        : r.text.trimEnd().endsWith(")") ? `line ${i + 1}: end the line with "(waiting for <who or what>)": a name, and one ")" for each "(" in it`
          : `line ${i + 1}: write "(waiting for <who or what>)" at the end of the line of the step`);
    }
    if (r.waits === undefined) {
      if (at.length) out.push(`line ${at[0]}: "Wait check:" belongs to a step whose line ends with "(waiting for <who or what>)"`);
    } else if (!at.length) out.push(`line ${i + 1}: a step that waits needs the line "Wait check: <command>" in its details (exit 0: the wait is over), or "Wait check: ask: <instructions>" when only a person can check it`);
    else if (at.length > 1) out.push(`lines ${at.join(", ")}: a step has one "Wait check:" line (join commands with "&&")`);
    else if (!rows[r.checks[0]].check) out.push(`line ${at[0]}: "Wait check:" needs a command, or "ask: <instructions>" when only a person can check it`);
    else if (told(rows[r.checks[0]].check) === "") out.push(`line ${at[0]}: "Wait check: ask:" needs instructions: what the person looks at, and what shows that the wait is over`);
    else if (told(rows[r.checks[0]].check) === null && unfit(rows[r.checks[0]].check)) out.push(`line ${at[0]}: the wait check ${unfit(rows[r.checks[0]].check)}: write one short command in printable ASCII characters (longer work goes in a script that the check calls)`);
  });
  if (models && /\b(agent|profile):/.test(text)) for (const row of outline(text)) {
    if (!row.step || row.done) continue;
    try { stepModels(runnerLines(row.details)); }
    catch (e) { out.push('line ' + (row.line + 1) + ': ' + e.message); }
  }
  return text.includes("parallel:") ? out.concat(parallelFaults(text)) : out;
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
    lines[i] = me.prefix.replace(/\[[xX]\]/, "[ ]") + unstamp(me.text);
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
  const pad = pads.reduce((a, b) => (width(b) < width(a) ? b : a), pads[0] ?? ""), cols = width(pad);
  return { block, pad, text: block.map((l) => cut(l, cols)).join("\n") };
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
  return [unstamp(me.text).trim(), details(text, i)].filter(Boolean).join("\n\n");
}

// The wait of an open step, or null when it does not wait: `who` or what it waits for, its `check`
// command (null: none is written) on line `at`, and `title`, the text of the step without the
// words of the wait. `hand`: a person makes the check, and `ask` holds the instructions (null: the
// plan has none). `unfit`: why a command never runs (see unfit above), else null.
function waitOf(rows, i) {
  const row = rows[i];
  if (!row?.step || row.done || row.waits === undefined) return null;
  const at = row.checks[0] ?? -1, check = (at >= 0 && rows[at].check) || null, ask = told(check);
  return { who: row.waits, check, at, hand: ask !== null || HAND.test(check ?? ""), ask: ask || null, unfit: check && ask === null ? unfit(check) : null, title: waitAt(row.text).title };
}

// Each open step that waits, in the order of the plan: its line, its label and its wait.
export function waits(text) {
  const rows = parse(text);
  return rows.flatMap((row, i) => { const wait = waitOf(rows, i); return wait ? [{ line: i, label: row.label, ...wait }] : []; });
}

// Makes an open step wait: its line ends with `(waiting for <who>)`, and the check is the first
// line of its details. A wait that the step has is replaced. The command exits 0 when the wait
// is over; `ask: <instructions>` when only a person can see that, written as text and not as a
// code span. Nothing is written for a name that would not be read back as the wait (a
// parenthesis with no partner).
export function setWait(text, i, who, command) {
  const lines = text.split("\n"), rows = parse(text), me = rows[i];
  const name = oneLine(who ?? "").replace(/^waiting for\s+/i, ""), check = flat(command ?? "");
  if (!me?.step || me.done || !name || !check) return text;
  const said = `${waitAt(me.text)?.title ?? me.text.trimEnd()} (waiting for ${name})`;
  if (waitAt(said)?.who !== name) return text;
  const { pad } = below(lines, rows, i);
  for (const j of [...me.checks].reverse()) lines.splice(j, 1);
  lines[i] = me.prefix + said;
  lines.splice(i + 1, 0, `${pad || " ".repeat(me.indent + me.marker.length + 1)}Wait check: ${told(check) === null ? span(check) : check}`);
  return lines.join("\n");
}

// Ends the wait of a step: the words leave its line, and the check leaves its details.
export function endWait(text, i) {
  const lines = text.split("\n"), me = parse(text)[i];
  if (!me?.step || (me.waits === undefined && !me.checks.length)) return text;
  for (const j of [...me.checks].reverse()) lines.splice(j, 1);
  lines[i] = me.prefix + (waitAt(me.text)?.title ?? me.text.trimEnd());
  return lines.join("\n");
}

// The plan as an overview: the rows outside the steps, and each step once, with `line` (its
// index in the text), its `details` and its `wait`. A step that holds the pointer in a sub-step
// is current.
export function outline(text) {
  const lines = text.split("\n"), rows = parse(text), out = [];
  for (let i = 0; i < rows.length; i++) {
    const row = { ...rows[i], line: i };
    out.push(row);
    if (!row.step) continue;
    const stop = end(rows, i);
    row.details = below(lines, rows, i).text;
    row.wait = waitOf(rows, i);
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

// A wait check gets 30 seconds, as the eligibility check of a PRD does.
export const WAIT_MS = 30000;

// What the result of a wait check says: `over`, and the words for it. Exit code 0: the wait is
// over. Each other result leaves the step waiting: another exit code, a command that did not
// start, no answer in time. `result`: what exec gave, or what it threw (`threw`): a thrown value
// never ends a wait, whatever it holds.
export function verdict(result, threw = false) {
  const code = threw ? undefined : result?.code;
  if (code === 0) return { over: true, text: "the wait is over" };
  // What the command wrote goes to the panel and to a terminal: its hidden characters show as codes.
  const said = unhidden(oneLine(String((typeof code === "number" ? result.stderr : result?.message ?? (typeof result === "string" ? result : "")) ?? "")).slice(0, 160));
  const why = typeof code === "number" ? `exit ${code}` : "no result";
  return { over: false, text: `still waiting (${why}${said ? `: ${said}` : ""})` };
}

// What a check gets of the environment of its caller: where things are, how text is written, and
// the ways of the agents to GitHub and to herdr-core (a folder, a command, a socket: no secret
// itself, because `ps` shows these values). Nothing else passes, so no login token of the
// launcher or of the person is in the environment of a command that an agent wrote. The sandbox
// decides what the command can read: a file that an agent can read, the check can read too.
const KEEP = "HOME USER LOGNAME SHELL PATH TMPDIR LANG LC_ALL LC_CTYPE TZ TERM GH_CONFIG_DIR GIT_SSH_COMMAND HERDR_SOCKET_PATH MISE_EXEC_AUTO_INSTALL XDG_CONFIG_HOME XDG_DATA_HOME XDG_CACHE_HOME XDG_STATE_HOME";
// For sh, with the root of the checkout as $1 and the check as $2: go to the root, then run the
// check with `sh -c` in an environment of the KEEP names alone. A check never runs in a process
// that has a controlling terminal: `/dev/tty` would be the terminal of the person who started
// it. plan.mjs starts each command in a session of its own, wicket starts pocket.mjs in one, and
// the app has none when the Dock starts it. The sandbox decides what a check can open by a path.
const RUN = [
  'cd "$1" || exit',
  "check=$2",
  'if (: </dev/tty) 2>/dev/null || (: >/dev/tty) 2>/dev/null; then echo "not run: this command has a terminal, and a check must not get one" >&2; exit 126; fi',
  "set --",
  `for name in ${KEEP}; do eval "if [ \\"\\\${$name+set}\\" ]; then set -- \\"\\$@\\" \\"$name=\\$$name\\"; fi"; done`,
  'exec /usr/bin/env -i "$@" /bin/sh -c "$check"',
].join("; ");

// Runs a wait check in the root of the checkout, and says what it shows. The caller says where:
// `through`: the sandbox launcher of the agents (run-agent). An agent writes the plan, and the
//   app runs outside the sandbox of the agents, so the panel never runs a check with the rights
//   of the person. The launcher starts in a folder with no repo: before its sandbox is up it
//   asks git for the project folder, and git runs what the config of a repo names.
// `direct`: in this process, for a caller that is in the sandbox already.
// With neither, and for a check that a person cannot read (unfit), nothing runs. Nothing runs
// either through a launcher whose path is not absolute or holds "=": env would read such a word
// as a variable, and start the check with no launcher.
// `timeout`: the time a check gets, in ms.
export function probe(plan, command, { through = null, direct = false, timeout = WAIT_MS } = {}) {
  const stop = unfit(command) ? `the check ${unfit(command)}` : !through && !direct ? "no sandbox launcher was named"
    : through && !/^\/[^=]*$/.test(through) ? "the path of the sandbox launcher cannot be used" : null;
  if (stop) return Promise.resolve({ over: false, text: `still waiting (not run: ${stop})` });
  // No shell reads the root or the check as code before the sandbox: they are arguments of sh.
  const args = ["-c", RUN, "sh", plan.root, command];
  return Promise.resolve().then(() => (through
    ? exec("/usr/bin/env", ["GIT_DIR=/dev/null", through, "/bin/sh", ...args], { cwd: "/var/empty", timeout })
    : exec("/bin/sh", args, { cwd: plan.root, timeout })))
    .then((result) => verdict(result), (e) => verdict(e, true));
}

// What an agent is told about its plan: the lines that break the format (`problems`, from lint),
// and that commits came after the plan last changed (`stale`). One line of text: a terminal
// takes a line break for Enter and would send the words in parts. A plan outside git (this home)
// is not committed. `unsaved`: the plan has edits that no commit holds; with no other fault, the
// agent is asked to commit only.
export function nudge(plan, problems = [], stale = true, unsaved = false) {
  const name = `The worktree plan ${plan.file}`, rule = 'the "Worktree plan" rule in AGENTS.md';
  if (!problems.length && !stale && unsaved) return `${name} has changes that no commit holds. Commit it with the message "docs(plan): update worktree plan".`;
  const how = 'tick finished steps ("[x]"; without a box: "DONE <date>" at the end of the line), start the line of the current step with >>> (">>> 2. text", never "2. >>> text"), check the PRDs that the plan names against prds/, match every Runway item to an open step that closes it, add missing steps within scope, report counts and the reason for each exception, add follow-ups as steps, verify each step that waits with "node ~/.config/herdr-app/bin/plan.mjs waits"';
  const commit = plan.git === false ? "" : " Then commit it.";
  if (!problems.length) return `${name} is older than HEAD. Update it as ${rule} says: ${how}.${commit} If the plan is still correct, say so and change nothing.`;
  return oneLine(`${name} breaks its format: ${problems.join("; ")}. Fix these lines as ${rule} says.${stale ? ` The plan is also older than HEAD: ${how}.` : ""}${commit}`);
}
