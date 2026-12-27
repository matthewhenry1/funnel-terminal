export function wireChannel(publisherId) {
  if (publisherId === "hn") return "tech";
  if (publisherId === "gv") return "world";
  return "markets";
}
