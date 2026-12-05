// Which PRD autopilot starts next, and how a card's start button starts an agent.

const SPECFLOW = ["claude", "codex", "kiro"];

// `blocked`: backlog names whose eligibility is known to fail (waits for a PRD, held); autopilot skips them.
export function pickOf(checkout, blocked = new Set()) {
  const { wip } = checkout.buckets;
  const backlog = checkout.buckets.backlog.filter((name) => !blocked.has(name));
  const list = wip.length ? wip : backlog;
  return list.length ? [...list].sort()[0] : null;
}

export function startLabel(card) {
  if (card.kind === "idea" || card.group === "idea" || card.group === "parked") return null;
  const { stage, next } = card;
  if (card.kind === "spec") return `Continue: ${next || stage}`;
  if (card.kind !== "prd") return null;
  if (stage === "paused") return "Resume";
  if (stage === "backlog" || stage === "wip") return "Start build";
  if (next === "build") return { review: "Start rework", build: "Continue build" }[stage] ?? null;
  if (next.startsWith("review")) return `Start ${next}`;
  if (next === "done") return "Finish";
  return null;
}

// The one word on the card's button. startLabel stays the full name of the stage (popup title, plain task).
export function startWord(card) {
  const label = startLabel(card);
  if (!label) return null;
  if (card.kind === "spec") return "Continue";
  return label.replace(/^(Start|Continue) /, "").replace(/,.*$/, "").replace(/^./, (c) => c.toUpperCase());
}

function plainTask(card) {
  const kind = card.kind === "prd" ? "PRD" : card.kind;
  const rel = card.file.slice(card.checkout.length + 1);
  return (
    `Work on ${kind} ${card.number} "${card.title}" in ${rel}. Its stage is ${card.stage}. ` +
    `Do only this next stage: ${startLabel(card)}. ` +
    "Follow the repository's workflow documents. Stop when that stage is done."
  );
}

const argvOf = (agent) => (agent.key === "copilot" ? [...agent.run, "-i"] : agent.run);

// An intake or resume action (lane.js actionFor) for any agent. The slash command is Claude's:
// a specflow host gets the request in words, any other agent gets the skill named in words.
export function actionStartFor(action, card, agent, env) {
  const name = `${card.number} ${agent.name}`;
  const key = agent.key;
  if (key === "claude") return { argv: agent.run, task: action.task, name, gated: true, disabled: false };
  const [, skill, ask] = /^\/(\S+) (.*)$/.exec(action.task);
  const plain = { argv: argvOf(agent), name, gated: false, disabled: false };
  if (!skill.startsWith("specflow:")) return { ...plain, task: `Use the ${skill} skill for idea ${ask}.` };
  if (!SPECFLOW.includes(key)) return { ...plain, task: `${ask}. Follow the repository's workflow documents.` };
  const off = !env.specflow[key];
  return { argv: agent.run, task: ask, name, gated: true, disabled: off,
    ...(off ? { tip: `specflow is not installed for ${agent.name}` } : {}) };
}

// The agent on this card alone, without a workflow: the popup's "direct" row beside a gated one.
export function plainStartFor(card, agent) {
  return { argv: argvOf(agent), task: plainTask(card), name: `${card.number} ${agent.name}`, gated: false, disabled: false };
}

export function startFor(card, agent, env) {
  const name = `${card.number} ${agent.name}`;
  const key = agent.key;
  const plain = plainStartFor(card, agent);

  if (card.kind === "spec") {
    if (!SPECFLOW.includes(key)) return plain;
    const spec = card.id.slice("spec:".length);
    const start = {
      argv: agent.run,
      task: `${key === "claude" ? "/specflow:spec-workflow " : ""}Continue spec ${spec}`,
      name,
      gated: true,
      disabled: !env.specflow[key],
    };
    return start.disabled ? { ...start, tip: `specflow is not installed for ${agent.name}` } : start;
  }

  const file = card.file.slice(card.file.lastIndexOf("/") + 1);
  // Only Claude's autopilot takes this PRD. autocodex (and autoclaude) take no PRD: they drain the whole
  // backlog, which is the repo's Implement, not this card. Other agents get "direct" until autopilot is ported.
  if (key !== "claude") return plain;
  const start = { argv: agent.run, task: `/autopilot:run-autopilot ${file}` };

  // Autopilot commits per task and finds its repo through git: a checkout without git cannot run it.
  // Its "direct" row still works. Autopilot selects its own next PRD, so the pick decides too.
  const off = env.pick !== null && env.pick !== file;
  const tip = env.git === false ? "autopilot needs a git repository; use direct"
    : off ? `autopilot 0.10.0 starts ${env.pick} first` : null;
  return { ...start, name, gated: true, disabled: Boolean(tip), ...(tip ? { tip } : {}) };
}
