export function wireChannel(publisherId) {
  if (publisherId === "hn") return "tech";
  if (publisherId === "gv" || publisherId === "whitehouse" || publisherId === "ap" || publisherId === "reuters") return "world";
  return "markets";
}
