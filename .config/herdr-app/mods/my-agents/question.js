// What a question of the decision inbox says: its options, where it comes from, and the words that its
// session gets. No herdr imports, so `node --test tests/decision-question.test.mjs` runs it alone.

const FIRST = /^1[.)]\s+\S/, ITEM = /^(\d+)[.)]\s+(.*)$/;

// The options of a message: { before, options: [{ n, text }], after }. They are its last numbered list,
// from 1, with two items or more. More than one paragraph after the list says that it is no choice (it
// counts facts or steps): then there are no options, and the person types.
export function choices(message) {
  const lines = message.split("\n"), none = { before: message, options: [], after: "" };
  const start = lines.findLastIndex((line) => FIRST.test(line));
  if (start < 0) return none;
  const options = [];
  let end = start;
  for (; end < lines.length; end++) {
    const line = lines[end], item = ITEM.exec(line);
    if (item && Number(item[1]) === options.length + 1) options.push({ n: item[1], lines: [item[2]] });
    // An indented line, an empty one, and a line that goes on without a break belong to the item above.
    else if (!line.trim() || /^\s/.test(line) || (!item && lines[end - 1].trim())) options.at(-1).lines.push(line.replace(/^\s{1,3}/, ""));
    else break;
  }
  const after = lines.slice(end).join("\n").trim();
  if (options.length < 2 || after.split(/\n\s*\n/).length > 1) return none;
  return { before: lines.slice(0, start).join("\n").trim(), options: options.map(({ n, lines }) => ({ n, text: lines.join("\n").trim() })), after };
}

// The command that an option names (`gh run rerun 1`): what its copy icon takes. A word alone is none.
export const commandOf = (text) => /`([^`\n]+ [^`\n]+)`/.exec(text)?.[1].trim() ?? null;

// The plan runner ends its questions with a line for this dialog (lib/plan-runner: watch.mjs, engine.mjs).
// The second form is of a run that started before 2026-12-28.
const LINK = /\n\n(?:Session: (\S+)\. |While its session \(([^)]+)\) is open, [^\n]*?\. )?Plan: (\/[^\n]+)$/;

// Where a question comes from: { title, step, project, plan, terminal, messages }. `terminal`: the session
// of the step. All but `title` and `messages` are null when no step of a plan asks.
export function origin({ title, messages }) {
  const step = /^Plan step (\S+): (.+)$/.exec(title), link = step && LINK.exec(messages[0]);
  if (!link) return { title, step: null, project: null, plan: null, terminal: null, messages };
  const [, now, before, plan] = link;
  return { title: step[2], step: step[1], project: plan.split("/docs/dev/")[0].split("/").at(-1), plan, terminal: now ?? before ?? null,
    messages: [messages[0].slice(0, link.index), ...messages.slice(1)] };
}

// Older runners put their entire handoff before the question. Match only runner templates.
export function retryPrompt(message) {
  const old = /^(One session|\d+ sessions) tried this step and did not finish it\. The last reason: ([\s\S]+)\n\nSay what the next session must do differently, or finish the step yourself and tick it\.$/.exec(message);
  const match = old ?? /^What should the next session do differently\?\n\n(One session|\d+ sessions) tried this step\. It is still open\.\n\n([\s\S]+)$/.exec(message);
  if (!match) return null;
  const [, count, reason] = match;
  const review = /\bReview cycle (\d+) of \d+ ended KEEP OPEN\b/.exec(reason);
  const findings = /\b\d+ unresolved findings?\b/.exec(reason)?.[0];
  const first = review ? [`Review ${review[1]} left the step open`, findings].filter(Boolean).join(" · ") : reason.split(/(?<=[.!?])\s+/, 1)[0];
  const summary = first.length <= 180 ? first : first.slice(0, 177).replace(/\s+\S*$/, "") + "…";
  // Draft only fixed text. Never insert an agent's handoff into a reply.
  const repair = review && findings && /\bResume autopilot [^.]*\brepair phase\. Fix all [1-9]\d* unresolved findings\b/.test(reason);
  const suggestion = repair ? "Resume from the saved state. Fix the open findings at their source and add regression tests before the next review. Keep the current scope and review limits." : null;
  return { count, summary, reason, manual: Boolean(old), suggestion };
}

// The answer to send: the number of the option, the words of the person, or both.
export const answerOf = (pick, note) => (pick && note ? `${pick}: ${note}` : pick ?? note);

// The words for the session of a step. Only the id of the question and the answer of the person are in
// them, and never text of an agent: deliver() in decisions.js says why. "1" alone says nothing to the
// session, because the runner wrote the question: so it is told where to read it.
export function wordsFor(id, answer) {
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)) throw new Error("The question has no valid number.");
  return `The person answered question ${id} of the decision inbox. Read the question and its options with: node ~/.config/herdr-app/bin/decision-inbox.mjs read ${id} The answer: ${answer}`;
}
