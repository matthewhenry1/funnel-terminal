import { bindings, defineConfig, exports, triggers } from "cf/config";
import * as entrypoint from "./src/index.js" with { type: "cf-worker" };

const hostname = process.env.OVERVIEW_HOSTNAME;
const alphaBoardId = process.env.ALPHA_BOARD_D1_ID;
const workerName = process.env.OVERVIEW_WORKER_NAME ?? "funnel-terminal";
const previewRankings = !hostname && alphaBoardId === "00000000-0000-4000-8000-000000000001" &&
  process.env.TRADER_PREVIEW_RANKINGS === "1";
export default defineConfig({
  worker: {
    name: workerName,
    compatibilityDate: "2026-12-01",
    entrypoint,
    observability: { enabled: true, logs: { enabled: true, invocationLogs: false } },
    assets: { runWorkerFirst: ["/", "/markets/*", "/trade/*", "/alpha/*", "/portfolio/*", "/markets", "/trade", "/alpha", "/portfolio"] },
    env: {
      ASSETS: { type: "assets" },
      HYPERLIQUID_SPOT_DATA: bindings.text(process.env.HYPERLIQUID_SPOT_DATA === "0" ? "0" : "1"),
      MARKET_COLLECTOR: bindings.durableObject({ worker: workerName, exportName: "MarketCollector" }),
      ASSET_PROFILE_LOG: bindings.durableObject({ worker: workerName, exportName: "AssetProfileLog" }),
      ALPHA_COLLECTOR: bindings.durableObject({ worker: workerName, exportName: "AlphaCollector" }),
      ...(previewRankings ? { TRADER_PREVIEW_RANKINGS: bindings.text("1") } : {}),
      ...(alphaBoardId ? { ALPHA_BOARD: { type: "d1", id: alphaBoardId } } : {}),
      NEWS_DISCOVERY: bindings.durableObject({ worker: workerName, exportName: "NewsDiscoveryLog" }),
      PROFILE_GENERATION: bindings.durableObject({ worker: workerName, exportName: "ProfileGeneration" }),
      FILING_LOG: bindings.durableObject({ worker: workerName, exportName: "FilingLog" }),
      PAPER_EXECUTOR: bindings.durableObject({ worker: workerName, exportName: "PaperExecutor" }),
      PAPER_REPLAY_AGENT: bindings.durableObject({ worker: workerName, exportName: "PaperReplayAgent" }),
      WALLET_AUTH: bindings.durableObject({ worker: workerName, exportName: "WalletAuth" }),
      ONCHAIN_TRADE: bindings.durableObject({ worker: workerName, exportName: "OnchainTradeIntents" }),
      ...(hostname ? { WALLET_AUTH_ORIGIN: bindings.text(`https://${hostname}`) } : {}),
      ...(process.env.WALLETCONNECT_PROJECT_ID ? { WALLETCONNECT_PROJECT_ID: bindings.text(process.env.WALLETCONNECT_PROJECT_ID) } : {}),
    },
    exports: {
      ProfileGeneration: exports.durableObject({ storage: "sqlite" }),
      FilingLog: exports.durableObject({ storage: "sqlite" }),
      MarketCollector: exports.durableObject({ storage: "sqlite" }),
      AssetProfileLog: exports.durableObject({ storage: "sqlite" }),
      AlphaCollector: exports.durableObject({ storage: "sqlite" }),
      NewsDiscoveryLog: exports.durableObject({ storage: "sqlite" }),
      PaperExecutor: exports.durableObject({ storage: "sqlite" }),
      PaperReplayAgent: exports.durableObject({ storage: "sqlite" }),
      WalletAuth: exports.durableObject({ storage: "sqlite" }),
      OnchainTradeIntents: exports.durableObject({ storage: "sqlite" }),
    },
    triggers: [triggers.scheduled({ schedule: "* * * * *" })],
    ...(hostname ? { domains: [hostname], workersDev: false, previewUrls: false } : {}),
  },
});
