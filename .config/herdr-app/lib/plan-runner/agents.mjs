// The agents that can work on a step, and how each one starts with its first message. The rights are
// those that the person gives the agent in Herdr (programs.json): a session works alone, inside the
// sandbox of the launcher. Each form started a session on this machine (2026-12-27).
// `session`: the id of the record of the session, for the agents in RECORDED.
export const START = {
  claude: (model, effort, words, session) => ["claude", "--model", model, "--effort", effort, words, "--session-id", session],
  codex: (model, effort, words) => ["codex", "--no-daemon", "--sandbox", "danger-full-access", "--ask-for-approval", "on-request", "-m", model, "-c", `model_reasoning_effort="${effort}"`, words],
  copilot: (model, effort, words, session) => ["copilot", "--allow-all", "--model", model, "--reasoning-effort", effort, "--session-id", session, "-i", words],
  kiro: (model, effort, words) => ["kiro-cli", "chat", "--trust-all-tools", "--model", model, "--effort", effort, words],
  // Pi names a model with its provider: openrouter/anthropic/claude-opus-5.6. It has no entry in programs.json,
  // and it asks for no permission.
  pi: (model, effort, words) => ["pi", "--model", model, "--thinking", effort, words],
};
export const AGENTS = Object.keys(START);
// Who made the model of a session or of a judge: { agent, model }. Claude runs models of Anthropic and
// Codex models of OpenAI, whatever the name. Kiro, Copilot and Pi run models of other makers, so there the
// name says it. A name that says nothing stands for itself.
const MAKERS = [/claude|opus|sonnet|haiku|fable/i, /gpt|codex/i, /gemini/i, /grok/i, /kimi/i];
export const makerOf = ({ agent, model }) => ({ claude: 1, codex: 2 })[agent] ?? (MAKERS.findIndex((names) => names.test(model)) + 1 || String(model));
// These write a record of the session under an id that the runner gives. A usage limit that stopped
// the session is an entry there (limits.mjs). The other agents show it on the screen only.
export const RECORDED = ["claude", "copilot"];
// These can answer for the judge: one call with no tool (host.mjs, judge). Copilot and Pi cannot yet:
// GitHub Copilot had no usage left when this was written, so no such call could be proven.
export const JUDGES = ["claude", "codex", "kiro"];
