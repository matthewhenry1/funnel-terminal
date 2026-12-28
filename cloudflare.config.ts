import { bindings, defineConfig, exports, triggers } from "cf/config";
import * as entrypoint from "./src/index.js" with { type: "cf-worker" };

const hostname = process.env.OVERVIEW_HOSTNAME;
const workerName = process.env.OVERVIEW_WORKER_NAME ?? "funnel-terminal";
export default defineConfig({
  worker: {
    name: workerName,
    compatibilityDate: "2026-12-01",
    entrypoint,
    observability: { enabled: true, logs: { enabled: true, invocationLogs: false } },
    assets: { runWorkerFirst: ["/", "/markets/*", "/trade/*", "/alpha/*", "/markets", "/trade", "/alpha"] },
    env: {
      ASSETS: { type: "assets" },
      HYPERLIQUID_SPOT_DATA: bindings.text(process.env.HYPERLIQUID_SPOT_DATA === "0" ? "0" : "1"),
      MARKET_COLLECTOR: bindings.durableObject({ worker: workerName, exportName: "MarketCollector" }),
      ALPHA_COLLECTOR: bindings.durableObject({ worker: workerName, exportName: "AlphaCollector" }),
      NEWS_DISCOVERY: bindings.durableObject({ worker: workerName, exportName: "NewsDiscoveryLog" }),
      FILING_LOG: bindings.durableObject({ worker: workerName, exportName: "FilingLog" }),
      PAPER_EXECUTOR: bindings.durableObject({ worker: workerName, exportName: "PaperExecutor" }),
      PAPER_REPLAY_AGENT: bindings.durableObject({ worker: workerName, exportName: "PaperReplayAgent" }),
    },
    exports: {
      FilingLog: exports.durableObject({ storage: "sqlite" }),
      MarketCollector: exports.durableObject({ storage: "sqlite" }),
      AlphaCollector: exports.durableObject({ storage: "sqlite" }),
      NewsDiscoveryLog: exports.durableObject({ storage: "sqlite" }),
      PaperExecutor: exports.durableObject({ storage: "sqlite" }),
      PaperReplayAgent: exports.durableObject({ storage: "sqlite" }),
    },
    triggers: [triggers.scheduled({ schedule: "* * * * *" })],
    ...(hostname ? { domains: [hostname], workersDev: false, previewUrls: false } : {}),
  },
});
