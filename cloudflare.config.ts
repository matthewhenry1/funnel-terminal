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
    assets: { runWorkerFirst: ["/", "/markets/*", "/trade/*", "/markets", "/trade"] },
    env: {
      ASSETS: { type: "assets" },
      ...(process.env.HYPERLIQUID_SPOT_DATA === "1" ? { HYPERLIQUID_SPOT_DATA: bindings.text("1") } : {}),
      MARKET_COLLECTOR: bindings.durableObject({ worker: workerName, exportName: "MarketCollector" }),
      ALPHA_COLLECTOR: bindings.durableObject({ worker: workerName, exportName: "AlphaCollector" }),
      NEWS_DISCOVERY: bindings.durableObject({ worker: workerName, exportName: "NewsDiscoveryLog" }),
      FILING_LOG: bindings.durableObject({ worker: workerName, exportName: "FilingLog" }),
    },
    exports: {
      FilingLog: exports.durableObject({ storage: "sqlite" }),
      MarketCollector: exports.durableObject({ storage: "sqlite" }),
      AlphaCollector: exports.durableObject({ storage: "sqlite" }),
      NewsDiscoveryLog: exports.durableObject({ storage: "sqlite" }),
    },
    triggers: [triggers.scheduled({ schedule: "* * * * *" })],
    ...(hostname ? { domains: [hostname], workersDev: false, previewUrls: false } : {}),
  },
});
