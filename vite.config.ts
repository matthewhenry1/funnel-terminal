import { defineConfig } from "vite";
import { cloudflare } from "@cloudflare/vite-plugin";

export default defineConfig(({ command, isPreview }) => ({
  plugins: [cloudflare({
    config(config) {
      if (command !== "serve" || isPreview || !config.worker) return config;
      return { ...config, worker: { ...config.worker, env: { ...config.worker.env,
        ALPACA_API_KEY_ID: { type: "secret" },
        ALPACA_API_SECRET_KEY: { type: "secret" },
        ALPACA_NEWS_ENABLED: { type: "secret" },
      } } };
    },
  })],
}));
