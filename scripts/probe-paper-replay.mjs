import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";

const origin = new URL(process.argv[2] ?? "http://127.0.0.1:8791");
const token = process.env.TERMINAL_PAPER_TOKEN;
if (!token) throw new Error("Set TERMINAL_PAPER_TOKEN to the operator's paper credential");
if (origin.protocol !== "https:" && !["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname)) {
  throw new Error("Use HTTPS for a remote paper executor");
}
const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
const research = new Client({ name: "paper-replay-research", version: "1.0.0" });
const execution = new Client({ name: "paper-replay-execution", version: "1.0.0" });

async function request(path, body) {
  const response = await fetch(new URL(path, origin), {
    method: body === undefined ? "GET" : "POST", headers, redirect: "error",
    body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(10_000),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(`${path} returned HTTP ${response.status} (${data.error ?? "unknown_error"})`);
  return data;
}

async function tool(client, name, args) {
  const result = await client.callTool({ name, arguments: args });
  if (result.isError || !result.structuredContent) throw new Error(`${name} returned no structured result`);
  return result.structuredContent;
}

try {
  let cursor = Number(process.argv[3]);
  if (process.argv[3] === undefined) {
    await research.connect(new StreamableHTTPClientTransport(new URL("/mcp", origin)));
    const snapshot = await tool(research, "get_filing_snapshot", { ids: ["NVDA"], limit: 1 });
    cursor = snapshot.events[0]?.cursor;
  }
  if (!Number.isSafeInteger(cursor) || cursor < 1) throw new Error("An available NVDA filing cursor is required");

  const runPath = "/api/trade/paper-runs";
  let run = await request(runPath, { cursor });
  const deadline = Date.now() + 45_000;
  while (run.state === "running" && Date.now() < deadline) {
    await delay(500);
    run = await request(`${runPath}?id=${encodeURIComponent(run.id)}`);
  }
  if (run.state !== "complete") throw new Error(`Paper run ${run.id} ended at ${run.state}/${run.step} (${run.error ?? "still_running"})`);

  await execution.connect(new StreamableHTTPClientTransport(new URL("/mcp/execution", origin), { requestInit: { headers } }));
  for (const { receipt } of [run.entry, run.exit]) {
    const status = await tool(execution, "get_trade_status", { intentId: receipt.id });
    assert.deepEqual(status.receipt, receipt);
  }
  const args = { ticker: "NVDA", mode: "fixture" };
  const page = await request("/api/trade/paper", { operation: "get_positions", args });
  const positions = await tool(execution, "get_positions", args);
  const recentRunReceipts = positions.activity.filter(receipt => receipt.evidence?.runId === run.id);
  assert.deepEqual(positions, page);
  assert.deepEqual(recentRunReceipts.map(receipt => receipt.id), [run.entry.receipt.id, run.exit.receipt.id]);
  console.log(JSON.stringify({
    origin: origin.origin, mode: run.mode, run: run.id, filing: run.filing.id, attempts: run.attempts,
    entry: run.entry.receipt.id, exit: run.exit.receipt.id, balancesAfter: run.exit.receipt.balancesAfter,
  }, null, 2));
} finally {
  await Promise.allSettled([research.close(), execution.close()]);
}
