import { assetResearchInput, assetResearchOutput } from "./asset-profile-contract.js";
import { normalizeAssetId } from "./asset-identity.js";
import { deniedResearch, researchAuthorization, researchAuthorized, researchResponse, validResearchOrigin } from "./research-access.js";

export const assetResearchEnabled = env => Boolean(env.ASSET_PROFILE_LOG);

export async function assetResearchJob(env, mode, id, start, verified) {
  const assetId = normalizeAssetId(id);
  const state = { assetId: assetId ?? id, authorization: mode, requestedAt: null, updatedAt: null, draft: null,
    status: "unavailable", reason: "unsupported_asset", canStart: false };
  if (!assetId) return assetResearchOutput.parse(state);
  if (!env.ASSET_PROFILE_LOG) return assetResearchOutput.parse({ ...state, reason: "generation_disabled" });
  try {
    const response = await env.ASSET_PROFILE_LOG.getByName("digital-assets:v1").fetch("https://asset-profiles/research", {
      method: "POST", body: JSON.stringify({ id: assetId, start, includeDraft: verified }),
    });
    if (!response.ok) throw new Error("storage_unavailable");
    const result = await response.json();
    return assetResearchOutput.parse({ ...result, authorization: mode, canStart: mode !== "disabled" && result.canStart,
      ...(mode === "disabled" && result.canStart && { status: "unavailable", reason: "generation_disabled" }),
    });
  } catch {
    return assetResearchOutput.parse({ ...state, reason: "storage_unavailable" });
  }
}

export async function handleAssetResearch(request, env) {
  if (!validResearchOrigin(request)) return researchResponse({ error: "origin_not_allowed" }, 403);
  if (!["GET", "POST"].includes(request.method)) return researchResponse({ error: "method_not_allowed" }, 405, { Allow: "GET, POST" });
  const params = new URL(request.url).searchParams;
  const parsed = assetResearchInput.safeParse(Object.fromEntries(params));
  if (!parsed.success || params.size !== 1) return researchResponse({ error: "invalid_asset_research_query" }, 400);
  const start = request.method === "POST";
  const mode = researchAuthorization(request, env, assetResearchEnabled(env));
  const verified = researchAuthorized(request, env, mode);
  if (!verified && (start || request.headers.has("Authorization"))) return deniedResearch(mode);
  return researchResponse(await assetResearchJob(env, mode, parsed.data.id, start, verified));
}
