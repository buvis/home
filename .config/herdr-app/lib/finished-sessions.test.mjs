// Rule: a finished or handed-off session closes only when its last report asks nothing,
// it was quiet for 10 minutes, nothing of it runs, and it returns a verified receipt. Every doubt
// keeps it open, and a space never closes.
// Run: node --test lib/finished-sessions.test.mjs
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { ASKED, ASKS, MARK, QUIET_MS, finalAnswers, finishedWork, isAgentInFront, laterPrograms, mustStay, question, ranClose, readReports, replyOf, runningTasks, sweep } from "./finished-sessions.mjs";
import { kiroTasks } from "./kiro-close.mjs";

const NOW = 1_800_000_000_000;
const STEPS = [{ label: "7", done: true }, { label: "8", done: false }, { label: "22e", done: true }, { label: "9", done: true }, { label: "9", done: true }];
const PRDS = { done: ["00183-eval-v2.md", "00300-again.md"], wip: ["00300-again.md"], hold: ["00263-x.md"], backlog: [] };
const work = (tab, mark = MARK + " ") => finishedWork(mark + tab, { steps: STEPS, prds: PRDS });

test("a step's one PRD can finish before the runner ticks its box", () => {
  const match = (title, decl = {}) => finishedWork("☰ step-8 · review", { steps: [{ label: "8", title, decl, done: false }], prds: PRDS });
  assert.equal(match("Run PRD 00183 eval"), "PRD 00183");
  assert.equal(match("Evaluate", { prd: "00183-eval-v2.md" }), "PRD 00183");
  for (const title of ["Run PRD 00300 again", "Run PRDs 00183, 00300", "Check tests from PRD 00183", "Run PRD 00183 and 00263"]) assert.equal(match(title), null);
});

test("a tab is finished only with one ticked step of its number, or a PRD that is in done and nowhere else", () => {
  assert.equal(work("step-7"), "step 7");
  assert.equal(work("Step 22e Claude Code"), "step 22e");
  assert.equal(work("00183-review-3"), "PRD 00183");
  assert.equal(work("finish-00183"), "PRD 00183");
  for (const open of ["step-8", "step-9", "step-70", "run-00263", "00300-build", "run-100183", "validate-design", "1"]) assert.equal(work(open), null, open);
  for (const own of ["step-7", "Step 22e Claude Code", "00183-review-3"]) assert.equal(work(own, ""), null, `${own}: without the mark it is a tab of the person`);
});

const word = (...answers) => readReports(answers).word;
test("a report asks nothing only when it says so", () => {
  assert.equal(word("Done.\n\n**Call to action**\n- **Required:** none.\n- Follow-up: run 7."), "clear");
  assert.equal(word("- **Required (only you can do this):** none\n- **Session:** close it. The plan holds the rest."), "clear");
  assert.equal(word("Call to action: none"), "clear");
  assert.equal(word("All tests pass."), "open", "it does not say");
  assert.equal(word(), "open");
});

test("a report that asks, waits or wants to go on keeps its session", () => {
  assert.deepEqual(readReports(["- **Required (only you):** 1 decision\n  a. Decide: the merge of [PR 366](https://x.test/366)."]), { word: "asks", text: "a. Decide: the merge of PR 366." });
  assert.deepEqual(readReports(["Required:\n1. Press Clean up."]), { word: "asks", text: "1. Press Clean up." });
  assert.deepEqual(readReports(["Required for [step 7](/plan.md:41):\n1. Read the text."]), { word: "asks", text: "1. Read the text." }, "the colon of a link ends nothing");
  assert.equal(word("Required: none now. I ask you when CI is green."), "open");
  assert.equal(word("Waiting: the CI run."), "open", "it does not say that nothing is required");
  assert.equal(word("Required: none.\nSession: keep it open until the loop ends."), "open");
});

test("a session whose report waits is asked, so one that handed its work to a successor closes", async () => {
  const handover = "Required: none.\nWaiting: the review runs in the next tab.";
  assert.equal(word(handover), "waits");
  for (const [reply, what] of [[YES, "closed"], ["HERDR-CLOSE: no, its result comes back here", "stays"]]) {
    const w = windowOf([tabOf(1, "step-7")], { t1: of("a") }, { a: handover }, { a: reply });
    assert.deepEqual(await whats(w), [what]);
  }
});

test("after a report, a short answer keeps its verdict, and a question asks", () => {
  assert.equal(word("Required: none.", "Deleted the branch."), "clear");
  assert.equal(word("Required: decide the merge.", "The branch is 3 commits ahead."), "asks");
  assert.deepEqual(readReports(["Required: none.", "Two ways.\nWhich one do you want?"]), { word: "asks", text: "Which one do you want?" });
  assert.equal(word("Required: decide the merge.", "Merged.\nRequired: none."), "clear");
});

const claudeLine = (text, more = {}) => JSON.stringify({ type: "assistant", isSidechain: false, message: { stop_reason: "end_turn", content: [{ type: "text", text }] }, ...more });
const codexLine = (text, phase) => JSON.stringify({ type: "response_item", payload: { type: "message", role: "assistant", phase, content: [{ type: "output_text", text }] } });
test("only the answer that ends a turn is a report", () => {
  const between = claudeLine("Required: none.").replace("end_turn", "tool_use");
  assert.deepEqual(finalAnswers("claude", [between, claudeLine("side", { isSidechain: true }), claudeLine("last"), '{"half "end_turn"'].join("\n")), ["last"]);
  assert.deepEqual(finalAnswers("codex", [codexLine("on it", "commentary"), codexLine("end", "final_answer")].join("\n")), ["end"]);
});

const kiroLine = (type, fields = {}) => JSON.stringify({ payload: { type, ...fields } });
test("Kiro requires its observed turn end and a successful result from the checker", () => {
  const command = "python3 ~/.agents/skills/close/scripts/check_close.py --herdr ticket";
  const rows = [
    kiroLine("user", { content: "/close" }),
    kiroLine("tool_call", { toolName: "execute_bash", toolCallId: "call", args: { command }, turnId: "turn" }),
    kiroLine("tool_result", { toolCallId: "call", status: "approved", turnId: "turn" }),
    kiroLine("tool_result", { toolCallId: "call", content: "receipt", status: "completed", success: true, turnId: "turn" }),
    kiroLine("assistant", { operationType: "Say", content: "receipt", turnId: "turn" }),
    kiroLine("turn_end", { boundarySource: "observed", stopReason: "end_turn", turnId: "turn" }),
    kiroLine("user", { content: "", source: "steer" }),
  ];
  assert.deepEqual(finalAnswers("kiro", rows.join("\n")), ["receipt"]);
  assert.equal(ranClose("kiro", rows.join("\n"), "ticket", "receipt", "receipt", user => user === "/close"), true);
  assert.equal(ranClose("kiro", rows.slice(0, 5).join("\n"), "ticket", "receipt"), false);
  for (const [from, to] of [['"success":true','"success":false'], ['"boundarySource":"observed"','"boundarySource":"synthetic"']]) {
    assert.equal(ranClose("kiro", rows.join("\n").replace(from, to), "ticket", "receipt"), false);
  }
  assert.equal(ranClose("kiro", rows.concat(kiroLine("user", { content: "Wait" })).join("\n"), "ticket", "receipt"), false);
  const secondTurn = rows.slice();
  secondTurn[3] = kiroLine("tool_result", { toolCallId: "call", content: "receipt", status: "completed", success: true, turnId: "another" });
  assert.equal(ranClose("kiro", secondTurn.join("\n"), "ticket", "receipt"), false);
});

test("Kiro stays open while a tool or subagent still runs after a turn", () => {
  const waiting = [
    kiroLine("tool_call", { toolCallId: "job" }),
    kiroLine("tool_result", { toolCallId: "job", status: "approved" }),
    kiroLine("tool_call", { toolCallId: "read" }),
    kiroLine("tool_result", { toolCallId: "read", status: "approved", success: true, content: "file read" }),
    kiroLine("sub_agent_start", { subSessionId: "worker" }),
    kiroLine("turn_end", { boundarySource: "observed", stopReason: "end_turn", turnId: "turn" }),
  ];
  assert.deepEqual(kiroTasks(waiting.join("\n")), ["Kiro has unfinished tool calls", "Kiro has unfinished subagents"]);
  waiting.push(
    kiroLine("tool_result", { toolCallId: "job", status: "completed", success: true }),
    kiroLine("sub_agent_complete", { subSessionId: "worker", status: "completed" }),
  );
  assert.deepEqual(kiroTasks(waiting.join("\n")), []);
});

const session = (labels = {}, more = {}) => ({ state: "live", cwd: "/repo", status: { state: "done" }, status_ms: NOW - QUIET_MS, labels: { "revive.agent": "claude", "revive.session": "s1", ...labels }, ...more });
const TAB = { id: "tb1", name: "step-7", active: false, terminals: [{ terminal: "t1", sub_agents: [] }] };
const stay = (more = {}) => mustStay({ t: session(), tab: TAB, claude: "idle", running: [], screen: "────\n❯ \n────", now: NOW, ...more });

test("a session in use, or one that the person keeps, stays", () => {
  assert.equal(stay(), null);
  const cases = {
    working: { t: session({}, { status: { state: "working" } }) },
    blocked: { t: session({}, { status: { state: "blocked" } }) },
    recent: { t: session({}, { status_ms: NOW - QUIET_MS + 1 }) },
    "automatic closure disabled": { t: session({ "buvis.keep-open": "1" }) },
    pinned: { t: session({ "herdr.pinned": "1" }) },
    waiting: { t: session({ "buvis.waiting": "-" }) },
    loop: { t: session({ "buvis.loop": "autoclaude" }) },
    shown: { tab: { ...TAB, shown: true } },
    "a second pane": { tab: { ...TAB, terminals: [...TAB.terminals, { terminal: "t2" }] } },
    helper: { tab: { ...TAB, terminals: [{ terminal: "t1", sub_agents: [{}] }] } },
    "a background command": { claude: "shell" },
    "a Claude that does not say idle": { claude: undefined },
    "a subagent": { running: ["a subagent"] },
    "a subagent after its answer": { running: ["a subagent"], answered: true },
    "a draft": { screen: "────\n❯ and then\n────" },
  };
  for (const [name, more] of Object.entries(cases)) assert.ok(stay(more), name);
  assert.equal(stay({ ...cases.recent, answered: true }), null, "its own answer ended the quiet time");
});

test("only a single receipt line can be a yes", () => {
  assert.deepEqual(replyOf(YES), { done: true, token: TOKEN });
  assert.equal(replyOf(YES + "\nMore work.").done, false);
  assert.equal(replyOf("Nothing is left.\n**HERDR-CLOSE: yes**").done, false);
  assert.deepEqual(replyOf("HERDR-CLOSE: no, a test run is open"), { done: false, left: "a test run is open" });
  assert.equal(replyOf("HERDR-CLOSE: yes, but the loop still runs").done, false);
  assert.equal(replyOf("HERDR-CLOSE: yes\nHERDR-CLOSE: no, wait").done, false);
  assert.equal(replyOf("Yes, close it."), null);
  assert.equal(replyOf(undefined), null);
});

const row = (min, toolUseResult, text = "") => JSON.stringify({ timestamp: new Date(NOW + min * 60000).toISOString(), toolUseResult, message: { content: text } });
const ended = (id, status = "completed") => `<task-notification>\n<task-id>${id}</task-id>\n<status>${status}</status>\n</task-notification>`;
test("a background command, a subagent and a wake-up count until they end", () => {
  const left = (...rows) => runningTasks(rows.join("\n"), { since: NOW, now: NOW + 3600000 });
  const shell = row(1, { backgroundTaskId: "b1" }), agent = row(1, { isAsync: true, agentId: "a1" });
  assert.deepEqual(left(shell, agent), ["a background command", "a subagent"]);
  assert.deepEqual(left(shell, agent, row(2, undefined, ended("b1", "failed")), row(3, undefined, ended("a1"))), []);
  assert.deepEqual(left(shell, row(2, { task_id: "b1", task_type: "local_bash" })), [], "the session stopped it");
  assert.deepEqual(left(shell, row(2, undefined, "<task-notification>\n<task-id>b1</task-id>\nnews\n</task-notification>")), ["a background command"], "news is no end");
  assert.deepEqual(left(row(-5, { backgroundTaskId: "b0" })), [], "it went with the process before this one");
  assert.deepEqual(left(row(1, { scheduledFor: NOW + 7200000 })), ["a scheduled wake-up"]);
  assert.deepEqual(left(row(1, { scheduledFor: NOW + 7200000 }), row(2, { scheduledFor: 0, stopped: true })), []);
});

test("a program below the agent counts when it started later than the agent", () => {
  const all = [{ pid: 1, ppid: 0, start: 0, command: "claude" }, { pid: 2, ppid: 1, start: 5000, command: "mcp" }, { pid: 3, ppid: 2, start: 900000, command: "npm test" }, { pid: 4, ppid: 9, start: 900000, command: "other" }];
  assert.deepEqual(laterPrograms(all, 1), ["npm test"]);
  const awake = (command) => laterPrograms([all[0], { pid: 5, ppid: 1, start: 900000, command }], 1);
  assert.deepEqual(awake("caffeinate -i -t 300"), [], "Claude itself keeps the Mac awake for a turn, and a while longer");
  assert.equal(awake("caffeinate -i npm test").length, 1, "this one runs work");
  assert.deepEqual(laterPrograms(all.slice(0, 2), 1), []);
  assert.equal(laterPrograms(all, 77).length, 1, "an agent that is not found is a doubt");
});

const codeHost = homedir() + "/.local/share/mise/installs/aqua-openai-codex/0.180.0/bin/codex-code-mode-host --listen grpc+stdio://";
const repl = "/Applications/ChatGPT.app/Contents/Resources/cua_node/bin/node_repl";
const runtime = homedir() + "/Library/Application Support/kiro-cli/runtime/3.14.0-16362ad33f480ad8";
const acp = `${runtime}/node --experimental-wasm-modules ${runtime}/kas/node_modules/@kiro/agent/dist/server/acp-server.js --transport=stdio --auth=acp-callback`;
const chain = (...commands) => commands.map((command, i) => ({ pid: i + 1, ppid: i, start: i * 85818, command }));

test("a late tool host does not hold a finished agent open, but commands under it do", () => {
  for (const agent of ["claude", "codex", "copilot", "pi", "kiro-cli"]) {
    assert.deepEqual(laterPrograms(chain(agent, repl), 1), [], agent);
    assert.deepEqual(laterPrograms(chain(agent, repl, "npm test"), 1), ["npm test"], agent);
    assert.deepEqual(laterPrograms(chain(agent, "node server.js --stdio"), 1), ["node server.js --stdio"], agent);
  }
});

test("a restarted Kiro server still exposes jobs from the agent", () => {
  const tree = chain("kiro-cli chat", runtime + "/bun --trust-all-tools", acp);
  tree[1].start = 100;
  assert.deepEqual(laterPrograms(tree, 1), []);
  assert.deepEqual(laterPrograms([...tree, { pid: 4, ppid: 3, start: 190000, command: "pytest" }], 1), ["pytest"]);
  assert.equal(laterPrograms([...tree.slice(0, 2), { ...tree[2], command: acp + " --extra" }], 1).length, 1);
  assert.equal(laterPrograms(chain("kiro-cli", acp), 1).length, 1, "wrong parent");
  assert.equal(laterPrograms(tree.map(p => ({ ...p, command: p.command.replaceAll(homedir(), "/tmp") })), 1).length, 1);
});

test("a similar name, extra arguments or a shell cannot hide a background job", () => {
  for (const command of [codeHost + " run", codeHost.replace(homedir(), "/tmp"), "/tmp/node_repl", repl + " build", "sh -c " + codeHost]) {
    assert.equal(laterPrograms(chain("codex", command), 1).length, 1, command);
  }
  assert.equal(laterPrograms(chain("codex", "bash", codeHost), 1).length, 2);
  assert.equal(laterPrograms(chain("claude", codeHost), 1).length, 1);
});

test("a language server of the agent is no work, and neither is what it starts", () => {
  const later = (...commands) => laterPrograms([{ pid: 1, ppid: 0, start: 0, command: "claude" }, ...commands.map((command, i) => ({ pid: i + 2, ppid: i + 1, start: 900000, command }))], 1);
  const pyright = "node /m/npm-pyright/latest/node_modules/.bin/../.mise/pyright@1.1.414/node_modules/pyright/langserver.index.js --stdio", rust = "/r/toolchains/stable-aarch64-apple-darwin/bin/rust-analyzer";
  for (const server of [pyright, rust, "node /m/bin/typescript-language-server --stdio"]) assert.deepEqual(later(server), [], server);
  assert.deepEqual(later(rust, "cargo check --workspace"), [], "its own check");
  const watch = '/bin/sh -c exec 3<&0; "$@" & watcher=$!; (read -r _ <&3; kill 0) & stopper=$!; wait $watcher; kill $stopper sh /opt/homebrew/opt/git/bin/git -c protocol.ext.allow=never -c core.fsmonitor=false x';
  assert.deepEqual(later(watch, "/opt/homebrew/opt/git/bin/git -c protocol.ext.allow=never x"), [], "Claude's own git watcher");
  assert.equal(later(watch.replace(/\/opt\/homebrew.*/, "npm test")).length, 1, "the wrapper around other work");
  for (const job of ["node build-language-server.js",rust + " analysis-stats .", "cargo check --workspace"]) assert.equal(later(job).length, 1, job);
});

// A window with one space. `reports` and `replies` by session id: the last report, and what the
// session answers to Herdr (nothing when it is not given).
function windowOf(tabs, sessions, reports, replies = {}) {
  const did = [], said = Object.fromEntries(Object.entries(reports).map(([id, text]) => [id, [text]]));
  let clock = NOW, open = tabs;
  return {
    did, said, now: () => clock, pause: async (ms) => { clock += ms; }, claude: () => ({ status: "idle" }), screen: async () => "❯ ", running: async () => [],
    spaces: async () => [{ id: "sp1", name: "repo", machine: null, active: true, tabs: open }],
    get: async (t) => sessions[t],
    work: async () => ({ steps: STEPS, prds: PRDS }),
    runner: () => null,
    transcript: (_agent, id) => said[id]?.map((text) => {
      const t = Object.values(sessions).find((s) => s.labels["revive.session"] === id);
      return text === YES ? claudeRun(t.labels[ASKED]?.split(":")[2]) : claudeLine(text);
    }).join("\n") ?? null,
    children: async (t) => Object.keys(sessions).filter((c) => sessions[c].parent === t),
    mark: async (t, key, text) => { did.push([key, t, text]); sessions[t] = { ...sessions[t], labels: { ...sessions[t].labels, [key]: text } }; },
    async ask(t, text) {
      const id = sessions[t].labels["revive.session"];
      did.push(["ask", t]);
      const work = finishedWork(tabs.find((x) => x.terminals[0].terminal === t).name, { steps: STEPS, prds: PRDS });
      const ticket = sessions[t].labels[ASKED]?.split(":")[2];
      assert.match(ticket, /^[0-9a-f]{32}$/);
      assert.equal(text, question(work, work ? null : "next", ticket));
      assert.ok(text.includes("~/.agents/skills/close/SKILL.md"));
      sessions[t].labels["buvis.close-proof"] = `${ticket}:${id}:${TOKEN}`;
      assert.equal(/is finished/.test(text), Boolean(work), "an open step is not called finished");
      if (replies[id]) said[id].push(replies[id]);
    },
    close: async (tab, keep) => { did.push(["close", tab, keep]); open = open.filter((x) => x.id !== tab); },
  };
}
const tabOf = (n, name, mark = MARK + " ") => ({ id: `tb${n}`, name: mark + name, active: false, terminals: [{ terminal: `t${n}`, sub_agents: [] }] });
const of = (id, labels = {}) => session({ "revive.session": id, ...labels });
const whats = async (w, act = true) => (await sweep(w, { act })).map((r) => r.what);
const NONE = "Required: none.", TOKEN = "e".repeat(32), YES = "HERDR-CLOSE: yes " + TOKEN;
const REQUEST = "buvis.close-request";
const SAFE = "SAFE TO CLOSE\n" + NONE;
const requestRun = (answer, proof = TOKEN) => [
  JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id: "request", name: "Bash", input: { command: "python3 ~/.agents/skills/close/scripts/check_close.py --request-close" } }] } }),
  JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "request", content: "Herdr close requested: " + proof + "\nSAFE TO CLOSE" }] } }),
  claudeLine(answer),
].join("\n");
const command = (ticket) => `python3 ~/.agents/skills/close/scripts/check_close.py --herdr ${ticket}`;
const claudeRun = (ticket) => [
  JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id: "c", name: "Bash", input: { command: command(ticket) } }] } }),
  JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "c", content: YES }] } }),
  claudeLine(YES),
].join("\n");
const closed = (w) => w.did.filter(([what]) => what === "close");

test("a finished Kiro plan tab closes after a fresh checker receipt", async () => {
  const sessions = { t1: { ...of("a", { "revive.agent": "kiro" }), address: "t1" } };
  const w = windowOf([tabOf(1, "step-7")], sessions, { a: SAFE });
  const say = (content, turnId) => [
    kiroLine("assistant", { content, turnId, operationType: "Say" }),
    kiroLine("turn_end", { turnId, stopReason: "end_turn", boundarySource: "observed" }),
  ];
  const transcript = say(SAFE, "work");
  w.transcript = () => transcript.join("\n");
  w.ask = async (target, user) => {
    const ticket = sessions[target].labels[ASKED].split(":")[2];
    sessions[target].labels["buvis.close-proof"] = `${ticket}:a:${TOKEN}`;
    transcript.push(
      kiroLine("user", { content: user }),
      kiroLine("tool_call", { toolName: "execute_bash", toolCallId: "check", turnId: "review", args: { command: command(ticket) } }),
      kiroLine("tool_result", { toolCallId: "check", turnId: "review", content: YES, status: "completed", success: true }),
      ...say(YES, "review"),
    );
  };
  assert.deepEqual(await whats(w), ["closed"]);
  assert.equal(closed(w).length, 1);
});

function planTab(report, reply = YES, label = "8") {
  const sessions = { t1: { ...of("a", { "buvis.step": "step-" + label }), address: "t1", created_ms: 10 } };
  const w = windowOf([tabOf(1, "step-" + label)], sessions, { a: report });
  w.ask = async (terminal, text) => {
    w.question = text;
    const ticket = sessions.t1.labels[ASKED].split(":")[2];
    assert.ok(text.includes("--herdr " + ticket));
    sessions.t1.labels["buvis.close-proof"] = ticket + ":a:" + TOKEN;
    if (reply) w.said.a.push(reply);
  };
  return { w, sessions };
}

function requestedTab({ answer = SAFE, proof = TOKEN, label = `${NOW + 1000}:${TOKEN}`, recent = true } = {}) {
  const { w, sessions } = planTab(answer);
  if (label) sessions.t1.labels[REQUEST] = label;
  if (recent) sessions.t1.status_ms = NOW;
  const transcript = w.transcript;
  w.transcript = (agent, id) => w.said.a.length === 1 ? requestRun(answer, proof) : transcript(agent, id);
  return { w, sessions };
}

test("a successful end-of-step checker requests an immediate fresh review", async () => {
  const { w } = requestedTab();
  assert.deepEqual(await sweep(w, { act: true, requested: true }), [
    { space: "repo", tab: "☰ step-8", terminal: "t1", work: "reported completion", what: "closed", why: null },
  ]);
  assert.match(w.question, /read.only|Inspect only/);
});

test("the fast check only asks for a recent matching request with a safe final report", async () => {
  for (const change of [{ label: null }, { label: `${NOW - 1}:${TOKEN}` }, { proof: "different" },
    { answer: SAFE + "\nKEEP OPEN" }, { answer: "SAFE TO CLOSE\nRequired: approve" }]) {
    const { w } = requestedTab(change);
    await sweep(w, { act: true, requested: true });
    assert.equal(w.question, undefined);
    assert.deepEqual(closed(w), []);
  }
  const { w } = requestedTab({ recent: false, label: null });
  await sweep(w, { act: true, requested: true });
  assert.equal(w.question, undefined, "a targeted run does not ask an unrelated finished tab");
});

test("a requested review waits for runner release and the tab to be out of view", async () => {
  const { w, sessions } = requestedTab();
  sessions.t1.labels["buvis.plan-root"] = "/repo";
  w.runner = () => ({ active: { terminal: "t1" } });
  await sweep(w, { act: true, requested: true });
  assert.equal(w.question, undefined);

  w.runner = () => null;
  const spaces = w.spaces;
  w.spaces = async () => (await spaces()).map(s => ({ ...s, tabs: s.tabs.map(t => ({ ...t, active: true })) }));
  await sweep(w, { act: true, requested: true });
  assert.equal(w.question, undefined);

  w.spaces = spaces;
  await sweep(w, { act: true, requested: true });
  assert.ok(w.question);
  assert.equal(closed(w).length, 1);
});

test("a request needs its own final turn and the fresh review can still refuse", async () => {
  const { w } = requestedTab();
  const transcript = w.transcript;
  w.transcript = (...args) => transcript(...args) + "\n" + claudeLine(SAFE);
  await sweep(w, { act: true, requested: true });
  assert.equal(w.question, undefined, "a later report cannot reuse the checker result");
  assert.deepEqual(closed(w), []);

  w.transcript = transcript;
  const ask = w.ask;
  w.ask = async (...args) => {
    await ask(...args);
    w.said.a[w.said.a.length - 1] = "HERDR-CLOSE: no, still waiting for the result";
  };
  await sweep(w, { act: true, requested: true });
  assert.ok(w.question);
  assert.deepEqual(closed(w), []);
});

function currentTabClose({ prompt = "$close", extraUser, reply = YES } = {}) {
  const sessions = { t1: { ...of("a", {
    "revive.agent": "codex", [REQUEST]: `${NOW + 60_000}:${TOKEN}:explicit`,
  }), status_ms: NOW, title: "Current conversation" } };
  const tab = { ...tabOf(1, "1", ""), active: true };
  const w = windowOf([tab], sessions, { a: SAFE });
  const user = text => JSON.stringify({ type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text }] } });
  const invocation = (id, args, output, answer) => [
    { type: "function_call", call_id: id, name: "exec_command", arguments: `python3 ~/.agents/skills/close/scripts/check_close.py ${args}` },
    { type: "function_call_output", call_id: id, output },
  ].map(payload => JSON.stringify({ type: "response_item", payload })).concat(codexLine(answer, "final_answer"));
  const rows = [
    user(prompt), user("<skill>\n<name>close</name>\n</skill>"),
    ...invocation("request", "--request-tab-close", "Herdr close requested: " + TOKEN, SAFE),
  ];
  w.transcript = () => rows.join("\n");
  w.ask = async (target, words) => {
    w.question = words;
    const ticket = sessions[target].labels[ASKED].split(":")[2];
    sessions[target].labels["buvis.close-proof"] = `${ticket}:a:${TOKEN}`;
    rows.push(user(words));
    if (extraUser) rows.push(user(extraUser));
    if (reply) rows.push(...invocation("review", "--herdr " + ticket, reply, reply));
  };
  return { w, sessions };
}

test("an explicit user close can close the shown regular tab after a fresh receipt", async () => {
  const { w } = currentTabClose();
  assert.deepEqual(await sweep(w, { act: true, requested: true }), [
    { space: "repo", tab: "Current conversation", terminal: "t1", work: "explicit close", what: "closed", why: null },
  ]);
  assert.match(w.question, /Inspect only/);
  assert.deepEqual(closed(w), [["close", "tb1", { space: "sp1", folder: "/repo" }]]);
});

test("a late Codex host allows review and a job started during review prevents closure", async () => {
  for (const working of [false, true]) {
    const { w } = currentTabClose();
    w.running = async () => laterPrograms(w.question && working ? chain("codex", codeHost, "make") : chain("codex", codeHost), 1);
    const [result] = await sweep(w, { act: true, requested: true });
    assert.ok(w.question, "Herdr must ask for the fresh receipt");
    assert.equal(result.what, working ? "stays" : "closed");
    if (working) assert.match(result.why, /still at work: make/);
  }
});

test("the requested scan finds manual and plan requests when hc ls omits labels", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "reaper-request-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, "docs/dev/project-management"), { recursive: true });
  const manual = currentTabClose(), plan = requestedTab();
  const [space] = await manual.w.spaces();
  const [planSpace] = await plan.w.spaces();
  const marked = { ...planSpace.tabs[0], id: "tb2", terminals: [{ terminal: "t2" }] };
  writeFileSync(join(dir, "spaces.json"), JSON.stringify({ spaces: [{ ...space, tabs: [...space.tabs, marked] }] }));
  mkdirSync(join(dir, ".codex/sessions"), { recursive: true });
  mkdirSync(join(dir, ".claude/projects/repo"), { recursive: true });
  writeFileSync(join(dir, ".codex/sessions/rollout-a.jsonl"), manual.w.transcript());
  writeFileSync(join(dir, ".claude/projects/repo/a.jsonl"), plan.w.transcript("claude", "a"));
  for (const [id, fixture, mode] of [["t1", manual, ":explicit"], ["t2", plan, ""]]) {
    const agent = fixture.sessions.t1;
    const labels = { ...agent.labels, "herdr.pinned": "1", [REQUEST]: `${Date.now() + 60_000}:${TOKEN}${mode}` };
    writeFileSync(join(dir, id + ".json"), JSON.stringify({ ...agent, address: id, cwd: dir, labels }));
  }
  writeFileSync(join(dir, "herdr-app"), '#!/bin/sh\ncat "$HOME/spaces.json"\n', { mode: 0o700 });
  writeFileSync(join(dir, "hc"), `#!/bin/sh
case "$1" in
  ls) printf '%s\\n' '{"terminals":[{"address":"t1"},{"address":"t2"}]}' ;;
  get) cat "$HOME/$2.json" ;;
  *) exit 2 ;;
esac
`, { mode: 0o700 });
  const cli = new URL("../bin/close-finished.mjs", import.meta.url).pathname;
  const result = spawnSync(process.execPath, [cli, "--requested", "--json"], {
    encoding: "utf8",
    env: { ...process.env, HOME: dir, XDG_STATE_HOME: dir, PATH: `${dir}:${process.env.PATH}` },
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.deepEqual(JSON.parse(result.stdout).map(({ work, why }) => [work, why]), [
    ["explicit close", "it is pinned"], ["reported completion", "it is pinned"],
  ]);
});

test("a regular tab requires the user's exact close command and the uninterrupted receipt", async () => {
  for (const prompt of ["Can I close?", "Before the final report run $close", ""]) {
    const { w } = currentTabClose({ prompt });
    await sweep(w, { act: true, requested: true });
    assert.equal(w.question, undefined);
    assert.deepEqual(closed(w), []);
  }
  for (const change of [{ extraUser: "Wait, keep this open" }, { reply: null }, { reply: "HERDR-CLOSE: no, more work remains" }]) {
    const { w } = currentTabClose(change);
    await sweep(w, { act: true, requested: true });
    assert.ok(w.question);
    assert.deepEqual(closed(w), []);
  }
});

test("an explicit request respects a pin, an automation and active runner ownership", async () => {
  for (const hold of ["pin", "automation", "runner"]) {
    const { w, sessions } = currentTabClose();
    if (hold === "pin") sessions.t1.labels["herdr.pinned"] = "1";
    else if (hold === "automation") sessions.t1.labels.automation = "maintenance";
    else w.runner = () => ({ active: { terminal: "t1" } });
    await sweep(w, { act: true, requested: true });
    assert.equal(w.question, undefined);
    assert.deepEqual(closed(w), []);
  }
});

test("completion prompts a fresh check even with no tick or plan, and cannot close a tab by itself", async () => {
  for (const report of ["**SAFE TO CLOSE.**", "Done. Tested.\n" + NONE, "Partly done.\n**Close verdict: SAFE TO CLOSE.**\n" + NONE]) {
    const { w } = planTab(report);
    w.work = async () => ({ steps: [], prds: {} });
    assert.deepEqual(await whats(w, false), ["ready"]);
    assert.deepEqual(await whats(w), ["closed"]);
    assert.doesNotMatch(w.question, /is finished/);
  }
  for (const reply of [null, "HERDR-CLOSE: yes", "HERDR-CLOSE: no, tests pending"]) {
    const { w } = planTab("SAFE TO CLOSE\n" + NONE, reply);
    await whats(w);
    assert.ok(w.question);
    assert.deepEqual(closed(w), []);
  }
  for (const report of ["Done. KEEP OPEN.\n" + NONE, "Not SAFE TO CLOSE.\n" + NONE, "Partly done.\n" + NONE, "SAFE TO CLOSE\nRequired: approve"]) {
    const { w } = planTab(report);
    await whats(w);
    assert.equal(w.question, undefined);
  }
});

test("a runner worker uses the source plan and stays during supervision or group integration", async () => {
  for (const hold of [null, { active: { terminal: "t1" } }, { batch: { jobs: [{ terminal: "t1" }] } }]) {
    const { w, sessions } = planTab(NONE, YES, "7");
    sessions.t1.cwd = "/helper";
    sessions.t1.parent = "runner";
    sessions.runner = { cwd: "/source", status: { app: "plan-runner" } };
    w.runner = () => hold ?? {};
    w.work = async root => ({ steps: root === "/source" ? STEPS : [], prds: PRDS });
    await whats(w);
    assert.equal(Boolean(w.question), !hold);
    assert.equal(closed(w).length, hold ? 0 : 1);
  }
});

test("the plan label survives the runner, and a resumed worker keeps its tab even after a yes", async () => {
  for (const resumed of [true, false]) {
    const { w, sessions } = planTab(NONE, YES, "7");
    sessions.t1.cwd = "/helper";
    sessions.t1.labels["buvis.plan-root"] = "/source";
    w.runner = root => {
      assert.equal(root, "/source");
      return resumed && w.question ? { active: { terminal: "t1" } } : null;
    };
    w.work = async root => ({ steps: root === "/source" ? STEPS : [], prds: PRDS });
    assert.deepEqual(await whats(w), [resumed ? "stays" : "closed"]);
    assert.ok(w.question);
  }
});

test("a runner can hand off to a later independent session for the same step", async () => {
  for (const change of [{}, { created_ms: 1 }, { die_with_parent: true }, { turn: 0 }, { parent: "other" }, { labels: of("b", { "buvis.step": "step-9" }).labels }]) {
    const { w, sessions } = planTab("Partly done. KEEP OPEN.\n" + NONE);
    sessions.t1.parent = "runner";
    sessions.runner = { cwd: "/repo", status: { app: "plan-runner" } };
    sessions.t2 = { ...of("b", { "buvis.step": "step-8" }), parent: "runner", die_with_parent: false, created_ms: 20, turn: 1, status: { state: "idle" }, ...change };
    w.runner = () => ({ active: { terminal: "t2", label: "8" } });
    await whats(w);
    assert.equal(closed(w).length, Object.keys(change).length ? 0 : 1);
    if (!Object.keys(change).length) assert.match(w.question, /runner.*t2/i);
  }
});

test("a refusal while the step is open gets one fresh check when the step finishes", async () => {
  const { w } = planTab("SAFE TO CLOSE", "HERDR-CLOSE: no, waiting for integration");
  await whats(w);
  const first = w.question;
  assert.ok(first);
  await whats(w);
  assert.equal(w.question, first);
  w.work = async () => ({ steps: [{ label: "8", done: true }], prds: {} });
  await whats(w);
  assert.notEqual(w.question, first);
  const second = w.question;
  await whats(w);
  assert.equal(w.question, second);
  assert.deepEqual(closed(w), []);
});

test("Pi and Copilot require the same final checker call, matching successful result and receipt", () => {
  const ticket = "d".repeat(32), args = { command: command(ticket) };
  const pi = message => ({ type: "message", message });
  const copilot = (type, data) => ({ type, data });
  const runs = {
    pi: [
      pi({ role: "assistant", stopReason: "toolUse", content: [{ type: "toolCall", name: "bash", id: "c", arguments: args }] }),
      pi({ role: "toolResult", toolCallId: "c", isError: false, content: [{ type: "text", text: YES }] }),
      pi({ role: "assistant", stopReason: "stop", content: [{ type: "text", text: YES }] }),
    ],
    copilot: [
      copilot("user.message", { content: "/close\n" }),
      copilot("user.message", { content: "", source: "memory" }),
      copilot("tool.execution_start", { toolName: "bash", toolCallId: "c", arguments: args }),
      copilot("tool.execution_complete", { success: true, toolCallId: "c", result: { content: YES } }),
      copilot("user.message", { content: "", source: "memory" }),
      copilot("assistant.message", { parentToolCallId: "sub", toolRequests: [], content: "subagent summary" }),
      copilot("assistant.message", { toolRequests: [], content: YES }),
    ],
  };
  for (const [agent, rows] of Object.entries(runs)) {
    const text = rows.map(r => JSON.stringify(r)).join("\n");
    assert.deepEqual(finalAnswers(agent, text), [YES]);
    assert.ok(ranClose(agent, text, ticket, YES));
    if (agent === "copilot") {
      assert.equal(ranClose("copilot", text, ticket, YES, YES, u => u === "/close"), true);
      const interrupted = text + "\n" + JSON.stringify(copilot("user.message", { content: "Wait" }));
      assert.equal(ranClose("copilot", interrupted, ticket, YES), false);
    }
    for (const bad of [text.replace(ticket, "wrong"), text.replace(YES, "no"), text.replace('"c"', '"x"'),
      text.replace('"success":true', '"success":false').replace('"isError":false', '"isError":true'),
      text + "\n" + JSON.stringify(rows.find(r => r.data?.toolName || r.message?.stopReason === "toolUse"))]) {
      assert.equal(ranClose(agent, bad, ticket, YES), false);
    }
  }
});

test("Node-launched Copilot and Pi count as in front of their terminal while shells and other scripts stay open", async (t) => {
  assert.equal(isAgentInFront("claude", { name: "claude", pid: 1 }), true);
  assert.equal(isAgentInFront("kiro", { name: "kiro-cli", pid: 1 }), true);
  assert.equal(isAgentInFront("copilot", { name: "copilot", pid: 1 }), true);
  assert.equal(isAgentInFront("pi", { name: "node", pid: 1, argv: ["node", "/m/@mariozechner/pi-coding-agent/dist/cli.js"] }), true);
  assert.equal(isAgentInFront("unknown", { name: "unknown", pid: 1 }), false);
  assert.equal(isAgentInFront("copilot", null), false);

  const dir = mkdtempSync(join(tmpdir(), "reaper-node-front-"));
  const idle = spawn(process.execPath, ["-e", "setTimeout(() => {}, 30000)"], { stdio: "ignore" });
  t.after(() => {
    idle.kill();
    rmSync(dir, { recursive: true, force: true });
  });
  mkdirSync(join(dir, "docs/dev/project-management/plans"), { recursive: true });
  writeFileSync(join(dir, "docs/dev/project-management/plans/next.md"), "# Plan\n\n1. [x] Done step\n");
  mkdirSync(join(dir, ".copilot/session-state/cp1"), { recursive: true });
  mkdirSync(join(dir, ".pi/agent/sessions/work"), { recursive: true });
  const copilotRows = [
    { type: "tool.execution_start", data: { toolName: "bash", toolCallId: "r", arguments: { command: "python3 ~/.agents/skills/close/scripts/check_close.py --request-close" } } },
    { type: "tool.execution_complete", data: { success: true, toolCallId: "r", result: { content: "Herdr close requested: " + TOKEN + "\nSAFE TO CLOSE" } } },
    { type: "assistant.message", data: { toolRequests: [], content: SAFE } },
  ].map(r => JSON.stringify(r)).join("\n");
  for (const id of ["cp1", "cp2", "cp3", "cp4", "cp5"]) {
    mkdirSync(join(dir, ".copilot/session-state", id), { recursive: true });
    writeFileSync(join(dir, ".copilot/session-state", id, "events.jsonl"), copilotRows);
  }
  const piText = JSON.stringify({ type: "message", message: { role: "assistant", stopReason: "stop", content: [{ type: "text", text: SAFE }] } });
  for (const id of ["pi1", "pi2"]) writeFileSync(join(dir, `.pi/agent/sessions/work/2027_${id}.jsonl`), piText);
  mkdirSync(join(dir, ".claude/projects/repo"), { recursive: true });
  mkdirSync(join(dir, ".claude/sessions"), { recursive: true });
  writeFileSync(join(dir, ".claude/projects/repo/cl1.jsonl"), claudeLine(SAFE));
  writeFileSync(join(dir, ".claude/sessions/1.json"), JSON.stringify({ sessionId: "cl1", status: "idle", startedAt: 1 }));

  const cases = [
    ["t1", "copilot", "cp1", { name: "node", pid: idle.pid, argv: ["node", "/m/@github+copilot@1.0.129/node_modules/@github/copilot/npm-loader.js", "--allow-all"] }, "ready"],
    ["t2", "copilot", "cp2", { name: "node", pid: idle.pid, argv: ["/opt/node/bin/node", "/usr/local/bin/copilot", "--allow-all"] }, "ready"],
    ["t3", "pi", "pi1", { name: "node", pid: idle.pid, argv: ["pi", "", ""] }, "ready"],
    ["t4", "pi", "pi2", { name: "node", pid: idle.pid, argv: ["node", "/m/node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js"] }, "ready"],
    ["t5", "copilot", "cp3", { name: "zsh", pid: idle.pid, argv: ["-zsh"] }, "stays"],
    ["t6", "copilot", "cp4", { name: "node", pid: idle.pid, argv: ["node", "copilot.js"] }, "stays"],
    ["t7", "copilot", "cp5", { name: "node", pid: idle.pid, argv: ["pi", "", ""] }, "stays"],
    ["t8", "claude", "cl1", { name: "node", pid: idle.pid, argv: ["node", "/m/@github/copilot/npm-loader.js"] }, "stays"],
  ];
  const tabs = cases.map(([id], i) => ({ id: `tb${i + 1}`, name: "☰ step-1", active: false, terminals: [{ terminal: id, sub_agents: [] }] }));
  writeFileSync(join(dir, "spaces.json"), JSON.stringify({ spaces: [{ id: "sp1", name: "repo", machine: null, active: true, tabs }] }));
  const requestLabel = `${Date.now() + 60_000}:${TOKEN}`;
  for (const [id, agent, sid, foreground] of cases) {
    writeFileSync(join(dir, `${id}.json`), JSON.stringify({
      address: id, state: "live", cwd: dir, status: { state: "idle" }, status_ms: Date.now() - QUIET_MS - 1000,
      foreground, labels: { "revive.agent": agent, "revive.session": sid, ...(id === "t1" ? { [REQUEST]: requestLabel } : {}) },
    }));
  }
  writeFileSync(join(dir, "herdr-app"), '#!/bin/sh\ncat "$HOME/spaces.json"\n', { mode: 0o700 });
  writeFileSync(join(dir, "hc"), `#!/bin/sh
case "$1" in
  ls) printf '%s\\n' '{"terminals":[]}' ;;
  get) cat "$HOME/$2.json" ;;
  read) printf '%s\\n' '❯ ' ;;
  *) exit 2 ;;
esac
`, { mode: 0o700 });
  const cli = new URL("../bin/close-finished.mjs", import.meta.url).pathname;
  const result = spawnSync(process.execPath, [cli, "--json"], {
    encoding: "utf8",
    env: { ...process.env, HOME: dir, XDG_STATE_HOME: dir, PATH: `${dir}:${process.env.PATH}` },
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const byTerminal = Object.fromEntries(JSON.parse(result.stdout).map(r => [r.terminal, r]));
  for (const [id, , , , expected] of cases) {
    assert.equal(byTerminal[id]?.what, expected, `${id}: ${JSON.stringify(byTerminal[id])}`);
    if (expected === "stays") assert.match(byTerminal[id]?.why ?? "", /not in front of its terminal/);
  }
});

test("a bare yes cannot close a session that never ran the skill", async () => {
  const w = windowOf([tabOf(1, "step-7")], { t1: of("a") }, { a: NONE }, { a: "HERDR-CLOSE: yes" });
  assert.deepEqual(await whats(w), ["stays"]);
  assert.deepEqual(closed(w), []);
});

test("the receipt must come from the checker in the last turn of the same session", () => {
  const ticket = "d".repeat(32);
  const item = (payload) => JSON.stringify({ type: "response_item", payload });
  for (const kind of ["function", "custom_tool"]) {
    const call = item({ type: kind + "_call", name: kind === "function" ? "exec_command" : "exec", call_id: "c", [kind === "function" ? "arguments" : "input"]: command(ticket) });
    const output = item({ type: kind + "_call_output", call_id: "c", output: [{ text: YES }] });
    const last = codexLine(YES, "final_answer"), run = [call, output, last].join("\n");
    assert.ok(ranClose("codex", run, ticket, YES));
    for (const text of [last, [call, last].join("\n"), run.replace(ticket, "other"), run.replace(YES, "no"), run + "\n" + item({ role: "user" }), run + "\n{", run + "\n" + last]) {
      assert.equal(ranClose("codex", text, ticket, YES), false);
    }
  }
  const run = claudeRun(ticket);
  assert.ok(ranClose("claude", run, ticket, YES));
  for (const text of [run.replace("tool_result", "text"), run.replace("check_close", "other"), run.replace('"tool_use_id":"c"', '"tool_use_id":"b"'), run.replace('"tool_result"', '"tool_result","is_error":true')]) {
    assert.equal(ranClose("claude", text, ticket, YES), false);
  }
});

test("a missing, stale or mismatched label, a new tab name or a reopened step keeps the tab", async () => {
  for (const change of ["missing", "ticket", "session", "token", "stale", "extra", "name", "plan", "no call"]) {
    const sessions = { t1: of("a") }, tab = tabOf(1, "step-7");
    const w = windowOf([tab], sessions, { a: NONE }, { a: YES }), ask = w.ask;
    w.ask = async (...args) => {
      await ask(...args);
      const labels = sessions.t1.labels, key = "buvis.close-proof";
      if (change === "missing") delete labels[key];
      if (change === "ticket") labels[key] = "x" + labels[key];
      if (change === "session") labels[key] = labels[key].replace(":a:", ":b:");
      if (change === "token") labels[key] = labels[key].replace(TOKEN, "b".repeat(32));
      if (change === "stale") labels[ASKED] = labels[ASKED].replace(String(NOW), "1");
      if (change === "extra") w.said.a.splice(1, 0, "another turn");
      if (change === "name") w.spaces = async () => [{ id: "sp1", tabs: [{ ...tab, name: "mine" }] }];
      if (change === "plan") w.work = async () => ({ steps: [], prds: {} });
      if (change === "no call") w.transcript = () => [claudeLine(NONE), claudeLine(YES)].join("\n");
    };
    assert.deepEqual(await whats(w), ["stays"], change);
    assert.deepEqual(closed(w), []);
  }
});

test("it asks each ready session and closes the ones that say they are done; the space of a last tab stays", async () => {
  const w = windowOf([tabOf(1, "step-7"), tabOf(2, "step-22e")], { t1: of("a"), t2: of("b") }, { a: NONE, b: NONE }, { a: YES, b: YES });
  assert.deepEqual(await whats(w), ["closed", "closed"]);
  assert.deepEqual(w.did.map((row) => row[0] === ASKED ? [ASKED, row[1], row[2].split(":")[0]] : row),
    [[ASKED, "t1", "1"], ["ask", "t1"], ["close", "tb1", null], [ASKED, "t2", "1"], ["ask", "t2"], ["close", "tb2", { space: "sp1", folder: "/repo" }]]);
});

test("a tab without the mark is the person's own: it is not looked at, asked or closed", async () => {
  const w = windowOf([tabOf(1, "step-7", ""), tabOf(2, "00183-review", ""), tabOf(3, "210", "")], { t1: of("a"), t2: of("b"), t3: of("c") }, { a: NONE, b: NONE, c: "Required: decide." }, { a: YES, b: YES });
  assert.deepEqual([await whats(w), w.did], [[], []]);
});

test("a session that says no stays, and is asked again only after new work", async () => {
  const w = windowOf([tabOf(1, "step-7")], { t1: of("a") }, { a: NONE }, { a: "HERDR-CLOSE: no, a loop runs" });
  assert.match((await sweep(w, { act: true }))[0].why, /a loop runs/);
  await sweep(w, { act: true });
  assert.equal(w.did.filter(([what]) => what === "ask").length, 1);
  w.said.a.push("The loop ended.\nRequired: none.");
  await sweep(w, { act: true });
  assert.equal(w.did.filter(([what]) => what === "ask").length, 2);
  assert.deepEqual(closed(w), []);
});

test("a session that does not answer stays, is not asked twice, and closes when a late yes comes", async () => {
  const w = windowOf([tabOf(1, "step-7")], { t1: of("a") }, { a: NONE });
  assert.deepEqual([await whats(w), await whats(w)], [["stays"], ["stays"]]);
  assert.equal(w.did.filter(([what]) => what === "ask").length, 1);
  w.said.a.push(YES);
  assert.deepEqual(await whats(w), ["closed"]);
});

test("work that starts or shows between the yes and the closing keeps the session", async () => {
  for (const change of [(w) => { w.running = async () => ["a subagent"]; }, (w) => { w.said.a.push(YES); w.claude = () => ({ status: "busy" }); }, (w) => { w.said.a.push(YES, "New work is done.\nRequired: decide."); }]) {
    const w = windowOf([tabOf(1, "step-7")], { t1: of("a") }, { a: NONE }), ask = w.ask;
    w.ask = async (...a) => { await ask(...a); w.said.a.push(YES); change(w); };
    await sweep(w, { act: true });
    assert.deepEqual(closed(w), []);
  }
});

test("a session with something at work is not even asked", async () => {
  const w = windowOf([tabOf(1, "step-7")], { t1: of("a") }, { a: NONE }, { a: YES });
  w.running = async () => ["a background command"];
  assert.deepEqual(await whats(w), ["stays"]);
  assert.deepEqual(w.did, []);
});

test("a successor in a tab of its own that outlives the session does not keep it; any other helper does", async () => {
  const parent = { ...tabOf(1, "step-7"), terminals: [{ terminal: "t1", sub_agents: ["t2"] }] };
  for (const [tabs, lifetime, what] of [[[parent, tabOf(2, "step-8")], false, "closed"], [[parent, tabOf(2, "step-8")], true, "stays"], [[parent], false, "stays"]]) {
    const w = windowOf(tabs, { t1: of("a"), t2: { ...of("b"), die_with_parent: lifetime } }, { a: NONE }, { a: YES });
    assert.deepEqual(await whats(w), [what]);
  }
});

test("a session that handed its work to a started successor closes, also with its step open or no Required line", async () => {
  const next = (more = {}) => ({ ...of("n", {}), name: "next", parent: "t1", die_with_parent: false, turn: 1, ...more });
  const run = async (step, report, child, reply = YES) => {
    const w = windowOf([tabOf(1, step)], { t1: of("a"), ...(child && { t2: child }) }, { a: report }, { a: reply });
    return [await whats(w), w.did.filter(([what]) => what === "ask").length];
  };
  const waits = "Waiting: the review runs in the next tab.";
  for (const step of ["step-7", "step-8"]) assert.deepEqual(await run(step, waits, next()), [["closed"], 1], step);
  assert.deepEqual(await run("step-8", NONE + "\n" + waits, next()), [["closed"], 1]);
  assert.deepEqual(await run("step-8", waits, next({ turn: 0, status: { state: "working" } })), [["closed"], 1], "in its first turn");
  assert.deepEqual(await run("step-8", waits, next({ state: "finished", status: null })), [["closed"], 1], "ended already");
  assert.deepEqual(await run("step-8", waits, next(), "HERDR-CLOSE: no, its result comes back"), [["stays"], 1]);
  assert.deepEqual(await run("step-8", NONE, next()), [["stays"], 0], "an open step, and the report passes nothing on");
  assert.deepEqual(await run("step-8", "Which one?\n" + waits, next()), [["asks"], 0]);
  const none = { "no successor": undefined, "a helper": next({ die_with_parent: true }), "not started": next({ turn: 0, status: null }),
    "at an empty prompt": next({ turn: 0, status: { state: "idle" } }), "at a startup dialog": next({ turn: 0, status: { state: "blocked" } }),
    "no agent": next({ labels: {} }), "another's": next({ parent: "t9" }) };
  for (const [name, child] of Object.entries(none)) {
    assert.deepEqual(await run("step-8", waits, child), [[], 0], name);
    assert.deepEqual(await run("step-7", waits, child), [["stays"], 0], name);
  }
});

// The prompt of Claude: `typed` hides the suggestion. A key shows on the screen only after a while.
function prompt(w, { typed = "", suggestion = "" }) {
  const draw = () => `────\n❯ ${typed || suggestion}\n────`, pause = w.pause, keys = [];
  let shown = draw();
  w.pause = async (ms) => { await pause(ms); shown = draw(); };
  w.screen = async () => shown;
  w.key = async (_t, key) => { keys.push(key); typed = key === "space" ? typed + " " : typed.slice(0, -1); };
  return { keys, typed: () => typed };
}
test("the suggestion of Claude in the prompt is no draft of the person", async () => {
  const w = windowOf([tabOf(1, "step-7")], { t1: of("a") }, { a: NONE }, { a: YES }), p = prompt(w, { suggestion: "check the test run" });
  assert.deepEqual(await whats(w), ["closed"]);
  assert.equal(p.typed(), "", "nothing stays in the prompt");
});

test("a draft of the person keeps the session, gets no question and stays as it was", async () => {
  const w = windowOf([tabOf(1, "step-7")], { t1: of("a") }, { a: NONE }, { a: YES }), p = prompt(w, { typed: "and then", suggestion: "check the test run" });
  assert.match((await sweep(w, { act: true }))[0].why, /prompt holds text/);
  assert.deepEqual([w.did, p.typed()], [[], "and then"]);
});

test("Herdr types nothing without the order to act, or when something else keeps the session", async () => {
  for (const [act, labels] of [[false, {}], [true, { "herdr.pinned": "1" }]]) {
    const w = windowOf([tabOf(1, "step-7")], { t1: of("a", labels) }, { a: NONE }, { a: YES }), p = prompt(w, { suggestion: "check the test run" });
    assert.deepEqual([await whats(w, act), p.keys], [["stays"], []]);
  }
});

test("a session that asks the person something gets a mark, and no question from Herdr", async () => {
  const w = windowOf([tabOf(1, "step-7")], { t1: of("a") }, { a: "Required: decide the merge." });
  assert.deepEqual(await whats(w), ["asks"]);
  assert.deepEqual(w.did, [[ASKS, "t1", "decide the merge."]]);
});

test("without the order to act, it changes nothing", async () => {
  const w = windowOf([tabOf(1, "step-7"), tabOf(2, "step-22e")], { t1: of("a"), t2: of("b") }, { a: NONE, b: "Required: decide." }, { a: YES });
  assert.deepEqual(await whats(w, false), ["ready", "asks"]);
  assert.deepEqual(w.did, []);
});

test("a mark goes when the session asks no more, or when its step is open again", async () => {
  const w = windowOf([tabOf(1, "step-7"), tabOf(2, "step-8")], { t1: of("a", { [ASKS]: "old", "herdr.pinned": "1" }), t2: of("b", { [ASKS]: "old" }) }, { a: NONE, b: "Required: decide." });
  assert.deepEqual(await whats(w), ["stays"]);
  assert.deepEqual(w.did, [[ASKS, "t1", null], [ASKS, "t2", null]]);
});

test("a session that cannot be reopened stays, and one failure does not stop the others", async () => {
  const w = windowOf([tabOf(1, "step-7"), tabOf(2, "step-22e")], { t1: of("lost"), t2: of("b") }, { b: NONE }, { b: YES }), get = w.get;
  w.get = async (t) => { if (t === "t1") throw new Error("gone"); return get(t); };
  assert.deepEqual(await whats(w), ["failed", "closed"]);
  assert.deepEqual(await whats(windowOf([tabOf(1, "step-7")], { t1: of("lost") }, {})), ["stays"]);
});
