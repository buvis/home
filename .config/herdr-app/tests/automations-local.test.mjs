// The rules of the local edits to the automations mod (a gallery mod).
// Run: node --test tests/automations-local.test.mjs
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { expand, installHost, norm, walk } from "./harness.mjs";
import { archiveFile, briefingFile, briefingForPrompt, latestFeedback, recordReview, reviewLedger, savesReport } from "../mods/automations/briefing-reviews.mjs";
import { OTHER, assignGroup, groupJobs, groupOf, groupsFile, readGroups, readHeader, sortInbox } from "../mods/automations/inbox.mjs";

const name = "useful-local-ai-models";
const time = "2026-12-11T08:00:00.000Z";
const run = { automation: name, run_id: `${name}-1`, terminal: "t1", status: "done" };

test("review records are per completed run and feedback is scoped to its job", () => {
  assert.throws(() => recordReview({}, { ...run, status: "running" }, "", time), /completed/);
  assert.equal(archiveFile("/home", { ...run, run_id: `${name}-../escape` }), null);
  let reviews = recordReview({}, run, "Earlier feedback", time);
  const next = { ...run, run_id: `${name}-2` };
  reviews = recordReview(reviews, next, "  More measurements  ", "2026-12-12T08:00:00.000Z");
  assert.equal(latestFeedback(reviews, name), "More measurements");
  assert.equal(latestFeedback(reviews, "weekly-cricut-project"), "");
  const edited = recordReview(reviews, run, "Updated feedback", "2026-12-13T08:00:00.000Z");
  assert.equal(edited[run.run_id].reviewedAt, time);
  assert.equal(latestFeedback(edited, name), "Updated feedback");
});

// A stand-in for the scheduler CLI and a temp home, for the hook that runs in the agent's session.
function hookHome(t, job, fixtures) {
  const home = mkdtempSync(join(tmpdir(), "herdr-briefings-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const source = briefingFile(home, job);
  mkdirSync(dirname(source), { recursive: true });
  const scheduler = join(home, ".local/bin/herdr-automations");
  mkdirSync(dirname(scheduler), { recursive: true });
  writeFileSync(scheduler, `#!/bin/sh\nprintf '%s' '${JSON.stringify(fixtures)}'\n`, { mode: 0o700 });
  const hook = fileURLToPath(new URL("../mods/automations/briefing-hook.mjs", import.meta.url));
  const invoke = (event, terminal = "t2") => execFileSync(process.execPath, [hook], {
    encoding: "utf8", input: JSON.stringify(event), env: { ...process.env, HOME: home, HC_TERMINAL_ID: terminal },
  });
  return { home, source, invoke };
}

test("hooks archive only the active terminal's edition, then pass job feedback forward", (t) => {
  const fixtures = [{ ...run, status: "done" }, { ...run, status: "running", run_id: `${name}-2`, terminal: "t2" }];
  const { home, source, invoke } = hookHome(t, name, fixtures);
  writeFileSync(source, "A different edition now occupies the rolling file\n");
  const write = {
    hook_event_name: "PostToolUse", cwd: dirname(source), tool_name: "Write",
    tool_input: { file_path: source, content: "This week's edition\n" },
  };
  invoke(write, "t1");
  assert.throws(() => readFileSync(archiveFile(home, fixtures[0])), { code: "ENOENT" });
  invoke(write);
  assert.equal(readFileSync(archiveFile(home, fixtures[1]), "utf8"), "This week's edition\n");
  writeFileSync(reviewLedger(home), JSON.stringify(recordReview({}, run, "More measurements", time)));
  const prompt = { hook_event_name: "UserPromptSubmit", prompt: `Save the result to ${source}` };
  assert.match(JSON.parse(invoke(prompt)).hookSpecificOutput.additionalContext, /More measurements/);
  assert.equal(invoke({ ...prompt, prompt: `Save to ${briefingFile(home, "weekly-cricut-project")}` }), "");
  assert.equal(invoke({ ...prompt, prompt: `Read ${source}. Save to ${briefingFile(home, "weekly-cricut-project")}` }), "", "no feedback of one job for a prompt that names two");
});

test("every job that writes its own report file gets a copy by run, not only the first three briefings", (t) => {
  const job = "upstream-ecc";
  const active = { automation: job, run_id: `${job}-7`, terminal: "t2", status: "running" };
  const { home, source, invoke } = hookHome(t, job, [active]);
  const write = (file_path) => ({ hook_event_name: "PostToolUse", cwd: dirname(source), tool_name: "Write", tool_input: { file_path, content: "Status: nothing to do\n" } });
  invoke(write(briefingFile(home, "another-job")));
  assert.throws(() => readFileSync(archiveFile(home, active)), { code: "ENOENT" }, "a report file of another job is not this run's report");
  invoke(write(source));
  assert.equal(readFileSync(archiveFile(home, active), "utf8"), "Status: nothing to do\n");
});

test("a job saves a report only when its prompt names its own report file", () => {
  const prompt = (job) => `Read ${briefingFile("/home", job)} first. Save the report to ${briefingFile("/home", job)}.`;
  assert.equal(savesReport("/home", { name: "upstream-ecc", prompt: prompt("upstream-ecc") }), true);
  assert.equal(savesReport("/home", { name: "weekly-digest", prompt: "Summarize the commits." }), false);
  assert.equal(savesReport("/home", { name: "reader", prompt: prompt("upstream-ecc") }), false, "the file of another job");
  assert.equal(savesReport("/home", { name: "../escape", prompt: prompt("../escape") }), false);
  assert.equal(briefingForPrompt("/home", prompt("upstream-ecc")), "upstream-ecc");
  assert.equal(briefingForPrompt("/home", `Save to ${briefingFile("/home", "a.b")}, then stop`), "a.b");
  assert.equal(briefingForPrompt("/home", "Save it somewhere"), undefined);
  assert.equal(briefingForPrompt("/home", `Reports are in /home/.local/state/herdr-automations/briefings/. Save to ${briefingFile("/home", "ecc")}.`), "ecc");
  const two = `Read ${briefingFile("/home", "upstream-ecc")}. Save to ${briefingFile("/home", "weekly-digest")}.`;
  assert.equal(briefingForPrompt("/home", two), undefined, "a prompt with the report files of two jobs belongs to neither");
  assert.equal(savesReport("/home", { name: "weekly-digest", prompt: two }), false, "so the panel and the hook agree");
  assert.equal(archiveFile("/home", { automation: "upstream-ecc", run_id: "upstream-ecc-12" }), "/home/.local/state/herdr-automations/archive/upstream-ecc-12.md");
  assert.equal(archiveFile("/home", { automation: "../x", run_id: "../x-12" }), null);
});

test("a report asks for no review only when its first lines say nothing to do", () => {
  assert.deepEqual(readHeader("# ECC\nStatus: nothing to do\nSummary: No new commits.\n\nBody"), { quiet: true, summary: "No new commits." });
  assert.deepEqual(readHeader("**Status:** Nothing to do.\n**Summary:** all clean"), { quiet: true, summary: "all clean" });
  assert.deepEqual(readHeader("Status: action needed\nSummary: 3 pull requests wait"), { quiet: false, summary: "3 pull requests wait" });
  assert.deepEqual(readHeader("A briefing with no header lines"), { quiet: false, summary: "" });
  assert.deepEqual(readHeader(null), { quiet: false, summary: "" }, "no saved copy");
  assert.equal(readHeader(`${"line\n".repeat(12)}Status: nothing to do`).quiet, false, "only the first lines count");
});

const at = (n) => `2026-12-${String(n).padStart(2, "0")}T09:00:00+01:00`;
const done = (job, n, more = {}) => ({ automation: job, run_id: `${job}-${n}`, status: "done", at: at(n), seen: false, ...more });
const rules = (reports, { reviewed = [], quiet = [] } = {}) => ({
  reviewable: (r) => r.status === "done" && reports.includes(r.automation),
  reviewed: (r) => reviewed.includes(r.run_id), quiet: (r) => quiet.includes(r.run_id),
});
const ids = (list) => list.map((r) => r.run_id);

test("a job asks for the person once: with its newest finished run", () => {
  const runs = [ // newest first, as the scheduler lists them
    done("digest", 27), done("audit", 26), done("ecc", 25, { status: "failed" }), done("audit", 19),
    done("ecc", 18, { status: "failed" }), done("digest", 13, { status: "failed" }), done("ecc", 11),
  ];
  const { needs, rest } = sortInbox(runs, rules(["audit"]));
  assert.deepEqual(ids(needs), ["ecc-25", "audit-26"], "failures first; the older failure and the older report do not ask again");
  assert.deepEqual(ids(rest), ["digest-27", "audit-19", "ecc-18", "digest-13", "ecc-11"], "the rest stays unread, newest first");
});

test("a failure that a newer good run replaced, or that was opened, asks no more", () => {
  const replaced = sortInbox([done("ecc", 27), done("ecc", 20, { status: "missed" })], rules([]));
  assert.deepEqual([ids(replaced.needs), ids(replaced.rest)], [[], ["ecc-27", "ecc-20"]]);
  const opened = sortInbox([done("ecc", 27, { status: "failed", seen: true })], rules([]));
  assert.deepEqual([ids(opened.needs), ids(opened.rest)], [[], []]);
  const running = sortInbox([done("ecc", 27, { status: "running" }), done("ecc", 20, { status: "failed" })], rules([]));
  assert.deepEqual(ids(running.needs), ["ecc-20"], "a run at work is not a finished run");
});

test("a report waits until it is reviewed, also after it was opened; a quiet one does not wait", () => {
  const runs = [done("audit", 27, { seen: true }), done("purge", 26)];
  assert.deepEqual(ids(sortInbox(runs, rules(["audit", "purge"])).needs), ["audit-27", "purge-26"]);
  const later = sortInbox(runs, rules(["audit", "purge"], { reviewed: ["audit-27"], quiet: ["purge-26"] }));
  assert.deepEqual([ids(later.needs), ids(later.rest)], [[], ["purge-26"]], "the quiet report is only unread");
});

test("a report that waits is not hidden by a later run without one, and each machine's failure asks", () => {
  const missed = sortInbox([done("audit", 27, { status: "missed" }), done("audit", 20, { seen: true })], rules(["audit"]));
  assert.deepEqual(ids(missed.needs), ["audit-27", "audit-20"], "the missed run and the report that nobody reviewed");
  const cancelled = sortInbox([done("audit", 27, { status: "cancelled", seen: true }), done("audit", 20, { seen: true })], rules(["audit"]));
  assert.deepEqual(ids(cancelled.needs), ["audit-20"]);
  const machines = sortInbox([done("deps", 27, { machine: "mini" }), done("deps", 26, { status: "failed", machine: "vps" })], rules([]));
  assert.deepEqual([ids(machines.needs), ids(machines.rest)], [["deps-26"], ["deps-27"]], "a good run on one machine does not clear the other's failure");
});

const jobs = (...names) => names.map((n) => ({ name: n }));

test("jobs show in their groups: the file's order, then other groups by name, the ungrouped last", () => {
  const groups = readGroups(JSON.stringify({ order: ["Upstream", "Agents", "Empty"], jobs: { ecc: "Upstream", audit: "Agents", brush: "Repos", cricut: "Backups", gone: "Upstream" } }));
  const shown = groupJobs(jobs("loose", "brush", "audit", "cricut", "ecc", "constructor"), groups);
  assert.deepEqual(shown.map((g) => [g.name, g.jobs.map((j) => j.name)]), [
    ["Upstream", ["ecc"]], ["Agents", ["audit"]], ["Backups", ["cricut"]], ["Repos", ["brush"]], [OTHER, ["loose", "constructor"]],
  ]);
  assert.equal(groupOf(groups, "__proto__"), OTHER);
  assert.deepEqual(groupJobs([], groups), []);
});

test("the groups file is read strictly, and a missing one means no groups", () => {
  assert.deepEqual(readGroups(null), { order: [], jobs: {} });
  assert.deepEqual(readGroups('{"order":[" Upstream ","",7,"Upstream"],"jobs":{"a":" Upstream ","b":"","c":3}}'), { order: ["Upstream"], jobs: { a: "Upstream" } });
  assert.throws(() => readGroups("[]"), /groups\.json/);
  assert.throws(() => readGroups("{broken"), /groups\.json/);
  assert.equal(groupsFile("/home"), "/home/.local/state/herdr-automations/groups.json");
});

test("saving a job moves it to its group, and a rename takes the old name out", () => {
  const start = { order: ["Upstream"], jobs: { ecc: "Upstream" } };
  assert.deepEqual(assignGroup(start, "audit", " Agents ", null), { order: ["Upstream", "Agents"], jobs: { ecc: "Upstream", audit: "Agents" } });
  assert.deepEqual(assignGroup(start, "ecc-weekly", "Upstream", "ecc"), { order: ["Upstream"], jobs: { "ecc-weekly": "Upstream" } });
  assert.deepEqual(assignGroup(start, "ecc", "", "ecc"), { order: ["Upstream"], jobs: {} }, "no group: the job is ungrouped");
  assert.deepEqual(assignGroup(start, "ecc", "other", "ecc").jobs, {}, "Other is no group of its own");
  assert.deepEqual(assignGroup(start, "gallery", "upstream", null), { order: ["Upstream"], jobs: { ecc: "Upstream", gallery: "Upstream" } }, "the heads show capitals only: no second group that looks the same");
  assert.deepEqual(start, { order: ["Upstream"], jobs: { ecc: "Upstream" } }, "the old value is not changed");
});

// ---- the panel, on the shared harness ----

const files = {};
const host = { home: "/home", theme: {}, agents: [], terminals: [], machines: [], panes: [], window: { visible: true }, written: [], notes: [], stale: 0, ran: [], shared: {} };
globalThis.__herdr = new Proxy({}, { get: (_t, call) => (...args) => {
  if (call === "run") { host.ran.push(args); return undefined; }
  if (call === "shared") return host.shared[args[0]];
  if (call === "setShared") { host.shared[args[0]] = args[1]; return undefined; }
  if (call === "readTextFile") return Promise.resolve(files[args[0]] ?? null);
  if (call === "writeTextFile") {
    // As the host: a write against an old text is refused. `stale` refuses that many writes.
    if (host.stale-- > 0 || (files[args[0]] ?? null) !== args[2]) return Promise.reject(new Error("stale snapshot"));
    host.written.push(args); files[args[0]] = args[1]; return Promise.resolve(null);
  }
  if (call === "notify") { host.notes.push(args[0]); return undefined; }
  return host[call];
} });
const reset = () => {
  for (const key of Object.keys(files)) delete files[key];
  Object.assign(host, { agents: [], terminals: [], panes: [], shared: {}, stale: 0 });
  host.written.length = 0; host.notes.length = 0; host.ran.length = 0;
};
const stored = new Map();
globalThis.localStorage = { getItem: (key) => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value) };
const hooks = installHost();
const { default: Automations } = await import("../mods/automations/main.js");
hooks.deregister();

const cx = { timer: { every() {}, after() {} }, spawn() {}, notify() {}, stop_propagation() {}, focus_handle: () => ({ focus() {} }) };
// A cx that runs its tasks: `await work.done()` waits for what a click started.
const working = () => {
  const tasks = [], work = { ...cx, spawn: (task) => { tasks.push(task(work)); }, done: () => Promise.all(tasks) };
  return work;
};
const job = (n, more = {}) => ({ name: n, cron: "0 9 * * 0", template: "herdr-maintenance", workspace: "root", next: at(28), prompt: "", ...more });
function panel(automations, runs = []) {
  const view = new Automations();
  view.init({}, cx);
  view.list = { automations, invalid: [], paused: false, scheduler: 1 };
  view.runs = runs;
  return view;
}
// A panel on one view: "inbox", "sessions" or "schedules".
function on(filter, automations, runs) {
  const view = panel(automations, runs);
  view.filter = filter;
  return view;
}
const idOf = (node) => node.calls?.find(([call]) => call === "id")?.[1][0];
const shown = (view) => walk(expand(view.renderList({}, cx))).map(idOf).filter((id) => /^(group|auto|inbox)-|^unread$/.test(id ?? ""));
const press = (view, id, with_ = cx) => walk(expand(view.renderList({}, cx))).find((n) => idOf(n) === id).on.on_click({}, with_);
const saving = (n) => `Save the report to ${briefingFile("/home", n)}.`;

test("the sidebar opens the Inbox even when the panel shows Schedules", () => {
  reset();
  const view = panel([job("ecc")], [done("ecc", 27, { status: "failed" })]);
  view.filter = "schedules";
  view.view = { kind: "detail", name: "ecc" };
  host.shared["automations.open-inbox"] = true;
  assert.ok(walk(expand(view.render(cx))).some((node) => idOf(node) === "inbox-ecc-27"));
  assert.equal(host.shared["automations.open-inbox"], null);
});

test("Run now uses the green Plan play icon and starts only the selected job", () => {
  const view = panel([job("ecc"), job("digest")]);
  const t = { ansi2: "#118822", foreground: "#cccccc" };
  const row = expand(view.row(view.list.automations[1], t));
  const play = row.kids.at(-1);
  const prop = (node, name) => node.calls.find(([key]) => key === name)?.[1][0];
  assert.equal(idOf(play), "run-digest");
  assert.equal(["mx", "mr", "px", "pr"].reduce((sum, key) => sum + (prop(row, key) ?? 0), 0), 8,
    "play lines up with the Plan column");
  assert.equal(play.kids[0].path, "mods/tab-notes/play.svg");
  assert.equal(prop(play.kids[0], "text_color"), t.ansi2);
  assert.equal(prop(play.kids[0], "size"), 12);
  assert.deepEqual(["w", "h", "tooltip"].map((key) => prop(play, key)), [18, 18, "Run now"]);
  const hover = prop(play, "hover");
  assert.equal(hover({ bg: (color) => color }), t.ansi2 + "33");
  const calls = [];
  view.act = (_, args) => calls.push(args);
  let stopped = false;
  play.on.on_click({}, { ...cx, stop_propagation() { stopped = true; } });
  assert.equal(stopped, true, "the row must not also open");
  assert.deepEqual(calls, [["run", "digest", "--bg"]]);
});

test("job actions use green for run, resume and retry, yellow for changes and red for deletion", () => {
  const t = { ansi2: "green", ansi3: "yellow", blocked: "red" };
  for (const disabled of [false, true]) {
    const view = panel([job("ecc", { disabled })], [done("ecc", 27, { status: "failed", machine: "local" })]);
    view.list.target_actions_supported = true;
    view.view = { kind: "detail", name: "ecc" };
    const nodes = walk(expand(view.renderDetail(t, cx)));
    const ink = (id) => nodes.find((n) => idOf(n) === id).calls.find(([k]) => k === "text_color")[1][0];
    assert.deepEqual(["d-run", "d-pause", "d-edit", "d-rm", "retry-ecc-27"].map(ink),
      ["green", disabled ? "green" : "yellow", "yellow", "red", "green"]);
  }
});

test("the views never mix: the inbox, the open sessions and the schedules each stand alone, with their counts", () => {
  reset();
  stored.clear();
  const runs = [done("ecc", 27, { status: "failed" }), done("digest", 27, { space: "sp1", terminal: "t1", seen: true }), done("digest", 26)];
  host.agents = [{ address: "t1", pane: "p1", tab: "tb1", space: "sp1", status: "idle", since: Date.now() }];
  const view = panel([job("digest")], runs);
  view.list.invalid = [{ name: "broken", message: "Invalid schedule" }];
  const pick = (filter) => walk(expand(view.render(cx))).find((n) => idOf(n) === `filter-${filter}`).on.on_click({}, cx);
  const pills = () => walk(expand(view.render(cx))).filter((n) => /^filter-/.test(idOf(n) ?? "")).map(norm);
  const rows = (v = view) => walk(expand(v.renderList({}, cx))).map(idOf)
    .filter((id) => /^(inbox-|unread$|sessions-|session-t|group-|auto-)/.test(id ?? ""));
  assert.equal(view.filter, "inbox", "the inbox comes first");
  assert.deepEqual(pills(), ["Inbox 2", "Sessions 1", "Schedules 1"], "the inbox counts what needs you and what is unread");
  assert.deepEqual(rows(), ["inbox-ecc-27", "unread"]);
  assert.doesNotMatch(norm(expand(view.renderList({}, cx))), /Invalid schedule|SESSIONS|OTHER/);
  pick("sessions");
  assert.deepEqual(rows(), ["sessions-idle", "session-t1"]);
  assert.doesNotMatch(norm(expand(view.renderList({}, cx))), /NEEDS YOU|OTHER/);
  assert.deepEqual(rows(panel(view.list.automations, runs)), rows(), "reopening restores the view");
  assert.match(norm(expand(on("sessions", []).renderList({}, cx))), /No open sessions/);
  press(view, "close-idle");
  pick("schedules");
  assert.deepEqual(rows(), ["group-Other", "auto-digest"]);
  assert.match(norm(expand(view.renderList({}, cx))), /Invalid schedule/);
  assert.doesNotMatch(norm(expand(view.renderList({}, cx))), /NEEDS YOU/);
  pick("sessions");
  press(view, "close-idle");
  assert.deepEqual(host.ran, [], "changing views cancels the previous close confirmation");
  stored.set("list.filter", "plans");
  assert.equal(panel([]).filter, "schedules", "an older saved view still opens its place");
  stored.set("list.filter", "all");
  assert.equal(panel([]).filter, "inbox");
  reset();
});

test("the list shows each job on one line under its group, and a folded group hides its jobs", () => {
  stored.clear();
  stored.set("list.filter", "schedules");
  const view = panel(jobs("digest", "ecc", "loose", "gallery").map((j) => job(j.name)));
  view.groups = { order: ["Upstream", "Digests"], jobs: { ecc: "Upstream", gallery: "Upstream", digest: "Digests" } };
  assert.deepEqual(shown(view), ["group-Upstream", "auto-ecc", "auto-gallery", "group-Digests", "auto-digest", "group-Other", "auto-loose"]);
  press(view, "group-Upstream");
  assert.deepEqual(shown(view), ["group-Upstream", "group-Digests", "auto-digest", "group-Other", "auto-loose"]);
  assert.deepEqual(shown(panel(view.list.automations)).slice(0, 2), ["group-Other", "auto-digest"], "no groups file: all jobs are ungrouped");
  const again = panel(view.list.automations);
  again.groups = view.groups;
  assert.equal(shown(again).includes("auto-ecc"), false, "the fold is kept for the next start");
  press(again, "group-Upstream");
  assert.equal(shown(again).includes("auto-ecc"), true);
});

test("section labels use readable supporting text and counts stand out on raised badges", () => {
  const t = { dim: "dim", muted: "muted", foreground: "foreground", raised: "raised" };
  const nodes = ["inbox", "schedules"].flatMap((f) => walk(expand(on(f, [job("ecc")], [done("ecc", 27, { status: "failed" })]).renderList(t, cx))));
  const ink = (n) => n.calls.find(([key]) => key === "text_color")?.[1][0];
  for (const label of ["NEEDS YOU", "OTHER"]) {
    const heading = nodes.find((n) => n.kids.includes(label));
    assert.equal(ink(heading), t.muted, label);
    assert.equal(ink(heading.kids.find((n) => n.kids?.includes("1"))), t.foreground, label);
  }
});

test("a folded group still says what its jobs do: a failure, else the next run", () => {
  stored.clear();
  stored.set("list.filter", "schedules");
  // The panel reads the real clock for a next run: a fixed date here failed from the day it passed.
  const next = new Date(Date.now() + 3 * 86400e3);
  next.setHours(9, 0, 0, 0);
  const view = panel([job("ecc", { last: { status: "failed" } }), job("gallery"), job("digest", { next: next.toISOString() }), job("old", { disabled: true, last: { status: "failed" } })]);
  view.groups = { order: ["Upstream", "Digests", "Paused"], jobs: { ecc: "Upstream", gallery: "Upstream", digest: "Digests", old: "Paused" } };
  const heads = Object.fromEntries(walk(expand(view.renderList({}, cx))).filter((n) => /^group-/.test(idOf(n) ?? "")).map((n) => [idOf(n), norm(n)]));
  assert.match(heads["group-Upstream"], /^UPSTREAM 2 1 failed$/);
  assert.match(heads["group-Digests"], /^DIGESTS 1 \w{3} 09:00$/);
  assert.equal(heads["group-Paused"], "PAUSED 1", "a paused job neither fails nor runs next");
});

test("the list asks for the person once per job, and keeps the other unread runs folded", () => {
  stored.clear();
  const runs = [done("ecc", 27, { status: "failed", error: "the agent reported an error" }), done("digest", 27), done("ecc", 20, { status: "failed" })];
  const view = panel([job("ecc"), job("digest")], runs);
  assert.deepEqual(shown(view), ["inbox-ecc-27", "unread"]);
  assert.match(norm(expand(view.renderList({}, cx))), /NEEDS YOU 1 ecc failed .* the agent reported an error UNREAD 2 Mark all read/);
  press(view, "unread");
  assert.deepEqual(shown(view).filter((id) => !/^(group|auto)-/.test(id)), ["inbox-ecc-27", "unread", "inbox-digest-27", "inbox-ecc-20"]);
  assert.match(norm(expand(panel([job("digest")]).renderList({}, cx))), /^NEEDS YOU Nothing needs you\.$/);
});

test("a refresh reads the first lines of each job's newest report once, and the list shows them", async () => {
  stored.clear();
  const report = (n) => `Read ${briefingFile("/home", n)}. Save the report to ${briefingFile("/home", n)}.`;
  const automations = [job("deps", { prompt: report("deps") }), job("purge", { prompt: report("purge") }), job("digest")];
  const runs = [done("deps", 27), done("purge", 27), done("digest", 27), done("deps", 20)];
  for (const key of Object.keys(files)) delete files[key];
  files[archiveFile("/home", runs[0])] = "Status: action needed\nSummary: 3 dependency pull requests, 1 security\n";
  files[archiveFile("/home", runs[1])] = "Status: nothing to do\nSummary: no stale files\n";
  files[groupsFile("/home")] = JSON.stringify({ order: ["Upstream"], jobs: { deps: "Upstream" } });
  const view = panel([]);
  view.bin = "herdr-automations";
  view.cli = async ([verb]) => JSON.stringify(verb === "ls" ? { automations, invalid: [] } : runs);
  await view.refresh(cx);
  assert.deepEqual(Object.keys(view.headers).sort(), ["deps-27", "purge-27"], "not the older report, and not a job without a report");
  delete files[archiveFile("/home", runs[0])];
  await view.refresh(cx);
  assert.equal(view.headers["deps-27"].summary, "3 dependency pull requests, 1 security", "a finished run's copy is read once");
  const text = norm(expand(view.renderList({}, cx)));
  assert.match(text, /NEEDS YOU 1 deps Needs review .* 3 dependency pull requests, 1 security UNREAD 3/);
  view.filter = "schedules";
  assert.deepEqual(shown(view), ["group-Upstream", "auto-deps", "group-Other", "auto-purge", "auto-digest"]);
  view.filter = "inbox";
  press(view, "unread");
  assert.match(norm(expand(view.renderList({}, cx))), /purge Nothing to do/);
});

test("a groups file that cannot be read keeps the last groups, and stops neither failures nor reports", async () => {
  reset();
  stored.clear();
  const automations = [job("deps", { prompt: saving("deps") })];
  let runs = [done("deps", 27)];
  files[archiveFile("/home", runs[0])] = "Status: nothing to do\n";
  files[groupsFile("/home")] = JSON.stringify({ order: ["Upstream"], jobs: { deps: "Upstream" } });
  const view = panel([]);
  view.bin = "herdr-automations";
  view.cli = async ([verb]) => JSON.stringify(verb === "ls" ? { automations, invalid: [] } : runs);
  await view.refresh(cx);
  files[groupsFile("/home")] = "{broken";
  runs = [done("deps", 28, { status: "failed", error: "boom" }), done("deps", 27)];
  files[archiveFile("/home", done("deps", 26))] = "Status: nothing to do\n";
  await view.refresh(cx);
  await view.refresh(cx);
  assert.deepEqual(view.groups.jobs, { deps: "Upstream" });
  assert.deepEqual(host.notes.map((n) => n.title), ["The automation groups could not be read", "deps failed"], "said once, and the failure still finds the person");
  assert.equal(view.headers["deps-27"].quiet, true, "the report under the failed run is still the job's newest report");
  assert.deepEqual(shown(view).filter((id) => /^inbox-/.test(id)), ["inbox-deps-28"]);
});

test("Mark all read leaves a failure that still waits unread", async () => {
  reset();
  stored.clear();
  const runs = [done("ecc", 27, { status: "failed" }), done("digest", 27), done("digest", 20)];
  const view = panel([job("ecc"), job("digest")], runs), calls = [], work = working();
  view.bin = "herdr-automations";
  view.cli = async (args) => { calls.push(args); return JSON.stringify(args[0] === "ls" ? view.list : view.runs); };
  press(view, "seen-all", work);
  await work.done();
  assert.deepEqual(calls.filter(([verb]) => verb === "seen"), [["seen", "digest-27"], ["seen", "digest-20"]]);
  calls.length = 0;
  view.runs = runs.slice(1);
  press(view, "seen-all", work);
  await work.done();
  assert.deepEqual(calls.filter(([verb]) => verb === "seen"), [["seen", "--all"]], "no failure waits: one call marks all");
});

test("a job that the scheduler saved stays saved when its group cannot be written", async () => {
  reset();
  files[groupsFile("/home")] = "{broken";
  const view = panel([job("ecc")]), work = working();
  view.entry = () => ({ name: "ecc" });
  view.put = async () => ({});
  view.form = { group: { value: () => "Upstream" }, original: null, result: null };
  view.save(work);
  await work.done();
  assert.equal(view.form, null, "the form closes: the job is saved");
  assert.deepEqual(view.view, { kind: "detail", name: "ecc" });
  assert.match(host.notes[0].title, /^ecc is saved, but not its group$/);
  assert.equal(files[groupsFile("/home")], "{broken", "a file that cannot be read is not replaced");
  view.put = async () => ({ problem: "cron is invalid" });
  view.form = { group: { value: () => "" }, original: null, result: null };
  view.save(work);
  await work.done();
  assert.equal(view.form.result.problem, "cron is invalid", "refused by the scheduler: the form stays, with the reason");
});

test("saving a job's group writes the groups file only when it changes", async () => {
  reset();
  const view = panel([job("ecc")]);
  await view.saveGroup("ecc", "", null);
  assert.equal(host.written.length, 0, "no group and no file: no file is made");
  await view.saveGroup("ecc", "Upstream", null);
  assert.deepEqual(JSON.parse(files[groupsFile("/home")]), { order: ["Upstream"], jobs: { ecc: "Upstream" } });
  assert.equal(host.written[0][2], null, "a new file is created");
  await view.saveGroup("ecc", "Upstream", "ecc");
  assert.equal(host.written.length, 1, "no write for the same group");
  await view.saveGroup("ecc-weekly", "Upstream", "ecc");
  assert.equal(host.written[1][2], host.written[0][1], "a change is written against the text that was read");
  assert.deepEqual(view.groups.jobs, { "ecc-weekly": "Upstream" });
  host.stale = 1;
  await view.saveGroup("gallery", "Upstream", null);
  assert.deepEqual(JSON.parse(files[groupsFile("/home")]).jobs, { "ecc-weekly": "Upstream", gallery: "Upstream" }, "another writer was first: read again, once");
  host.stale = 2;
  await assert.rejects(view.saveGroup("deps", "Upstream", null), /stale/);
});

// ---- the sidebar's count, and the sessions ----

// What the sidebar gets: the script that it runs, with a temp home and a stand-in for the scheduler CLI.
const countScript = fileURLToPath(new URL("../mods/automations/needs-you.mjs", import.meta.url));
// `texts`: the state files. A text of null makes a folder in the place of the file, which no read opens.
function sidebarCount(t, automations, runs, texts) {
  const home = mkdtempSync(join(tmpdir(), "herdr-needs-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const bin = join(home, ".local/bin");
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, "herdr-automations"), '#!/bin/sh\ncat "$(dirname "$0")/$1.json"\n', { mode: 0o700 });
  writeFileSync(join(bin, "ls.json"), JSON.stringify({ automations: automations(home), invalid: [] }));
  writeFileSync(join(bin, "history.json"), JSON.stringify(runs));
  for (const [path, text] of Object.entries(texts(home))) {
    mkdirSync(text === null ? path : dirname(path), { recursive: true });
    if (text !== null) writeFileSync(path, text);
  }
  return JSON.parse(execFileSync(process.execPath, [countScript], { encoding: "utf8", env: { ...process.env, HOME: home } }));
}

test("the sidebar recovers dedicated automation spaces from history and leaves shared spaces alone", (t) => {
  const automations = () => [job("weekly"), job("shared", { workspace: "existing", workspace_id: "sp3" })];
  const runs = [
    done("weekly", 27, { space: "sp1", terminal: "t1" }),
    done("weekly", 27, { space: "remote/sp1", machine: "remote", terminal: "remote/t1" }),
    done("weekly", 27, { space: "sp2", machine: "remote", terminal: "remote/t2" }),
    done("shared", 27, { space: "sp3", terminal: "t3" }),
    done("weekly", 27, { space: "sp4" }),
  ];
  const { spaces, sharedSpaces } = sidebarCount(t, automations, runs, () => ({}));
  assert.deepEqual(spaces,
    [["sp1", "weekly"], ["remote/sp1", "weekly"], ["remote/sp2", "weekly"]]);
  assert.deepEqual(sharedSpaces, ["sp3"]);
});

test("the sidebar gets the runs that the panel lists under Needs you", async (t) => {
  reset();
  stored.clear();
  const automations = (home) => [job("ecc"), job("digest"), ...["gallery", "purge", "deps"].map((n) => job(n, { prompt: `Save the report to ${briefingFile(home, n)}.` }))];
  const runs = [done("ecc", 27, { status: "failed" }), done("digest", 27), done("gallery", 27), done("purge", 27), done("deps", 27), done("gallery", 20)];
  const texts = (home) => ({
    [archiveFile(home, runs[2])]: "Status: action needed\nSummary: 2 new mods\n",
    [archiveFile(home, runs[3])]: "Status: nothing to do\n",
    [archiveFile(home, runs[4])]: "Status: action needed\n",
    [archiveFile(home, runs[5])]: "Status: action needed\n",
    [reviewLedger(home)]: JSON.stringify(recordReview({}, runs[4], "", time)),
  });
  assert.deepEqual(sidebarCount(t, automations, runs, texts).needs, [{ id: "ecc-27", name: "ecc", status: "failed" }, { id: "gallery-27", name: "gallery", status: "review" }], "one failure and one report: not the quiet, the reviewed or the older report");
  Object.assign(files, texts("/home"));
  const view = panel([]);
  view.bin = "herdr-automations";
  view.cli = async ([verb]) => JSON.stringify(verb === "ls" ? { automations: automations("/home"), invalid: [] } : runs);
  await view.refresh(cx);
  assert.deepEqual(shown(view).filter((id) => /^inbox-/.test(id)), ["inbox-ecc-27", "inbox-gallery-27"], "the panel lists the same two runs");
  assert.equal(host.shared["automations.needs"], "ecc-27 gallery-27", "and it says so, for the sidebar to count again");
  assert.deepEqual(sidebarCount(t, automations, [], () => ({})), { needs: [], spaces: [], sharedSpaces: [] }, "no run and no state file: nothing to count");
});

test("the sidebar's list keeps a report that cannot be read, and a count that fails gives its reason in one line", (t) => {
  const automations = (home) => [job("gallery", { prompt: `Save the report to ${briefingFile(home, "gallery")}.` })];
  const runs = [done("gallery", 27)];
  assert.deepEqual(sidebarCount(t, automations, runs, (home) => ({ [archiveFile(home, runs[0])]: null })).needs, [{ id: "gallery-27", name: "gallery", status: "review" }],
    "as in the panel, which lists that report and says why it has no summary");
  // The sidebar shows the last line of stderr. Node's own report of a thrown error ends with its version.
  const home = mkdtempSync(join(tmpdir(), "herdr-needs-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const count = () => spawnSync(process.execPath, [countScript], { encoding: "utf8", env: { ...process.env, HOME: home } });
  const none = count();
  assert.deepEqual([none.status, none.stdout], [1, ""]);
  assert.match(none.stderr, /^spawnSync .*herdr-automations ENOENT\n$/, "no scheduler CLI: one line that names it");
  mkdirSync(join(home, ".local/bin"), { recursive: true });
  writeFileSync(join(home, ".local/bin/herdr-automations"), "#!/bin/sh\necho 'reading the jobs' >&2\necho 'Error: the job file is invalid' >&2\nexit 3\n", { mode: 0o700 });
  const refused = count();
  assert.deepEqual([refused.status, refused.stderr], [1, "Error: the job file is invalid\n"], "the CLI's last word, and nothing after it");
});

test("the panel lists the agents in automation spaces, failed runs first, and closes those that wait for nothing on a second click", () => {
  reset();
  stored.clear();
  const automations = [job("ecc"), job("digest"), job("gallery"), job("purge"), job("deps", { prompt: saving("deps") }), job("mine", { workspace: "existing", workspace_id: "spX" }), job("audit")];
  const runs = [
    done("ecc", 27, { space: "sp1", terminal: "t1", status: "running" }),
    done("digest", 27, { space: "sp2", terminal: "t2", seen: true }),
    done("gallery", 27, { space: "sp4", terminal: "t4" }),
    done("deps", 27, { space: "sp7", terminal: "t7" }),
    done("mine", 27, { space: "spX", terminal: "tX" }),
    // The terminal of this failed run ended, and another came back in its space.
    done("audit", 25, { space: "spA", terminal: "tA-old", status: "failed" }),
    done("digest", 20, { space: "sp3", terminal: "t3", status: "failed", seen: true }),
  ];
  // t3 shares its tab with a pane of the person. tX runs in a space of the person: not a session.
  // t9 is a helper the run started: it has no run of its own, and takes its space's.
  const agent = (address, space, status, tab = `tb-${address}`) => ({ address, pane: `p-${address}`, tab, space, status, since: Date.now() });
  host.agents = [agent("t1", "sp1", "working"), agent("t2", "sp2", "done"), agent("t3", "sp3", "idle"), agent("t4", "sp4", "blocked"),
    agent("t7", "sp7", "idle"), agent("tX", "spX", "idle"), agent("t9", "sp2", "idle"), agent("tA", "spA", "done")];
  host.panes = [...host.agents.map((a) => ({ pane: a.pane, tab: a.tab, terminal: a.address })), { pane: "p-mine", tab: "tb-t3", terminal: "t8" }];
  const view = on("sessions", automations, runs);
  view.reports = new Set(["deps"]);
  const ids = () => walk(expand(view.renderList({}, cx))).map(idOf).filter((id) => /^(sessions-|session-)/.test(id ?? ""));
  assert.deepEqual(ids(), ["sessions-failed", "session-tA", "sessions-blocked", "session-t4", "sessions-working", "session-t1",
    "sessions-done", "session-t2", "session-close-t2", "sessions-idle", "session-t3", "session-close-t3", "session-t7", "session-t9", "session-close-t9"]);
  const text = norm(expand(view.renderList({}, cx)));
  assert.match(text, /^All still open\. /, "the view says that every row is a session still open");
  assert.match(text, /FAILED 1 × audit now NEEDS/, "a failure that a later run made good is no failure: digest-20 is idle");
  assert.match(text, /NEEDS INPUT 1 ! gallery now WORKING/);
  assert.match(text, /DONE, NOT SEEN 1 digest now × IDLE/);
  assert.match(text, /IDLE 3 digest now × deps now digest now ×$/, "the heading says the state: the rows do not repeat it");
  assert.doesNotMatch(text, /in inbox|rerun/);
  assert.equal(norm(walk(expand(view.render(cx))).find((n) => idOf(n) === "filter-sessions")), "Sessions 7", "the count is the sidebar's: the agents in the automation spaces");
  const close = () => norm(walk(expand(view.renderList({}, cx))).find((n) => idOf(n) === "close-idle"));
  assert.equal(close(), "Close 3 that wait for nothing", "not the busy ones, and not those that wait in the Inbox");
  press(view, "session-t4");
  press(view, "session-close-t2");
  assert.deepEqual(host.ran, [["pane.focus", { terminal: "t4" }], ["tab.close", { id: "tb-t2" }]], "a click goes there; one close leaves the question to Herdr");
  host.ran.length = 0;
  press(view, "close-idle");
  assert.deepEqual(host.ran, [], "the first click only asks");
  assert.equal(close(), "Terminate 3? Click again");
  host.agents[1] = { ...host.agents[1], status: "working" };
  assert.equal(close(), "Close 2 that wait for nothing", "the list changed");
  press(view, "close-idle");
  assert.deepEqual(host.ran, [], "the sessions changed since the first click: nothing closes");
  press(view, "close-idle");
  assert.deepEqual(host.ran, [["pane.close", { pane: "p-t3" }], ["tab.close", { id: "tb-t9", confirmed: true }]],
    "in a shared tab only its pane goes; its own tab goes with it");
});
