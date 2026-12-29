// Issuer assets and two-way USDG routes verified against the Uniswap v3 factory at block 148548403.
// Each row pins the pool with the best observed round trip at 100 USDG among the tested direct tiers.
const stockTokens = {
  AAPL: ["0xaf3d76f1834a1d425780943c99ea8a608f8a93f9", "0xaae0d815ee56e4092a5e5c2911e676fea50b2d6d", 500],
  AMZN: ["0x12f190a9f9d7d37a250758b26824b97ce941bf54", "0x8ac92da74ab5f3b1d024dc1943ad7e15dc4179ef", 3000],
  ANT: ["0xbbb6c29bcc3a1028a2b54310df73f4f7a3bcb373", "0x75ae79fd767a7cc410ab4eed13f8d3498e878d6a", 500],
  GOOGL: ["0x2e0847e8910a9732eb3fb1bb4b70a580adad4fe3", "0x34d0dc122cf9a8eb296fc5e0d3a233625d7d19b7", 500],
  META: ["0xc0d6457c16cc70d6790dd43521c899c87ce02f35", "0xbfeb2e8adc8ad18878cb4c625e24030b9671e44d", 500],
  MSFT: ["0xe93237c50d904957cf27e7b1133b510c669c2e74", "0xeb60bcd1d920ad6e102690ccfc6fb488899e1510", 3000],
  NET: ["0x116f00968269b7bfbad4109ce591d6e74c0601d4", "0xa9caebb1b2fb2b954f192572b309aef1caf6a330", 3000],
  NVDA: ["0xd0601ce157db5bdc3162bbac2a2c8af5320d9eec", "0xd4eb21209c4d6093f80b5b84f5c45cc093ea14a3", 500],
  QQQ: ["0xd5f3879160bc7c32ebb4dc785f8a4f505888de68", "0xd60a5d14db690b7afad71f76b108071d7175597d", 500],
  SPCX: ["0x4a0e65a3eccec6dbe60ae065f2e7bb85fae35eea", "0xc61284332117c3fb23a2a56cceffd07f7af60029", 500],
  SPY: ["0x117cc2133c37b721f49de2a7a74833232b3b4c0c", "0xa7bb1ac63bbab0c44316e6c8c455213441689167", 500],
  TSLA: ["0x322f0929c4625ed5bad873c95208d54e1c003b2d", "0xc4f0172d6ac8dd294dd1137d047d5e1893760236", 500],
};

export const usdG = { ticker: "USDG", address: "0x5fc5360d0400a0fd4f2af552add042d716f1d168", decimals: 6 };
export const defaultTradeTicker = "ANT";
export const fixtureTicker = "NVDA";
const chain = { chainId: 4663, chain: "Robinhood Chain", issuer: "Robinhood" };

/** @typedef {{id: string, ticker: string, symbol: string, address: string, decimals: number,
 * pool: string, feePpm: number, ledgerKey: string, chainId: number, chain: string, issuer: string}} StockTokenPair */

/** @type {Readonly<Record<string, StockTokenPair>>} */
export const stockTokenPairs = Object.freeze(Object.fromEntries(Object.entries(stockTokens)
  .map(([ticker, [address, pool, feePpm]]) => [ticker, {
    ...chain, ticker, address, pool, feePpm, decimals: 18, symbol: ticker + " / USDG",
    id: chain.chainId + ":uniswap-v3:" + ticker.toLowerCase() + "-usdg",
    ledgerKey: "terminal-paper-" + ticker.toLowerCase() + "-v1",
  }])));

export function stockTokenPair(ticker) {
  return Object.hasOwn(stockTokenPairs, ticker) ? stockTokenPairs[ticker] : undefined;
}

export const perpetualTickers = Object.freeze(["AAPL", "AMZN", "ANT", "BTC", "GOOGL", "META", "MSFT", "NET", "NVDA", "SPCX", "TSLA"]);

export function perpetualMarket(ticker) {
  if (ticker === "BTC") return { ticker, coin: "BTC", dex: "", settlementAsset: "USDC" };
  return perpetualTickers.includes(ticker) ? { ticker, coin: "xyz:" + ticker, dex: "xyz", settlementAsset: "USDC" } : undefined;
}
