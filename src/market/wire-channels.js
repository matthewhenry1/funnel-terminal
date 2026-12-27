export function wireChannel(publisherId) {
  if (publisherId === "hn") return "tech";
  if (publisherId === "gv" || publisherId === "whitehouse") return "world";
  return "markets";
}
