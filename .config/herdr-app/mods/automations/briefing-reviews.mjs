export const MAX_FEEDBACK = 2000;
export const stateDirectory = (home) => `${home}/.local/state/herdr-automations`;
export const reviewLedger = (home) => `${stateDirectory(home)}/reviews.json`;
export const briefingFile = (home, name) => `${stateDirectory(home)}/briefings/${name}.md`;

// A job name that is safe as a file name: no slash, no leading dot.
const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

// A job saves a report when its prompt names its own report file, and no other. Such a job
// gets a copy of each report by run, a review in the panel, and its feedback next time.
// The panel and the hook use the same rule, so they agree on which job a prompt belongs to.
export const savesReport = (home, job) => NAME.test(job.name ?? "") && briefingForPrompt(home, job.prompt ?? "") === job.name;

export function archiveFile(home, run) {
  if (!NAME.test(run.automation ?? "")) return null;
  const prefix = `${run.automation}-`;
  if (!run.run_id?.startsWith(prefix) || !/^\d+$/.test(run.run_id.slice(prefix.length))) return null;
  return `${stateDirectory(home)}/archive/${run.run_id}.md`;
}

// The job whose report file this text names: a prompt, or a path. A text that names the
// report files of two jobs belongs to neither.
export function briefingForPrompt(home, prompt) {
  const folder = `${stateDirectory(home)}/briefings/`;
  const names = new Set();
  for (let at = prompt.indexOf(folder); at >= 0; at = prompt.indexOf(folder, at + folder.length)) {
    const name = prompt.slice(at + folder.length).match(/^([A-Za-z0-9][A-Za-z0-9._-]*)\.md(?![A-Za-z0-9_-])/)?.[1];
    if (name) names.add(name);
  }
  return names.size === 1 ? [...names][0] : undefined;
}

export function readReviews(raw) {
  if (raw === null) return {};
  const reviews = JSON.parse(raw);
  if (!reviews || typeof reviews !== "object" || Array.isArray(reviews)) throw new Error("Invalid briefing review file");
  return reviews;
}

export function latestFeedback(reviews, name) {
  return Object.values(reviews)
    .filter((review) => review.automation === name && review.feedback)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0]?.feedback ?? "";
}

export function recordReview(reviews, run, feedback, now) {
  if (run.status !== "done" || !archiveFile("", run)) throw new Error("Only completed briefing runs can be reviewed");
  if (feedback.length > MAX_FEEDBACK) throw new Error(`Use ${MAX_FEEDBACK} characters or fewer`);
  return {
    ...reviews,
    [run.run_id]: {
      automation: run.automation,
      reviewedAt: reviews[run.run_id]?.reviewedAt ?? now,
      updatedAt: now,
      feedback: feedback.trim(),
    },
  };
}
