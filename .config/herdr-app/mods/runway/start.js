// Which PRD autopilot starts next, and how a card's start button starts an agent.

const SPECFLOW = ["claude", "codex", "kiro"];

export function pickOf(checkout) {
  const { wip, backlog } = checkout.buckets;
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

export function startFor(card, agent, env) {
  const name = `${card.number} ${agent.name}`;
  const key = agent.key;
  const plain = {
    argv: argvOf(agent),
    task: plainTask(card),
    name,
    gated: false,
    disabled: false,
  };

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
  let start;
  if (key === "claude") start = { argv: agent.run, task: `/autopilot:run-autopilot ${file}` };
  else if (key === "codex" && env.on === null) start = { argv: ["autocodex", "--once"] };
  else return plain;

  const off = env.pick !== null && env.pick !== file;
  return {
    ...start,
    name,
    gated: true,
    disabled: off,
    ...(off ? { tip: `autopilot 0.10.0 starts ${env.pick} first` } : {}),
  };
}
