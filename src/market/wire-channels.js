export function wireChannel(publisherId, sourceUrl) {
  if (["hn", "arxiv"].includes(publisherId)) return "tech";
  if (publisherId === "reuters" && /^\/(markets|business)(\/|$)/.test(URL.parse(sourceUrl ?? "")?.pathname ?? "")) return "markets";
  if (["council", "gv", "whitehouse", "rfe", "register", "ap", "reuters"].includes(publisherId)) return "world";
  return "markets";
}

export function compareWireItems(a, b) {
  const at = item => item.publishedAt ?? (item.publishedOn ? Date.parse(item.publishedOn) : item.observedAt) ?? 0;
  return at(b) - at(a) || a.id.localeCompare(b.id);
}
