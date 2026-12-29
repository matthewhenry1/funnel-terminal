import { normalizeBook } from "./hyperliquid-perpetuals.js";

export async function unpackBookDiff(payload) {
  if (typeof payload !== "string" || payload.length > 8192) throw new Error("Invalid order book update");
  // Hyperliquid wraps the raw DEFLATE stream in base64, without a zlib header.
  const bytes = Uint8Array.from(atob(payload), character => character.charCodeAt(0));
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Response(stream).json();
}

export function applyBookDiff(book, diff, market, now) {
  if (diff?.c !== market || !Number.isSafeInteger(diff.t) || diff.t <= book.observedAt ||
      !Array.isArray(diff.r) || diff.r.length !== 2 || !Array.isArray(diff.l) || diff.l.length !== 2) return null;
  const previous = [book.bids, book.asks];
  const levels = [];
  for (const [index, side] of previous.entries()) {
    const removed = diff.r[index];
    const updates = diff.l[index];
    if (!Array.isArray(side) || !Array.isArray(removed) || !Array.isArray(updates) ||
        removed.length > side.length || updates.length > 20) return null;
    const indexes = new Set(removed);
    if (indexes.size !== removed.length ||
        removed.some(position => !Number.isInteger(position) || position < 0 || position >= side.length)) return null;
    const retained = new Map(side.flatMap(({ price, size }, position) => indexes.has(position) ? [] : [[price, size]]));
    const prices = new Set();
    for (const update of updates) {
      if (typeof update?.p !== "string" || typeof update.s !== "string") return null;
      const price = Number(update.p);
      const size = Number(update.s);
      if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(size) || size <= 0 || prices.has(price)) return null;
      retained.set(price, size);
      prices.add(price);
    }
    const sign = index === 0 ? -1 : 1;
    levels.push([...retained].sort(([a], [b]) => sign * (a - b)).map(([px, sz]) => ({ px, sz })));
  }
  return normalizeBook({ coin: market, time: diff.t, levels }, market, now, 2000);
}
