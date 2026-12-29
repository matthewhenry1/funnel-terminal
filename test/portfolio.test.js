import assert from "node:assert/strict";
import test from "node:test";
import worker from "../src/index.js";
import { queryHoldings, queryPortfolio } from "../src/onchain/portfolio.js";
import { solanaMainnetGenesis } from "../src/onchain/network-ids.js";
import { ethereumSwapRoute } from "../src/trade/onchain-ethereum.js";
import { solanaSwapRoute } from "../src/trade/onchain-solana.js";

const evmAccount = "0x" + "ab".repeat(20);
const solanaAccount = "96gYZGLnJYVFmbjzopPSU6QiEV5fGqZNyN9NmNhvrZU5";
const now = () => 1_800_000_000_000;

test("Portfolio reads exact Ethereum units from one canonical finalized block", async () => {
  const hash = "0x" + "aa".repeat(32);
  const anchor = { number: "0x1a", hash, parentHash: "0x" + "ab".repeat(32), timestamp: "0x" + (now() / 1000 - 600).toString(16) };
  const pinnedState = { blockHash: hash, requireCanonical: true };
  const evmRpc = async ([method, blockRequest]) => {
    if (method.method === "eth_chainId") {
      assert.deepEqual(blockRequest, { method: "eth_getBlockByNumber", params: ["finalized", false] });
      return ["0x1", anchor];
    }
    if (method.method === "eth_getBalance") {
      assert.deepEqual(method.params, [evmAccount, pinnedState]);
      return ["0xde0b6b3a7640001"];
    }
    assert.deepEqual(method, { method: "eth_call", params: [{ to: ethereumSwapRoute.output.address,
      data: "0x70a08231" + evmAccount.slice(2).padStart(64, "0") }, pinnedState] });
    return ["0x" + (4_500_001n).toString(16).padStart(64, "0")];
  };
  const snapshot = await queryPortfolio("ethereum", "0x" + evmAccount.slice(2).toUpperCase(), { evmRpc, now });
  assert.equal(snapshot.status, "observed");
  assert.equal(snapshot.account, evmAccount);
  assert.equal(snapshot.retrievedAt, now());
  assert.deepEqual(snapshot.balances.map(row => [row.symbol, row.amountRaw, row.observation.position, row.observation.observedAt]),
    [["ETH", "1000000000000000001", 26, now() - 600_000], ["USDC", "4500001", 26, now() - 600_000]]);
  assert.equal(snapshot.balances[0].observation.isStale, false);
});

test("Portfolio sums canonical Solana USDC across token accounts and keeps each slot's provenance", async () => {
  const mint = solanaSwapRoute.output.address;
  const tokenProgram = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
  const asset = (pubkey, amount) => ({ pubkey, account: { owner: tokenProgram, data: { parsed: { type: "account",
    info: { mint, owner: solanaAccount, tokenAmount: { amount, decimals: 6 } } } } } });
  const assets = [asset(mint, "9007199254740993"), asset("So11111111111111111111111111111111111111112", "9")];
  const solanaRpc = async (method, params) => {
    if (method === "getGenesisHash") return solanaMainnetGenesis;
    if (method === "getBalance") {
      assert.deepEqual(params, [solanaAccount, { commitment: "finalized" }]);
      return { context: { slot: 25 }, value: 1_500_000_008 };
    }
    if (method === "getTokenAccountsByOwner") {
      assert.deepEqual(params, [solanaAccount, { mint }, { commitment: "finalized", encoding: "jsonParsed" }]);
      return { context: { slot: 26 }, value: assets };
    }
    assert.equal(method, "getBlockTime");
    return params[0] === 25 ? now() / 1000 - 155 : null;
  };
  const snapshot = await queryPortfolio("solana", solanaAccount, { solanaRpc, now });
  assert.equal(snapshot.status, "observed");
  assert.deepEqual(snapshot.balances.map(row => [row.symbol, row.amountRaw, row.observation.position, row.observation.isStale]),
    [["SOL", "1500000008", 25, true], ["USDC", "9007199254741002", 26, null]]);
  assets[1].account.data.parsed.info.owner = mint;
  const partial = await queryPortfolio("solana", solanaAccount, { solanaRpc, now });
  assert.equal(partial.status, "partial");
  assert.equal(partial.balances[1].amountRaw, null);
  assert.equal(partial.balances[1].observation, null);
  assets.splice(0);
  const empty = await queryPortfolio("solana", solanaAccount, { solanaRpc, now });
  assert.equal(empty.balances[1].amountRaw, "0");
  assert.equal(empty.balances[1].observation.position, 26);
});

test("Portfolio routes the app shell and rejects invalid reads without contacting the chain", async () => {
  const base = "https://terminal.example";
  const app = { ASSETS: { fetch: async request => new Response(new URL(request.url).pathname) } };
  const read = (path, init) => worker.fetch(new Request(base + path, init), app);
  assert.equal(await (await read("/portfolio")).text(), "/");
  assert.equal(await (await read("/portfolio/")).text(), "/");
  assert.equal((await read("/portfolio/extra")).status, 404);
  const wrongNetwork = await read(`/api/portfolio?network=solana&account=${evmAccount}`);
  assert.equal(wrongNetwork.status, 400);
  assert.equal(wrongNetwork.headers.get("cache-control"), "private, no-store");
  assert.equal((await read(`/api/portfolio?network=ethereum&account=${evmAccount}&account=${evmAccount}`)).status, 400);
  assert.equal((await read(`/api/portfolio?network=ethereum&account=${evmAccount}`, { headers: { Origin: "https://other.example" } })).status, 403);
  assert.equal((await read(`/api/portfolio?network=ethereum&account=${evmAccount}`, { method: "POST" })).status, 405);
});

test("Holdings preserve per-chain assets and show unavailable finality without losing other rows", async () => {
  const ids = new Map([["eip155:1", "0x1"], ["eip155:10", "0xa"], ["eip155:8453", "0x2105"], ["eip155:57073", "0xdef1"]]);
  const hash = "0x" + "11".repeat(32);
  const anchor = { hash, parentHash: "0x" + "22".repeat(32), number: "0x11", timestamp: "0x" + (now() / 1000 - 60).toString(16) };
  function rpcForChain(chain) {
    return async ([request]) => {
      if (request.method === "eth_chainId") return [ids.get(chain), anchor];
      assert.deepEqual(request.params[1], { blockHash: hash, requireCanonical: true });
      return [request.method === "eth_getBalance" ? "0x1" : "0x" + "0".repeat(64)];
    };
  }
  const positions = await queryHoldings("ethereum", evmAccount, { now, evmRpc: rpcForChain("eip155:1"), rpcForChain });
  assert.equal(positions.status, "partial");
  const usdc = positions.balances.filter(row => row.symbol === "USDC");
  assert.deepEqual(usdc.map(row => row.chain), ["eip155:1", "eip155:10", "eip155:8453"]);
  assert.equal(new Set(usdc.map(row => row.address)).size, 3);
  assert.ok(usdc.every(row => row.amountRaw === "0" && row.observation.position === 17));
  const ink = positions.balances.filter(row => row.chain === "eip155:57073");
  assert.deepEqual(ink.map(row => [row.chainName, row.symbol, row.amountRaw]), [["Ink", "ETH", "1"], ["Ink", "USD₮0", "0"]]);
  assert.equal(ink[1].address, "0x0200c29006150606b650577bbe7b6248f58470c1");
  assert.equal(ink[1].observation.sourceUrl, "https://explorer.inkonchain.com/block/17");
  assert.equal(positions.balances.find(row => row.chain === "eip155:4663").amountRaw, null);
});

test("NFT holdings verify indexed Ethereum ownership by token standard and isolate partial pages", async () => {
  const { handlePortfolio } = await import("../src/onchain/portfolio.js");
  const { encodeAbiParameters } = await import("viem");
  const hash = "0x" + "aa".repeat(32);
  const anchor = { number: "0x1a", hash, parentHash: "0x" + "ab".repeat(32), timestamp: "0x" + (now() / 1000 - 600).toString(16) };
  const contract = "0x" + "10".repeat(20);
  const collectible = "0x" + "20".repeat(20);
  const inlineImage = "data:image/svg+xml;base64," + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>').toString("base64");
  const next = "indexedPage2";
  const cid = "Qm" + "a".repeat(44);
  const pinned = { blockHash: hash, requireCanonical: true };
  const successful = "0x" + evmAccount.slice(2).padStart(64, "0");
  const stale = "0x" + "20".repeat(20).padStart(64, "0");
  const quantity = 2n ** 160n;
  let indexUnavailable = false;
  const sources = [];
  const nftRpc = async calls => {
    if (calls[0].method === "eth_chainId") {
      assert.equal(calls[1].params[0], "finalized");
      return ["0x1", anchor];
    }
    return calls.map(({ params: [input, block] }) => {
      assert.deepEqual(block, pinned);
      assert.ok([contract, collectible].includes(input.to));
      const selector = input.data.slice(0, 10);
      if (selector === "0x6352211e") return BigInt("0x" + input.data.slice(10)) === 2n ? stale : successful;
      if (selector === "0x00fdd58e") return "0x" + quantity.toString(16).padStart(64, "0");
      if (selector === "0x0e89341c") {
        const metadata = Buffer.from(JSON.stringify({ name: "Inline artwork", image: inlineImage })).toString("base64");
        return encodeAbiParameters([{ type: "string" }], ["data:application/json;base64," + metadata]);
      }
      assert.equal(selector, "0xc87b56dd");
      return encodeAbiParameters([{ type: "string" }], [`ipfs://${cid}/item.json`]);
    });
  };
  const nftFetch = async input => {
    const url = new URL(input);
    sources.push(url.host);
    if (url.host === "ipfs.filebase.io") return Response.json({ name: "Test artwork", image: `ipfs://${cid}/image.png` });
    assert.equal(url.host, "api.routescan.io");
    assert.ok(url.pathname.includes(evmAccount));
    const item = tokenId => ({ chainId: "1", tokenAddress: contract, tokenId, collectionName: "Sample Collection" });
    if (url.pathname.endsWith("erc1155-holdings")) return indexUnavailable ? new Response(null, { status: 429 }) :
      Response.json({ items: [{ ...item("5"), tokenAddress: collectible, balance: "1" },
        { ...item("5"), tokenAddress: collectible, balance: "1" }], link: {} });
    if (url.searchParams.has("next")) {
      assert.equal(url.searchParams.get("next"), next);
      return Response.json({ items: [item("4")], link: {} });
    }
    return Response.json({ items: [item("1"), item("2")], link: { next: "https://untrusted.example", nextToken: next } });
  };
  const base = `https://terminal.example/api/portfolio?network=ethereum&account=${evmAccount}&scope=nfts`;
  const read = async query => (await handlePortfolio(new Request(base + query), { nftFetch, nftRpc, now })).json();
  const snapshot = await read("");
  assert.equal(snapshot.status, "observed");
  assert.equal(snapshot.observation.position, 26);
  assert.deepEqual(snapshot.items.map(item => [item.standard, item.tokenId, item.quantity]),
    [["erc721", "1", "1"], ["erc1155", "5", quantity.toString()]]);
  assert.equal(snapshot.items[0].preview.imageUrl, `https://ipfs.filebase.io/ipfs/${cid}/image.png`);
  assert.equal(snapshot.items[0].sourceUrl, `https://etherscan.io/nft/${contract}/1`);
  assert.equal(snapshot.items[1].preview.imageUrl, inlineImage);
  assert.ok(sources.every(source => source === "ipfs.filebase.io" || source === "api.routescan.io"));
  assert.equal(snapshot.pages[0].cursor, next);
  const second = await read("&standard=erc721&cursor=" + next);
  assert.equal(second.items[0].tokenId, "4");
  assert.equal(second.pages.length, 1);
  indexUnavailable = true;
  const partial = await read("");
  assert.equal(partial.status, "partial");
  assert.equal(partial.items[0].tokenId, "1");
  assert.equal(partial.pages[1].status, "unavailable");
  const unsupported = await handlePortfolio(new Request(
    `https://terminal.example/api/portfolio?network=solana&account=${solanaAccount}&scope=nfts`), { nftFetch, nftRpc, now });
  assert.equal((await unsupported.json()).status, "unsupported");
  assert.equal((await handlePortfolio(new Request(base + "&standard=erc721&cursor=https://x.invalid"), { nftFetch, nftRpc, now })).status, 400);
});

test("NFT holdings fall back to an independent canonical Ethereum provider", async () => {
  const { handlePortfolio } = await import("../src/onchain/portfolio.js");
  const hash = "0x" + "aa".repeat(32);
  const anchor = { number: "0x1a", hash, parentHash: "0x" + "ab".repeat(32), timestamp: "0x" + (now() / 1000 - 600).toString(16) };
  const contract = "0x" + "10".repeat(20);
  const nftFetch = async input => Response.json({ items: new URL(input).pathname.endsWith("erc721-holdings") ?
    Array.from({ length: 4 }, (_, index) => ({ chainId: "1", tokenAddress: contract, tokenId: `${index + 1}` })) : [], link: {} });
  const providers = [];
  const nftRpcFetch = async (input, options) => {
    const host = new URL(input).hostname;
    const requests = JSON.parse(options.body);
    providers.push([host, requests.length]);
    if (host === "ethereum-rpc.publicnode.com") return new Response(null, { status: 503 });
    assert.equal(host, "eth.drpc.org");
    assert.ok(requests.length <= 3);
    return Response.json(requests.map(({ id, method, params }) => {
      if (method === "eth_chainId") return { id, result: "0x1" };
      if (method === "eth_getBlockByNumber") return { id, result: anchor };
      assert.deepEqual(params[1], { blockHash: hash, requireCanonical: true });
      if (params[0].data.startsWith("0xc87b56dd")) return { id, error: { code: 3 } };
      assert.ok(params[0].data.startsWith("0x6352211e"));
      return { id, result: "0x" + evmAccount.slice(2).padStart(64, "0") };
    }));
  };
  const request = new Request(`https://terminal.example/api/portfolio?network=ethereum&account=${evmAccount}&scope=nfts`);
  const response = await handlePortfolio(request, { nftFetch, nftRpcFetch, now });
  const snapshot = await response.json();
  assert.deepEqual(providers, [["ethereum-rpc.publicnode.com", 2], ["eth.drpc.org", 2],
    ["eth.drpc.org", 3], ["eth.drpc.org", 1], ["eth.drpc.org", 1]]);
  assert.equal(snapshot.status, "observed");
  assert.equal(snapshot.observation.source, "dRPC Ethereum RPC");
  assert.equal(snapshot.observation.position, 26);
  assert.deepEqual(snapshot.items.map(item => item.tokenId), ["1", "2", "3", "4"]);
});
