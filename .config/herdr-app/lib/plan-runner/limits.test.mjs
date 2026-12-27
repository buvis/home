// node --test lib/plan-runner/limits.test.mjs: how the runner reads a usage limit, and which route
// it gives a step then. The notices of Claude are the words of real records of this machine; those
// of Codex are the words in its program. All times are local, as the notices are.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { bound, clock, levelOf, limitOf, lockKey, lockedUntil, recordLimit, routeFor } from "./limits.mjs";

const { profiles } = JSON.parse(readFileSync(new URL("../../plan-runner.json", import.meta.url), "utf8"));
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
  assert.deepEqual(["low", "medium", "high"].map((e) => level("codex", "gpt-6.3-astra", e)), ["light", "standard", "deep"]);
  assert.equal(level("claude", "fable", "low"), "deep", "a model that the settings do not name never goes to a weaker route");
});

test("a locked agent gives its step to the other agent at the same level, and an open route stays as it is", () => {
  const now = at(2026, 11, 27, 9, 0), how = { kind: "session", agent: "claude", model: "opus", effort: "medium", why: "ready" };
  assert.equal(routeFor(profiles, {}, how, now, false), how);
  assert.equal(routeFor(profiles, { claude: { until: now - 1, why: WEEKLY } }, how, now, false), how, "a lock that is over locks nothing");
  const moved = routeFor(profiles, { claude: { until: now + HOUR, why: WEEKLY } }, how, now, false);
  assert.deepEqual(moved, { ...how, agent: "codex", model: "gpt-6.3-astra", effort: "medium", from: "claude opus medium", level: "standard", limit: WEEKLY });
  const back = routeFor(profiles, { codex: { until: now + HOUR, why: CODEX } }, { agent: "codex", model: "gpt-6.3-astra", effort: "high" }, now, false);
  assert.deepEqual([back.agent, back.model, back.effort], ["claude", "opus", "xhigh"]);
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
  const both = { claude: { until: now + 3 * HOUR, why: WEEKLY }, codex: { until: now + HOUR, why: CODEX } };
  assert.deepEqual(routeFor(profiles, both, how, now, false), { until: now + HOUR, limit: WEEKLY }, "the first reset ends the wait");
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
