import { McpServer, createMcpHandler } from "@modelcontextprotocol/server";
import { profileIssuer } from "./coverage.js";
import { companyProfiles } from "./profiles.js";
import { profileGenerationInput, profileGenerationOutput } from "./profile-contract.js";

import { researchHeaders, researchResponse as respond, researchAuthorization, researchAuthorized,
  validResearchOrigin, deniedResearch } from "./research-access.js";
import { assetResearchEnabled, assetResearchJob } from "./asset-research-route.js";
import { assetResearchInput, assetResearchOutput } from "./asset-profile-contract.js";

const equityEnabled = env => Boolean(env.PROFILE_GENERATION && env.OPENAI_API_KEY && env.SEC_USER_AGENT?.includes("@"));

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
  if (!validResearchOrigin(request)) return respond({ error: "origin_not_allowed" }, 403);
  if (!["GET", "POST"].includes(request.method)) return respond({ error: "method_not_allowed" }, 405, { Allow: "GET, POST" });
  const params = new URL(request.url).searchParams;
  const result = profileGenerationInput.safeParse(Object.fromEntries(params));
  if (!result.success || params.size !== 1) return respond({ error: "invalid_company_profile_query" }, 400);
  const start = request.method === "POST";
  const mode = researchAuthorization(request, env, equityEnabled(env));
  if (start && !researchAuthorized(request, env, mode)) return deniedResearch(mode);
  return respond(await generation(env, mode, result.data.instrumentId, start));
}

export async function handleProfileGenerationMcp(request, env) {
  if (!validResearchOrigin(request)) return respond({ error: "origin_not_allowed" }, 403);
  const mode = researchAuthorization(request, env, equityEnabled(env) || assetResearchEnabled(env));
  if (!researchAuthorized(request, env, mode)) return deniedResearch(mode);
  const handler = createMcpHandler(() => {
    const server = new McpServer({ name: "terminal-profile-generation", version: "1.0.0" }, {
      instructions: "Request evidence-backed research drafts for eligible issuers and digital assets. Use the matching status tool to inspect the draft before review and publication.",
    });
    for (const [name, start, description] of [
      ["generate_company_profile", true, "Queue one paid classification for an eligible issuer without a published profile. Existing work is reused."],
      ["get_company_profile_generation", false, "Read generation status and the evidence-checked draft when ready."],
    ]) {
      server.registerTool(name, { description, inputSchema: profileGenerationInput, outputSchema: profileGenerationOutput,
        annotations: { readOnlyHint: !start, destructiveHint: false, idempotentHint: true, openWorldHint: start },
      }, async ({ instrumentId }) => {
        const result = await generation(env, equityEnabled(env) ? mode : "disabled", instrumentId, start && equityEnabled(env));
        return { structuredContent: result, content: [{ type: "text", text: JSON.stringify(result) }] };
      });
    }
    if (assetResearchEnabled(env)) {
      for (const [name, start, description] of [
        ["generate_asset_profile", true, "Queue an evidence-backed draft for one eligible digital asset. Duplicate requests reuse the same job."],
        ["get_asset_profile_generation", false, "Read asset research job status and its evidence-backed draft. Approval and publication are separate."],
      ]) {
        server.registerTool(name, { description, inputSchema: assetResearchInput, outputSchema: assetResearchOutput,
          annotations: { readOnlyHint: !start, destructiveHint: false, idempotentHint: true, openWorldHint: start },
        }, async ({ id }) => {
          const result = await assetResearchJob(env, mode, id, start, true);
          return { structuredContent: result, content: [{ type: "text", text: JSON.stringify(result) }] };
        });
      }
    }
    return server;
  }, { legacy: "stateless", maxRequestBodySize: 8192 });
  const response = await handler.fetch(request);
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", researchHeaders["Cache-Control"]);
  return new Response(response.body, { status: response.status, headers });
}
