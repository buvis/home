// Local addition (paths.js stays verbatim upstream): commands written inside a sentence.
// paths.js finds a command that has a line of its own (a `$ ` prompt, a fence, an indent).
// Agents also write "1. Approve the commit: ~/bin/warrant approve <id>. It expires ..." and
// that line starts with prose. Two shapes are found here:
//   1. a known shape, wherever it stands (warrant approve / wait);
//   2. after ": ", a program path with arguments, up to the end of the sentence. Its
//      program must be an executable file, or "Files: /tmp/a and /tmp/b" would count.
// No Herdr imports: main.js hands in `hc` and `exec`, and `node --test` runs the rest.

// ponytail: one fixed list. Make it a config.json entry if more shapes turn up.
const KNOWN = [
  /(?:~|\/Users\/[\w.-]+|\/home\/[\w.-]+)\/bin\/warrant (?:approve|wait)(?: [0-9a-f]{32})?/g,
];
const AFTER_COLON = /:\s+((?:~\/|\.{1,2}\/|\/)\S+(?:[ \t]+\S+)+)/g;
const SENTENCE_END = /[.!?;,](?=\s|$)/;
const IS_PROGRAM = 'for p in "$@"; do case "$p" in "~/"*) a="$HOME/${p#"~/"}";; *) a="$p";; esac; ' +
  'if [ -f "$a" ] && [ -x "$a" ]; then printf "%s\\n" "$p"; fi; done';

/** Commands inside sentences, lowest row first: [{ text, program }]. `program` is the
 *  path to check before the command is offered, or null for a known shape. */
export function inlineCommands(text) {
  const lines = String(text ?? "").split("\n"), out = [];
  for (let row = lines.length - 1; row >= 0; row--) {
    const line = lines[row];
    for (const shape of KNOWN) for (const m of line.matchAll(shape)) out.push({ text: m[0], program: null });
    for (const m of line.matchAll(AFTER_COLON)) {
      const end = m[1].search(SENTENCE_END);
      const command = (end < 0 ? m[1] : m[1].slice(0, end)).trim();
      const [program, ...args] = command.split(/\s+/);
      if (args.length) out.push({ text: command, program });
    }
  }
  return out;
}

/** The commands inside sentences on a terminal's screen whose program checks out. */
export async function inlineOnScreen(terminal, cwd, { hc, exec }) {
  const read = await hc(["read", terminal]);
  if (read.code !== 0) return [];
  const found = inlineCommands(read.stdout);
  const programs = [...new Set(found.map((c) => c.program).filter(Boolean))];
  let runnable = new Set();
  if (programs.length) {
    const r = await exec("sh", ["-c", IS_PROGRAM, "is-program", ...programs], { cwd: cwd || undefined }).catch(() => null);
    runnable = new Set(String(r?.stdout ?? "").split("\n").filter(Boolean));
  }
  return found.filter((c) => !c.program || runnable.has(c.program)).map((c) => c.text);
}

/** Whether the menu lists only what is on screen: opened by the key it does. Herdr's pane
 *  items (Split, Zoom, Close pane) belong to the right-click menu, and Ctrl-Q has them. */
export const onScreenOnly = (p) => p?.via === "key";

/** How many rows the menu lists: the key's menu has the room for more than the nine a
 *  right-click popup shows (digits pick the first nine, the arrows reach the rest). */
// ponytail: fixed at 20, no scrolling. Make the list scroll if a short window clips it.
export const rowLimit = (p) => (onScreenOnly(p) ? 20 : 9);

/** argv for "Run in a split": the command inside the person's interactive login shell, as if
 *  typed there (the profile and rc files run first: GPG_TTY for this pane, functions,
 *  aliases), then a login shell so the pane stays. A bare `sh -c` skipped all of that. */
export const runInShell = (command) => ["sh", "-c", 'exec "${SHELL:-/bin/sh}" -lic "$0"', `${command}\nexec "$SHELL" -l`];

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
 *  commands (the inline ones first, none twice), `limit` rows in all. */
export function mergeRows(rows, inline, { limit = 9, maxCommands = 3 } = {}) {
  const paths = rows.filter((r) => !r.cmd), commands = [], seen = new Set();
  for (const path of [...inline, ...rows.filter((r) => r.cmd).map((r) => r.path)]) {
    if (seen.has(path) || commands.length >= maxCommands) continue;
    seen.add(path);
    commands.push({ cmd: true, path });
  }
  return [...paths.slice(0, Math.max(0, limit - commands.length)), ...commands];
}
