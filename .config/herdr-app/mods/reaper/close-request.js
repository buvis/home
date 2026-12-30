export const CLOSE_REQUEST = "buvis.close-request";

export function closeRequest(labels, now) {
  const [, expires, token] = /^(\d+):([0-9a-f]{32})$/.exec(labels?.[CLOSE_REQUEST] ?? "") ?? [];
  return Number(expires) > now ? token : null;
}
