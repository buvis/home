// Which agent sessions are left over from a finished step or PRD, and what to do with each.
// The rule (the person, 2026-12-27; hand-overs 2026-12-29): a session closes when its step or PRD is
// done, it reports completion, or it handed off to a started successor; and its last report
// asks nothing of the person, it was quiet for 10 minutes, nothing of it runs in the background, and
// the session itself runs /close and returns its fresh receipt. A verified end-of-step
// request can start that same review as soon as the tab is out of view.
// The user's own close command can request a review of the shown tab. A session
// that still asks the person something gets a mark. Every doubt keeps the session open. A space
// never closes.

import { randomBytes } from "node:crypto";
import { homedir } from "node:os";
import { CLOSE_REQUEST, closeRequest } from "../mods/reaper/close-request.js";
import { kiroEvents, kiroUser } from "./kiro-close.mjs";

export const QUIET_MS = 10 * 60000;
export const ASKS = "buvis.asks"; // the terminal label that the sidebar shows as a mark
export const ASKED = "buvis.close-asked"; // answer count, time and one-use ticket for this question
const ANSWER_MS = 60000, LATER_MS = 60000;

const cut = (text, max = 160) => { const line = text.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\s+/g, " ").trim(); return line.length > max ? line.slice(0, max - 1) + "…" : line; };

// The mark in front of the name of a tab that works on a step of a plan: "☰ step-7", "☰ 00183-review".
// Only an explicit user command can make a regular tab eligible.
export const MARK = "☰";
export const STEP = "buvis.step"; // the terminal label with that name, when the starter cannot name the tab (mods/reaper/step-names.js sets it)

// The step or the PRD that the name of a marked tab speaks of, when it is finished; else null. "steps":
// the steps of the plan of that checkout ({ label, done }). "prds": the PRD file names by folder.
export function finishedWork(name, { steps, prds }) {
  if (!name.startsWith(MARK)) return null;
  const tab = name.slice(MARK.length).trim(), label = /^step[- ]?(\d+\w*)\b/i.exec(tab)?.[1].toLowerCase();
  let id = /(?:^|[^\d])(\d{5})(?!\d)/.exec(tab)?.[1];
  if (label) {
    const hits = steps.filter((s) => s.label.toLowerCase() === label);
    if (hits.length !== 1) return null;
    const [step] = hits;
    if (step.done) return "step " + label;
    // A later session can finalize a single PRD while the runner still has its step open.
    const title = step.title ?? "";
    id = step.decl?.prd?.slice(0, 5) ?? /^Run PRD (\d{5})\b(?!.*\b\d{5}\b)/i.exec(title)?.[1];
  }
  const has = (folder) => (prds[folder] ?? []).some(name => name.startsWith(id + "-") || name === id + ".md");
  return id && has("done") && !["wip", "backlog", "hold"].some(has) ? "PRD " + id : null;
}

// The question to the session, and its answer: null when an answer of a turn is no reply to it.
// `next`: the successor, for a step or PRD that is still open. Then nothing says that the work is finished.
const REPORTED = "reported completion";
const EXPLICIT = "explicit close";
export function question(work, next, ticket) {
  const reason = work === EXPLICIT ? "The person asked to close this tab. Verify that nothing still needs this session."
    : next ? `A successor started (${next}). The step may still be open. Verify the successor owns all remaining work and owes you no result.`
    : work === REPORTED ? "Your report indicates completion. Verify that your part is complete even if the plan is still open."
    : `The work of this session (${work}) is finished.`;
  return `[Automatic check by Herdr.] ${reason} Run /close now. Read ~/.agents/skills/close/SKILL.md and follow its automatic instructions with --herdr ${ticket}. Inspect only. Do not start work, change files or contact anyone. Reply only with the checker's successful receipt line or "HERDR-CLOSE: no, <reason>" if anything is missing, uncertain or pending.`;
}
export function replyOf(answer = "") {
  const match = /^HERDR-CLOSE: yes ([0-9a-f]{32})$/.exec(answer.trim());
  if (match) return { done: true, token: match[1] };
  if (!/^\s*[*`]*HERDR-CLOSE:/im.test(answer)) return null;
  const left = /^HERDR-CLOSE: no, (.+)$/.exec(answer.trim())?.[1];
  return { done: false, left: cut(left || "missing or invalid /close receipt") };
}

// Only the last checker invocation, its own successful result and a final reply count.
// A later user message or another tool invalidates that evidence.
const endings = { claude: '"end_turn"', codex: '"final_answer"', pi: '"stop"', copilot: '"assistant.message"', kiro: '"turn_end"' };
const body = parts => parts.map(p => p.text ?? "").join("\n").trim();
function readEvent(agent, row) {
  if (row.isSidechain || !Object.hasOwn(endings, agent)) return;
  if (agent === "kiro") {
    const user = kiroUser(row.payload);
    return user ? { user } : undefined;
  }
  if (agent === "copilot") {
    const d = row.data ?? {};
    if (d.parentToolCallId) return;
    if (row.type === "user.message") return d.source ? undefined : { user: (d.content ?? "").trim(), reset: true };
    if (row.type === "tool.execution_start") return { call: d.toolCallId, command: d.toolName === "bash" && d.arguments?.command };
    if (row.type === "tool.execution_complete") return { result: d.toolCallId, output: d.success === true && d.result?.content };
    if (row.type === "assistant.message") return d.toolRequests?.length ? { reset: true } : { final: d.content?.trim() };
    return;
  }
  const m = agent === "codex" ? row.type === "response_item" && row.payload : row.message;
  if (!m) return;
  const parts = Array.isArray(m.content) ? m.content : [];
  if (agent === "codex") {
    if (["function_call", "custom_tool_call"].includes(m.type)) return { call: m.call_id, command: ["exec_command", "exec"].includes(m.name) && (m.arguments ?? m.input) };
    if (["function_call_output", "custom_tool_call_output"].includes(m.type)) return { result: m.call_id, output: !m.is_error && m.output };
    if (m.role === "user") return { user: body(parts), reset: true };
    if (m.role === "assistant") return m.phase === "final_answer" ? { final: body(parts) } : { commentary: true };
    return;
  }
  const pi = agent === "pi", role = pi ? m.role : row.type;
  if (pi && row.type !== "message") return;
  if (role === "toolResult" && pi) return { result: m.toolCallId, output: m.isError === false && m.content };
  if (role === "user") {
    const result = !pi && parts.find(p => p.type === "tool_result");
    return result ? { result: result.tool_use_id, output: !result.is_error && result.content }
      : { user: typeof m.content === "string" ? m.content.trim() : body(parts), reset: true };
  }
  if (role !== "assistant") return;
  const calls = parts.filter(p => p.type === (pi ? "toolCall" : "tool_use"));
  if (calls.length > 1) return { reset: true };
  const [use] = calls;
  if (use) return { call: use.id, command: pi ? use.name === "bash" && use.arguments?.command : use.name === "Bash" && use.input?.command };
  return (pi ? m.stopReason === "stop" : m.stop_reason === "end_turn") ? { final: body(parts) } : { commentary: true };
}

function* closeEvents(agent, text) {
  if (agent === "kiro") {
    yield* kiroEvents(text) ?? [];
    return;
  }
  for (const line of text.trim().split("\n")) yield readEvent(agent, JSON.parse(line));
}

export function ranClose(agent, text, marker, answer, output = answer, matchesUser) {
  let call, callTurn, resultTurn, user, result = false, final = false;
  try {
    for (const item of closeEvents(agent, text)) {
      if (!item) continue;
      final = false;
      if (item.commentary) continue;
      // Codex records the user's skill invocation and the expanded skill in separate rows.
      if (item.user !== undefined && !/^<skill>\s*<name>close<\/name>[\s\S]*<\/skill>$/.test(item.user)) user = item.user;
      if (item.result) {
        result = Boolean(call && item.result === call && callTurn === item.turn && JSON.stringify(item.output)?.includes(output));
        resultTurn = item.turn;
        call = null;
        continue;
      }
      final = result && resultTurn === item.turn && item.final === answer && (!matchesUser || matchesUser(user));
      if (item.final !== undefined) user = undefined;
      result = false;
      const cmd = item.command;
      call = typeof cmd === "string" && cmd.includes("close/scripts/check_close.py") && cmd.includes(marker) && item.call;
      callTurn = item.turn;
    }
  } catch {
    return false;
  }
  return final;
}

export function finalAnswers(agent, jsonl) {
  if (agent === "kiro") return (kiroEvents(jsonl) ?? []).flatMap(event => event.final ? [event.final] : []);
  const out = [];
  for (const line of jsonl.split("\n")) {
    if (!line.includes(endings[agent])) continue;
    let row;
    try { row = JSON.parse(line); } catch { continue; } // the last line can be half written
    const text = readEvent(agent, row)?.final;
    if (text) out.push(text);
  }
  return out;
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

// Tool hosts can start on first use or restart mid-session. Skip only the host itself.
const CODEX_DIR = homedir() + "/.local/share/mise/installs/aqua-openai-codex/";
const KIRO_DIR = homedir() + "/Library/Application Support/kiro-cli/runtime/";
function isToolHost(agent, parent, command) {
  if (parent === agent) {
    if (command === "/Applications/ChatGPT.app/Contents/Resources/cua_node/bin/node_repl") return true;
    return /^(?:\S+\/)?codex(?: |$)/.test(agent.command) && command.startsWith(CODEX_DIR)
      && /^(?:latest|\d[\w.-]*)\/bin\/codex-code-mode-host --listen grpc\+stdio:\/\/$/.test(command.slice(CODEX_DIR.length));
  }
  if (parent.ppid !== agent.pid || !/^(?:\S+\/)?kiro-cli(?: |$)/.test(agent.command) || !parent.command.startsWith(KIRO_DIR)) return false;
  const version = /^(\d[\w.-]*)\/bun(?: |$)/.exec(parent.command.slice(KIRO_DIR.length))?.[1];
  if (!version) return false;
  const runtime = KIRO_DIR + version;
  return command === `${runtime}/node --experimental-wasm-modules ${runtime}/kas/node_modules/@kiro/agent/dist/server/acp-server.js --transport=stdio --auth=acp-callback`;
}

const NODE_AGENT = {
  copilot: /(?:^|\/)(?:@github\/copilot\/(?:npm-loader|index)\.js|(?:bin|\.bin)\/copilot(?:\.m?js)?)$/,
  pi: /(?:^|\/)(?:@(?:earendil-works|mariozechner)\/pi-coding-agent\/dist\/(?:bundle\/)?cli\.js|(?:bin|\.bin)\/pi(?:\.m?js)?)$/,
};
export function isAgentInFront(agent, foreground) {
  if (!Object.hasOwn(endings, agent) || !foreground?.name) return false;
  const program = agent === "kiro" ? "kiro-cli" : agent;
  if (foreground.name === program) return true;
  if (foreground.name !== "node" || !Array.isArray(foreground.argv)) return false;
  const argv = foreground.argv.map((a) => String(a ?? "").replaceAll("\\", "/"));
  if (agent === "pi" && argv[0]?.trim() === "pi" && argv.slice(1).every((a) => !a.trim())) return true;
  return /(?:^|\/)node$/.test(argv[0] ?? "") && Boolean(NODE_AGENT[agent]?.test(argv[1] ?? ""));
}

// A language server starts with the first file that needs it and stays until the agent ends: it and what it starts are no work.
// Claude Code's own git watcher (its hardened git below a shell that ends it with Claude) stays as long.
const SERVER = /(^|\/)rust-analyzer$|(langserver|language-server)\S* --stdio$|^\/bin\/sh -c exec 3<&0; "\$@" & watcher=.*\/git -c protocol\.ext\.allow=never /s;
export function laterPrograms(all, pid) {
  const agent = all.find((p) => p.pid === pid);
  if (!agent) return ["its process is not found"];
  const below = (parent) => all.filter((p) => p.ppid === parent.pid).flatMap((p) => {
    const command = p.command.trim();
    if (SERVER.test(command)) return [];
    const helper = p.start - agent.start <= LATER_MS || /^(\S*\/)?caffeinate -i -t \d+$/.test(command) || isToolHost(agent, parent, command);
    return helper ? below(p) : [cut(command, 60), ...below(p)];
  });
  return below(agent);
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
    if (completed(answer) && /SAFE TO CLOSE/i.test(answer)) return { word: "clear" };
  }
  return { word: "open", text: "no report says that nothing is required" };
}

// Why a session must stay whatever its report says, or null. "t": hc get. "tab": of herdr-app ls,
// with "shown": the person looks at it. "claude": Claude's own state of the session. "running":
// what it left at work. "answered": a review reply or a verified close request skips the quiet period.
export function mustStay({ t, tab, claude, screen, running, answered, explicit, now }) {
  const labels = t.labels ?? {}, state = t.status?.state;
  if (t.state !== "live" || !["done", "idle"].includes(state)) return "it is " + (state ?? "not live");
  if (tab.shown && !explicit) return "you look at it";
  if (tab.terminals.length !== 1 || tab.terminals[0].sub_agents?.length) return "its tab holds more than this session";
  if (labels.automation) return "it belongs to an automation";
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

// An empty prompt or startup dialog is not a handoff.
const started = t => t?.die_with_parent === false && t.labels?.["revive.agent"]
  && (t.turn >= 1 || ["working", "done"].includes(t.status?.state));

// A report only triggers the question. It never substitutes for the checker receipt.
function completed(answer = "") {
  const plain = answer.replace(/[*`]/g, "").trim();
  return !/\bKEEP OPEN\b/i.test(plain) && (/^Done\./i.test(plain)
    || safeReport(plain));
}
const safeReport = answer => /^(?:(?:\/close |close )?verdict:\s*)?SAFE TO CLOSE[.!]?(?:\s|$)/im.test(answer.replace(/[*`]/g, ""));

const enteredClose = user => /^(?:\$close|\/close)$/.test(user ?? "")
  || /^<command-name>\/close<\/command-name>\s*<command-message>close<\/command-message>\s*<command-args>\s*<\/command-args>$/.test(user ?? "");

function explicitRequest(agent, text, token, answer, challenge) {
  if (challenge) {
    const lines = text.split("\n");
    const at = lines.findLastIndex(line => {
      try { return readEvent(agent, JSON.parse(line))?.user === challenge; } catch { return false; }
    });
    if (at < 0) return false;
    text = lines.slice(0, at).join("\n");
    answer = finalAnswers(agent, text).at(-1);
  }
  return completed(answer) && safeReport(answer)
    && ranClose(agent, text, "--request-tab-close", answer, "Herdr close requested: " + token, enteredClose);
}

// Older runner sessions have only the parent terminal. A helper's own checkout can
// have an unrelated plan. Never interrupt a session that the runner still supervises.
async function candidate(host, t, terminal, name, last, explicit) {
  const step = t.labels[STEP];
  let root = t.labels["buvis.plan-root"];
  if (!root && step && t.parent) {
    const parent = await host.get(t.parent);
    if (parent?.status?.app === "plan-runner") root = parent.cwd;
  }
  const runnerRoot = root || (explicit ? t.cwd : null);
  const state = runnerRoot && host.runner(runnerRoot);
  if (state?.root && state.root !== runnerRoot) return null;
  const owns = a => a && (a.terminal === terminal || (a.name && a.name === t.name));
  if (owns(state?.active) || state?.batch?.jobs.some(j => owns(j) || owns(j.active) || j.cwd === t.cwd)) return null;
  if (explicit) return { work: EXPLICIT };
  const finished = finishedWork(name, await host.work(root || t.cwd));
  if (!finished && /^☰\s*step[- ]?\d/i.test(name) && completed(last)) return { work: REPORTED, open: true };
  // The next phase is a sibling, not a child of the previous phase.
  const active = state?.active;
  if (!finished && active?.terminal && step === "step-" + active.label && t.parent) {
    const peer = await host.get(active.terminal);
    if (started(peer) && peer.parent === t.parent && peer.labels[STEP] === step && peer.created_ms > t.created_ms) {
      return { work: "runner handoff to " + active.terminal, next: "plan runner session " + active.terminal, open: true };
    }
  }
  for (const child of await host.children(terminal)) {
    const peer = await host.get(child);
    if (started(peer)) return { work: finished ?? "handed over to " + (peer.name || child), next: peer.name || child, open: !finished, child: !finished };
  }
  return finished ? { work: finished } : null;
}

// Looks again at everything: the window and the session can change at any time.
async function inspect(host, act, { space, tab, terminal, t, agent, id, explicit }, answered) {
  const now = await host.get(terminal), spaces = await host.spaces(), seen = spaces.find((s) => s.id === space.id), own = seen?.tabs.find((x) => x.id === tab.id);
  if (!own || own.name !== tab.name || own.terminals[0]?.terminal !== terminal || now?.cwd !== t.cwd || now.labels?.["buvis.plan-root"] !== t.labels["buvis.plan-root"] || now.labels?.["revive.agent"] !== agent || now.labels?.["revive.session"] !== id) return { why: "it changed" };
  if (explicit && now.labels[CLOSE_REQUEST] !== t.labels[CLOSE_REQUEST]) return { why: "the close request changed" };
  const state = { t: now, tab: { ...await held(host, spaces, own), shown: seen.active && own.active }, claude: agent === "claude" ? host.claude(id)?.status : null,
    running: await host.running(now, agent, id), answered, explicit, now: host.now() };
  // The prompt comes last, so that Herdr types only into a session that nothing else keeps.
  let why = mustStay({ ...state, screen: "" });
  if (!why) {
    why = mustStay({ ...state, screen: await host.screen(terminal) });
    if (why && act && await onlySuggested(host, terminal)) why = null;
  }
  return { why, last: seen.tabs.length === 1, labels: now.labels };
}

// What to do with one session: { what, why }. With `act` it asks, closes and sets the marks.
async function handle(host, act, session, { work, next, open, child }, requested) {
  const { space, tab, terminal, t, agent, id, answers, reports, initial, text, request, explicit } = session;
  let all = initial;
  const report = !all ? { word: "open", text: "it cannot be reopened: its record or its transcript is not there" } : readReports(reports);
  const asks = report.word === "asks" ? report.text : null;
  if (act && asks !== (t.labels[ASKS] ?? null)) await host.mark(terminal, ASKS, asks);
  if (asks) return { what: "asks", why: asks };
  if (report.word === "open" && !(report.handed && next)) return { what: "stays", why: report.text };
  if (child && report.word !== "waits" && !report.handed) return { what: "stays", why: "its step or PRD is open, and its report waits for no later session" };

  // A refusal before integration should not stick after the plan or PRD is done.
  const provisional = "buvis.close-open";
  const retry = !open && t.labels[provisional] && t.labels[ASKED]?.endsWith(":" + t.labels[provisional]);
  let reply = retry ? null : replyOf(all.at(-1));
  const early = explicit || (request && !request.explicit && completed(all.at(-1)) && safeReport(all.at(-1))
    && ranClose(agent, text, "--request-close", all.at(-1), "Herdr close requested: " + request.token));
  if (requested && !reply && !early) return { what: "stays", why: "no matching /close request" };
  let seen = await inspect(host, act, session, Boolean(reply || early));
  if (seen.why) return { what: "stays", why: seen.why };
  if (!reply) {
    if (t.labels[ASKED]?.split(":")[0] === String(all.length)) return { what: "stays", why: "Herdr asked it, and it gave no clear answer" };
    if (!act) return { what: "ready", why: "Herdr asks it at the next run" };
    const ticket = randomBytes(16).toString("hex");
    if (open) await host.mark(terminal, provisional, ticket);
    await host.mark(terminal, ASKED, `${all.length}:${host.now()}:${ticket}`);
    try { await host.ask(terminal, question(work, open ? next : null, ticket), t); }
    catch (error) { await host.mark(terminal, ASKED, null); throw error; }
    for (const end = host.now() + ANSWER_MS; !reply && host.now() < end;) {
      await host.pause(3000);
      all = answers() ?? all;
      if (all.length > initial.length) reply = replyOf(all.at(-1));
    }
    if (!reply) return { what: "stays", why: "Herdr asked it, and waits for the answer" };
    seen = await inspect(host, act, session, true);
  }
  if (!reply.done) {
    if (act && request && seen.labels?.[CLOSE_REQUEST] === t.labels[CLOSE_REQUEST]) await host.mark(terminal, CLOSE_REQUEST, null);
    return { what: "stays", why: "it says that it is not done: " + reply.left };
  }
  if (seen.why) return { what: "stays", why: seen.why };
  const [, count, at, ticket] = /^(\d+):(\d+):([0-9a-f]{32})$/.exec(seen.labels[ASKED]) ?? [];
  const age = host.now() - Number(at), proof = seen.labels["buvis.close-proof"];
  if (count !== String(all.length - 1) || !(age >= 0 && age <= 15 * 60000)
      || proof !== `${ticket}:${id}:${reply.token}`) return { what: "stays", why: "missing or stale /close receipt" };
  const current = await host.get(terminal);
  const still = await candidate(host, current, terminal, tab.name, reports.at(-1), explicit);
  const latest = host.transcript(agent, id);
  const challenge = explicit ? question(EXPLICIT, null, ticket) : null;
  const matchesUser = challenge ? user => user === challenge : undefined;
  if (still?.work !== work || !latest || finalAnswers(agent, latest).length !== all.length
      || !ranClose(agent, latest, ticket, all.at(-1), all.at(-1), matchesUser)
      || (explicit && (current.labels[CLOSE_REQUEST] !== t.labels[CLOSE_REQUEST]
        || !explicitRequest(agent, latest, request.token, null, challenge)))) return { what: "stays", why: "work changed or no matching /close execution" };
  if (!act) return { what: "ready", why: "it passed /close" };
  // A shell takes the place of the last tab, so the space stays.
  await host.close(tab.id, seen.last ? { space: space.id, folder: t.cwd } : null);
  return { what: "closed", why: null };
}

// Looks at each session with a finished step or PRD. `host`: bin/close-finished.mjs.
// Gives { tab, space, terminal, work, what, why } for each.
export async function sweep(host, { act = false, requested = false } = {}) {
  const out = [];
  for (const space of (await host.spaces()).filter((s) => !s.machine)) {
    for (const tab of space.tabs.filter((x) => requested || x.name?.startsWith(MARK))) {
      for (const { terminal } of tab.terminals) {
        const row = { tab: /^\d+$/.test(tab.name) ? "unverified" : tab.name, space: space.name, terminal };
        try {
          const t = await host.get(terminal), agent = t?.labels?.["revive.agent"], id = t?.labels?.["revive.session"];
          if (!Object.hasOwn(endings, agent)) continue;
          const request = closeRequest(t.labels, host.now()), marked = tab.name?.startsWith(MARK);
          if ((requested && !request) || (!marked && !request?.explicit)) continue;
          const transcript = () => id ? host.transcript(agent, id) : null;
          const parse = text => text === null ? null : finalAnswers(agent, text);
          const text = transcript(), initial = parse(text), reports = initial?.filter(a => !replyOf(a)) ?? [];
          const receipt = replyOf(initial?.at(-1));
          const ticket = t.labels[ASKED]?.split(":")[2];
          const challenge = receipt && ticket ? question(EXPLICIT, null, ticket) : null;
          const explicit = request?.explicit && text && explicitRequest(agent, text, request.token, initial.at(-1), challenge);
          if (!marked && !explicit) continue;
          const reason = await candidate(host, t, terminal, tab.name, reports.at(-1), explicit);
          if (reason) {
            const session = { space, tab, terminal, t, agent, id, answers: () => parse(transcript()), reports, initial, text, request, explicit };
            const title = row.tab === "unverified" ? t.title || row.tab : row.tab;
            out.push({ ...row, tab: title, work: reason.work, ...await handle(host, act, session, reason, requested) });
          } else if (act && !requested && t.labels[ASKS]) await host.mark(terminal, ASKS, null);
        } catch (e) { out.push({ ...row, what: "failed", why: e.message }); }
      }
    }
  }
  return out;
}
