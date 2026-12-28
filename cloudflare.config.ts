import { bindings, defineConfig, exports, triggers } from "cf/config";
import * as entrypoint from "./src/index.js" with { type: "cf-worker" };

const hostname = process.env.OVERVIEW_HOSTNAME;

export default defineConfig({
  worker: {
    name: "funnel-terminal",
    compatibilityDate: "2026-12-01",
    entrypoint,
    assets: { runWorkerFirst: ["/"] },
    env: {
      ASSETS: { type: "assets" },
      MARKET_COLLECTOR: bindings.durableObject({ worker: "funnel-terminal", exportName: "MarketCollector" }),
      NEWS_DISCOVERY: bindings.durableObject({ worker: "funnel-terminal", exportName: "NewsDiscoveryLog" }),
      FILING_LOG: bindings.durableObject({ worker: "funnel-terminal", exportName: "FilingLog" }),
    },
    exports: {
      FilingLog: exports.durableObject({ storage: "sqlite" }),
      MarketCollector: exports.durableObject({ storage: "sqlite" }),
      NewsDiscoveryLog: exports.durableObject({ storage: "sqlite" }),
    },
    triggers: [triggers.scheduled({ schedule: "* * * * *" })],
    ...(hostname ? { domains: [hostname], workersDev: false, previewUrls: false } : {}),
  },
});
