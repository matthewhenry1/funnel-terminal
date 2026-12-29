import { defineConfig } from "vite";
import type { Plugin } from "vite";
import { cloudflare } from "@cloudflare/vite-plugin";

function localCollectors(): Plugin {
  return {
    name: "terminal-local-collectors",
    configureServer(server) {
      const http = server.httpServer;
      if (!http) return;
      let timer: ReturnType<typeof setInterval> | undefined;
      let pending: AbortController | undefined;
      http.once("listening", () => {
        const address = http.address();
        if (!address || typeof address === "string") return;
        const host = address.address === "0.0.0.0" ? "127.0.0.1" :
          address.address === "::" ? "[::1]" :
            address.family === "IPv6" ? "[" + address.address + "]" : address.address;
        const scheme = server.config.server.https ? "https:" : "http:";
        const endpoint = new URL("/cdn-cgi/local/scheduled", scheme + "//" + host + ":" + address.port);
        endpoint.searchParams.set("cron", "* * * * *");

        async function collect() {
          if (pending) return;
          pending = new AbortController();
          try {
            const signal = AbortSignal.any([pending.signal, AbortSignal.timeout(55_000)]);
            const response = await fetch(endpoint, { signal });
            const result = await response.text();
            if (!response.ok || result.trim() !== "ok") throw new Error("HTTP " + response.status);
          } catch (error) {
            if (!pending.signal.aborted) server.config.logger.warn("Terminal local collectors: " + (error as Error).message);
          } finally {
            pending = undefined;
          }
        }

        timer = setInterval(() => void collect(), 60_000);
        timer.unref();
        void collect();
      });
      http.once("close", () => {
        clearInterval(timer);
        pending?.abort();
      });
    },
  };
}

export default defineConfig(({ command, isPreview }) => ({
  plugins: [cloudflare({
    config(config) {
      if (command !== "serve" || isPreview || !config.worker) return config;
      return { ...config, worker: { ...config.worker, env: { ...config.worker.env,
        ALPACA_API_KEY_ID: { type: "secret" },
        ALPACA_API_SECRET_KEY: { type: "secret" },
        ALPACA_NEWS_ENABLED: { type: "secret" },
        PAPER_EXECUTOR_ACCOUNTS: { type: "secret" },
        WALLETCONNECT_PROJECT_ID: config.worker.env?.WALLETCONNECT_PROJECT_ID ?? { type: "secret" },
      } } };
    },
  }), ...(command === "serve" && !isPreview ? [localCollectors()] : [])],
}));
