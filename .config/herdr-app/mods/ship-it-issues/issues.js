// The Issues panel's logic, apart from its drawing: which forge the repo is on,
// how to list its issues (GitHub and Bitbucket through ghx, GitLab through glab),
// and the work an issue starts: a branch in its own worktree, then an agent in it.
//
// data.js is a copy of ship-it-prs's: keep them the same.

import { exec, spaces, panes, appHome, knownAgents } from "herdr";
import { READ } from "./data.js";

const GH = () => `${appHome()}/bin/ghx`; // gh, with Bitbucket Cloud support

// ---- forge

// "github", "gitlab" or "bitbucket", from origin; unknown hosts are tried as GitHub (gh knows enterprise hosts).
export async function forgeOf(root, on) {
  const r = await exec("git", [...READ, "remote", "get-url", "origin"], { cwd: root, on });
  if (r.code !== 0) return null;
  const url = r.stdout.trim();
  return /bitbucket\.org/.test(url) ? "bitbucket" : /gitlab/.test(url) ? "gitlab" : "github";
}
export const FORGE_NAME = { github: "GitHub", gitlab: "GitLab", bitbucket: "Bitbucket" };

const FIELDS = "number,title,author,labels,assignees,url,updatedAt,body";

// -> { issues: [{number,title,author,type?,labels:[name],assignees:[login],url,updatedAt,body}], error? }
// Mine = assigned to me.
export async function listIssues(forge, root, on, mine, limit) {
  const fail = (r, tool) => {
    const err = (r.stderr || "").trim(), low = err.toLowerCase();
    return { issues: [], error: low.includes("auth") || low.includes("login") || low.includes("token") ? `${tool} is not logged in`
      : low.includes("disabled") || low.includes("has disabled issues") ? "Issues are disabled for this repository"
      : low.includes("no git remote") || low.includes("no default remote") || low.includes("none of the git remotes") ? "No supported remote"
      : err.split("\n")[0] || `${tool} failed` };
  };
  if (forge === "gitlab") {
    let r;
    try { r = await exec("glab", ["issue", "list", "-F", "json", "--per-page", String(limit), ...(mine ? ["--assignee=@me"] : [])], { cwd: root, on }); }
    catch { return { issues: [], error: "glab is not installed" }; }
    if (r.code !== 0) return fail(r, "glab");
    let rows; try { rows = JSON.parse(r.stdout || "[]") ?? []; } catch { return { issues: [], error: "glab gave no JSON" }; }
    return { issues: rows.filter((i) => i.state !== "closed").map((i) => ({
      number: i.iid, title: i.title, url: i.web_url, updatedAt: i.updated_at, body: i.description ?? "",
      author: i.author?.username ?? i.author?.name ?? "",
      labels: (i.labels ?? []).map((l) => l?.name ?? l), assignees: (i.assignees ?? []).map((a) => a.username),
    })) };
  }
  let r;
  try {
    const args = ["issue", "list", "--state", "open", "--limit", String(limit), ...(mine ? ["--assignee", "@me"] : []), "--json"];
    const fields = forge === "github" ? `${FIELDS},issueType` : FIELDS;
    r = await exec(GH(), [...args, fields], { cwd: root, on });
    if (forge === "github" && r.code !== 0 && /unknown json field.*issuetype|field.*issuetype.*doesn.t exist/i.test(r.stderr ?? "")) {
      r = await exec(GH(), [...args, FIELDS], { cwd: root, on });
    }
  } catch { return { issues: [], error: "gh is not installed" }; }
  if (r.code !== 0) return fail(r, forge === "bitbucket" ? "Bitbucket" : "gh");
  let rows; try { rows = JSON.parse(r.stdout || "[]"); } catch { return { issues: [], error: "gh gave no JSON" }; }
  return { issues: rows.map((i) => ({
    number: i.number, title: i.title, type: i.issueType?.name, url: i.url, updatedAt: i.updatedAt, body: i.body ?? "",
    author: i.author?.login ?? "", labels: (i.labels ?? []).map((l) => l.name), assignees: (i.assignees ?? []).map((a) => a.login),
  })) };
}

// ---- worktrees

function branchPrefix({ title, labels = [], type }) {
  const bugType = /\b(bug|defect|regression)\b/i;
  const featureType = /\b(feature|enhancement|improvement)\b/i;
  if (bugType.test(type)) return "bugfix";
  if (featureType.test(type)) return "feature";
  if (labels.some((label) => bugType.test(label))) return "bugfix";
  if (labels.some((label) => featureType.test(label))) return "feature";
  if (/^\s*(add|introduce|allow|enable|support|implement)\b/i.test(title)) return "feature";
  return /\b(bug|crash(?:es|ed|ing)?|regression|broken|fails?|failure|loses?|lost|drops?|hangs?)\b/i.test(title) ? "bugfix" : "feature";
}

export const branchFor = (issue) => {
  const words = issue.title.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  // Keep the flattened checkout folder within Git's file name limits.
  const title = words.length <= 200 ? words : words.slice(0, 201).replace(/-[^-]*$/, "").slice(0, 200);
  return `${branchPrefix(issue)}/${issue.number}${title ? `-${title}` : ""}`;
};

// The repo's checkouts and explicit issue links, including edited branch names.
export async function checkoutState(root, on) {
  const [list, config] = await Promise.all([
    exec("git", [...READ, "worktree", "list", "--porcelain", "-z"], { cwd: root, on }),
    exec("git", [...READ, "config", "--local", "--null", "--get-regexp", "^branch\\..*\\.herdr-issue$"], { cwd: root, on }),
  ]);
  if (list.code !== 0) throw new Error(list.stderr.trim() || "Couldn't list worktrees");
  if (config.code !== 0 && config.code !== 1) throw new Error(config.stderr.trim() || "Couldn't read issue branch links");
  const trees = Object.create(null), links = Object.create(null);
  for (const block of list.stdout.split("\0\0")) {
    const fields = block.split("\0");
    const path = fields.find((field) => field.startsWith("worktree "))?.slice(9);
    const branch = fields.find((field) => field.startsWith("branch refs/heads/"))?.slice(18);
    if (path && branch) trees[branch] = path;
  }
  for (const item of config.stdout.split("\0")) {
    const match = /^branch\.(.+)\.herdr-issue\n(\d+)$/.exec(item);
    if (match) links[match[1]] = match[2];
  }
  return { trees, links };
}

function issueBranch(branches, issue, links) {
  const number = String(issue.number);
  return branches.find((branch) => links[branch] === number)
    ?? branches.find((branch) => !links[branch] && (branch === number || branch.startsWith(`${number}-`)));
}

export function issueTree(trees, issue, links) {
  const branch = issueBranch(Object.keys(trees), issue, links);
  return branch === undefined ? null : trees[branch];
}

export function places(on) {
  const ps = panes();
  return spaces().filter((s) => (s.machine ?? null) === (on ?? null)).map((s) => {
    const tabs = new Set((s.tabs ?? []).map((t) => t.id));
    return { s, at: ps.find((p) => tabs.has(p.tab) && p.cwd)?.cwd || s.folder || null };
  });
}
export function spaceAt(path, where, paths = []) {
  if (!path) return undefined;
  const inside = (p, dir) => p === dir || p?.startsWith(dir + "/");
  return where.find(({ at }) => inside(at, path) && !paths.some((c) => c.length > path.length && inside(at, c)))?.s;
}

export async function existingBranch(root, on, issue, links) {
  const refs = await exec("git", [...READ, "for-each-ref", "--format=%(refname:lstrip=2)", "refs/heads"], { cwd: root, on });
  if (refs.code !== 0) throw new Error(refs.stderr.trim() || "Couldn't list branches");
  return issueBranch(refs.stdout.trim().split("\n"), issue, links);
}

// ---- agents

// The installed agents on a machine, the preferred one (Claude Code) first.
export async function installedAgents(on) {
  const all = (await knownAgents({ on })).filter((a) => a.installed && a.run?.length);
  return all.sort((a, b) => (b.key === "claude") - (a.key === "claude"));
}

function taskFor(issue) {
  const body = (issue.body || "").trim().slice(0, 6000);
  return `Work on issue #${issue.number}: ${issue.title}\n${issue.url}\n\n${body || "(no description)"}\n\n` +
    `You are in a dedicated git worktree for this issue. Implement the issue here and commit your work to this branch; leave other worktrees alone.`;
}

export function issueStart(issue, agent) {
  const argv = [...agent.run];
  if (!/(^|[/\\])run-agent$/.test(argv[0])) argv.unshift("run-agent");
  // The shim is argv[0], so supply Codex's terminal-local mode explicitly.
  if (agent.key === "codex" && !argv.includes("--no-daemon")) {
    argv.splice(argv[1] === "--no-sandbox" ? 3 : 2, 0, "--no-daemon");
  }
  // Copilot takes its first prompt after -i.
  if (agent.key === "copilot" && !argv.includes("-i")) argv.push("-i");
  return { tab: `#${issue.number} ${agent.name}`, argv, task: taskFor(issue) };
}
