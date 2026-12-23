// Local addition: commands written inside a sentence.
// paths.js finds a command that has a line of its own (a `$ ` prompt, a fence, an indent).
// Agents also write "1. Approve the commit: ~/bin/warrant approve <id>. It expires ..." and
// "Run gh workflow run test.yml --repo x." Those lines start with prose, and the screen text
// (`hc read`) has no colors. A read-only observer supplies the missing boundaries.
//
// There is no list of programs, phrases or lead-in words here. The rule:
//   1. Rows that the agent wrapped are joined again (unwrapRows).
//   2. A row is cut into sentence parts at . , ; : ! ? before a space, never inside quotes
//      or a code span.
//   3. A part with a highlighted or backtick-delimited code span: the span
//      is the command when it has two words or more.
//   4. Any other part: a command can start at a lowercase word (a program by name) that has
//      an option (` -x`, ` --x`) after it, or at a path that has an option or an argument
//      with a digit after it. The command runs to the end of the part.
//   5. The person's own shell says which start is a program, and the first one wins. A
//      name: `command -v` in their interactive login shell. A path: an executable file.
// The option is what tells a command from prose: "run more tests" has a program (more) and
// no option. Not offered: a part with "…" (the agent cut it), a part whose quote never
// closes, a numbered diff row.
// With plain text alone, a command with no option and no code span is not found
// (`git status`), and prose after a command in the same part stays on it
// ("bim --update in your own terminal").
import { paintedRows, highlightedLine } from "./paint.js";

// No Herdr imports: main.js hands in `hc` and `exec`, and `node --test` runs the rest.

const NAME = /^[a-z][\w.+-]*$/, PATH = /^(?:~\/|\.{1,2}\/|\/)\S+$/, OPTION = /^--?[A-Za-z][\w-]*(?:=\S+)?$/, DIGIT = /\d/;
const WORDS = /[A-Za-z]/, DIFF_ROW = /^\s*\d+\s+[+-]/;
const LIST_ITEM = /^\s*(?:[-*•]|\d+[.)])\s/;
const BY_NAME = (program) => !PATH.test(program);
// Prints the programs that can run. By path: an executable file. By name: whatever the shell
// that runs this finds (`command -v`), except its keywords.
const IS_PROGRAM = 'for p in "$@"; do case "$p" in "~/"*) a="$HOME/${p#"~/"}";; /*|./*|../*) a="$p";; ' +
  'if|then|else|elif|fi|case|esac|for|while|until|do|done|in|function|select|time|coproc) continue;; ' +
  '*) if command -v "$p" >/dev/null 2>&1; then printf "%s\\n" "$p"; fi; continue;; esac; ' +
  'if [ -f "$a" ] && [ -x "$a" ]; then printf "%s\\n" "$p"; fi; done; exit 0';

/** The screen's rows in groups: one group for each line the agent wrote. An agent wraps
 *  prose at the pane's width (`cols`): a row is wrapped when the next row's first word did
 *  not fit beside it. Without `cols`, or when no row comes near it, every row is its own line. */
function rowGroups(text, cols) {
  const rows = String(text ?? "").split("\n").map((r) => r.trimEnd());
  // The width the agent wrapped at: its longest row of words (a rule or a box edge can be wider).
  const width = Math.max(0, ...rows.filter((r) => WORDS.test(r)).map((r) => r.length));
  if (!cols || width < cols - 8) return rows.map((r) => [r]);
  const groups = [];
  for (let i = 0; i < rows.length; i++) {
    const group = [rows[i]];
    for (let next = rows[i + 1] ?? ""; WORDS.test(rows[i]) && WORDS.test(next) && !LIST_ITEM.test(next) && rows[i].length + 1 + next.trim().split(/\s+/)[0].length > width; next = rows[i + 1] ?? "") group.push(rows[++i]);
    groups.push(group);
  }
  return groups;
}

/** The rows as the agent wrote them: the rows of a wrapped line are one line again. */
// ponytail: word wrap only. A row the terminal cut inside a word gets a space there.
export const unwrapRows = (text, cols = 0) => rowGroups(text, cols).map(([first, ...rest]) => [first, ...rest.map((r) => r.trim())].join(" "));

/** The rows that are a piece of a wrapped line (trimmed, a `$ ` or `! ` prompt taken off).
 *  None of them is a command on a line of its own: it is prose from the middle of a
 *  paragraph ("which documents the hook doctor but does not ship skills/x.py yet. When ..."),
 *  or a command that was cut. */
export const wrappedRows = (text, cols = 0) => new Set(rowGroups(text, cols).filter((group) => group.length > 1).flat().map((r) => r.trim().replace(/^[$!] /, "")));

/** A line cut into sentence parts at . , ; : ! ? before a space, but never inside quotes or
 *  a code span (`...`): { parts: [[from, to]], quoted: [per character], spans: [[from, to]] }.
 *  A quote that never closes takes the rest of the line with it: not a whole command. */
function sentenceParts(line, highlights) {
  const starts = new Map(highlights.map((span) => [span.start, span.end]));
  const parts = [], spans = [], quoted = new Array(line.length).fill(false);
  let from = 0, quote = "", opened = 0;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (!quote && starts.has(i)) {
      const end = starts.get(i);
      spans.push([i, end]);
      i = end - 1;
    } else if (quote) {
      quoted[i] = true;
      if (ch === quote) { if (ch === "`") spans.push([opened + 1, i]); quote = ""; }
    } else if (ch === "`" || (ch === "'" || ch === '"') && (i === 0 || /[\s=(]/.test(line[i - 1]))) {
      // An apostrophe inside a word ("don't") opens nothing.
      quote = ch; opened = i; quoted[i] = true;
    } else if (/[.!?;:,]/.test(ch) && (i + 1 === line.length || /\s/.test(line[i + 1]))) {
      parts.push([from, i]); from = i + 1;
    }
  }
  if (!quote) parts.push([from, line.length]);
  return { parts, quoted, spans };
}

/** Where a command can start inside a sentence, in reading order: [{ text, program, part }].
 *  The starts of one sentence part share `part`; the shell chooses among them (firstRunnable). */
export function inlineCommands(text, cols = 0, paint = "") {
  const lines = rowGroups(text, cols), painted = paintedRows(paint), out = [];
  let fenced = false;
  const standalone = lines.map((group) => {
    if (/^\s*```/.test(group[0])) { fenced = !fenced; return true; }
    return fenced || /^\s*[$!] /.test(group[0]);
  });
  let nextRow = 0;
  for (let row = 0; row < lines.length; row++) {
    const screenRow = nextRow;
    nextRow += lines[row].length;
    if (standalone[row] && lines[row].length === 1) continue; // paths.js handles these rows whole.
    const { line, spans: runs } = highlightedLine(lines[row], painted);
    // A numbered diff row (`  12 +text`): its + and - are not options, its text is a file's.
    if (DIFF_ROW.test(line)) continue;
    const highlights = standalone[row] ? [] : runs.filter(({ start, end }) => {
      const span = line.slice(start, end).trim();
      const program = span.split(/\s+/)[0];
      // Only a whole, independently colored command can mark a boundary.
      const tail = line.slice(end).trimStart();
      return !/^(?:--?\w|[|&<>\\])/.test(tail) && span.includes(" ") && (NAME.test(program) || PATH.test(program))
        && (!start || /[\s(:]/.test(line[start - 1]))
        && (end === line.length || /[\s.,;:!?)]/.test(line[end]) || /\s/.test(line[end - 1]));
    });
    const { parts, quoted, spans } = sentenceParts(line, highlights);
    parts.forEach(([a, b], k) => {
      const part = line.slice(a, b);
      if (part.includes("…")) return;
      const code = spans.filter(([s, e]) => s >= a && e <= b);
      if (code.length) {
        // The agent's own code span: the span is the command, with an option or without.
        code.forEach(([s, e], n) => {
          const span = line.slice(s, e).trim(), first = span.split(/\s+/)[0];
          if (span.includes(" ") && (NAME.test(first) || PATH.test(first))) {
            const following = line.slice(e).trimStart().match(/^[a-z]+\b/i)?.[0];
            out.push({ row: screenRow, text: span, program: first, part: `${row}:${k}:${n}`, exact: true, following, rows: lines[row] });
          }
        });
        return;
      }
      const words = [...part.matchAll(/\S+/g)].map((m) => ({ word: m[0], at: m.index, bare: !quoted[a + m.index] }));
      const option = words.findIndex((w, i) => i > 0 && w.bare && OPTION.test(w.word));
      for (let i = 0; i < words.length - 1 && (option < 0 || i < option); i++) {
        const { word, at, bare } = words[i];
        if (!bare) continue;
        const start = PATH.test(word) ? option > i || words.slice(i + 1).some((w) => DIGIT.test(w.word)) : NAME.test(word) && option > i;
        if (start) out.push({ row: screenRow, text: part.slice(at).trimEnd(), program: word, part: `${row}:${k}` });
      }
    });
  }
  return out;
}

/** One command for each sentence part: its first start whose program can run. */
// ponytail: the first, even when a prose word before the command is a program too ("which
// is why bim --version ..."). A later start would drop a real wrapper (`uv run pytest -k x`,
// `sudo install -m ...`) without a trace; a row that starts with prose is wrong in plain sight.
export function firstRunnable(found, runnable) {
  const out = [], done = new Set();
  const exact = found.filter((c) => c.exact && runnable.has(c.program));
  const proseCopies = exact.filter((c) => c.following).map((c) => c.text + " " + c.following);
  for (const c of found) {
    if (done.has(c.part) || !runnable.has(c.program)) continue;
    if (!c.exact && proseCopies.some((prefix) => c.text === prefix || c.text.startsWith(prefix + " "))) continue;
    done.add(c.part);
    out.push({ cmd: true, path: c.text, row: c.row });
  }
  return out;
}

/** The commands inside sentences on a terminal's screen whose program checks out. */
export async function inlineOnScreen(terminal, cwd, { hc, exec, screen }) {
  const [got, observation] = await Promise.all([
    hc(["get", terminal, "--json"]).catch(() => null),
    exec("timeout", ["-k", "0.2", "0.35", "hc", "attach", "--observe", terminal], { timeout: 1500 }).catch(() => null),
  ]);
  // The pane's width tells wrapped rows apart. Unknown (0): rows are read as they are.
  let cols = 0;
  try { cols = Number(JSON.parse(got?.stdout ?? "{}").cols) || 0; } catch { cols = 0; }
  const paint = [0, 124].includes(observation?.code) ? observation.stdout : "";
  const found = inlineCommands(screen, cols, paint);
  const programs = [...new Set(found.map((c) => c.program))];
  let runnable = new Set();
  if (programs.length) {
    // A program by name is checked in the person's own interactive login shell, as paths.js
    // checks its commands: the rc files add programs (mise), functions and aliases. Paths
    // need no such shell. The inner shell takes its first argument as $0 ("is-program").
    const check = programs.some(BY_NAME)
      ? ["-c", 'exec "${SHELL:-/bin/sh}" -lic "$0" "$@"', IS_PROGRAM, "is-program", ...programs]
      : ["-c", IS_PROGRAM, "is-program", ...programs];
    const r = await exec("sh", check, { cwd: cwd || undefined }).catch(() => null);
    // Only lines that are one of the programs count: such a shell may print on start.
    runnable = new Set(String(r?.stdout ?? "").split("\n").map((l) => l.trim()).filter(Boolean));
  }
  const wrapped = wrappedRows(screen, cols);
  for (const c of found) {
    if (!c.exact || !runnable.has(c.program)) continue;
    // The upstream indented-line finder must not add the whole prose row back.
    for (const row of c.rows) {
      if (row.trim() !== c.text) wrapped.add(row.trim());
    }
  }
  return { commands: firstRunnable(found, runnable), wrapped };
}

/** Whether the menu lists only what is on screen: opened by the key it does. Herdr's pane
 *  items (Split, Zoom, Close pane) belong to the right-click menu, and Ctrl-Q has them. */
export const onScreenOnly = (p) => p?.via === "key";

/** How many rows the menu lists: the key's menu has the room for more than the nine a
 *  right-click popup shows (digits pick the first nine, the arrows reach the rest). */
// ponytail: fixed at 20, no scrolling. Make the list scroll if a short window clips it.
export const rowLimit = (p) => (onScreenOnly(p) ? 20 : 9);

/** The key that selects each of `count` rows: 1-9, then the letters that are neither an
 *  action key of a listed row (`taken`) nor j/k (move). "" when the letters run out. */
export function rowKeys(count, taken = []) {
  const free = [..."123456789", ..."abcdefghilmnopqrstuvwxyz"].filter((k) => !taken.includes(k));
  return Array.from({ length: count }, (_, i) => free[i] ?? "");
}

/** argv for "Run in a split": the command inside the person's interactive login shell, as if
 *  typed there (the profile and rc files run first: GPG_TTY for this pane, functions,
 *  aliases), then a login shell so the pane stays. A bare `sh -c` skipped all of that. */
export const runInShell = (command) => ["sh", "-c", 'printf "Running: %s\\nCtrl+C to interrupt.\\n" "$0"; exec "${SHELL:-/bin/sh}" -lic "$1"', command, `${command}\nexec "$SHELL" -l`];

/** A command as a row label: without the folder of its program, so the part that tells two
 *  commands apart (`warrant approve 647c…` and `warrant wait 2050…`) comes first in the row. */
export const commandLabel = (command) => String(command).replace(/^(?:~|\.{1,2})?\/(?:[^\s/]+\/)*(?=[^\s/])/, "");

const PLACES = ["right", "down", "tab"];
/** The next place in the Tab key's round: right, below, new tab, then right again. */
export const nextPlace = (place) => PLACES[(PLACES.indexOf(place) + 1) % PLACES.length];

const WHERE = { right: "to the right", down: "below", tab: "in a new tab" };

/** The label of a command's Run or Paste action: it names where the terminal opens, so the
 *  Right/Below/New tab choice is seen to apply to both. Other actions keep their label. */
export const placedLabel = (action, place, label) =>
  action === "run-split" ? `Run ${WHERE[place]}` : action === "paste-split" ? `Paste ${WHERE[place]}` : label;

/** A command as lines of at most `width` characters, for the head of the actions column:
 *  whole words where they fit, a longer word (a 32-character id) cut into pieces. */
export function commandLines(command, width = 24) {
  const lines = [];
  let line = "";
  for (const word of String(command).split(/\s+/).filter(Boolean)) {
    for (let rest = word; rest; rest = rest.slice(width)) {
      const piece = rest.slice(0, width);
      if (line && line.length + 1 + piece.length <= width && rest === word) { line += ` ${piece}`; continue; }
      if (line) lines.push(line);
      line = piece;
    }
  }
  if (line) lines.push(line);
  return lines;
}

/** The menu's rows with the inline commands added: paths first, then at most `maxCommands`
 *  distinct commands in screen order, `limit` rows in all. */
export function mergeRows(rows, inline, { limit = 9, maxCommands = 3, wrapped = new Set() } = {}) {
  const paths = rows.filter((r) => !r.cmd), commands = [], seen = new Set();
  // paths.js takes an indented row that starts with a program for a command. A row of a
  // wrapped paragraph (`wrapped`, from wrappedRows) is not one.
  const standalone = rows.filter((r) => r.cmd && !wrapped.has(r.path));
  const ordered = [...inline, ...standalone].sort((a, b) => a.row - b.row);
  for (const { path } of ordered) {
    if (commands.length >= maxCommands) break;
    if (seen.has(path)) continue;
    seen.add(path);
    commands.push({ cmd: true, path });
  }
  return [...paths.slice(0, Math.max(0, limit - commands.length)), ...commands];
}
