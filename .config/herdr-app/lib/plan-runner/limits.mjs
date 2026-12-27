// A usage limit: an agent, or one of its models, takes no work until a reset. Code finds it, because
// the notice is fixed text. The runner locks that route and starts the step again on the route of the
// same level that is open. No model is asked: a limit is no judgment.
import { AGENTS, EFFORTS } from "./plan.mjs";

const LEVELS = ["light", "standard", "deep"], HOUR = 3600000, MONTHS = "janfebmaraprmayjunjulaugsepoctnovdec";
// Claude: "You've hit your weekly limit · resets Dec 27 at 10am (Europe/Prague)", and "your Fable limit"
// for one model (51 records on this machine, 2026-12-27). Codex, from the text in its program (no stop
// was seen here): "You’ve hit your usage limit. ... or try again at 3:05 PM.", and "usage limit for
// <model>".
const NOTICE = /You['’]ve hit your (.{1,40}?) limit( for [\w.-]+)?/gi;
const WHEN = /(?:resets|try again at)\s+(?:([a-z]{3})[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(?:(\d{4}),?\s+)?(?:at\s+)?)?(\d{1,2})(?::(\d{2}))?\s*([ap])\.?m\b(?: \([\w/+-]+\))?/i;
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
// the text started.
export function limitOf(text, now, since = now) {
  const flat = String(text).replace(/\s+/g, " "), hit = [...flat.matchAll(NOTICE)].at(-1);
  if (!hit) return null;
  const rest = flat.slice(hit.index, hit.index + 400), when = WHEN.exec(rest);
  return { line: when ? rest.slice(0, when.index + when[0].length) : hit[0], model: Boolean(hit[2]) || !ACCOUNT.test(hit[1].trim()), until: (when && resetOf(when, now, since)) ?? now + HOUR };
}

// The limit that ended the last turn of a Claude session, from the end of its record (the lines of
// ~/.claude/projects/<folder>/<session>.jsonl): Claude keeps the refused turn as the last entry, with
// the reset as a number. null: the session did not stop at a limit.
export function recordLimit(lines, now) {
  const rows = String(lines).split("\n").map((l) => { try { return JSON.parse(l); } catch { return null; } });
  const last = rows.filter((e) => e && (e.type === "assistant" || e.type === "user")).at(-1);
  if (!(last?.error === "rate_limit" && last.isApiErrorMessage)) return null;
  const said = [last.message?.content].flat().map((b) => b?.text ?? "").join(" ").trim(), seen = limitOf(said, now), info = last.apiErrorParams ?? {};
  const reset = info.rate_limit_info?.resetsAt ?? last.quotaLimits?.resetsAt;
  return { line: said || "Claude reached a usage limit", model: info.limit_kind ? info.limit_kind === "model" : Boolean(seen?.model), until: Number.isFinite(reset) ? reset * 1000 : seen?.until ?? now + HOUR };
}

// The level of a session: the lowest level of the settings that has its model with at least its
// effort. A model that the settings do not name counts as the highest level, so a step never goes
// to a weaker route.
export const levelOf = (profiles, { agent, model, effort }) => LEVELS.find((l) => profiles[l][agent][0] === model && EFFORTS.indexOf(profiles[l][agent][1]) >= EFFORTS.indexOf(effort)) ?? "deep";

// Until when a route is locked: by a limit of its agent, or of its model. 0: it is open.
export const lockedUntil = (locked, { agent, model }) => Math.max(locked[agent]?.until ?? 0, locked[`${agent} ${model}`]?.until ?? 0);
// The key of a lock: the agent, or one model of it.
export const lockKey = (limit, { agent, model }) => (limit.model ? `${agent} ${model}` : agent);

// Only its own agent can do such a step: autopilot runs a PRD in Claude, and a slash command is one
// of Claude.
export const bound = ({ kind, agent }, words) => kind === "prd" || (agent === "claude" && COMMAND.test(words));

// The route of a session. `how` itself while no limit locks it. Else the route of the same level that
// is open, with `from`, `level` and `limit`: first the model that the settings give this agent (a
// limit of one model), then the other agents, unless only this agent can do the step (`own`).
// { until, limit }: each of these routes is locked, and the first one opens then.
export function routeFor(profiles, locked, how, now, own) {
  if (lockedUntil(locked, how) <= now) return how;
  const level = levelOf(profiles, how), limit = (locked[how.agent]?.until > now ? locked[how.agent] : locked[`${how.agent} ${how.model}`]).why;
  const ways = [how.agent, ...(own ? [] : AGENTS.filter((a) => a !== how.agent))].map((agent) => ({ agent, model: profiles[level][agent][0], effort: profiles[level][agent][1] }));
  const open = ways.find((w) => lockedUntil(locked, w) <= now);
  return open ? { ...how, ...open, from: `${how.agent} ${how.model} ${how.effort}`, level, limit } : { until: Math.min(lockedUntil(locked, how), ...ways.map((w) => lockedUntil(locked, w))), limit };
}

// The time of a reset for the person: the hour today, the date too on another day.
export function clock(at, now) {
  const d = new Date(at), two = (n) => String(n).padStart(2, "0"), time = `${two(d.getHours())}:${two(d.getMinutes())}`;
  return d.toDateString() === new Date(now).toDateString() ? time : `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${time}`;
}
