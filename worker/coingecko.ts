import type { AppEnv } from "./env";
import { json, relay } from "./http";

const BASE = "https://pro-api.coingecko.com/api/v3";

/** Call a CoinGecko Pro (Analyst plan) endpoint with the key attached server-side. */
export async function coingecko(
  env: AppEnv,
  path: string,
  params: Record<string, string | undefined> = {},
): Promise<Response> {
  const url = new URL(BASE + path);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) url.searchParams.set(key, value);
  }
  const upstream = await fetch(url, {
    headers: { accept: "application/json", "x-cg-pro-api-key": env.COINGECKO_API_KEY },
  });
  return relay(upstream);
}

/**
 * A listed coin's CoinGecko categories, and nothing else from its (large) coin page.
 * For "Dump memecoins" and the scan (src/memes.ts). The upstream answer is cached a day.
 */
export async function coinCategories(env: AppEnv, id: string): Promise<Response> {
  const url = new URL(`${BASE}/coins/${encodeURIComponent(id)}`);
  for (const k of ["localization", "tickers", "market_data", "community_data", "developer_data", "sparkline"]) url.searchParams.set(k, "false");
  const upstream = await fetch(url, {
    headers: { accept: "application/json", "x-cg-pro-api-key": env.COINGECKO_API_KEY },
    cf: { cacheTtl: 86_400, cacheEverything: true },
  });
  if (!upstream.ok) return relay(upstream);
  const coin = (await upstream.json()) as { categories?: unknown[] };
  return json({ id, categories: (coin.categories ?? []).filter((c): c is string => typeof c === "string") });
}
