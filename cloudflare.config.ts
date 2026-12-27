import { defineConfig } from "cf/config";
import * as entrypoint from "./src/index.js" with { type: "cf-worker" };

export default defineConfig({
  worker: {
    name: "funnel-terminal",
    compatibilityDate: "2026-12-01",
    entrypoint,
  },
});
