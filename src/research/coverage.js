import { instruments } from "../market/instruments.js";
import { filingCiks } from "../market/company-news.js";

// Expand to other watchlist companies after their public listing and issuer identity are verified.
const listedIds = new Set(["AAPL", "AMZN", "ANT", "GOOGL", "META", "MSFT", "NET", "NVDA", "TSLA"]);
export const profileIssuers = instruments.filter(({ id }) => listedIds.has(id))
  .map(({ id, name }) => ({ instrumentId: id, name, cik: filingCiks[id] }));

export function profileIssuer(id) {
  return profileIssuers.find(issuer => issuer.instrumentId === id);
}
