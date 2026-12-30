export const CLOSE_REQUEST = "buvis.close-request";

export function closeRequest(labels, now) {
  const [, expires, token, explicit] = /^(\d+):([0-9a-f]{32})(:explicit)?$/.exec(labels?.[CLOSE_REQUEST] ?? "") ?? [];
  return Number(expires) > now ? { token, explicit: Boolean(explicit) } : null;
}
