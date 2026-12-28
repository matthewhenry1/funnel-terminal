import { alpacaConfigured, alpacaEquityIds, alpacaSource, queryAlpacaQuotes, reportAlpacaFailure } from "./alpaca.js";
import { cloudflarePublishedClose } from "./published-equity-close.js";
import { massiveEquityIds, massiveSource, queryMassiveQuotes } from "./massive-equities.js";
import { withSessionComparison } from "./equity-comparison.js";
import { tendies, treasuryIds } from "./instruments.js";
import { oilQuotes, oilQuoteIds } from "./macro.js";
import { treasuryQuotes } from "./treasury.js";
import { queryMacroReleases } from "./macro-releases.js";
import { queryOfficialWire } from "./wire.js";
import { queryTendiesPool, tendiesPoolSource } from "./tendies.js";
import { equityReferenceIds, equityReferenceSource, queryAnthropicReference, queryEquityReferences } from "./equities.js";
import { cryptoIds, cryptoSource, queryCryptoQuotes } from "./crypto.js";

export { treasuryPoints, queryTreasuryHistory } from "./treasury.js";

const quoteSources = [
  { id: "ANT", source: equityReferenceSource, load: queryAnthropicReference },
  { id: tendies.id, source: tendiesPoolSource, load: queryTendiesPool },
];

async function loadQuote({ load, ...metadata }) {
  try {
    return await load();
  } catch (error) {
    console.warn("Market data source unavailable", metadata.id, error.message);
    return { ...metadata, state: "unavailable" };
  }
}

export async function queryHistoryAnchor(id) {
  if (id === "NET") return cloudflarePublishedClose();
  const options = { includeComparison: false };
  if (id === "ANT") {
    return loadQuote({ id, source: equityReferenceSource, load: () => queryAnthropicReference(options) });
  }
  if (treasuryIds.includes(id) || oilQuoteIds.includes(id)) {
    const quotes = await (treasuryIds.includes(id) ? treasuryQuotes() : oilQuotes([id]));
    return quotes.find(quote => quote.id === id);
  }
  const individual = quoteSources.find(source => source.id === id);
  if (individual) return loadQuote(individual);
  if (cryptoIds.includes(id)) return (await queryCryptoQuotes([id], options))[0];
  if (equityReferenceIds.includes(id)) return (await queryEquityReferences([id], options))[0];
  return null;
}

async function equityQuotesFor(key, env) {
  const alpaca = alpacaConfigured(env);
  if (!key && !alpaca) return [...await queryEquityReferences(), cloudflarePublishedClose()];
  const quotes = await (alpaca ? queryAlpacaQuotes(env) : queryMassiveQuotes(key)).catch(error => {
    if (alpaca) reportAlpacaFailure("quotes", error);
    return [];
  });
  const received = new Set(quotes.map(item => item.id));
  const missingReferences = equityReferenceIds.filter(id => id !== "XAU" && !received.has(id));
  const fallback = await queryEquityReferences([...missingReferences, "XAU"]);
  const covered = new Set([...received, ...fallback.map(item => item.id)]);
  const anthropic = covered.has("ANT") ? [] : [
    await loadQuote({ id: "ANT", source: equityReferenceSource, load: queryAnthropicReference }),
  ];
  return [...quotes, ...fallback, ...anthropic, ...(received.has("NET") ? [] : [cloudflarePublishedClose()]),
    ...(alpaca ? alpacaEquityIds : massiveEquityIds).filter(id => id !== "ANT" && id !== "NET" && !covered.has(id))
      .map(id => ({ id, source: alpaca ? alpacaSource : massiveSource, state: "unavailable" }))];
}

export async function queryMarketData(equityKey, readWire = queryOfficialWire, readMacro = queryDailyMacro, env) {
  const [individualQuotes, cryptoQuotes, equityQuotes, wire, macro] = await Promise.all([
    Promise.all(quoteSources.filter(source => (!equityKey && !alpacaConfigured(env)) || source.id !== "ANT").map(loadQuote)),
    queryCryptoQuotes().catch(() => cryptoIds.map(id => ({ id, source: cryptoSource, state: "unavailable" }))),
    equityQuotesFor(equityKey, env),
    readWire(),
    readMacro(),
  ]);
  const quotes = [...individualQuotes, ...cryptoQuotes, ...equityQuotes, ...macro.quotes].map(quote =>
    massiveEquityIds.includes(quote.id) ? withSessionComparison(quote) : quote);
  return { simulated: false, quotes, wire, releases: macro.releases };
}

export async function queryMacroQuotes() {
  const [treasury, oil] = await Promise.all([treasuryQuotes(), oilQuotes()]);
  return { quotes: [...treasury, ...oil] };
}

async function queryDailyMacro() {
  const [snapshot, releases] = await Promise.all([queryMacroQuotes(), queryMacroReleases()]);
  return { ...snapshot, releases };
}
