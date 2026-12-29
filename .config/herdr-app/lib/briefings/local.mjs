import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";

const home = homedir();
const report = (action, summary, ...lines) => [
  "Status: " + (action ? "action needed" : "nothing to do"), "Summary: " + summary, "", ...lines,
].join("\n");

// Match the review-deps-prs skill and include the rollup in the same read as the PR.
export function dependencies(repos, now = Date.now()) {
  const all = repos.flatMap(({name, prs, archived}) => prs.filter(p =>
    /^(app\/)?(renovate|dependabot)(\[bot\])?$/.test(p.author?.login) ||
    /^(chore\(deps\)|fix\(deps\)|bump |update |\[security\])/i.test(p.title)
  ).map(p => {
    const age = (now - Date.parse(p.createdAt))/86400000;
    const security = p.labels.some(l => l.name.toLowerCase() === "security") || /CVE-|\[security\]/i.test(p.title);
    const failed = p.statusCheckRollup.filter(c => /^(FAILURE|ERROR|TIMED_OUT|ACTION_REQUIRED|STARTUP_FAILURE)$/.test(c.conclusion || c.state));
    return { name, age, security, failed, archived, label:name + "#" + p.number + " " + p.title.replace(/[\r\n]/g," ") };
  }));
  const rows=all.filter(r=>!r.archived);
  const archived=all.filter(r=>r.archived);
  const counts = Object.entries(Object.groupBy(rows, r => r.name)).map(([repo,group]) => repo+" "+group.length);
  const security = rows.filter(r => r.security);
  const failures = rows.filter(r => r.failed.length);
  const old = rows.filter(r => r.age > 14).toSorted((a,b) => b.age-a.age);
  const summary = rows.length + " dependency PRs, " + security.length + " security, " + failures.length + " failing, " + old.length + " over 14 days";
  return report(rows.length,summary,"Active repos scanned: " + repos.filter(r=>!r.archived).length, counts.join(", "),
    "Security (label or title)", ...security.map(r => "- " + r.label),
    "Failing checks", ...failures.map(r => "- " + r.label + ": " + r.failed.map(c=>c.name || c.context).join(", ")),
    "Older than 14 days", ...old.map(r => "- " + r.label + " (" + Math.floor(r.age) + "d)"),
    "Excluded from active totals (archived repos): "+archived.length, ...archived.map(r=>"- "+r.label),
    rows.length ? "Next step: review-deps-prs" : "");
}

export function scanDependencies(run) {
  const names = run("gh",["api","user/repos?per_page=100","--paginate","--jq",".[] | [.full_name,.archived] | @tsv"]).trim();
  if (!names) throw Error("No repositories visible to gh");
  return dependencies(names.split("\n").map(line => {
    const [name,flag] = line.split("\t");
    const prs = JSON.parse(run("gh",["pr","list","--repo",name,"--state","open","--limit","1000",
      "--json","number,title,author,labels,createdAt,statusCheckRollup"]));
    if (prs.length >= 1000) throw Error("Incomplete PR list for " + name);
    return {name,prs,archived:flag==="true"};
  }));
}

export function backupReport(result, status, index) {
  const offline = result.status !== 0 && result.stderr.includes("save the projects for offline use");
  const failed = !offline && (result.status !== 0 || !result.stdout.startsWith("BACKUP:"));
  const projects = index.split("\n").filter(l => l.startsWith("| ") && !l.startsWith("| Project |"));
  const changed = projects.filter(line=>status.includes("design-space/Canvas/"+line.split(" | ")[1]+"/"));
  const summary = failed ? "Cricut backup failed" : offline ? "No offline projects" :
    status.trim() ? "Cricut backup has pending changes" : "Cricut backup unchanged";
  return report(failed || (!offline && status.trim()), summary, result.stdout.trim(),result.stderr.trim(),
    status.trimEnd(), ...(status.trim() ? ["Changed canvases",...(changed.length ? changed : ["None identified by status."]),
      "Project index (an image alone does not identify a project)",...projects] : []),
    failed ? "Check the backup errors before continuing." : !offline && status.trim() ?
      "Next step: backup-cricut-projects step 3. Check Changed times before committing and pushing." : "");
}

export function backupCricut(run, trial) {
  const repo = home + "/git/src/github.com/tbouska/cricut-projects-private";
  const script = home + "/.agents/skills/backup-cricut-projects/scripts/cricut_projects.py";
  const result = trial ? {status:0,stdout:"BACKUP: trial, no copy performed",stderr:""} :
    spawnSync("python3",[script,"backup",repo],{encoding:"utf8"});
  if (result.error) throw result.error;
  const status = run("git",["-C",repo,"status","--short"]);
  const index=repo+"/PROJECTS.md";
  return backupReport(result,status,status.trim() && existsSync(index) ? readFileSync(index,"utf8") : "");
}

// Use the Echo hook's exact session/file/symbol pairing. An override is only a proxy.
export function echoReport(text) {
  if (text.startsWith("LOW: no Echo events")) return report(false,"No Echo events",text);
  const total = text.match(/^total echo events: (\d+)/m)?.[1];
  const denials = text.match(/^deny_total=(\d+) second-attempt-allow=(\d+) \(([^)]+)\)/m);
  const skips = text.split("=== Skip distribution ===")[1];
  if (!total || !denials || !skips) throw Error("Incomplete Echo audit");
  const count = key => Number(skips.match(new RegExp("  "+key+": (\\d+)"))?.[1] ?? 0);
  const noise = [...text.split("=== Noise")[1].split("\n===")[0].matchAll(/^ +(\d+)x 2nd=(\d+)\(\d+%\) +(.+)$/gm)];
  const languages = [...text.matchAll(/^ +(\w+) +n=.*<-- >1\.5x mean/gm)].map(m=>m[1]);
  const findings = [
    ...noise.filter(([,n,retries])=>Number(n)>=5 && 2*retries>=Number(n)).map(([,n,retries,pair])=>
      "HIGH: review stopword candidate "+pair.trim()+" ("+retries+"/"+n+" overrides)."),
    ...(count("no-tree-sitter") ? ["HIGH: check tree-sitter installation. "+count("no-tree-sitter")+" historical skips."] : []),
    ...(languages.length ? ["MEDIUM: check grammar coverage above 1.5 times the mean: "+languages.join(", ")] : []),
    ...(count("ripgrep-timeout")>Number(total)/100 ? ["MEDIUM: review ripgrep latency. Timeouts exceed 1%."] : []),
    ...(count("mcp-unsupported") ? ["LOW: add coverage for unsupported MCP input shapes."] : []),
  ];
  return report(findings.length,denials[1]+" denies, "+denials[2]+" overrides ("+denials[3]+"), "+total+" events",
    ...findings,"Overrides are possible false positives. Check the samples before tuning.",
    "Counts span the log. Windows end at the last event.",text);
}
