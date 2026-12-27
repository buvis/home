// What the terminal of the runner shows: its decisions, in a block for each step, and below them
// what happens now. Only that last part is drawn again, so the person can scroll and select in the
// decisions. The full words of a decision are in log.jsonl.
import { P } from "./plan.mjs";

const BOLD = "\x1b[1m", DIM = "\x1b[2m", RED = "\x1b[1;31m", GREEN = "\x1b[32m", YELLOW = "\x1b[33m", ASKS = "\x1b[1;33m", CYAN = "\x1b[36m";
// Red is for a failure only. What waits for the person is no failure: ASKS.
const TONES = { "asked you": ASKS, held: ASKS, failed: RED, error: RED, "you answered": GREEN, "wait over": GREEN, "question closed": GREEN, "part done": GREEN, done: GREEN, finished: GREEN, started: CYAN, moved: CYAN, wait: YELLOW, limit: YELLOW, "set aside": YELLOW, paused: YELLOW, stopped: YELLOW };
const NOW = { running: ["works", CYAN], pausing: ["pausing", YELLOW], waiting: ["waits", YELLOW], person: ["NEEDS YOU", ASKS], fault: ["NEEDS YOU", RED], session: ["session waits", ASKS], paused: ["paused", YELLOW], finished: ["finished", GREEN], stopped: ["stopped", YELLOW] };
// The columns of the time and of the action. Below NARROW columns the text gets lines of its own.
const TIME = 7, ACTION = 14, NARROW = 64, WIDEST = 110, KEPT = 200, LONGEST = 240;
const WIDE = /\p{Emoji_Presentation}|\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana}|\p{Script=Hangul}/u;
// The end of a sentence. Not after a digit: "1. Take A" is an option of a list.
const SENTENCE = /(?<=[^\s\d][.?!])\s+/;

// The start of a text, in whole sentences. A question for the person is Markdown: the decision, what
// to know, then a list of options. The list is left out, because the person reads it in the dialog.
export function brief(text, max) {
  const plain = String(text).replace(/\*\*|`/g, "").trim(), all = plain.replace(/\s+/g, " "), [lead] = plain.split(/\n\s*(?:\d+[.)]|[-*])\s/);
  let out = "";
  for (const sentence of lead.trim().replace(/\s+/g, " ").split(SENTENCE)) {
    if (out && out.length + sentence.length >= max) break;
    out = out ? `${out} ${sentence}` : sentence;
  }
  if (out.length > max) out = out.slice(0, max - 3).replace(/\s+\S*$/, "");
  return out.length < all.length ? `${out} ...` : out;
}

const size = (chars) => [...chars].reduce((n, c) => n + (WIDE.test(c) ? 2 : 1), 0);
// Lines of at most `width` columns, broken between words. A longer word (a path) is cut.
export function wrap(text, width) {
  const lines = [""];
  for (const word of text.split(" ")) {
    const joined = lines.at(-1) ? `${lines.at(-1)} ${word}` : word;
    if (size(joined) <= width) { lines[lines.length - 1] = joined; continue; }
    if (lines.at(-1)) lines.push("");
    for (const c of word) {
      if (size(lines.at(-1)) + size(c) > width) lines.push("");
      lines[lines.length - 1] += c;
    }
  }
  return lines;
}

// `out`: the stream of the terminal. `folder`: the checkout, for the heading.
export function openTerminal(out, folder) {
  const tty = Boolean(out.isTTY), entries = [], paint = (tone, text) => (tty && text ? `${tone}${text}\x1b[0m` : text);
  const width = () => Math.min(WIDEST, out.columns || WIDEST) - 1, two = (n) => String(n).padStart(2, "0");
  let now = null, drawn = 0;

  // The time, the action and the text: the first sentence says what happened, the rest is why.
  function row(time, action, tone, text) {
    const small = width() < NARROW, hang = small ? 2 : TIME + ACTION, head = `${paint(DIM, time.padEnd(TIME))}${paint(tone, small ? action : action.padEnd(ACTION))}`;
    let lead = text.split(SENTENCE)[0].length;
    const lines = wrap(text, width() - hang).map((line) => {
      const n = Math.min(line.length, Math.max(0, lead));
      lead -= line.length + 1;
      return `${line.slice(0, n)}${paint(DIM, line.slice(n))}`;
    });
    return small ? [head, ...lines.map((l) => `  ${l}`)] : lines.map((l, i) => (i ? " ".repeat(hang) : head) + l);
  }
  // One decision. The title of a step shows once, above its decisions.
  function decision(e, before) {
    const at = new Date(e.at), day = at.toDateString(), lines = [], label = `Step ${e.step}  `;
    if (before && new Date(before.at).toDateString() !== day) lines.push("", paint(DIM, day));
    if (e.step !== (before?.step ?? null)) lines.push("", ...(e.step ? wrap(P.unhidden(e.title ?? ""), width() - label.length).map((l, i) => paint(BOLD, (i ? " ".repeat(label.length) : label) + l)) : []));
    return [...lines, ...row(`${two(at.getHours())}:${two(at.getMinutes())}`, e.action, TONES[e.action] ?? BOLD, P.unhidden(brief(e.why, LONGEST)))];
  }
  const heading = () => [paint(BOLD, `Plan runner  ${P.unhidden(folder)}`), ...wrap("Steer the run in the Plan panel. This tab takes no text.", width()).map((l) => paint(DIM, l)), ""];
  const footer = () => (now ? [paint(DIM, "─".repeat(width())), ...row("now", ...NOW[now.status], P.unhidden(now.line))].slice(0, Math.max(2, (out.rows || 24) - 1)) : []);

  // Takes the last part away, adds `lines` to the decisions, and draws the last part again.
  function draw(lines) {
    if (!tty) { out.write(lines.map((l) => `${l}\n`).join("")); return; }
    const last = footer(), clear = drawn ? `${drawn > 1 ? `\x1b[${drawn - 1}A` : ""}\r\x1b[J` : "";
    drawn = last.length;
    out.write(`${clear}${lines.map((l) => `${l}\n`).join("")}${last.join("\n")}`);
  }
  return {
    // Without the cursor, which looks like a place to type.
    open() {
      if (tty) out.write("\x1b[?25l");
      draw(heading());
      // The terminal broke the lines anew, so everything is drawn again for the new width.
      out.on?.("resize", () => {
        out.write("\x1b[H\x1b[2J\x1b[3J");
        drawn = 0;
        draw([...heading(), ...entries.flatMap((e, i) => decision(e, entries[i - 1]))]);
      });
    },
    entry(e) {
      const lines = decision(e, entries.at(-1));
      entries.push(e);
      if (entries.length > KEPT) entries.shift();
      draw(lines);
    },
    status(status, line) {
      if (now?.status === status && now.line === line) return;
      now = { status, line };
      if (tty) draw([]);
    },
    close() { if (tty) out.write("\x1b[?25h\n"); },
  };
}
