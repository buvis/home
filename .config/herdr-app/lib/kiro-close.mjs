// Kiro saves Say output before the observed end of its turn.
export const kiroUser = p => p?.type === "user" && typeof p.content === "string" && p.content.trim();

function finishedTool(p) {
  if (["completed", "failed", "denied", "cancelled", "canceled"].includes(p.status)) return true;
  if (p.status === "approved") return p.success === true && typeof p.content === "string" && p.content.length > 0;
  return p.status == null && typeof p.success === "boolean";
}

export function kiroEvents(text) {
  const events = [];
  let say;
  for (const line of text.trim().split("\n")) {
    let p;
    try { p = JSON.parse(line).payload; } catch { return null; }
    if (!p) continue;
    const user = kiroUser(p);
    if (user) {
      say = null;
      events.push({ user });
    } else if (p.type === "turn_start") {
      say = null;
      events.push({ reset: true });
    } else if (p.type === "tool_call") {
      say = null;
      events.push({ call: p.toolCallId, turn: p.turnId, command: p.toolName === "execute_bash" && p.args?.command });
    } else if (p.type === "tool_result" && finishedTool(p)) {
      say = null;
      events.push({ result: p.toolCallId, turn: p.turnId, output: p.status === "completed" && p.success === true && p.content });
    } else if (p.type === "sub_agent_start" || p.type === "sub_agent_complete") {
      events.push({ subagent: p.subSessionId, started: p.type === "sub_agent_start" });
    } else if (p.type === "assistant" && p.operationType === "Say" && typeof p.content === "string") {
      say = p;
    } else if (p.type === "turn_end") {
      if (say && say.turnId && say.turnId === p.turnId && p.boundarySource === "observed" && p.stopReason === "end_turn") {
        events.push({ final: say.content.trim(), turn: p.turnId });
      } else {
        events.push({ reset: true });
      }
      say = null;
    }
  }
  return events;
}

export function kiroTasks(text) {
  const events = kiroEvents(text);
  if (!events) return ["Kiro's transcript cannot be checked"];
  const calls = new Set();
  const subagents = new Set();
  for (const { call, result, subagent, started } of events) {
    if (call) calls.add(call);
    if (result) calls.delete(result);
    if (subagent && started) subagents.add(subagent);
    else if (subagent) subagents.delete(subagent);
  }
  return [
    ...(calls.size ? ["Kiro has unfinished tool calls"] : []),
    ...(subagents.size ? ["Kiro has unfinished subagents"] : []),
  ];
}
