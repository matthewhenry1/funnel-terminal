import assert from "node:assert/strict";
import test from "node:test";
import { assetQueryRank, assetTarget, matchingPools } from "../src/overview/asset-search.ts";
import { solanaMainnetId } from "../src/onchain/network-ids.js";

const tendies = "0x45242320DBB855EeA8Fd36804C6487E10E97FCF9";
const tendiesPool = "0x237609918F330ADD285b8bC5f8f2922283D1C4C5";
const neet = "Ce2gx9KGXJ6C9Mp5b5x1sn9Mg87JwEbrQby4Zqo3pump";

test("search resolves exact EVM contracts and recognizes the chain from trusted token and pair links", () => {
  const address = tendies.toLowerCase();
  assert.deepEqual(assetTarget(" " + tendies + " "), { address, kind: "evm" });
  for (const url of [
    "https://robinhoodchain.blockscout.com/token/" + tendies,
    "https://app.uniswap.org/explore/tokens/robinhood/" + tendies,
    "https://app.uniswap.org/swap?chain=robinhood&outputCurrency=" + tendies,
  ]) {
    assert.deepEqual(assetTarget(url), { address, kind: "evm", chain: "eip155:4663", pairLink: false });
    assert.equal(matchingPools(url, assetTarget(url))[0]?.id, "tendies-robinhood");
  }
  const pair = "https://dexscreener.com/robinhood/" + tendiesPool;
  assert.deepEqual(assetTarget(pair), { address: tendiesPool.toLowerCase(), chain: "eip155:4663", kind: "evm", pairLink: true });
  assert.equal(matchingPools(pair, assetTarget(pair))[0]?.token, address);
  const wrong = "https://etherscan.io/token/" + tendies;
  assert.deepEqual(matchingPools(wrong, assetTarget(wrong)), []);
});

test("search preserves Solana mint case and rejects unsupported link and address shapes", () => {
  assert.deepEqual(assetTarget(neet), { address: neet, kind: "solana" });
  const url = "https://solscan.io/token/" + neet;
  assert.deepEqual(assetTarget(url), { address: neet, chain: solanaMainnetId, kind: "solana", pairLink: false });
  assert.equal(matchingPools(url, assetTarget(url))[0]?.symbol, "NEET");
  assert.deepEqual(matchingPools(neet.toLowerCase(), assetTarget(neet.toLowerCase())), []);
  assert.equal(assetTarget("https://solscan.io/token/" + tendies), null);
  assert.equal(assetTarget("https://unknown.example/token/" + tendies), null);
  assert.equal(assetTarget("https://etherscan.io.evil.example/token/" + tendies), null);
  assert.equal(assetTarget("https://etherscan.io/tx/" + tendies), null);
  assert.equal(assetTarget("javascript:alert(1)"), null);
});

test("exact tickers rank ahead of name and ticker fragments", () => {
  assert(assetQueryRank("eth", "ETH", "Ether") < assetQueryRank("eth", "BETH", "Beacon Ether"));
  assert(assetQueryRank("ether", "ETH", "Ether") < assetQueryRank("ether", "WETH", "Wrapped Ether"));
  assert.equal(matchingPools("$TENDIES", null)[0]?.symbol, "TENDIES");
});
