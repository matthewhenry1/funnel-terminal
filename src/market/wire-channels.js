const cryptoHeadline = /\b(?:cryptocurrenc(?:y|ies)|crypto|bitcoins?|ethereum|ether ETFs?|solana|blockchains?|stablecoins?|on[-– ]?chain|DeFi|mainnet|testnet|superchain|OP Stack|non[- ]fungible tokens?|digital assets?)\b/i;
const cryptoPath = /\/(?:crypto|cryptocurrency|cryptocurrencies|bitcoin|blockchain)(?:\/|$)/i;

export function wireChannel(publisherId, sourceUrl) {
  if (["hn", "arxiv"].includes(publisherId)) return "tech";
  if (publisherId === "reuters" && /^\/(markets|business)(\/|$)/.test(URL.parse(sourceUrl ?? "")?.pathname ?? "")) return "markets";
  if (["gdelt", "council", "gv", "whitehouse", "rfe", "register", "ap", "reuters"].includes(publisherId)) return "world";
  return "markets";
}

export const featuredPublishers = [
  { name: "Associated Press", url: "https://apnews.com/", channels: ["markets", "world"] },
  { name: "Reuters", url: "https://www.reuters.com/", channels: ["markets", "world", "tech", "crypto"] },
  { name: "Bloomberg", url: "https://www.bloomberg.com/", channels: ["markets", "tech", "crypto"] },
  { name: "BBC", url: "https://www.bbc.com/news", channels: ["world"] },
  { name: "CNBC", url: "https://www.cnbc.com/", channels: ["markets", "tech", "crypto"] },
  { name: "Financial Times", url: "https://www.ft.com/", channels: ["markets", "crypto"] },
  { name: "The Guardian", url: "https://www.theguardian.com/", channels: ["world"] },
  { name: "Deutsche Welle", url: "https://www.dw.com/", channels: ["world"] },
];

export function wireItemChannel(item) {
  const [source, discoveryPublisher] = item.id.split(":");
  const path = URL.parse(item.originalUrl ?? item.sourceUrl ?? "")?.pathname ?? "";
  if (cryptoPath.test(path) || [item.title, item.sourceCategory, ...(item.sourceCategories ?? [])]
    .some(label => cryptoHeadline.test(label ?? ""))) return "crypto";
  if (source !== "gdelt") return wireChannel(source, item.sourceUrl);
  if (discoveryPublisher === "reuters") {
    if (path.startsWith("/technology/")) return "tech";
    return wireChannel("reuters", item.sourceUrl);
  }
  if (["bloomberg", "cnbc", "ft"].includes(discoveryPublisher)) return "markets";
  return "world";
}

export function compareWireItems(a, b) {
  const at = item => item.publishedAt ?? (item.publishedOn ? Date.parse(item.publishedOn) : item.observedAt) ?? 0;
  return at(b) - at(a) || a.id.localeCompare(b.id);
}
