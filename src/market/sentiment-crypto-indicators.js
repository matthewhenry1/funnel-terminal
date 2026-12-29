const cmcLatest = "https://pro-api.coinmarketcap.com/v3/fear-and-greed/latest";
const source = { name: "CoinMarketCap", url: "https://coinmarketcap.com/charts/fear-and-greed-index/" };
const classifications = new Set(["extreme fear", "fear", "neutral", "greed", "extreme greed"]);

function unavailable(reason) {
  return { state: "unavailable", reason, value: null, classification: null, observedAt: null, retrievedAt: null, source };
}

export async function queryCmcFearGreed({ apiKey, fetcher = fetch, clock = Date.now } = {}) {
  const key = typeof apiKey === "string" ? apiKey.trim() : "";
  if (!key) return unavailable("credential_unconfigured");

  try {
    const response = await fetcher(cmcLatest, {
      headers: { Accept: "application/json", "X-CMC_PRO_API_KEY": key },
      redirect: "manual",
      signal: AbortSignal.timeout(6500),
    });
    if (response.status === 429) return unavailable("rate_limited");
    if (response.status === 401 || response.status === 403) return unavailable("credential_rejected");
    if (!response.ok) return unavailable("source_unavailable");

    const payload = await response.json();
    const retrievedAt = clock();
    const reading = payload?.data;
    const time = reading?.update_time;
    const observedAt = typeof time === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(time)
      ? Date.parse(time) : NaN;
    if (![0, "0"].includes(payload?.status?.error_code) || !Number.isSafeInteger(observedAt) || !Number.isSafeInteger(retrievedAt) ||
        observedAt <= 0 || observedAt > retrievedAt || !Number.isInteger(reading.value) ||
        reading.value < 0 || reading.value > 100 || typeof reading.value_classification !== "string" ||
        !classifications.has(reading.value_classification.toLowerCase())) {
      return unavailable("invalid_observation");
    }
    return { state: "available", reason: null, value: reading.value, classification: reading.value_classification,
      observedAt, retrievedAt, source };
  } catch {
    return unavailable("source_unavailable");
  }
}
