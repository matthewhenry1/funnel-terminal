import { defineConfig } from "cf/config";
import * as entrypoint from "./src/index.js" with { type: "cf-worker" };

const hostname = process.env.OVERVIEW_HOSTNAME;

export default defineConfig({
  worker: {
    name: "funnel-terminal",
    compatibilityDate: "2026-12-01",
    entrypoint,
    assets: { runWorkerFirst: ["/"] },
    env: { ASSETS: { type: "assets" } },
    ...(hostname ? { domains: [hostname], workersDev: false, previewUrls: false } : {}),
  },
});
