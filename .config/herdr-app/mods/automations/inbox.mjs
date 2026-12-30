// What the Automations list shows first, and what it folds away: the runs that need the
// person, and the jobs in their groups. No herdr imports, so node tests load it as it is.
import { archiveFile, readReviews, reviewLedger, savesReport, stateDirectory } from "./briefing-reviews.mjs";

export const OTHER = "Other";
export const groupsFile = (home) => `${stateDirectory(home)}/groups.json`;

const FINISHED = new Set(["done", "failed", "cancelled", "missed"]);
export const finished = (run) => FINISHED.has(run.status);
export const failed = (run) => run.status === "failed" || run.status === "missed";

// The first lines of a saved report. "Status: nothing to do" asks for no review, and
// "Summary:" is the line the inbox shows. A report without them needs a review.
export function readHeader(report) {
  const head = (report ?? "").split("\n", 12);
  const field = (name) => {
    const pattern = new RegExp(`^\\s*\\**${name}\\**\\s*:\\**\\s*(.*)$`, "i");
    for (const line of head) {
      const found = line.match(pattern);
      if (found) return found[1].trim();
    }
    return "";
  };
  return { quiet: /^nothing to do\b/i.test(field("status")), summary: field("summary") };
}

// `runs` come newest first. The newest report of each job: a later run that failed or saved
// no report does not hide it.
export function newestReports(runs, reviewable) {
  const newest = new Map();
  for (const run of runs) if (reviewable(run) && !newest.has(run.automation)) newest.set(run.automation, run);
  return [...newest.values()];
}

// `needs`: a job asks for the person with its newest finished run on each machine, when that
// run failed and nobody opened it, and with its newest report, when that waits for a review.
// A failure or a report that a newer run replaced does not ask again. Failures come first.
// `rest`: every other unread finished run.
export function sortInbox(runs, { reviewable, reviewed, quiet }) {
  const last = new Map();
  for (const run of runs) {
    const key = `${run.automation}\n${run.machine ?? ""}`;
    if (finished(run) && !last.has(key)) last.set(key, run);
  }
  const failures = [...last.values()].filter((run) => failed(run) && !run.seen);
  const reports = newestReports(runs, reviewable).filter((run) => !reviewed(run) && !quiet(run));
  const needs = [...failures, ...reports];
  const taken = new Set(needs.map((run) => run.run_id));
  return { needs, rest: runs.filter((run) => finished(run) && !run.seen && !taken.has(run.run_id)) };
}

// A run with a report to review. `reports`: the names of the jobs that save one.
export const reviewable = (home, reports, run) => run.status === "done" && reports.has(run.automation) && Boolean(archiveFile(home, run));

// The runs that the panel lists under Needs you, from the scheduler's two lists and the state
// files. `read(path)` resolves with the text of a file, or with null when there is none. The
// sidebar counts these runs (needs-you.mjs): it cannot import from this mod.
export async function needsYou(home, automations, runs, read) {
  const reports = new Set(automations.filter((job) => savesReport(home, job)).map((job) => job.name));
  const waits = (run) => reviewable(home, reports, run);
  const reviews = readReviews(await read(reviewLedger(home)));
  const quiet = new Set();
  for (const run of newestReports(runs, waits)) {
    if (reviews[run.run_id]) continue;
    // A report that cannot be read still waits for its review, as in the panel, which says why.
    try { if (readHeader(await read(archiveFile(home, run))).quiet) quiet.add(run.run_id); } catch {}
  }
  return sortInbox(runs, { reviewable: waits, reviewed: (run) => Boolean(reviews[run.run_id]), quiet: (run) => quiet.has(run.run_id) }).needs;
}

// The space a run ran in, as Herdr names it: a space of another machine carries its name.
export const runSpace = ({ space, machine }) => (machine && space && !space.startsWith(`${machine}/`) ? `${machine}/${space}` : space);

// The spaces that the scheduler made for its runs, each with its job: [space, job] pairs.
// A job that runs in an existing space shares it with ordinary work (`shared`), so its space is not one.
export function automationSpaces(automations, runs) {
  const dedicated = new Set(automations.filter((job) => ["root", "worktree"].includes(job.workspace)).map((job) => job.name));
  const shared = [...new Set(automations.filter((job) => job.workspace === "existing" && job.workspace_id).map((job) => job.workspace_id))];
  const spaces = new Map();
  for (const run of runs) {
    if (!run.space || !run.terminal || !dedicated.has(run.automation)) continue;
    const id = runSpace(run);
    if (!spaces.has(id)) spaces.set(id, run.automation);
  }
  return { spaces: [...spaces], shared };
}

// The groups of the Sessions view, the most urgent first: [key, heading]. A session whose run
// failed goes under Failed, whatever its agent does now, unless a later run of its job made it good. The others go by their agent's state:
// "done" is Herdr's word for an agent that finished while you were not looking.
export const SESSION_STATES = [
  ["failed", "FAILED"],
  ["blocked", "NEEDS INPUT"],
  ["working", "WORKING"],
  ["done", "DONE, NOT SEEN"],
  ["idle", "IDLE"],
];
export const sessionState = (status, run, runs) => (run && failed(run) && !rerunOk(runs, run) ? "failed"
  : ["blocked", "working", "done", "idle"].includes(status) ? status : "working");

// The run of an open session: the one that names its terminal, else the newest run in its space
// (a terminal that ended and came back in the same space keeps its space, not its address).
export const sessionRun = (runs, agent) => runs.find((run) => run.terminal === agent.address)
  ?? runs.find((run) => run.space && runSpace(run) === agent.space) ?? null;

// A failed run that a later run of its job on that machine replaced with one that finished well.
export const rerunOk = (runs, run) => runs.some((other) => other.automation === run.automation && (other.machine ?? "") === (run.machine ?? "")
  && other.status === "done" && Date.parse(other.at) > Date.parse(run.at));

const word = (value) => (typeof value === "string" ? value.trim() : "");

// The groups file: `order` lists the groups top to bottom, `jobs` maps a job to its group.
export function readGroups(raw) {
  if (raw === null) return { order: [], jobs: {} };
  let data = null;
  try { data = JSON.parse(raw); } catch {}
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("Invalid automation groups file (groups.json)");
  const jobs = {};
  for (const [name, group] of Object.entries(data.jobs ?? {})) if (word(group)) jobs[name] = word(group);
  return { order: Array.isArray(data.order) ? [...new Set(data.order.map(word).filter(Boolean))] : [], jobs };
}

export const groupOf = (groups, name) => (Object.hasOwn(groups.jobs, name) ? groups.jobs[name] : OTHER);

// Groups in the order of the file, then the unlisted ones by name, "Other" last. Jobs keep
// the order of the scheduler's file. A group with no job is left out.
export function groupJobs(automations, groups) {
  const jobs = new Map();
  for (const job of automations) {
    const name = groupOf(groups, job.name);
    jobs.set(name, [...(jobs.get(name) ?? []), job]);
  }
  const listed = groups.order.filter((name) => name !== OTHER);
  const names = [...listed, ...[...jobs.keys()].filter((name) => name !== OTHER && !listed.includes(name)).sort(), OTHER];
  return names.filter((name) => jobs.has(name)).map((name) => ({ name, jobs: jobs.get(name) }));
}

// The groups after a job was saved as `name` in `group`. `original`: its name before a rename.
export function assignGroup(groups, name, group, original) {
  const jobs = { ...groups.jobs };
  if (original) delete jobs[original];
  delete jobs[name];
  const typed = word(group), same = (a, b) => a.toLowerCase() === b.toLowerCase();
  if (!typed || same(typed, OTHER)) return { order: groups.order, jobs };
  // The heads show capitals only, so "upstream" joins "Upstream" and makes no second group.
  const to = [...groups.order, ...Object.values(jobs)].find((known) => same(known, typed)) ?? typed;
  jobs[name] = to;
  return { order: groups.order.includes(to) ? groups.order : [...groups.order, to], jobs };
}
