import { loadPumpSwap, pumpSwapRoutes, verifyPumpSwap } from "./onchain-pump-swap.js";
import { ethereumSwapRoute, loadEthereumSwap, sepoliaSwapRoute, verifyEthereumSwap } from "./onchain-ethereum.js";
import { solanaSwapRoute, loadSolanaSwap, verifySolanaSwap } from "./onchain-solana.js";

const adapters = new Map([
  [ethereumSwapRoute.id, { route: ethereumSwapRoute, load: loadEthereumSwap, verify: verifyEthereumSwap }],
  [solanaSwapRoute.id, { route: solanaSwapRoute, load: loadSolanaSwap, verify: verifySolanaSwap }],
  ...pumpSwapRoutes.map(route => [route.id, { route, load: loadPumpSwap, verify: verifyPumpSwap }]),
  [sepoliaSwapRoute.id, { route: sepoliaSwapRoute, load: loadEthereumSwap, verify: verifyEthereumSwap }],
]);

export const onchainRoutes = Object.freeze([...adapters.values()].map(adapter => adapter.route));

function adapterFor(routeId) {
  const adapter = adapters.get(routeId);
  if (!adapter) throw new Error("unsupported_swap_route");
  return adapter;
}

function checkRequest(args) {
  if (!Number.isInteger(args.slippageBps) || args.slippageBps < 0 || args.slippageBps > 500) throw new Error("invalid_slippage");
  if (args.expiresAt !== undefined && (!Number.isSafeInteger(args.expiresAt) || args.expiresAt <= 0)) throw new Error("invalid_expiry");
}

export function quoteOnchainSwap(args, options) {
  checkRequest(args);
  return adapterFor(args.routeId).load(args, false, options);
}

export function prepareOnchainSwap(args, options) {
  checkRequest(args);
  return adapterFor(args.routeId).load(args, true, options);
}

export function verifyOnchainSwap(prepared, txId, options) {
  const adapter = adapterFor(prepared.routeId);
  if (prepared.chain !== adapter.route.chain) throw new Error("invalid_prepared_swap");
  return adapter.verify(prepared, txId, options);
}
