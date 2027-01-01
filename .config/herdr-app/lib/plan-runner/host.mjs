// What the engine needs of the machine: git, herdr-core (`hc`), the model calls, the decision inbox.
// The runner itself runs in the sandbox of the agents (run-agent), so nothing here has more rights
// than an agent. Each session starts through herdr-core, which puts it in a sandbox of its own.
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { readLimits, readOff, recordLimitUntil } from "../agent-availability.mjs";
import { basename, join } from "node:path";
import { MARK, STEP } from "../finished-sessions.mjs";
import { syncLimits, tail } from "../session-limits.mjs";
import { copilotLimit, providerLimit, recordLimit } from "./limits.mjs";
import { P, exec } from "./plan.mjs";
import { openTerminal } from "./terminal.mjs";
import { trees } from "./trees.mjs";

const HOME = homedir(), APP = join(HOME, ".config/herdr-app"), LAUNCHER = join(HOME, "bin/run-agent"), PM = P.PM;
const CHECK_MS = 600000, JUDGE_MS = 300000, LOCAL_MS = 180000;
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const files = (dir, end) => (existsSync(dir) ? readdirSync(dir).filter((n) => n.endsWith(end)) : []);
const json = (path) => { try { return JSON.parse(readFileSync(path, "utf8")); } catch (e) { if (e.code === "ENOENT") return null; throw new Error(`${path}: ${e.message}`); } };
const running = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; } };
// hc gives its errors as JSON: the person reads the message only.
const fault = (said) => { try { return String(JSON.parse(said).error.message); } catch { return said; } };
async function run(cmd, args, options) {
  const r = await exec(cmd, args, options);
  if (r.code !== 0 && options?.judge) {
    const limit = judgeLimit(options.judge, r.stdout, r.stderr);
    if (limit) throw Object.assign(Error(limit.line), { limit });
  }
  if (r.code !== 0) throw new Error(`${cmd} ${args[0]}: ${fault((r.stderr || r.stdout).trim()).slice(0, 400) || `exit ${r.code}`}`);
  return r.stdout;
}
const git = (cwd, ...args) => run("git", args, { cwd, env: { GIT_OPTIONAL_LOCKS: "0" } });
const quiet = (work) => work.catch(() => "");
const inbox = async (...args) => JSON.parse(await run(process.execPath, [join(APP, "bin/decision-inbox.mjs"), ...args]));

// The plan, the PRDs and the state of autopilot in the checkout.
const project = (plan) => ({
  readPlan: () => (existsSync(plan.file) ? readFileSync(plan.file, "utf8") : null),
  // Writes over the text that was read only, and commits the plan alone. `saved` false: the plan is
  // newer. `error`: the plan is written, and git did not commit it.
  async writePlan(next, read) {
    if (this.readPlan() !== read) return { saved: false };
    writeFileSync(plan.file, next);
    try {
      if (plan.git && plan.branch && (await git(plan.root, "branch", "--show-current")).trim() === plan.branch) {
        const file = plan.file.slice(plan.root.length + 1);
        // A tracked plan can live under an excluded directory. Commit it by path directly.
        if (!(await git(plan.root, "ls-files", "--", file)).trim()) await git(plan.root, "add", "--", file);
        await git(plan.root, "commit", "-q", "--no-verify", "-m", "docs(plan): update worktree plan", "--", file);
      }
      return { saved: true };
    } catch (e) { return { saved: true, error: e.message }; }
  },
  head: async (cwd) => (await quiet(git(cwd, "rev-parse", "HEAD"))).trim() || null,
  async evidence(cwd, since) {
    if (!plan.git) return "This folder is not a git repository.";
    const range = since ? `${since}..HEAD` : "-5";
    const [log, stat, status] = await Promise.all([quiet(git(cwd, "log", "--format=%h %s", range)), since ? quiet(git(cwd, "diff", "--stat=120", range)) : "", quiet(git(cwd, "status", "--short", "--branch"))]);
    return `Commits since the session started:\n${log.trim() || "none"}\n\nFiles in these commits:\n${stat.slice(-3000).trim() || "none"}\n\ngit status:\n${status.slice(0, 2000).trim()}`;
  },
  // Where a PRD is: { bucket, file, hard }, or null. `id`: its number, or its file name.
  prd(id) {
    const number = id.slice(0, 5);
    for (const bucket of ["wip", "backlog", "hold", "done"]) {
      const dir = join(plan.root, PM, "prds", bucket), names = files(dir, ".md");
      const file = names.find((n) => n === id || n === `${id}.md`) ?? names.find((n) => n.startsWith(`${number}-`) || n === `${number}.md`);
      if (file) return { bucket, file, hard: /^session_model:\s*(opus|fable)/m.test(readFileSync(join(dir, file), "utf8").slice(0, 3000)) };
    }
    return null;
  },
  prds: () => ["wip", "backlog", "hold"].map((b) => `${b}: ${files(join(plan.root, PM, "prds", b), ".md").join(", ") || "none"}`).join("\n"),
  async canDrive(file) {
    const helper = join(HOME, ".agents/skills/drive-autopilot/scripts/prepare.py");
    if (!existsSync(helper)) return false;
    const result = await exec("python3", ["-IB", helper, file], { cwd: plan.root });
    if (result.code !== 0) {
      console.error("drive-autopilot preflight:", result.stderr.trim().slice(0, 300));
      return false;
    }
    const ready = JSON.parse(result.stdout);
    return ["build", "review", "done"].includes(ready.phase) && basename(ready.prd) === file;
  },
  // The hand-off file of autopilot: where its PRD stands between two sessions.
  autopilot() {
    const s = json(join(plan.root, PM, "autopilot/state.json"));
    if (!s) return null;
    const cap = s.phase === "paused" && s.cap_pause_reason;
    const why = cap && Array.isArray(cap.unresolved_findings)
      ? `Review ${cap.cycle} of ${cap.cap} ended with ${cap.unresolved_findings.length} open finding${cap.unresolved_findings.length === 1 ? "" : "s"}. Resume or abandon the review`
      : s.pause_reason ?? (s.phase === "paused" ? "paused" : null);
    return { prd: s.prd || null, phase: s.next_phase || s.phase || "build", pause: why && (typeof why === "string" ? why : JSON.stringify(why)).slice(0, 1500),
      stamp: [s.prd, s.phase, s.next_phase, s.cycle, s.tasks_completed].join("|") };
  },
});

// The sessions, in terminals of herdr-core.
const terminals = (parentSpace, config, root) => ({
  // Starts a session in a terminal of its own, which shows as a tab. The relay of the sandbox drops
  // --no-parent and makes the runner its parent: with --outlive-parent the session still lives on
  // when the runner stops. The name lets a new runner find it.
  async launch({ name, cwd, title, phase, argv, space = parentSpace }) {
    const tab = `tb${name}`, labels = ["--label", `${STEP}=${title}`, "--label", `buvis.plan-root=${root}`,
      ...(space ? ["--label", `herdr.space=${space}`, "--label", `herdr.tab=${tab}`] : [])];
    if (phase) labels.push("--label", `buvis.phase=${phase}`);
    if (config.close_finished !== true) labels.push("--label", "buvis.keep-open=1");
    const made = JSON.parse(await run("hc", ["run", "--json", "--bg", "--no-parent", "--outlive-parent", "--name", name, "--cwd", cwd, ...labels, "--", "/opt/homebrew/bin/bash", "-lc", 'exec "$@"', "bash", LAUNCHER, ...argv]));
    // Herdr can be closed, so a failure is no fault: the label has the name too (mods/reaper/step-names.js).
    const tabName = phase ? `${title} · ${phase}` : title;
    for (let i = 0; space && i < 4; i++) {
      const r = await exec("herdr-app", ["do", "tab.rename", "--id", tab, "--name", `${MARK} ${tabName}`], { timeout: 10000 }).catch(() => ({ code: 1 }));
      if (r.code === 0) break;
      await pause(500);
    }
    return made.address;
  },
  // A terminal: { address, alive, kept, state, kind, msg }. `state` is null until its program reports one.
  // `kept`: it shows as a tab, and the relay of the sandbox (hc-relay) refuses text for it.
  async look(terminal) {
    const r = await exec("hc", ["get", terminal, "--json"]);
    if (r.code === 3) return { alive: false, state: null };
    if (r.code !== 0) throw new Error(`hc get: ${r.stderr.trim().slice(0, 300)}`);
    const t = JSON.parse(r.stdout);
    return { address: t.address, name: t.name, alive: t.state === "live", kept: t.keep === true, state: t.status?.state ?? null, kind: t.status?.kind ?? null, msg: t.status?.msg ?? "", turn: t.turn ?? null };
  },
  screen: async (terminal, count = 150) => (await quiet(run("hc", ["read", terminal, "--lines", String(count)]))).slice(-14000),
  // The usage limit that stopped a session, from the record that its agent keeps: { line, model, until },
  // or null (also for an agent that keeps none). The runner gives the id of the session at the start
  // (--session-id). Claude names the folder of its records after the folder of the session, and a record
  // after the id. Copilot names a folder after the id. `home`: where these folders are.
  stopped(agent, cwd, session, home = HOME) {
    const file = { claude: join(home, ".claude/projects", cwd.replace(/[^A-Za-z0-9]/g, "-"), `${session}.jsonl`), copilot: join(home, ".copilot/session-state", String(session), "events.jsonl") }[agent];
    if (!session || !file || !existsSync(file)) return null;
    // Only its end: a record can have many megabytes, and the stop is among its last entries.
    return (agent === "claude" ? recordLimit : copilotLimit)(tail(file), Date.now());
  },
  // Pi takes each model through a provider. `pi auth check` says whether that provider is ready, and it
  // prints no credential. Null: it is ready. Else the reason of Pi: "credentials_not_configured" when the
  // person did not log in (OpenRouter on this machine, 2026-12-27), "invalid_state" for no such provider.
  async unready(model) {
    const r = await exec("pi", ["auth", "check", "--model", model, "--json"], { timeout: 30000 });
    return r.code === 0 ? null : /"reason":"([^"]+)"/.exec(r.stdout)?.[1] ?? `exit code ${r.code}`;
  },
  // The model of this machine that Pi can use now: { model }, with its provider in front as Pi names
  // it, or { why }. `probe`: the command of the settings (the use-qwen skill: an approved model on a
  // server that answers one token). A probe that fails or cannot start is a reason, and no fault.
  async local([cmd, ...args]) {
    try {
      const r = await exec(cmd.replace(/^~(?=\/)/, HOME), args, { timeout: LOCAL_MS }), found = /^preflight: healthy \(provider '([^']+)', model '([^']+)'\)/m.exec(r.stdout);
      return found ? { model: `${found[1]}/${found[2]}` } : { why: (r.stderr || r.stdout).trim().split("\n").at(-1).slice(0, 300) || `the probe ended with exit code ${r.code}` };
    } catch (e) { return { why: e.message }; }
  },
  // A message to a session. A question on its screen is closed first (Escape), and the answer goes
  // in as text. hc refuses a blocked session, so a permission prompt never gets an answer here.
  async reply(terminal, text, question) {
    if (question) {
      const seen = await this.look(terminal);
      if (seen.state !== "blocked" || seen.kind !== "question") throw new Error("the question is not on the screen any more");
      await run("hc", ["keys", terminal, "esc"]);
      await pause(2000);
    }
    await run("hc", ["send", terminal, text], { timeout: 90000 });
  },
  // The other agents that work in the checkout now: two writers in one tree break each other.
  async others(cwd, mine, any = false, limited = {}) {
    const busy = [];
    const writers = JSON.parse(await run("hc", ["ls", "--json"])).terminals.filter((t) => t.state === "live" && !mine.includes(t.address)
      && (any || t.status === "working" || t.status === "blocked") && (t.cwd === cwd || t.cwd?.startsWith(`${cwd}/`)));
    for (const t of writers) {
      const prev = limited[t.address];
      if (!any && prev?.name && prev.turn === t.turn && prev.cwd === t.cwd && this.stopped(prev.agent, prev.cwd, prev.session)) {
        const now = await this.look(t.address);
        if (now.name === prev.name && now.turn === prev.turn) continue;
      }
      busy.push(t);
    }
    const dir = join(HOME, ".claude/autopilot-loops"), loops = files(dir, ".json").map((n) => json(join(dir, n)));
    return [...busy.map((t) => t.where ?? t.address), ...loops.filter((l) => l?.root === cwd && Number.isInteger(l.pid) && running(l.pid)).map((l) => `autopilot loop ${l.pid}`)];
  },
});

// Only provider failures count. A Codex transcript can echo the entire prompt before its error.
export function judgeLimit(agent, stdout, stderr, now = Date.now()) {
  let message = stderr;
  if (agent === "claude") {
    let result;
    try { result = JSON.parse(stdout); } catch { result = null; }
    if (result?.is_error) message = result.result;
  }
  if (agent === "kiro" && !message.trim()) message = stdout;
  return providerLimit(agent, String(message).trim().split("\n").at(-1), now);
}

// One model call: no tools, no session, an answer in the schema. The caller checks the answer.
async function judge({ agent, model, effort }, prompt, schema) {
  const dir = mkdtempSync(join(tmpdir(), "plan-judge-")), options = { cwd: dir, input: prompt, timeout: JUDGE_MS, judge: agent };
  try {
    if (agent === "claude") {
      const out = JSON.parse(await run("claude", ["-p", "--safe-mode", "--tools", "", "--strict-mcp-config", "--no-session-persistence", "--model", model, "--effort", effort, "--output-format", "json", "--json-schema", JSON.stringify(schema)], options));
      if (out.is_error) {
        const limit = judgeLimit(agent, JSON.stringify(out), "");
        if (limit) throw Object.assign(Error(limit.line), { limit });
      }
      if (out.is_error || !out.structured_output) throw new Error(String(out.result ?? "no answer").slice(0, 300));
      return out.structured_output;
    }
    if (agent === "kiro") {
      // Kiro takes no schema, so the words give it, and the caller checks the answer. No tool is trusted,
      // and a call that cannot ask refuses each tool (tried on this machine, 2026-12-27).
      const out = await run("kiro-cli", ["chat", "--no-interactive", "--trust-tools=", "--model", model, "--effort", effort], { ...options, input: `${prompt}\n\nAnswer with one JSON object that fits this JSON schema, and with nothing else:\n${JSON.stringify(schema)}` });
      return JSON.parse(out.slice(out.indexOf("{"), out.lastIndexOf("}") + 1));
    }
    const rules = join(dir, "schema.json"), answer = join(dir, "answer.json");
    writeFileSync(rules, JSON.stringify(schema));
    await run("codex", ["exec", "--ephemeral", "--skip-git-repo-check", "--ignore-user-config", "-s", "read-only", "-m", model, "-c", `model_reasoning_effort="${effort}"`, "--output-schema", rules, "-o", answer, "-"], options);
    return JSON.parse(readFileSync(answer, "utf8"));
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

// The repositories that a step can go to: the registered ones, without the refused ones.
const repositories = (plan, config) => ({
  repos() {
    const list = join(HOME, ".config/gita/repos.csv"), paths = existsSync(list) ? readFileSync(list, "utf8").split("\n").map((l) => l.split(",")[0].trim()) : [];
    return new Map(paths.filter((path) => path && path !== plan.root && !config.refuse_repos.includes(basename(path))).map((path) => [basename(path), path]));
  },
  // A worktree of another repository for one step. One that is there already is used again.
  async worktree(repo, slug) {
    const source = this.repos().get(repo), branch = `feature/${slug}`, cwd = join(config.worktrees.replace(/^~(?=\/)/, HOME), repo, `feature-${slug}`);
    if (!source) throw new Error(`${repo} is not a registered repository`);
    if (existsSync(cwd)) {
      if ((await git(cwd, "branch", "--show-current")).trim() !== branch) throw new Error(`${cwd} is there already, on another branch`);
      return { cwd, branch };
    }
    await quiet(git(source, "fetch", "-q", "origin"));
    const from = (await quiet(git(source, "symbolic-ref", "--short", "refs/remotes/origin/HEAD"))).trim() || "origin/master";
    const known = (await quiet(git(source, "branch", "--list", branch))).trim();
    await git(source, "worktree", "add", ...(known ? [cwd, branch] : ["--no-track", "-b", branch, cwd, from]));
    return { cwd, branch };
  },
});

// `route`: where a check runs (bin/sandbox.mjs). `space`: the Herdr space for the tabs of sessions.
export function openHost({ plan, config, route, space, store }) {
  let refreshAt = 0;
  function limits() {
    const now = Date.now();
    if (now >= refreshAt) {
      syncLimits(now);
      refreshAt = now + 60000;
    }
    return readLimits(now);
  }
  return {
    ...project(plan), ...terminals(space, config, plan.root), ...repositories(plan, config), ...trees(plan, config, git), judge,
    now: () => Date.now(),
    off: () => readOff(), limits, record: recordLimitUntil,
    today() { const d = new Date(), two = (n) => String(n).padStart(2, "0"); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`; },
    // Sleeps, but wakes for an order of the person and for a change of the plan.
    async sleep(ms) {
      const changed = () => (existsSync(plan.file) ? statSync(plan.file).mtimeMs : 0), was = changed();
      for (const end = Date.now() + ms; Date.now() < end && !store.ordered() && changed() === was;) await pause(Math.min(1000, end - Date.now()));
    },
    probe: (command, { long = false, cwd = plan.root } = {}) => (route.why ? Promise.resolve({ over: false, text: `not run: ${route.why}` })
      : P.probe({ ...plan, root: cwd }, command, { ...route, timeout: long ? CHECK_MS : P.WAIT_MS })),
    // A question for the person, in the decision inbox of the sidebar.
    async ask(title, question) {
      const plain = (text) => text.replace(/[\x00-\x08\x0b-\x1f\x7f]/g, " ").trim();
      return (await inbox("ask", plain(title).replace(/\s+/g, " ").slice(0, 120), plain(question).slice(0, 8000))).id;
    },
    answer: (id) => inbox("read", id),
    // Closes a question that needs no answer any more. An answer that came after `revision` was read is
    // not lost: the inbox refuses then, and the next look reads it.
    withdraw: (id, revision) => inbox("dismiss", id, String(revision)),
    // The status of the runner itself, for the agents list and the alerts of Herdr.
    report(state, title) { if (process.stdout.isTTY) process.stdout.write(`\x1b]7501;state=${state}:app=plan-runner\x07\x1b]0;${title.replace(/[\x00-\x1f\x7f]/g, " ")}\x07`); },
    // The terminal of the runner: open, entry, status, close.
    ...openTerminal(process.stdout, plan.root.replace(HOME, "~")),
  };
}
