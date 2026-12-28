import { McpServer, createMcpHandler } from "@modelcontextprotocol/server";
import { z } from "zod";
import { executionOperations, paperResult } from "./execution-contract.js";

const tokenPattern = /^[A-Za-z0-9_-]{32,128}$/;
const accountsSchema = z.record(z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/), z.string().regex(tokenPattern));
const envelope = z.strictObject({ operation: z.enum(Object.keys(executionOperations)), args: z.unknown() });
const headers = { "Cache-Control": "no-store, no-transform" };
const bodyLimit = 4096;

function parseAccounts(env) {
  try {
    const result = accountsSchema.safeParse(JSON.parse(env.PAPER_EXECUTOR_ACCOUNTS));
    if (!result.success) return null;
    const tokens = Object.values(result.data);
    return tokens.length && new Set(tokens).size === tokens.length ? result.data : null;
  } catch {
    return null;
  }
}

function validOrigin(request) {
  const origin = request.headers.get("Origin");
  return origin === null || origin === new URL(request.url).origin;
}

/** @returns {Promise<string | null>} */
export async function paperExecutionAccount(request, env) {
  if (!env.PAPER_EXECUTOR || !validOrigin(request)) return null;
  const accounts = parseAccounts(env);
  const token = request.headers.get("Authorization")?.match(/^Bearer ([A-Za-z0-9_-]{32,128})$/i)?.[1];
  if (!accounts || !token) return null;

  const bytes = new TextEncoder();
  const digest = async value => new Uint8Array(await crypto.subtle.digest("SHA-256", bytes.encode(value)));
  const provided = await digest(token);
  let matched = null;
  for (const [accountId, secret] of Object.entries(accounts)) {
    const expected = await digest(secret);
    let differences = 0;
    for (let index = 0; index < expected.length; index++) differences |= expected[index] ^ provided[index];
    if (differences === 0) matched = accountId;
  }
  return matched;
}

export async function callPaperExecution(env, accountId, operation, args) {
  const schema = Object.hasOwn(executionOperations, operation) ? executionOperations[operation] : null;
  const input = schema?.input.safeParse(args);
  if (!input?.success) return paperResult(operation, "invalid_request");
  if (!env.PAPER_EXECUTOR) return paperResult(operation, "executor_unavailable");
  try {
    const response = await env.PAPER_EXECUTOR.getByName(accountId).fetch("https://paper-executor/" + operation, {
      method: "POST", body: JSON.stringify(input.data), headers: { "Content-Type": "application/json" },
    });
    if (response.ok) return schema.output.parse(await response.json());
  } catch {
    console.warn("Paper executor unavailable", { operation });
  }
  return paperResult(operation, "executor_unavailable");
}

function buildServer(env, accountId) {
  const server = new McpServer({ name: "funnel-paper-execution", version: "0.1.0" }, {
    capabilities: { tools: { listChanged: false } },
    instructions: "Account-scoped paper simulation. This service holds no signing authority. Timestamps are UTC milliseconds and amounts are token base-unit strings.",
  });
  for (const [operation, schema] of Object.entries(executionOperations)) {
    server.registerTool(operation, { description: schema.description, inputSchema: schema.input, outputSchema: schema.output,
      annotations: { readOnlyHint: schema.readOnly, destructiveHint: false, idempotentHint: true, openWorldHint: operation === "quote_swap" },
    }, async args => {
      const result = await callPaperExecution(env, accountId, operation, args);
      return { structuredContent: result, content: [{ type: "text", text: JSON.stringify(result) }] };
    });
  }
  return server;
}

async function jsonRequest(request) {
  if (request.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase() !== "application/json" ||
      !request.body || Number(request.headers.get("Content-Length")) > bodyLimit) return null;
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let payload = "";
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return JSON.parse(payload + decoder.decode());
      size += value.byteLength;
      if (size > bodyLimit) {
        await reader.cancel();
        return null;
      }
      payload += decoder.decode(value, { stream: true });
    }
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

export async function handlePaperExecution(request, env) {
  if (!validOrigin(request)) return Response.json({ error: "unauthorized" }, { status: 403, headers });
  if (!env.PAPER_EXECUTOR || !parseAccounts(env)) {
    return Response.json({ error: "executor_unavailable" }, { status: 503, headers });
  }
  const accountId = await paperExecutionAccount(request, env);
  if (!accountId) return Response.json({ error: "unauthorized" }, {
    status: 401, headers: { ...headers, "WWW-Authenticate": 'Bearer realm="paper-execution"' },
  });

  if (new URL(request.url).pathname === "/mcp/execution") {
    const handler = createMcpHandler(() => buildServer(env, accountId), { legacy: "stateless", maxRequestBodySize: 16_384 });
    const response = await handler.fetch(request);
    const outputHeaders = new Headers(response.headers);
    outputHeaders.set("Cache-Control", headers["Cache-Control"]);
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers: outputHeaders });
  }
  if (request.method !== "POST") return new Response(null, { status: 405, headers: { ...headers, Allow: "POST" } });
  const input = envelope.safeParse(await jsonRequest(request));
  if (!input.success) return Response.json({ error: "invalid_request" }, { status: 400, headers });
  const { operation, args } = input.data;
  const result = await callPaperExecution(env, accountId, operation, args);
  return Response.json(result, { status: result.error === "invalid_request" ? 400 : 200, headers });
}
