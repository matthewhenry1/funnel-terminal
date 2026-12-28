export function canonicalArticleUrl(value) {
  const url = typeof value === "string" && URL.parse(value);
  if (!url || url.protocol !== "https:" || url.username || url.password || url.port) return null;
  url.hash = "";
  if (url.pathname.length > 1) url.pathname = url.pathname.replace(/\/+$/, "");
  for (const name of [...url.searchParams.keys()]) {
    if (/^(utm_[a-z0-9_]+|fbclid|gclid|mc_cid|mc_eid)$/i.test(name)) url.searchParams.delete(name);
  }
  url.searchParams.sort();
  return url;
}
