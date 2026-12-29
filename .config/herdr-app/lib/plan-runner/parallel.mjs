// A group is a barrier. Until every worker and the combined checkout pass their checks,
// neither the source branch nor a tick moves. Only this process writes the run state.
import { P, byTitle, hash, snapshot } from "./plan.mjs";
import { POLL } from "./engine.mjs";
import { close, supervise } from "./watch.mjs";

export function pause(r, error) {
  r.halt(`${error.message} Fix the cause and resume. The runner keeps the worktrees.`);
  return r.rest("paused", r.state.paused, POLL, { fault: true });
}

export async function begin(r, all, first, text) {
  const name = first.decl.parallel.name;
  const steps = all.filter((x) => !x.done && x.decl.parallel?.name === name);
  if (steps.some((x) => r.state.held.includes(x.title))) {
    return r.rest("person", `Read the changes to parallel group ${name}, then click Accept.`, POLL);
  }
  if ((await r.host.others(r.plan.root, [r.state.terminal])).length) return r.rest("waiting", "Another agent works in this checkout.", POLL);
  try { r.state.batch = await r.host.group(steps, text); }
  catch (e) { return pause(r, e); }
  r.note(first, "parallel", `Group ${name}: ${steps.length} steps from ${r.state.batch.base.slice(0, 10)}.`);
  r.show("running", `Starting parallel group ${name}`);
}

export async function stop(r, order) {
  for (const job of r.state.batch.jobs) {
    if (!job.active || order !== "stop-session") continue;
    const a = job.active, seen = await r.host.look(a.terminal ?? a.name);
    if (seen.alive && seen.name !== a.name) throw new Error(`The terminal of step ${job.label} changed.`);
    if (seen.alive) await r.host.end(seen.address);
    job.active = null;
    r.save();
  }
  r.finish("stopped", order === "stop" ? "Stopped. Parallel sessions run on. Start takes them over." : "Stopped the group. Worktrees stay for the next run.");
}

export async function ready(r, step, why) {
  const job = r.job, a = job.active;
  const tip = await r.host.result(r.state.batch, job);
  if (a.checked !== tip) throw new Error(`Step ${step.label} needs a passing check on its committed result.`);
  Object.assign(job, { tip, active: null, status: "ready", line: "Checked", terminal: a.terminal, in_session: false, long: false });
  r.note(step, "checked", `${why} ${job.branch} at ${tip.slice(0, 10)}.`);
  r.save();
  await close(r, a);
}

async function visit(r, job, text) {
  r.job = job;
  try {
    if (job.active) return await supervise(r);
    const step = byTitle(text, job.title);
    const blocked = await r.consider(step, text);
    if (blocked) r.show(blocked.person ? "person" : "waiting", blocked.why);
  } finally { r.job = null; }
}

const busy = async (r) => (await r.host.others(r.plan.root, [r.state.terminal])).length > 0;
async function integrate(r, batch, text) {
  if (await busy(r)) return r.rest("waiting", "Another agent works in the plan checkout.", POLL);
  if (!batch.checked) {
    batch.date ??= r.host.today();
    const next = batch.jobs.reduce((t, j) => P.toggle(t, byTitle(t, j.title).line, batch.date), text);
    if (P.lint(next).length || batch.jobs.some((j) => !byTitle(next, j.title)?.done)) throw new Error("Cannot tick the group safely.");
    r.show("running", `Checking the combined work of ${batch.name}`);
    await r.host.combine(batch, next, () => r.save());
    batch.checked = true;
    r.save();
  }
  if (r.store.ordered() || await busy(r)) return;
  const committed = await r.host.land(batch);
  for (const tree of [...batch.jobs, batch.integration]) {
    try {
      if ((await r.host.others(tree.cwd, [], true)).length) throw new Error("A terminal still uses it.");
      await r.host.retire(batch, tree);
    } catch (e) { r.note(tree.title ? tree : null, "kept", `${tree.cwd}: ${e.message}`); }
  }
  for (const job of batch.jobs) r.note(job, "done", `Integrated ${job.tip.slice(0, 10)} in ${batch.integration.tip.slice(0, 10)}.`);
  r.state.base = snapshot(committed);
  r.state.batch = null;
  r.save();
}

export async function advance(r) {
  const { batch, paused } = r.state, { jobs } = batch, text = r.host.readPlan();
  if (paused) return r.rest("paused", paused, POLL, { fault: r.state.fault });
  if (!batch.checked && (text === null || hash(text) !== batch.digest)) throw new Error("The plan changed during the group.");
  if (jobs.every((j) => j.tip)) return integrate(r, batch, text);
  const limit = r.config.limits.parallel ?? 2;
  for (const job of jobs) {
    if (r.state.paused || r.store.ordered()) return;
    if (job.tip || (!job.active && jobs.filter((j) => j.active).length >= limit)) continue;
    if (r.host.readPlan() !== text) throw new Error("The plan changed during the group.");
    await visit(r, job, text);
  }
  const needs = jobs.find((j) => j.status === "person"), active = jobs.filter((j) => j.active);
  const line = `Parallel · ${batch.name}: ${active.length} active, ${jobs.filter((j) => j.tip).length}/${jobs.length} checked`;
  if (needs) return r.rest("person", needs.line, POLL, { session: needs.in_session ? "blocked" : null, own: needs.own });
  return r.rest(active.some((j) => j.status === "running") ? "running" : "waiting", line, POLL);
}
