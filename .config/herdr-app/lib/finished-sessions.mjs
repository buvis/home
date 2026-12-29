// Which agent sessions are left over from a finished step or PRD, and what to do with each.
// The rule (the person, 2026-12-27; hand-overs 2026-12-29): a session closes when its step or PRD is
// done, or it handed its work to a successor that has started; and its last report
// asks nothing of the person, it was quiet for 10 minutes, nothing of it runs in the background, and
// the session itself runs /close and returns its fresh receipt. No person takes part in that question. A session
// that still asks the person something gets a mark. Every doubt keeps the session open. A space
// never closes.

import { randomBytes } from "node:crypto";

export const QUIET_MS = 10 * 60000;
export const ASKS = "buvis.asks"; // the terminal label that the sidebar shows as a mark
export const ASKED = "buvis.close-asked"; // answer count, time and one-use ticket for this question
const ANSWER_MS = 60000, LATER_MS = 60000;

const cut = (text, max = 160) => { const line = text.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\s+/g, " ").trim(); return line.length > max ? line.slice(0, max - 1) + "…" : line; };

// The mark in front of the name of a tab that works on a step of a plan: "☰ step-7", "☰ 00183-review".
// The person never uses it (2026-12-27), so a tab without it is their own and nothing here touches it.
export const MARK = "☰";
export const STEP = "buvis.step"; // the terminal label with that name, when the starter cannot name the tab (mods/reaper/step-names.js sets it)

// The step or the PRD that the name of a marked tab speaks of, when it is finished; else null. "steps":
// the steps of the plan of that checkout ({ label, done }). "prds": the PRD file names by folder.
export function finishedWork(name, { steps, prds }) {
  if (!name.startsWith(MARK)) return null;
  const tab = name.slice(MARK.length).trim(), label = /^step[- ]?(\d+\w*)\b/i.exec(tab)?.[1].toLowerCase();
  if (label) {
    const hits = steps.filter((s) => s.label.toLowerCase() === label);
    return hits.length === 1 && hits[0].done ? "step " + label : null;
  }
  const id = /(?:^|[^\d])(\d{5})(?!\d)/.exec(tab)?.[1];
  const has = (folder) => (prds[folder] ?? []).some((name) => name.startsWith(id));
  return id && has("done") && !["wip", "backlog", "hold"].some(has) ? "PRD " + id : null;
}

// The question to the session, and its answer: null when an answer of a turn is no reply to it.
// `next`: the successor, for a step or PRD that is still open. Then nothing says that the work is finished.
export const question = (work, next, ticket) => `[Automatic check by Herdr. No person reads this.] ${next ? `This session started "${next}". Its step or PRD is still open. Verify the successor owns all remaining work and owes you no result.` : `The work of this session (${work}) is finished.`} Run the close skill now: read ~/.agents/skills/close/SKILL.md and follow its automatic instructions with --herdr ${ticket}. Inspect only. Do not start work, change files or contact anyone. Reply only with the checker's successful receipt line or "HERDR-CLOSE: no, <reason>" if anything is missing, uncertain or pending.`;
export function replyOf(answer = "") {
  const match = /^HERDR-CLOSE: yes ([0-9a-f]{32})$/.exec(answer.trim());
  if (match) return { done: true, token: match[1] };
  if (!/^\s*[*`]*HERDR-CLOSE:/im.test(answer)) return null;
  const left = /^HERDR-CLOSE: no, (.+)$/.exec(answer.trim())?.[1];
  return { done: false, left: cut(left || "missing or invalid /close receipt") };
}

// A label and a line of prose alone cannot prove execution. Match the tool call and its
// result in this session's last turn. Later work, a different ticket or a torn record fails.
export function ranClose(agent, text, ticket, answer) {
  let call, result = false, final = false;
  for (const line of text.trim().split("\n")) {
    let row;
    try { row = JSON.parse(line); } catch { return false; }
    if (row.isSidechain) continue;
    const claude = agent === "claude", m = claude ? row.message : row.type === "response_item" && row.payload;
    if (!m) continue;
    const role = claude ? row.type : m.role;
    const parts = Array.isArray(m.content) ? m.content : [];
    const use = claude ? role === "assistant" && parts.find((p) => p.type === "tool_use") : ["function_call", "custom_tool_call"].includes(m.type) && m;
    const out = claude ? role === "user" && parts.find((p) => p.type === "tool_result") : ["function_call_output", "custom_tool_call_output"].includes(m.type) && m;
    if (use || (role === "user" && !out)) {
      const command = claude ? use?.input?.command : use?.arguments ?? use?.input;
      const shell = claude ? use?.name === "Bash" : ["exec_command", "exec"].includes(use?.name);
      call = shell && command?.includes("close/scripts/check_close.py") && command.includes(ticket) ? (claude ? use.id : use.call_id) : null;
      result = final = false;
    } else if (out) {
      result = Boolean(call && !out.is_error && (claude ? out.tool_use_id : out.call_id) === call && JSON.stringify(claude ? out.content : out.output)?.includes(answer));
      final = false;
    } else if (role === "assistant") {
      const ends = claude ? m.stop_reason === "end_turn" : m.phase === "final_answer";
      final = ends && result && parts.map((p) => p.text ?? "").join("\n").trim() === answer;
      if (ends && parts.some((p) => p.text)) result = false;
    }
  }
  return final;
}

// What a Claude session left running: background commands, subagents, and a wake-up in the future.
// `since`: the start of its process, which took older tasks along.
export function runningTasks(jsonl, { since, now }) {
  const open = new Map();
  let wake = 0;
  for (const line of jsonl.split("\n")) {
    if (!/"(backgroundTaskId|isAsync|task_id|scheduledFor)"|<task-id>/.test(line)) continue;
    let row;
    try { row = JSON.parse(line); } catch { continue; }
    if (!(Date.parse(row.timestamp) >= since)) continue;
    const r = row.toolUseResult ?? {};
    if (r.backgroundTaskId) open.set(r.backgroundTaskId, "a background command");
    if (r.isAsync && r.agentId) open.set(r.agentId, "a subagent");
    if (r.task_id && r.task_type) open.delete(r.task_id); // stopped by the session
    if (Number.isFinite(r.scheduledFor)) wake = r.scheduledFor;
    for (const [, id, rest] of line.matchAll(/<task-id>([\w-]+)<\/task-id>(.*?)<\/task-notification>/g)) if (/<status>(completed|failed|killed|stopped)</.test(rest)) open.delete(id);
  }
  return [...open.values(), ...(wake > now ? ["a scheduled wake-up"] : [])];
}

// The programs below an agent that started later than the agent itself: work, not its own helpers
// (MCP servers start with it; its `caffeinate -t` runs no work and outlives a turn by minutes). `all`: { pid, ppid, start, command }.
// A language server starts with the first file that needs it and stays until the agent ends: it and what it starts are no work.
// Claude Code's own git watcher (its hardened git below a shell that ends it with Claude) stays as long.
const SERVER = /(^|\/)rust-analyzer$|(langserver|language-server)\S* --stdio$|^\/bin\/sh -c exec 3<&0; "\$@" & watcher=.*\/git -c protocol\.ext\.allow=never /s;
export function laterPrograms(all, pid) {
  const agent = all.find((p) => p.pid === pid);
  if (!agent) return ["its process is not found"];
  const below = (parent) => all.filter((p) => p.ppid === parent && !SERVER.test(p.command.trim())).flatMap((p) => [p, ...below(p.pid)]);
  return below(pid).filter((p) => !/^(\S*\/)?caffeinate -i -t \d+$/.test(p.command.trim()) && !(p.start - agent.start <= LATER_MS)).map((p) => cut(p.command, 60));
}

// The answer that ended each turn, oldest first, from the transcript of Claude Code or Codex.
export function finalAnswers(agent, jsonl) {
  const out = [];
  for (const line of jsonl.split("\n")) {
    if (!line.includes(agent === "claude" ? '"end_turn"' : '"final_answer"')) continue;
    let row;
    try { row = JSON.parse(line); } catch { continue; } // the last line can be half written
    const message = agent === "claude" ? row.type === "assistant" && !row.isSidechain && row.message?.stop_reason === "end_turn" && row.message
      : row.type === "response_item" && row.payload?.role === "assistant" && row.payload.phase === "final_answer" && row.payload;
    const text = (Array.isArray(message?.content) ? message.content : []).map((part) => part.text ?? "").join("\n").trim();
    if (text) out.push(text);
  }
  return out;
}

// What the reports say: { word: "clear" }, { word: "asks", text }, { word: "waits" }, or
// { word: "open", text } when the session itself has something left or its reports do not say. Only
// the session knows whether its wait is over or was a hand-over, so "waits" gets the question too.
// A short answer after a report has no "Required" line, so the report before it still counts.
export function readReports(answers) {
  for (const answer of [...answers].reverse()) {
    const lines = answer.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[*`]/g, "").split("\n").map((l) => l.replace(/^[\s>•-]+/, "").trim());
    const value = (name) => { const at = lines.findLastIndex((l) => new RegExp("^" + name + "\\b[^:]*:", "i").test(l)); return at < 0 ? null : { at, text: lines[at].slice(lines[at].indexOf(":") + 1).trim() }; };
    const none = (v) => /^(none|nothing)\s*([.,;(]|$)/i.test(v.text);
    const required = value("Required"), waiting = value("Waiting"), session = value("Session");
    if (required && !none(required)) {
      if (/^none\b/i.test(required.text)) return { word: "open", text: cut(required.text) }; // "none now", "none until ..."
      const count = !required.text || /^\d+ (steps?|decisions?)\b/i.test(required.text); // the item itself says more
      return { word: "asks", text: cut((count && lines.slice(required.at + 1).find(Boolean)) || required.text || "see its report") };
    }
    if (session && /^keep/i.test(session.text)) return { word: "open", text: cut(session.text) };
    const question = lines.findLast((l) => l.endsWith("?"));
    if (waiting && !none(waiting)) {
      if (required) return { word: "waits" };
      // "handed": the wait can be for a successor, which only the window can show.
      return question ? { word: "asks", text: cut(question) } : { word: "open", text: cut("waits: " + waiting.text), handed: true };
    }
    if (required || lines.some((l) => /^Call to action:\s*none\b/i.test(l))) return { word: "clear" };
    if (question) return { word: "asks", text: cut(question) };
  }
  return { word: "open", text: "no report says that nothing is required" };
}

// Why a session must stay whatever its report says, or null. "t": hc get. "tab": of herdr-app ls,
// with "shown": the person looks at it. "claude": Claude's own state of the session. "running":
// what it left at work. "answered": it just said that it is done, so it need not be quiet again.
export function mustStay({ t, tab, claude, screen, running, answered, now }) {
  const labels = t.labels ?? {}, state = t.status?.state;
  if (t.state !== "live" || !["done", "idle"].includes(state)) return "it is " + (state ?? "not live");
  if (tab.shown) return "you look at it";
  if (tab.terminals.length !== 1 || tab.terminals[0].sub_agents?.length) return "its tab holds more than this session";
  if (labels["buvis.keep-open"]) return "automatic closure was disabled for this session";
  if (labels["herdr.pinned"]) return "it is pinned";
  if (labels["buvis.waiting"]) return "you put it to wait";
  if (labels["buvis.loop"]) return "it belongs to a loop";
  if (labels["revive.agent"] === "claude" && claude !== "idle") return claude === "shell" ? "a command of it still runs" : "Claude does not say that it is idle";
  if (running.length) return "still at work: " + cut([...new Set(running)].join(", "));
  if (labels["revive.agent"] === "claude" && holdsText(screen)) return "its prompt holds text";
  if (answered) return null;
  const quiet = now - t.status_ms;
  return quiet >= QUIET_MS ? null : "quiet for " + Math.max(0, Math.floor(quiet / 60000)) + " of " + QUIET_MS / 60000 + " minutes";
}
function holdsText(screen) { return /^❯[ \u00a0]+\S/m.test(screen.split("\n").slice(-8).join("\n")); }

// Claude shows its suggestion for the next prompt in grey, and `hc read` gives no colors, so it looks
// like a draft of the person. A space hides a suggestion, but only joins a draft. The backspace
// brings back both.
async function onlySuggested(host, terminal) {
  await host.key(terminal, "space");
  try {
    for (let i = 0; i < 5; i++) { await host.pause(200); if (!holdsText(await host.screen(terminal))) return true; }
    return false;
  } finally { await host.key(terminal, "backspace"); }
}

// A session that this one started, in a tab of its own and not ending with it, loses nothing when
// this tab closes: it is a successor, not a helper that the tab holds.
async function held(host, spaces, tab) {
  const paned = new Set(spaces.flatMap((s) => s.tabs).flatMap((x) => x.terminals.map((y) => y.terminal)));
  const [first, ...rest] = tab.terminals, sub_agents = [];
  for (const child of first.sub_agents ?? []) if (!paned.has(child) || (await host.get(child))?.die_with_parent !== false) sub_agents.push(child);
  return { ...tab, terminals: [{ ...first, sub_agents }, ...rest] };
}

// The agent session that this one started, that outlives it and has started work, or null.
async function successor(host, terminal) {
  for (const child of await host.children(terminal)) {
    const t = await host.get(child);
    // Not "idle" or "blocked" before the first turn ends: an empty prompt or a startup dialog.
    const started = t?.turn >= 1 || ["working", "done"].includes(t?.status?.state);
    if (t?.die_with_parent === false && t.labels?.["revive.agent"] && started) return t.name || child;
  }
  return null;
}

// What to do with one session: { what, why }. With `act` it asks, closes and sets the marks.
async function handle(host, act, { space, tab, terminal, t, agent, id, work, next, open }) {
  const answers = () => { const text = id ? host.transcript(agent, id) : null; return text === null ? null : finalAnswers(agent, text); };
  let all = answers();
  const report = !all ? { word: "open", text: "it cannot be reopened: its record or its transcript is not there" } : readReports(all.filter((a) => !replyOf(a)));
  const asks = report.word === "asks" ? report.text : null;
  if (act && asks !== (t.labels[ASKS] ?? null)) await host.mark(terminal, ASKS, asks);
  if (asks) return { what: "asks", why: asks };
  if (report.word === "open" && !(report.handed && next)) return { what: "stays", why: report.text };
  // With the step or PRD open, only a report that waits says that the successor has its work.
  if (open && report.word !== "waits" && !report.handed) return { what: "stays", why: "its step or PRD is open, and its report waits for no later session" };

  // Looks again at everything: the window and the session can change at any time.
  const look = async (answered) => {
    const now = await host.get(terminal), spaces = await host.spaces(), seen = spaces.find((s) => s.id === space.id), own = seen?.tabs.find((x) => x.id === tab.id);
    if (!own || own.name !== tab.name || own.terminals[0]?.terminal !== terminal || now?.cwd !== t.cwd || now.labels?.["revive.agent"] !== agent || now.labels?.["revive.session"] !== id) return { why: "it changed" };
    const state = { t: now, tab: { ...await held(host, spaces, own), shown: seen.active && own.active }, claude: agent === "claude" ? host.claude(id)?.status : null,
      running: await host.running(now, agent, id), answered, now: host.now() };
    // The prompt comes last, so that Herdr types only into a session that nothing else keeps.
    let why = mustStay({ ...state, screen: "" });
    if (!why) {
      why = mustStay({ ...state, screen: await host.screen(terminal) });
      if (why && act && await onlySuggested(host, terminal)) why = null;
    }
    return { why, last: seen.tabs.length === 1, labels: now.labels };
  };
  let reply = replyOf(all.at(-1)), seen = await look(Boolean(reply));
  if (seen.why) return { what: "stays", why: seen.why };
  if (!reply) {
    if (t.labels[ASKED]?.split(":")[0] === String(all.length)) return { what: "stays", why: "Herdr asked it, and it gave no clear answer" };
    if (!act) return { what: "ready", why: "Herdr asks it at the next run" };
    const ticket = randomBytes(16).toString("hex");
    await host.mark(terminal, ASKED, `${all.length}:${host.now()}:${ticket}`);
    try { await host.ask(terminal, question(work, open ? next : null, ticket)); }
    catch (error) { await host.mark(terminal, ASKED, null); throw error; }
    for (const end = host.now() + ANSWER_MS; !reply && host.now() < end;) { await host.pause(3000); all = answers() ?? all; reply = replyOf(all.at(-1)); }
    if (!reply) return { what: "stays", why: "Herdr asked it, and waits for the answer" };
    seen = await look(true);
  }
  if (!reply.done) return { what: "stays", why: "it says that it is not done: " + reply.left };
  if (seen.why) return { what: "stays", why: seen.why };
  const [, count, at, ticket] = /^(\d+):(\d+):([0-9a-f]{32})$/.exec(seen.labels[ASKED]) ?? [];
  const age = host.now() - Number(at), proof = seen.labels["buvis.close-proof"];
  if (count !== String(all.length - 1) || !(age >= 0 && age <= 15 * 60000)
      || proof !== `${ticket}:${id}:${reply.token}`) return { what: "stays", why: "missing or stale /close receipt" };
  const still = open ? await successor(host, terminal) === next : finishedWork(tab.name, await host.work(t.cwd)) === work;
  const latest = host.transcript(agent, id);
  if (!still || !latest || finalAnswers(agent, latest).length !== all.length || !ranClose(agent, latest, ticket, all.at(-1))) return { what: "stays", why: "work changed or no matching /close execution" };
  if (!act) return { what: "ready", why: "it passed /close" };
  // A shell takes the place of the last tab, so the space stays.
  await host.close(tab.id, seen.last ? { space: space.id, folder: t.cwd } : null);
  return { what: "closed", why: null };
}

// Looks at each session with a finished step or PRD. `host`: bin/close-finished.mjs.
// Gives { tab, space, terminal, work, what, why } for each.
export async function sweep(host, { act = false } = {}) {
  const out = [];
  for (const space of (await host.spaces()).filter((s) => !s.machine)) {
    for (const tab of space.tabs.filter((x) => x.name?.startsWith(MARK))) {
      for (const { terminal } of tab.terminals) {
        const row = { tab: tab.name, space: space.name, terminal };
        try {
          const t = await host.get(terminal), agent = t?.labels?.["revive.agent"], id = t?.labels?.["revive.session"];
          if (!["claude", "codex"].includes(agent)) continue;
          const next = await successor(host, terminal);
          const finished = finishedWork(tab.name, await host.work(t.cwd)), work = finished ?? (next && "handed over to " + next);
          if (work) out.push({ ...row, work, ...await handle(host, act, { space, tab, terminal, t, agent, id, work, next, open: !finished }) });
          else if (act && t.labels[ASKS]) await host.mark(terminal, ASKS, null);
        } catch (e) { out.push({ ...row, what: "failed", why: e.message }); }
      }
    }
  }
  return out;
}
