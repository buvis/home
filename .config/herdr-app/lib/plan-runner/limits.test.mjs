// node --test lib/plan-runner/limits.test.mjs: how the runner reads a usage limit, and which route
// it gives a step then. The notices of Claude, of Copilot (its quota) and of Pi are the words of real
// records and screens of this machine; those of Codex, of Kiro and of a rate limit of Copilot are the
// words in their programs. The times of Claude and Codex are local, as their notices are.
import assert from "node:assert/strict";
import { loadModels } from "../load-models.mjs";
import { test } from "node:test";
import { bound, clock, copilotLimit, levelOf, limitOf, lockKey, lockedUntil, recordLimit, routeFor } from "./limits.mjs";

const { profiles } = loadModels();
const at = (...parts) => new Date(...parts).getTime(), HOUR = 3600000;
const WEEKLY = "You've hit your weekly limit · resets 10am (Europe/Prague) · out of usage credits";
const CODEX = "■ You’ve hit your usage limit. Upgrade to Pro (https://chatgpt.com/explore/pro), visit https://chatgpt.com/settings/usage to purchase more credits or try again at 3:05 PM.";

test("a notice of Claude gives the reset in local time, and a time alone is its next occurrence", () => {
  const morning = at(2026, 11, 27, 9, 0);
  assert.deepEqual(limitOf(WEEKLY, morning), { line: "You've hit your weekly limit · resets 10am (Europe/Prague)", model: false, until: at(2026, 11, 27, 10, 0) });
  assert.equal(limitOf(WEEKLY, at(2026, 11, 27, 11, 0)).until, at(2026, 11, 28, 10, 0), "10am is over today");
  assert.equal(limitOf("You've hit your session limit · resets 8:10pm (Europe/Prague)", morning).until, at(2026, 11, 27, 20, 10));
  assert.equal(limitOf("You've hit your weekly limit · resets 12:05am (Europe/Prague)", morning).until, at(2026, 11, 28, 0, 5));
});

test("a limit of one model is told from a limit of the account", () => {
  const now = at(2026, 11, 26, 9, 0), fable = limitOf("● You've hit your Fable limit · resets Dec 27 at 10am (Europe/Prague)", now);
  assert.deepEqual([fable.model, fable.until], [true, at(2026, 11, 27, 10, 0)]);
  for (const word of ["weekly", "session", "usage"]) assert.equal(limitOf(`You've hit your ${word} limit · resets 10am`, now).model, false, word);
  assert.equal(limitOf("You’ve hit your usage limit for gpt-6.3-astra. Try again at Dec 29th, 2026 9:15 AM.", now).model, true);
  assert.equal(lockKey({ model: true }, { agent: "claude", model: "fable" }), "claude fable");
  assert.equal(lockKey({ model: false }, { agent: "claude", model: "fable" }), "claude");
});

test("a notice of Codex is found with its typed apostrophe, and with its date", () => {
  const now = at(2026, 11, 27, 9, 0);
  assert.deepEqual([limitOf(CODEX, now).model, limitOf(CODEX, now).until], [false, at(2026, 11, 27, 15, 5)]);
  assert.equal(limitOf("You’ve hit your usage limit for gpt-6.3-astra. Try again at Dec 29th, 2026 9:15 AM.", now).until, at(2026, 11, 29, 9, 15));
});

test("a notice that the terminal broke into lines is one notice, and the last notice of a screen counts", () => {
  const now = at(2026, 11, 27, 9, 0);
  assert.equal(limitOf("  You've hit your weekly limit · resets Dec 28 at\n     10am (Europe/Prague)\n\n> ", now).until, at(2026, 11, 28, 10, 0));
  assert.equal(limitOf(`You've hit your Fable limit · resets 8pm\nwork went on\n${WEEKLY}`, now).model, false);
  assert.equal(limitOf("The tests pass. No limit was hit.", now), null);
});

test("a date with no year is the one nearest to now, and a reset that is over stays in the past", () => {
  assert.equal(limitOf("You've hit your weekly limit · resets Jan 2 at 10am (Europe/Prague)", at(2026, 11, 30, 9, 0)).until, at(2027, 0, 2, 10, 0));
  assert.equal(limitOf("You've hit your weekly limit · resets Dec 28 at 10am (Europe/Prague)", at(2027, 0, 2, 9, 0)).until, at(2026, 11, 28, 10, 0), "read after New Year: last December, not the next one");
  const late = at(2026, 11, 27, 10, 30);
  assert.ok(limitOf("You've hit your Fable limit · resets Dec 27 at 10am (Europe/Prague)", late).until < late, "the caller locks nothing for it");
});

test("a time alone that is over, on the screen of a session that started before it, is no limit of tomorrow", () => {
  const notice = "You’ve hit your usage limit. Try again at 3:05 PM.", now = at(2026, 11, 27, 15, 10);
  assert.equal(limitOf(notice, now, at(2026, 11, 27, 14, 0)).until, at(2026, 11, 27, 15, 5), "the session saw 3:05 PM come: the limit is over");
  assert.equal(limitOf(notice, now, at(2026, 11, 27, 15, 8)).until, at(2026, 11, 28, 15, 5), "the session started after it: tomorrow");
});

test("a notice with no time that code can read locks for one hour", () => {
  const now = at(2026, 11, 27, 9, 0);
  assert.deepEqual(limitOf("You've hit your usage limit · try again later", now), { line: "You've hit your usage limit", model: false, until: now + HOUR });
});

test("a notice of Kiro names no time: a month ends at the first of the next one, a week or a day at the next midnight, both UTC", () => {
  const now = Date.UTC(2026, 11, 27, 8, 0), kiro = (period) => limitOf(`• You've reached your ${period}usage limit. Please return soon to continue building. (Request ID: 1f0c)`, now, now, "kiro");
  assert.deepEqual(kiro("monthly "), { line: "You've reached your monthly usage limit", model: false, until: Date.UTC(2027, 0, 1) });
  assert.deepEqual([kiro("weekly ").until, kiro("daily ").until], [Date.UTC(2026, 11, 28), Date.UTC(2026, 11, 28)]);
  assert.deepEqual([kiro("hourly ").until, kiro("").until, limitOf("You’ve reached your overage limit.", now, now, "kiro").until], [now + HOUR, now + HOUR, now + HOUR], "no day to wait for: one hour");
});

test("a notice of Kiro about its credits gives the wait that it names", () => {
  const now = Date.UTC(2026, 11, 27, 8, 0), wait = (words) => limitOf(`You're using credits faster than your rate limit allows. Please wait ${words} before trying again. (Request ID: 1f0c)`, now, now, "kiro").until - now;
  assert.deepEqual(["up to 2 hours", "up to an hour", "up to 5 minutes", "up to a minute", "a few minutes"].map(wait), [2 * HOUR, HOUR, 5 * 60000, 60000, HOUR]);
  for (const busy of ["You're sending requests faster than your rate limit allows. Please wait a moment before trying again.", "Too many requests, please wait before trying again."]) assert.equal(limitOf(busy, now, now, "kiro"), null, "a busy service is no usage limit");
});

test("a notice counts only on the screen of its own agent: a session that quotes the notice of another agent did not stop", () => {
  const now = Date.UTC(2026, 11, 27, 8, 0), seen = (text, agent) => limitOf(text, now, now, agent) !== null;
  const notices = { claude: "You've hit your weekly limit · resets 10am", codex: "You’ve hit your usage limit. Try again at 3:05 PM.", kiro: "You've reached your monthly usage limit.", pi: "Error: 429 quota exceeded" };
  // Claude and Codex show the same words. Copilot has no notice on its screen: its record says it.
  const own = { claude: ["claude", "codex"], codex: ["claude", "codex"], kiro: ["kiro"], pi: ["pi"], copilot: [] };
  for (const [agent, mine] of Object.entries(own)) assert.deepEqual(Object.keys(notices).filter((of) => seen(notices[of], agent)), mine, agent);
});

test("the error that Pi shows for its provider is a limit when its status is 429 or 402, and the line ends the notice", () => {
  const now = Date.UTC(2026, 11, 27, 8, 0), pi = (text) => limitOf(text, now, now, "pi");
  assert.deepEqual(pi("────\n\n Error: 429 quota exceeded   \n\n If this looks like a pi bug, use /bug\n"), { line: "Error: 429 quota exceeded", model: false, until: now + HOUR });
  assert.equal(pi(" Error: 402 This request requires more credits\n\n > ").line, "Error: 402 This request requires more credits");
  for (const other of [" Error: 500 Internal Server Error", " Error: 401 No auth credentials found", " Error: connect ECONNREFUSED 127.0.0.1:8001", "   The server said: Error: 429 slow down"]) assert.equal(pi(other), null, other);
});

// The person, 2026-12-27: Pi takes local models or OpenRouter, not the usage of GitHub Copilot.
test("a limit of Pi locks the provider of its model only, and a model of GitHub Copilot in Pi shares the lock of Copilot", () => {
  const limit = { model: false }, key = (model) => lockKey(limit, { agent: "pi", model });
  assert.deepEqual([key("openrouter/anthropic/claude-opus-5.6"), key("llamacpp/unsloth/Qwen3.6-27B-MTP-GGUF:UD-Q6_K_XL"), key("github-copilot/claude-opus-5.5"), lockKey(limit, { agent: "copilot", model: "claude-opus-5.6" })], ["pi openrouter", "pi llamacpp", "copilot", "copilot"]);
  const locked = { "pi openrouter": { until: 7, why: "credits" } };
  assert.deepEqual([lockedUntil(locked, { agent: "pi", model: "openrouter/anthropic/claude-sonnet-5.6" }), lockedUntil(locked, { agent: "pi", model: "llamacpp/qwen" })], [7, 0], "a model of this machine goes on");
  assert.equal(lockedUntil({ copilot: { until: 7, why: "quota" } }, { agent: "pi", model: "github-copilot/claude-opus-5.5" }), 7, "the lock of Copilot holds its models in Pi too");
});

// The record of a Copilot session: one event for each line.
const event = (type, data, timestamp = "2026-12-27T17:16:53.479Z") => JSON.stringify({ type, timestamp, data });
const failed = (errorType, errorCode, message) => event("session.error", { errorType, errorCode, statusCode: errorType === "quota" ? 402 : 429, message });

test("the record of a Copilot session gives the quota that ended its last turn, until the first of the next month", () => {
  const now = Date.UTC(2026, 11, 27, 18, 0);
  // The order of a real record: the turn starts and ends, then the error.
  const lines = ['{"type":"session.start","data":{"sessi', event("user.message", { content: "hi" }), event("assistant.turn_start", {}), event("assistant.turn_end", {}), failed("quota", "quota_exceeded", "You have exceeded your monthly quota (Request ID: C3B2:1D6787:7AB63E:83533C:6B314805)"), event("session.shutdown", {}), ""].join("\n");
  assert.deepEqual(copilotLimit(lines, now), { line: "You have exceeded your monthly quota", model: false, until: Date.UTC(2027, 0, 1) });
  assert.equal(copilotLimit(failed("quota", "quota_exceeded", "You've reached the spending limit for this session."), now).until, now + HOUR, "no month in its words: one hour");
});

test("a rate limit in the record of a Copilot session gives its reset, counted from the time of the event", () => {
  const now = Date.UTC(2026, 11, 27, 18, 0), then = Date.parse("2026-12-27T17:16:53.479Z"), weekly = (reset) => copilotLimit(failed("rate_limit", "user_weekly_rate_limited", `You've reached your weekly rate limit. Please wait for your limit to reset ${reset} or switch to auto model to continue. Learn More (https://docs.github.com/copilot)`), now);
  assert.deepEqual([weekly("in 3 hours 20 minutes").until, weekly("in 45 minutes").until, weekly("in under a minute").until], [then + 200 * 60000, then + 45 * 60000, then + 60000]);
  assert.deepEqual([weekly("on Dec 30, 2026 at 5:00 PM").until, weekly("in 2 hours").model], [at(2026, 11, 30, 17, 0), false]);
  const model = copilotLimit(failed("rate_limit", "user_model_rate_limited", "You've hit the rate limit for this model. Please switch models or wait for your limit to reset"), now);
  assert.deepEqual([model.model, model.until], [true, now + HOUR], "one model, and no time: one hour");
  assert.equal(lockKey(model, { agent: "copilot", model: "claude-opus-5.6" }), "copilot claude-opus-5.6");
});

test("a Copilot session that went on after a limit, or that failed for another reason, did not stop at a limit", () => {
  const now = Date.UTC(2026, 11, 27, 18, 0), quota = failed("quota", "quota_exceeded", "You have exceeded your monthly quota");
  assert.equal(copilotLimit([quota, event("user.message", { content: "go on" })].join("\n"), now), null);
  assert.equal(copilotLimit([quota, event("assistant.turn_start", {})].join("\n"), now), null, "Copilot tried again by itself: a new turn started");
  assert.equal(copilotLimit(event("session.error", { errorType: "authentication", message: "You have exceeded your monthly quota" }), now), null, "the kind of the error counts, not its words");
  assert.equal(copilotLimit([event("user.message", { content: "You have exceeded your monthly quota" }), event("assistant.turn_end", {})].join("\n"), now), null);
  assert.equal(copilotLimit("", now), null);
});

// The record of a Claude session: one JSON object for each line.
const entry = (more) => JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: "ok" }] }, ...more });
const refused = (text, more = {}) => entry({ message: { content: [{ type: "text", text }] }, error: "rate_limit", isApiErrorMessage: true, apiErrorStatus: 429, ...more });

test("the record of a Claude session gives the limit that ended its last turn, with the exact reset", () => {
  const now = at(2026, 11, 27, 9, 0), reset = Math.round(at(2026, 11, 28, 10, 0) / 1000);
  const lines = ['{"type":"assistant","message":{"content":[{"type":"te', entry({}), refused(WEEKLY, { apiErrorParams: { rate_limit_info: { status: "rejected", resetsAt: reset } } }), '{"type":"turn_duration"}', ""].join("\n");
  assert.deepEqual(recordLimit(lines, now), { line: WEEKLY, model: false, until: reset * 1000 });
  const fable = "You've hit your Fable limit · resets Dec 27 at 10am (Europe/Prague)";
  assert.equal(recordLimit(refused(fable, { apiErrorParams: { limit_kind: "model", limit_model: "Fable" }, quotaLimits: { resetsAt: reset } }), now).model, true);
  assert.deepEqual(recordLimit(refused(fable), now), { line: fable, model: true, until: at(2026, 11, 27, 10, 0) }, "an older record has no kind and no number: its words say both");
});

test("a session that went on after a limit, and a session that ended its turn, did not stop at a limit", () => {
  const now = at(2026, 11, 27, 9, 0);
  assert.equal(recordLimit([refused(WEEKLY), JSON.stringify({ type: "user", message: { content: "go on" } })].join("\n"), now), null);
  assert.equal(recordLimit([entry({}), entry({ message: { content: [{ type: "text", text: `The banner reads: ${WEEKLY}` }] } })].join("\n"), now), null, "words about a limit are no limit");
  assert.equal(recordLimit("", now), null);
});

test("the level of a session is the lowest level of the settings that is not weaker than it", () => {
  const level = (agent, model, effort) => levelOf(profiles, { agent, model, effort });
  assert.deepEqual([level("claude", "sonnet", "medium"), level("claude", "opus", "medium"), level("claude", "opus", "high"), level("claude", "opus", "xhigh")], ["light", "standard", "deep", "deep"]);
  assert.equal(level("codex", "gpt-6-luna", "medium"), "light");
  assert.deepEqual(["low", "medium", "high"].map((e) => level("codex", "gpt-6.2-sol", e)), ["standard", "standard", "deep"]);
  assert.equal(level("claude", "fable", "low"), "deep", "a model that the settings do not name never goes to a weaker route");
  // Kiro takes no "medium" (tried on this machine, 2026-12-27), so its routes have "high" there: never weaker than the level.
  assert.deepEqual([level("kiro", "claude-sonnet-5.5", "high"), level("kiro", "claude-opus-5.5", "high"), level("kiro", "claude-opus-5.5", "xhigh"), level("copilot", "claude-opus-5.6", "xhigh"), level("pi", "openrouter/anthropic/claude-opus-5.6", "medium")], ["light", "standard", "deep", "deep", "standard"]);
  assert.equal(level("pi", "llamacpp/unsloth/Qwen3.6-27B-MTP-GGUF:UD-Q6_K_XL", "medium"), "deep", "a model of this machine is in no level: its step never goes to a weaker route");
});

test("when more agents are locked, the step goes to the next agent that its level names, in the order of the settings", () => {
  const now = at(2026, 11, 27, 9, 0), how = { kind: "session", agent: "claude", model: "opus", effort: "xhigh" }, lock = (...agents) => Object.fromEntries(agents.map((a, i) => [a, { until: now + (i + 2) * HOUR, why: a }]));
  const next = (...agents) => { const { agent, model, effort } = routeFor(profiles, lock(...agents), how, now, false); return [agent, model, effort]; };
  assert.deepEqual(Object.keys(profiles.deep), ["claude", "codex", "kiro", "copilot", "pi"], "the order that the tests below expect");
  assert.deepEqual(next("claude", "codex"), ["kiro", "claude-opus-5.5", "xhigh"]);
  assert.deepEqual(next("claude", "codex", "kiro"), ["copilot", "claude-opus-5.6", "xhigh"]);
  assert.deepEqual(next("claude", "codex", "kiro", "copilot"), ["pi", "openrouter/anthropic/claude-opus-5.6", "xhigh"], "Pi has usage of its own (OpenRouter), so a limit of Copilot does not stop it");
  assert.deepEqual(routeFor(profiles, lock("claude", "codex", "kiro", "copilot", "pi openrouter"), how, now, false), { until: now + 2 * HOUR, limit: "claude" });
  // A step can still name a model of GitHub Copilot in Pi: that one takes the usage of Copilot. Its next
  // route is not the model of OpenRouter that the settings give Pi: that one costs money for each token,
  // so it is the last route also for a session of Pi (the person, 2026-12-28).
  const named = { agent: "pi", model: "github-copilot/claude-opus-5.5", effort: "medium" }, pi = routeFor(profiles, lock("copilot"), named, now, false);
  assert.deepEqual([pi.agent, pi.model, pi.effort, pi.limit], ["claude", "opus", "xhigh", "copilot"]);
  const last = routeFor(profiles, lock("copilot", "claude", "codex", "kiro"), named, now, false);
  assert.deepEqual([last.agent, last.model, last.effort], ["pi", "openrouter/anthropic/claude-opus-5.6", "xhigh"], "each other agent is at a limit");
  // A model of this machine names its level, because the settings do not: a lock moves its step there.
  const local = routeFor(profiles, { "pi llamacpp8002": { until: now + HOUR, why: "locked" } }, { agent: "pi", model: "llamacpp8002/unsloth/Qwen4-35B-A3B-GGUF:UD-Q4_K_XL", effort: "medium", level: "light" }, now, false);
  assert.deepEqual([local.agent, local.model, local.effort, local.level], ["claude", "sonnet", "medium", "light"]);
});

test("an agent that a level does not name is no route at that level", () => {
  const now = at(2026, 11, 27, 9, 0), locked = { claude: { until: now + 3 * HOUR, why: WEEKLY }, codex: { until: now + HOUR, why: CODEX } };
  const some = { ...profiles, deep: { claude: profiles.deep.claude, codex: profiles.deep.codex } };
  assert.deepEqual(routeFor(some, locked, { agent: "claude", model: "opus", effort: "xhigh" }, now, false), { until: now + HOUR, limit: WEEKLY }, "Kiro at a lower level does not take a deep step");
  assert.equal(routeFor(some, locked, { agent: "claude", model: "opus", effort: "medium" }, now, false).agent, "kiro");
});

test("a locked agent gives its step to the other agent at the same level, and an open route stays as it is", () => {
  const now = at(2026, 11, 27, 9, 0), how = { kind: "session", agent: "claude", model: "opus", effort: "medium", why: "ready" };
  assert.equal(routeFor(profiles, {}, how, now, false), how);
  assert.equal(routeFor(profiles, { claude: { until: now - 1, why: WEEKLY } }, how, now, false), how, "a lock that is over locks nothing");
  const moved = routeFor(profiles, { claude: { until: now + HOUR, why: WEEKLY } }, how, now, false);
  assert.deepEqual(moved, { ...how, agent: "codex", model: "gpt-6.2-sol", effort: "medium", from: "claude opus medium", level: "standard", limit: WEEKLY });
  const back = routeFor(profiles, { codex: { until: now + HOUR, why: CODEX } }, { agent: "codex", model: "gpt-6.3-astra", effort: "high" }, now, false);
  assert.deepEqual([back.agent, back.model, back.effort], ["claude", "opus", "xhigh"]);
});

test("an Anthropic review never moves to Codex, a different family or paid Pi", () => {
  const locked = { claude: { until: 30, why: "quota" }, kiro: { until: 20, why: "quota" } };
  const how = { agent: "claude", model: "opus", effort: "medium", anthropic: true };
  const next = routeFor(profiles, locked, how, 10, false);
  assert.deepEqual([next.agent, next.model, next.effort], ["copilot", "claude-opus-5.6", "medium"]);
  const other = { ...profiles, standard: { ...profiles.standard, copilot: ["gpt-6.2-sol", "medium"] } };
  assert.deepEqual(routeFor(other, locked, how, 10, false), { until: 20, limit: "quota" });
});

test("a limit of one model moves the step to the model of the same level on the same agent", () => {
  const now = at(2026, 11, 27, 9, 0), locked = { "claude fable": { until: now + HOUR, why: "Fable" } }, how = { kind: "prd", agent: "claude", model: "fable", effort: "high" };
  const moved = routeFor(profiles, locked, how, now, true);
  assert.deepEqual([moved.agent, moved.model, moved.effort, moved.from], ["claude", "opus", "xhigh", "claude fable high"]);
  assert.equal(lockedUntil(locked, { agent: "claude", model: "opus" }), 0);
});

test("a step that only its agent can do waits for the reset, and so does a step whose every route is locked", () => {
  const now = at(2026, 11, 27, 9, 0), how = { kind: "prd", agent: "claude", model: "opus", effort: "medium" };
  assert.deepEqual(routeFor(profiles, { claude: { until: now + 3 * HOUR, why: WEEKLY } }, how, now, true), { until: now + 3 * HOUR, limit: WEEKLY });
  const all = { claude: { until: now + 3 * HOUR, why: WEEKLY }, codex: { until: now + HOUR, why: CODEX }, kiro: { until: now + 2 * HOUR, why: "Kiro" }, copilot: { until: now + 4 * HOUR, why: "Copilot" }, "pi openrouter": { until: now + 5 * HOUR, why: "Pi" } };
  assert.deepEqual(routeFor(profiles, all, how, now, false), { until: now + HOUR, limit: WEEKLY }, "the first reset ends the wait");
});

test("a PRD and a slash command stay with Claude, and a path is no slash command", () => {
  const claude = { kind: "session", agent: "claude" };
  assert.equal(bound({ kind: "prd", agent: "claude" }, "Run PRD 00231"), true);
  for (const words of ["/autopilot:review-work-completion", "Run `/code-review` on the branch", "Review it.\n   /simplify, then commit", "Then **/simplify**", "See [/lazy]", "End with /code-review."]) assert.equal(bound(claude, words), true, words);
  for (const words of ["Build the importer", "Copy /usr/bin/env and/or src/a.js", "See https://example.com/docs/page", "Write the report to /tmp.", "Mount it at /mnt", "Read /readme.md first"]) assert.equal(bound(claude, words), false, words);
  assert.equal(bound({ kind: "session", agent: "codex" }, "/code-review"), false, "Codex has no slash commands to lose");
});

test("the reset shows as an hour today, and with its date on another day", () => {
  const now = at(2026, 11, 27, 9, 0);
  assert.equal(clock(at(2026, 11, 27, 10, 5), now), "10:05");
  assert.equal(clock(at(2026, 11, 28, 10, 0), now), "2026-12-28 10:00");
});
