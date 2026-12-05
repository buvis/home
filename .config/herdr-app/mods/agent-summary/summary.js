// Pure logic for the agent summary: what changed since the last summary, the
// prompt that asks about it, and the baseline to keep afterwards.

// The fields that say an agent is where it was at the last summary.
const TRACKED = ["turn", "state", "status_ms", "digest"];
const TEXT_CHARS = 4000;

export const SYSTEM = [
  "You summarize coding agents running in terminals for the person supervising them.",
  "For each agent, say what it did since its previous summary in one to three short, plain sentences.",
  "With no previous summary, say what it is working on and where it stands.",
  "Set nothing_new to true when the terminal text shows no progress beyond the previous summary.",
  "Set needs_you to the question or decision the agent is waiting on from the person, in one short sentence, else null.",
  "Use only the text given. Never ask for more information.",
  "Return exactly one entry for every agent address given.",
].join(" ");

export const SCHEMA = {
  type: "object",
  properties: {
    agents: {
      type: "array",
      items: {
        type: "object",
        properties: {
          address: { type: "string" },
          nothing_new: { type: "boolean" },
          summary: { type: "string" },
          needs_you: { type: ["string", "null"] },
        },
        required: ["address", "nothing_new", "summary", "needs_you"],
      },
    },
  },
  required: ["agents"],
};

// Digits and non-ASCII symbols go first: spinner glyphs and ticking timers
// ("✻ Sautéed for 2m 35s") redraw an idle screen without anything happening.
export function digest(text) {
  const kept = text.replace(/\d|[^\x00-\x7f\p{L}]/gu, "").replace(/\s+/g, " ").trim();
  let h = 0x811c9dc5;
  for (let i = 0; i < kept.length; i++) h = Math.imul(h ^ kept.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16);
}

export const isNew = (prev, snap) => !prev || TRACKED.some((k) => prev[k] !== snap[k]);

// The sidebar's order: waiting on the person, then done, working, idle.
const RANK = { blocked: 0, done: 1, working: 2, idle: 3 };
const rank = (item) => (item.needs_you ? 0 : RANK[item.state] ?? 4);
export const byUrgency = (items) => [...items].sort((a, b) => rank(a) - rank(b));

// Entries saved before they carried their own time get the file's. They also
// never saved the question an agent waits on, so they count as changed once.
export function readBaseline(text) {
  try {
    const b = JSON.parse(text);
    if (b && typeof b.agents === "object") {
      const agents = Object.fromEntries(Object.entries(b.agents).map(([k, e]) => [k, { ...e, needs_you: e.needs_you ?? null, at: e.at ?? b.at, digest: "at" in e ? e.digest : null }]));
      return { at: b.at, agents };
    }
  } catch {}
  return { at: null, agents: {} };
}

// Every agent with a summary, as a card: the ones written at runAt first,
// marked fresh, then the older ones; each group by urgency.
export function cards(snaps, agents, runAt) {
  const all = snaps.flatMap((s) => {
    const e = agents[s.address];
    return e?.summary ? [{ ...s, summary: e.summary, needs_you: e.needs_you, at: e.at, fresh: e.at === runAt }] : [];
  });
  return [...byUrgency(all.filter((c) => c.fresh)), ...byUrgency(all.filter((c) => !c.fresh))];
}

export function buildPrompt(changed, baseline) {
  const blocks = changed.map((s) =>
    [
      `<agent address="${s.address}">`,
      `Where: ${s.where}`,
      `Title: ${s.title || "(none)"}`,
      `App: ${s.app || "unknown"}`,
      `State: ${s.state}`,
      s.msg ? `Status message: ${s.msg}` : null,
      `Previous summary: ${baseline.agents[s.address]?.summary ?? "none"}`,
      "<terminal>",
      s.text.slice(-TEXT_CHARS),
      "</terminal>",
      "</agent>",
    ].filter((line) => line !== null).join("\n"));
  return `Summarize these ${changed.length} agents.\n\n${blocks.join("\n\n")}`;
}

// The summarizer's stdout (claude --output-format json) to one result per
// changed agent; anything else it returns is dropped.
export function readResults({ code, stdout, stderr }, changed) {
  let out;
  try {
    out = JSON.parse(stdout);
  } catch {
    throw new Error((stderr || stdout).trim() || `claude exited with ${code}`);
  }
  if (out.is_error || !out.structured_output) throw new Error(out.result || `claude: ${out.subtype ?? "no summary"}`);
  const wanted = new Set(changed.map((s) => s.address));
  const byAddress = new Map();
  for (const r of out.structured_output.agents ?? []) {
    if (!wanted.has(r.address)) continue;
    byAddress.set(r.address, { address: r.address, nothing_new: r.nothing_new === true, summary: String(r.summary ?? ""), needs_you: r.needs_you || null });
  }
  return [...byAddress.values()];
}

// An agent the summarizer answered for is recorded as it is now, with a new
// summary dated now unless it had nothing new to add to an old one; the question
// it waits on is always the one it waits on now. One it didn't
// answer for keeps its old entry, so it comes up again next time; one with no
// old entry stays out for the same reason. Agents that are gone drop out.
export function nextBaseline(baseline, snaps, results, now) {
  const answered = new Map(results.map((r) => [r.address, r]));
  const agents = {};
  for (const s of snaps) {
    const prev = baseline.agents[s.address];
    const r = answered.get(s.address);
    if (r) {
      const said = !r.nothing_new || !prev?.summary ? { summary: r.summary, needs_you: r.needs_you, at: now } : { summary: prev.summary, needs_you: r.needs_you, at: prev.at };
      agents[s.address] = { ...Object.fromEntries(TRACKED.map((k) => [k, s[k]])), ...said };
    } else if (prev) agents[s.address] = prev;
  }
  return { at: now, agents };
}
