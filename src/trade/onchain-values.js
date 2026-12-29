export const amountString = /^[1-9]\d{0,77}$/;
export const onchainQuoteLifetime = 60_000;

export function parseAmount(value, limit) {
  if (typeof value !== "string" || !amountString.test(value)) throw new Error("invalid_amount");
  const amount = BigInt(value);
  if (amount > limit) throw new Error("invalid_amount");
  return amount;
}

export function swapTerms(route, args, expected, sourceAt, now) {
  const desired = args.minimumOut === undefined ? expected * BigInt(10_000 - args.slippageBps) / 10_000n
    : parseAmount(args.minimumOut, 2n ** 256n - 1n);
  if (desired === 0n) throw new Error("invalid_minimum_out");
  if (desired > expected) throw new Error("minimum_out_unavailable");
  const limit = Math.floor(Math.min(now + onchainQuoteLifetime, sourceAt + onchainQuoteLifetime) / 1000) * 1000;
  const expiresAt = args.expiresAt === undefined ? limit : Math.floor(Math.min(args.expiresAt, limit) / 1000) * 1000;
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= now) throw new Error("quote_expired");
  return { routeId: route.id, chain: route.chain, account: args.account ?? null, recipient: args.account ?? null,
    amountIn: args.amountIn, expectedOut: expected.toString(), minimumOut: desired.toString(),
    slippageBps: args.slippageBps, observedAt: sourceAt, expiresAt };
}
