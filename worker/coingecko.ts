import type { AppEnv } from "./env";
import { relay } from "./http";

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
