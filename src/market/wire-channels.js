export function wireChannel(publisherId, sourceUrl) {
  if (publisherId === "hn") return "tech";
  if (publisherId === "reuters" && /^\/(markets|business)(\/|$)/.test(URL.parse(sourceUrl ?? "")?.pathname ?? "")) return "markets";
  if (publisherId === "council" || publisherId === "gv" || publisherId === "whitehouse" || publisherId === "ap" || publisherId === "reuters") return "world";
  return "markets";
}
