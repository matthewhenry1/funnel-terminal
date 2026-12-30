export const researchHeaders = { "Cache-Control": "no-store, no-transform" };
export const researchResponse = (body, status = 200, headers = {}) =>
  Response.json(body, { status, headers: { ...researchHeaders, ...headers } });

const tokenPattern = /^[A-Za-z0-9_-]{32,128}$/;

export function researchAuthorization(request, env, enabled) {
  if (!enabled) return "disabled";
  const url = new URL(request.url);
  if (!env.WALLET_AUTH_ORIGIN && url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) return "local";
  return url.protocol === "https:" && (!env.WALLET_AUTH_ORIGIN || url.origin === env.WALLET_AUTH_ORIGIN) &&
    tokenPattern.test(env.EQUITY_PROFILE_GENERATION_TOKEN ?? "") ? "token" : "disabled";
}

export function researchAuthorized(request, env, mode) {
  if (mode === "local") return true;
  if (mode !== "token") return false;
  const actual = request.headers.get("Authorization")?.match(/^Bearer ([A-Za-z0-9_-]{32,128})$/i)?.[1];
  const expected = env.EQUITY_PROFILE_GENERATION_TOKEN;
  if (!actual || actual.length !== expected.length) return false;
  let mismatch = 0;
  for (let index = 0; index < expected.length; index++) mismatch |= actual.charCodeAt(index) ^ expected.charCodeAt(index);
  return mismatch === 0;
}

export function validResearchOrigin(request) {
  const origin = request.headers.get("Origin");
  return origin === null || origin === new URL(request.url).origin;
}

export function deniedResearch(mode) {
  return mode === "disabled" ? researchResponse({ error: "generation_disabled" }, 503) :
    researchResponse({ error: "research_token_required" }, 401, { "WWW-Authenticate": 'Bearer realm="terminal-research"' });
}
