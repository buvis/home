// Which agent sessions are left over from a finished step or PRD, and what to do with each.
// The rule (the person, 2026-12-27): a session closes when its step or PRD is done, its last report
// asks nothing of the person, and it was quiet for 30 minutes. One that still asks gets a mark.
// Every doubt keeps the session open.

export const QUIET_MS = 30 * 60000;
export const ASKS = "buvis.asks"; // the terminal label that the sidebar shows as a mark

const cut = (text, max = 160) => { const line = text.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\s+/g, " ").trim(); return line.length > max ? line.slice(0, max - 1) + "…" : line; };

// The step or the PRD that a tab name speaks of, when it is finished; else null. "steps": the steps
// of the plan of that checkout ({ label, done }). "prds": the PRD file names by folder.
export function finishedWork(tab, { steps, prds }) {
  const label = /^step[- ]?(\d+\w*)\b/i.exec(tab)?.[1].toLowerCase();
  if (label) {
    const hits = steps.filter((s) => s.label.toLowerCase() === label);
    return hits.length === 1 && hits[0].done ? "step " + label : null;
  }
  const id = /(?:^|[^\d])(\d{5})(?!\d)/.exec(tab)?.[1];
  const has = (folder) => (prds[folder] ?? []).some((name) => name.startsWith(id));
  return id && has("done") && !["wip", "backlog", "hold"].some(has) ? "PRD " + id : null;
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

// What the reports say: { word: "clear" }, { word: "asks", text }, or { word: "open", text } when
// the session itself has something left or its reports do not say. A short answer after a report
// has no "Required" line, so the report before it still counts.
export function readReports(answers) {
  for (const answer of [...answers].reverse()) {
    const lines = answer.replace(/[*`]/g, "").split("\n").map((l) => l.replace(/^[\s>•-]+/, "").trim());
    const value = (name) => { const at = lines.findLastIndex((l) => new RegExp("^" + name + "\\b[^:]*:", "i").test(l)); return at < 0 ? null : { at, text: lines[at].slice(lines[at].indexOf(":") + 1).trim() }; };
    const none = (v) => /^(none|nothing)\s*([.,;(]|$)/i.test(v.text);
    const required = value("Required"), waiting = value("Waiting"), session = value("Session");
    if (required && !none(required)) {
      if (/^none\b/i.test(required.text)) return { word: "open", text: cut(required.text) }; // "none now", "none until ..."
      const count = !required.text || /^\d+ (steps?|decisions?)\b/i.test(required.text); // the item itself says more
      return { word: "asks", text: cut((count && lines.slice(required.at + 1).find(Boolean)) || required.text || "see its report") };
    }
    if (session && /^keep/i.test(session.text)) return { word: "open", text: cut(session.text) };
    if (waiting && !none(waiting)) return { word: "open", text: cut("waits: " + waiting.text) };
    if (required || lines.some((l) => /^Call to action:\s*none\b/i.test(l))) return { word: "clear" };
    const question = lines.findLast((l) => l.endsWith("?"));
    if (question) return { word: "asks", text: cut(question) };
  }
  return { word: "open", text: "no report says that nothing is required" };
}

// Why a session must stay whatever its report says, or null. "t": hc get. "tab": of herdr-app ls,
// with "shown": the person looks at it. "claude": Claude's own state of the session.
export function mustStay({ t, tab, claude, screen, now }) {
  const labels = t.labels ?? {}, state = t.status?.state;
  if (t.state !== "live" || !["done", "idle"].includes(state)) return "it is " + (state ?? "not live");
  if (tab.shown) return "you look at it";
  if (tab.terminals.length !== 1 || tab.terminals[0].sub_agents?.length) return "its tab holds more than this session";
  if (labels["herdr.pinned"]) return "it is pinned";
  if (labels["buvis.waiting"]) return "you put it to wait";
  if (labels["buvis.loop"]) return "it belongs to a loop";
  if (claude && claude !== "idle") return "a command of it still runs";
  if (labels["revive.agent"] === "claude" && /^❯[ \u00a0]+\S/m.test(screen.split("\n").slice(-8).join("\n"))) return "its prompt holds text";
  const quiet = now - t.status_ms;
  return quiet >= QUIET_MS ? null : "quiet for " + Math.max(0, Math.floor(quiet / 60000)) + " of 30 minutes";
}

// Looks at each session with a finished step or PRD. With "act" it closes tabs and sets the marks.
// "host": bin/close-finished.mjs. Gives { tab, space, terminal, work, what, why } for each.
export async function sweep(host, { act = false } = {}) {
  const spaces = await host.spaces(), out = [];
  const read = (agent, id) => {
    const text = id ? host.transcript(agent, id) : null;
    return text === null ? { word: "open", text: "it cannot be reopened: its record or its transcript is not there" } : readReports(finalAnswers(agent, text));
  };
  for (const space of spaces.filter((s) => !s.machine)) {
    let left = space.tabs.length;
    for (const raw of space.tabs) {
      const tab = { ...raw, shown: space.active && raw.active };
      if (!/^step[- ]?\d|\d{5}/i.test(tab.name ?? "")) continue;
      for (const { terminal } of tab.terminals) {
        const row = { tab: tab.name, space: space.name, terminal };
        try {
          const t = await host.get(terminal), agent = t?.labels?.["revive.agent"], id = t?.labels?.["revive.session"];
          if (!["claude", "codex"].includes(agent)) continue;
          const work = finishedWork(tab.name, await host.work(t.cwd)), had = t.labels[ASKS] ?? null;
          const report = work && read(agent, id);
          const asks = report?.word === "asks" ? report.text : null;
          if (act && asks !== had) await host.mark(terminal, asks);
          if (!work) continue;
          const stay = async () => { const now = await host.get(terminal); return now?.labels?.["revive.session"] === id && now ? mustStay({ t: now, tab, claude: host.claude(id), screen: await host.screen(terminal), now: host.now() }) : "it changed"; };
          const why = report.word === "clear" ? await stay() : report.text;
          // The last tab takes its space along, and a worktree without a space is forgotten.
          if (act && !why) {
            await host.close(tab.id, left === 1 ? { space: space.id, folder: t.cwd } : null);
            left = Math.max(1, left - 1);
          }
          out.push({ ...row, work, what: asks ? "asks" : why ? "stays" : act ? "closed" : "ready", why });
        } catch (e) { out.push({ ...row, what: "failed", why: e.message }); }
      }
    }
  }
  return out;
}
