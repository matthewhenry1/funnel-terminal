export function nativeRatio(quote, base, quoteDecimals, baseDecimals) {
  if (base <= 0n || quote <= 0n) return null;
  const ratio = Number(quote) / Number(base) * 10 ** (baseDecimals - quoteDecimals);
  return Number.isFinite(ratio) && ratio > 0 ? ratio : null;
}

export function swapMark({ base, quote, baseDecimals, quoteDecimals, ...evidence }) {
  const price = nativeRatio(quote, base, quoteDecimals, baseDecimals);
  return price === null ? null : { ...evidence, baseRaw: base.toString(), quoteRaw: quote.toString(), price };
}

export function tokenMetadataText(value, length) {
  return Array.from(value.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/gu, "").trim())
    .slice(0, length).join("") || null;
}
