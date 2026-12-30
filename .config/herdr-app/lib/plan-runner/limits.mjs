// A usage limit: an agent, or one of its models, takes no work until a reset. Code finds it, because
// the notice is fixed text. The runner locks that route and starts the step again on the route of the
// same level that is open. No model is asked: a limit is no judgment.
import { makerOf } from "./agents.mjs";
import { EFFORTS } from "./plan.mjs";

const LEVELS = ["light", "standard", "deep"], HOUR = 3600000, MONTHS = "janfebmaraprmayjunjulaugsepoctnovdec";
// Claude: "You've hit your weekly limit · resets Dec 27 at 10am (Europe/Prague)", and "your Fable limit"
// for one model (51 records on this machine, 2026-12-27). Codex, from the text in its program (no stop
// was seen here): "You’ve hit your usage limit. ... or try again at 3:05 PM.", and "usage limit for
// <model>". Kiro, from the text in its program (2.37.1, no stop was seen here): "You've reached your
// monthly usage limit. Please return next month to continue building.", also weekly, daily, hourly and
// with no period, "You've reached your overage limit.", and "You're using credits faster than your rate
// limit allows. Please wait up to 2 hours before trying again." Pi shows the error of its provider on a
// line of its own, with the HTTP status first: " Error: 429 quota exceeded" (seen on this machine for
// GitHub Copilot, 2026-12-27). 429 is "too many requests", and 402 is "payment required": OpenRouter
// gives it when no credits are left (from its documentation: no such stop was seen here). The notices
// of Kiro and Pi name no model: each is a limit of the account. Copilot: see copilotLimit.
// Each agent has its own notice: a session that quotes the notice of another agent did not stop at it.
const HIT = String.raw`You['’]ve hit your (?<kind>.{1,40}?) limit(?<model> for [\w.-]+)?`;
const NOTICES = {
  claude: HIT, codex: HIT,
  kiro: String.raw`You['’]ve reached your (?:(?<period>\w+) )?(?:usage|overage) limit|You['’]re using credits faster than your rate limit allows\. Please wait (?<wait>[\w ]{1,30}?) before trying again`,
  pi: String.raw`^[ \t]*Error: (?:402|429)\b[^\n]*`,
};
const WHEN = /(?:resets|try again at|reset on)\s+(?:([a-z]{3})[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(?:(\d{4}),?\s+)?(?:at\s+)?)?(\d{1,2})(?::(\d{2}))?\s*([ap])\.?m\b(?: \([\w/+-]+\))?/i;
// These words name a limit of the account. Every other word names one model.
const ACCOUNT = /^(session|weekly|usage)$/i;
// A slash command is a command of Claude. A path has more parts ("/usr/bin"), a file has an ending
// ("/readme.md"), and a folder of the system ("/tmp") is no command: these are none.
const COMMAND = /(?:^|[\s`"'(*[])\/(?!(?:tmp|etc|var|usr|bin|sbin|opt|dev|home|private|mnt|proc|sys|root|srv|lib)\b)[a-z][\w-]*(?::[\w-]+)?(?=[\s`"'),;:!?*\]]|\.(?:\s|$)|$)/m;

// The reset in the time of this machine, which is the time that the notice shows. A time alone is
// its next occurrence. But when it is over today, and the session started before it (`since`), the
// notice meant today: that limit is over. A date with no year is the one nearest to now.
function resetOf([, month, day, year, hour, minute = "0", half], now, since) {
  const at = new Date(now), h = (Number(hour) % 12) + (half.toLowerCase() === "p" ? 12 : 0);
  const on = (y, m, d) => new Date(y, m, d, h, Number(minute)).getTime();
  if (!month) {
    const today = on(at.getFullYear(), at.getMonth(), at.getDate());
    return today > now || today >= since ? today : on(at.getFullYear(), at.getMonth(), at.getDate() + 1);
  }
  const m = MONTHS.indexOf(month.toLowerCase()) / 3;
  if (!Number.isInteger(m) || m < 0) return null;
  const years = year ? [Number(year)] : [-1, 0, 1].map((n) => at.getFullYear() + n);
  return years.map((y) => on(y, m, Number(day))).sort((a, b) => Math.abs(a - now) - Math.abs(b - now))[0];
}

// The last limit notice in a text: { line, model, until }, or null. `model`: the limit is of one
// model, so the other models of the agent still work. `until` can be past: that limit is over. A
// notice without a time that code can read locks for one hour. `since`: when the session that shows
// the text started. `agent`: whose notice counts. An agent with no notice on its screen gives null.
// The screen breaks a long notice into lines, so the text is read as one line. Not for Pi: its notice
// is one line, and the end of that line ends it.
export function limitOf(text, now, since = now, agent = "claude") {
  const flat = String(text).replace(/\s+/g, " "), hit = NOTICES[agent] ? [...(agent === "pi" ? String(text) : flat).matchAll(new RegExp(NOTICES[agent], "gim"))].at(-1) : null;
  if (!hit) return null;
  const found = hit[0].trim(), { kind, model, period, wait } = hit.groups ?? {};
  if (kind === undefined) return { line: found, model: false, until: (wait ? waitOf(wait, now) : periodEnd(period, now)) ?? now + HOUR };
  const rest = flat.slice(hit.index, hit.index + 400), when = WHEN.exec(rest);
  return { line: when ? rest.slice(0, when.index + when[0].length) : found, model: Boolean(model) || !ACCOUNT.test(kind.trim()), until: (when && resetOf(when, now, since)) ?? now + HOUR };
}

// The end of a period that a notice names with no time. A month ends at the first of the next one,
// 00:00 UTC: GitHub documents that reset, and Kiro says "next month" only. A week or a day is tried
// again at the next 00:00 UTC. null: no such word.
function periodEnd(word, now) {
  const d = new Date(now), [y, m] = [d.getUTCFullYear(), d.getUTCMonth()];
  return /^month/i.test(word ?? "") ? Date.UTC(y, m + 1, 1) : /^(week|dai)/i.test(word ?? "") ? Date.UTC(y, m, d.getUTCDate() + 1) : null;
}
// Kiro: "up to 2 hours", "up to an hour", "up to 5 minutes". "a few minutes" has no number: null.
function waitOf(words, now) {
  const m = /^up to (an?|\d+) (minute|hour)/i.exec(words);
  return m ? now + (Number(m[1]) || 1) * (m[2].toLowerCase() === "hour" ? HOUR : 60000) : null;
}
// Copilot: "in 3 hours 20 minutes", "in 45 minutes", "in under a minute", from the time `at`. null: no such words.
function spanOf(text, at) {
  const m = /\bin (?:(\d+) hours?(?: (\d+) minutes?)?|(\d+) minutes?|under a minute)\b/i.exec(text);
  return m ? at + (Number(m[1] ?? 0) * 60 + Number(m[2] ?? m[3] ?? (m[1] ? 0 : 1))) * 60000 : null;
}

// The entries of a session record: one JSON object for each line. A line that is cut is null.
const rowsOf = (lines) => String(lines).split("\n").map((l) => { try { return JSON.parse(l); } catch { return null; } });

// The limit that ended the last turn of a Copilot session, from the end of its record (the lines of
// ~/.copilot/session-state/<session>/events.jsonl): the event "session.error" of the kind "quota" (no
// usage left: seen on this machine, 2026-12-27) or "rate_limit" (from the text in its program 1.0.129:
// no such record here). A message of the person or a new turn after it: the session went on (in a
// real record, the start and the end of the refused turn come before the error). The quota notice has no
// time, so a month ends at the first of the next one. The rate notice says "reset in 3 hours 20 minutes",
// from the time of the event, or "reset on Dec 30, 2026 at 5:00 PM". null: no limit stopped the session.
export function copilotLimit(lines, now) {
  const last = rowsOf(lines).filter((e) => ["session.error", "user.message", "assistant.turn_start"].includes(e?.type)).at(-1), kind = last?.data?.errorType;
  if (last?.type !== "session.error" || !["quota", "rate_limit"].includes(kind)) return null;
  const said = String(last.data.message ?? "").replace(/ \(Request ID: [^)]*\)/, "").trim(), at = Date.parse(last.timestamp) || now, when = WHEN.exec(said);
  const until = kind === "quota" ? periodEnd(/month/i.exec(said)?.[0], at) : spanOf(said, at) ?? (when && resetOf(when, at, at));
  return { line: said || "Copilot reached a usage limit", model: /^(user_model|integration)_rate_limited$/.test(last.data.errorCode ?? ""), until: until ?? now + HOUR };
}

// The limit that ended the last turn of a Claude session, from the end of its record (the lines of
// ~/.claude/projects/<folder>/<session>.jsonl): Claude keeps the refused turn as the last entry, with
// the reset as a number. null: the session did not stop at a limit.
export function recordLimit(lines, now, requireReset = false) {
  const last = rowsOf(lines).filter((e) => e && (e.type === "assistant" || e.type === "user")).at(-1);
  if (!(last?.error === "rate_limit" && last.isApiErrorMessage)) return null;
  const said = [last.message?.content].flat().map((b) => b?.text ?? "").join(" ").trim(), seen = limitOf(said, now), info = last.apiErrorParams ?? {};
  const reset = info.rate_limit_info?.resetsAt ?? last.quotaLimits?.resetsAt;
  if (requireReset && !Number.isFinite(reset)) return null;
  return { line: said || "Claude reached a usage limit", model: info.limit_kind ? info.limit_kind === "model" : Boolean(seen?.model), until: Number.isFinite(reset) ? reset * 1000 : seen?.until ?? now + HOUR };
}

// The level of a session: the lowest level of the settings that has its model with at least its
// effort. A model that the settings do not name counts as the highest level, so a step never goes
// to a weaker route.
export const levelOf = (profiles, { agent, model, effort }) => LEVELS.find((l) => profiles[l][agent]?.[0] === model && EFFORTS.indexOf(profiles[l][agent][1]) >= EFFORTS.indexOf(effort)) ?? "deep";

// Whose usage a route takes. Pi takes a model through a provider, the first part of the name
// ("openrouter/anthropic/claude-opus-5.6"), and the usage is of that provider: a limit of OpenRouter does
// not stop a model of this machine. GitHub Copilot as the provider is the account of Copilot itself:
// both stopped in the same minute on this machine (2026-12-27), so one lock holds both.
const account = ({ agent, model }) => {
  if (agent !== "pi") return agent;
  const provider = String(model).split("/")[0];
  return provider === "github-copilot" ? "copilot" : `pi ${provider}`;
};
// Native Claude's loop uses full model IDs. The planner and helpers use tier aliases.
const modelKey = ({ agent, model }) => {
  const tier = agent === "claude" && /^claude-(opus|sonnet|haiku|fable)(?:-|\[|$)/i.exec(model);
  return `${agent} ${tier ? tier[1].toLowerCase() : model}`;
};
const holds = (locked, way) => [
  locked[account(way)], locked[modelKey(way)], locked[`${way.agent} ${way.model}`],
  /^llamacpp\d*\//.test(way.model) ? null : locked[way.agent],
].filter(Boolean);
export const lockedUntil = (locked, way) => Math.max(0, ...holds(locked, way).map(l => l.until));
export const lockKey = (limit, way) => (limit.model ? modelKey(way) : account(way));

// Callers pass only an error from a failed provider call, never a transcript or ordinary answer.
export function providerLimit(agent, message, now) {
  const text = String(message).trim().replace(/^(?:ERROR: |Error: |[■•] )/, "");
  if (agent === "copilot" && /^You have exceeded your monthly quota\b/i.test(text))
    return { line: "Copilot monthly quota", model: false, until: periodEnd("monthly", now) };
  if (agent === "pi") return limitOf(message, now, now, agent);
  if (!/^You['’](?:ve (?:hit your (?:usage|weekly|session|opus|sonnet|haiku|fable) limit\b|reached your )|re using credits faster than )/i.test(text)) return null;
  return limitOf(text, now, now, agent);
}

// Keep PRDs out of generic fallback. A separate preflight gates drive-autopilot.
export const bound = ({ kind, agent }, words) => kind === "prd" || (agent === "claude" && COMMAND.test(words));

// The route of a session. `how` itself while no limit locks it. Else the route of the same level that
// is open, with `from`, `level` and `limit`: first the model that the settings give this agent (a
// limit of one model), then the other agents of the level in the order of the settings, unless only
// this agent can do the step (`own`). An agent that the level does not name is no route there, so a
// step never goes to a weaker model. { until, limit }: each of these routes is locked, and the first
// one opens then. `how.level`: the level of a route that the settings do not name, a model of this
// machine (engine.mjs, local). Pi is the last route also for a session that ran in Pi: its model of the
// settings costs money for each token, so it is for the time when each other agent is at a limit (the
// person, 2026-12-28).
export function routeFor(profiles, locked, how, now, own) {
  if (lockedUntil(locked, how) <= now) return how;
  const level = how.level ?? levelOf(profiles, how), named = profiles[level], limit = holds(locked, how).find(l => l.until > now).why;
  const others = own ? [] : Object.keys(named).filter((a) => a !== how.agent), order = how.agent === "pi" ? [...others, "pi"] : [how.agent, ...others];
  const candidates = order.filter((agent) => named[agent]).map((agent) => ({ agent, model: named[agent][0], effort: named[agent][1] }));
  const ways = how.anthropic ? candidates.filter(w => w.agent !== "pi" && makerOf(w) === makerOf(how)) : candidates;
  const open = ways.find((w) => lockedUntil(locked, w) <= now);
  return open ? { ...how, ...open, from: `${how.agent} ${how.model} ${how.effort}`, level, limit } : { until: Math.min(lockedUntil(locked, how), ...ways.map((w) => lockedUntil(locked, w))), limit };
}

// The time of a reset for the person: the hour today, the date too on another day.
export function clock(at, now) {
  const d = new Date(at), two = (n) => String(n).padStart(2, "0"), time = `${two(d.getHours())}:${two(d.getMinutes())}`;
  return d.toDateString() === new Date(now).toDateString() ? time : `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${time}`;
}
