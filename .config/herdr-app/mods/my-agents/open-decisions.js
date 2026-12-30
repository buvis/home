import { openOverlay, shared, terminals } from "herdr";

// A live terminal needs a native layout block. Rebuild the overlay when paging
// across that boundary so the header and the keyboard always target the same session.
export function openDecisions(request, sessions = [], session) {
  if (session && terminals().some(t => t.address === session && t.state === "live")) {
    const props = { decisions: true, sessions, session, liveHeader: true };
    return openOverlay({ kind: "dialog", width: 920, height: 0.62, layout: {
      type: "column", resizable: false, children: [
        { type: "block", size: { px: 96 }, content: { mod: "my-agents", props } },
        { type: "block", content: { terminal: session } },
      ],
    } });
  }
  if (session && !shared("decisions.pending") && !shared("decisions.list")?.length) {
    return openOverlay({ mod: "my-agents", kind: "dialog", width: 580, height: 224,
      props: { decisions: true, sessions, session, terminalOnly: true } });
  }
  return openOverlay({ mod: "my-agents", kind: "dialog", width: 920, height: 0.8, props: { decisions: true,
    ...(typeof request === "string" ? { request } : {}), ...(Array.isArray(sessions) && sessions.length ? { sessions } : {}),
    ...(session ? { session } : {}) } });
}
