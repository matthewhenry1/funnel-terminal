import { McpServer, createMcpHandler } from "@modelcontextprotocol/server";
import { profileIssuer } from "./coverage.js";
import { companyProfiles } from "./profiles.js";
import { profileGenerationInput, profileGenerationOutput } from "./profile-contract.js";

const noStore = { "Cache-Control": "no-store, no-transform" };
const respond = (body, status = 200, headers = {}) => Response.json(body, { status, headers: { ...noStore, ...headers } });

function authorization(request, env) {
  if (!env.PROFILE_GENERATION || !env.OPENAI_API_KEY || !env.SEC_USER_AGENT?.includes("@")) return "disabled";
  const url = new URL(request.url);
  if (!env.WALLET_AUTH_ORIGIN && url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) {
    return "local";
  }
  return url.protocol === "https:" && (!env.WALLET_AUTH_ORIGIN || url.origin === env.WALLET_AUTH_ORIGIN) &&
    /^[A-Za-z0-9_-]{32,128}$/.test(env.EQUITY_PROFILE_GENERATION_TOKEN ?? "") ? "token" : "disabled";
}

function authorized(request, env, mode) {
  if (mode === "local") return true;
  if (mode !== "token") return false;
  const actual = request.headers.get("Authorization")?.match(/^Bearer ([A-Za-z0-9_-]{32,128})$/i)?.[1];
  const expected = env.EQUITY_PROFILE_GENERATION_TOKEN;
  if (!actual || actual.length !== expected.length) return false;
  let mismatch = 0;
  for (let index = 0; index < expected.length; index++) mismatch |= actual.charCodeAt(index) ^ expected.charCodeAt(index);
  return mismatch === 0;
}

function validOrigin(request) {
  const origin = request.headers.get("Origin");
  return origin === null || origin === new URL(request.url).origin;
}

function denied(mode) {
  return mode === "disabled" ? respond({ error: "generation_disabled" }, 503) :
    respond({ error: "research_token_required" }, 401, { "WWW-Authenticate": 'Bearer realm="terminal-research"' });
}

async function generation(env, mode, instrumentId, start) {
  const base = { instrumentId, authorization: mode, requestedAt: null, updatedAt: null, draft: null };
  if (!profileIssuer(instrumentId)) {
    return { ...base, status: "unavailable", reason: "unsupported_issuer", canStart: false };
  }
  if (companyProfiles.get({ instrumentId }).profile) {
    return { ...base, status: "published", reason: null, canStart: false };
  }
  if (!env.PROFILE_GENERATION) {
    return { ...base, status: "unavailable", reason: "generation_disabled", canStart: false };
  }
  try {
    const stub = env.PROFILE_GENERATION.get(env.PROFILE_GENERATION.idFromName("company-profiles"));
    const response = await stub.fetch("https://profile-generation.internal/?" + new URLSearchParams({ instrumentId }), {
      method: start ? "POST" : "GET",
    });
    if (!response.ok) throw new Error("Profile generation storage unavailable");
    const result = await response.json();
    if (mode === "disabled" && result.canStart) {
      return { ...base, ...result, status: "unavailable", reason: "generation_disabled", canStart: false };
    }
    return { ...base, ...result };
  } catch {
    return { ...base, status: "unavailable", reason: "storage_unavailable", canStart: false };
  }
}

export async function handleProfileGeneration(request, env) {
  if (!validOrigin(request)) return respond({ error: "origin_not_allowed" }, 403);
  if (!["GET", "POST"].includes(request.method)) return respond({ error: "method_not_allowed" }, 405, { Allow: "GET, POST" });
  const params = new URL(request.url).searchParams;
  const result = profileGenerationInput.safeParse(Object.fromEntries(params));
  if (!result.success || params.size !== 1) return respond({ error: "invalid_company_profile_query" }, 400);
  const start = request.method === "POST";
  const mode = authorization(request, env);
  if (start && !authorized(request, env, mode)) return denied(mode);
  return respond(await generation(env, mode, result.data.instrumentId, start));
}

export async function handleProfileGenerationMcp(request, env) {
  if (!validOrigin(request)) return respond({ error: "origin_not_allowed" }, 403);
  const mode = authorization(request, env);
  if (!authorized(request, env, mode)) return denied(mode);
  const handler = createMcpHandler(() => {
    const server = new McpServer({ name: "terminal-profile-generation", version: "1.0.0" }, {
      instructions: "Generate a first company profile once per eligible issuer. A generated draft includes filing evidence and is awaiting review. Poll get_company_profile_generation for retained status and the draft.",
    });
    for (const [name, start, description] of [
      ["generate_company_profile", true, "Queue one paid classification for an eligible issuer without a published profile. Existing work is reused."],
      ["get_company_profile_generation", false, "Read generation status and the evidence-checked draft when ready."],
    ]) {
      server.registerTool(name, { description, inputSchema: profileGenerationInput, outputSchema: profileGenerationOutput,
        annotations: { readOnlyHint: !start, destructiveHint: false, idempotentHint: true, openWorldHint: start },
      }, async ({ instrumentId }) => {
        const result = await generation(env, mode, instrumentId, start);
        return { structuredContent: result, content: [{ type: "text", text: JSON.stringify(result) }] };
      });
    }
    return server;
  }, { legacy: "stateless", maxRequestBodySize: 8192 });
  const response = await handler.fetch(request);
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", noStore["Cache-Control"]);
  return new Response(response.body, { status: response.status, headers });
}
