import { coinCategories, coingecko } from "./coingecko";
import type { AppEnv } from "./env";
import { badRequest, cached, json } from "./http";
import { buildSellToSol } from "./jupiter";
import { rpcProxy } from "./rpc";
import { scanApi, scanPage } from "./scanPage";
import { recordApi, statsApi } from "./stats";
import { intInRange, isCoinId, isPubkey } from "./validate";

const SOLANA = "/onchain/networks/solana";
const MAX_TRADE_WINDOW_SECONDS = 30 * 24 * 60 * 60; // CoinGecko's limit for trades/range

// How long each kind of answer may be served from the edge cache.
const TTL = {
  balances: 60,
  pnl: 300,
  tokenInfo: 3600,
  pools: 600,
  ohlcv: 3600,
  holders: 3600,
  trades: 600,
  liquidityEvents: 3600,
  stats: 30,
  coinCategories: 86_400,
} as const;

// The counter's storage: a Durable Object class has to be exported from the Worker's entry point.
export { Stats } from "./stats";

const SITE_HOST = "pristine.jooski.fun";
const OLD_HOST = "longtail.jooski.fun";

export default {
  async fetch(request, env, ctx): Promise<Response> {
    const url = new URL(request.url);
    // The site moved from longtail.jooski.fun to pristine.jooski.fun. Pages on the old address
    // redirect; its API keeps answering, so a tab left open there still works.
    if (url.hostname === OLD_HOST && !url.pathname.startsWith("/api/")) {
      url.hostname = SITE_HOST;
      return Response.redirect(url.toString(), 301);
    }
    // The shareable scan link: the app's page, with link-preview tags carrying the scan's numbers.
    if (url.pathname.startsWith("/scan/") && request.method === "GET") return scanPage(request, url, env);
    // Everything else that isn't the API is the app's static files.
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(request);

    // Browsers send Origin on cross-site fetches; refuse anything not from our own page.
    const origin = request.headers.get("Origin");
    if (origin && origin !== url.origin) return json({ error: "Cross-origin requests are not allowed" }, 403);

    const ip = request.headers.get("CF-Connecting-IP") ?? "local";
    const limiter = url.pathname.startsWith("/api/swap/") ? env.SWAP_LIMITER : env.API_LIMITER;
    const { success } = await limiter.limit({ key: ip });
    if (!success) return json({ error: "Too many requests, slow down" }, 429, { "retry-after": "60" });

    try {
      return await route(request, url, env, ctx);
    } catch {
      return json({ error: "Something went wrong reaching an upstream service" }, 502);
    }
  },
} satisfies ExportedHandler<AppEnv>;

async function route(request: Request, url: URL, env: AppEnv, ctx: ExecutionContext): Promise<Response> {
  if (url.pathname === "/api/health") return json({ ok: true });
  if (url.pathname === "/api/rpc") return rpcProxy(request, env);
  // The public counter: a finished cleanup's signatures, each checked on-chain before it counts.
  if (url.pathname === "/api/stats/record") {
    return request.method === "POST" ? recordApi(request, env) : json({ error: "Use POST" }, 405);
  }
  if (request.method !== "GET") return json({ error: "Use GET" }, 405);
  if (url.pathname === "/api/stats") return cached(request, ctx, TTL.stats, () => statsApi(env));
  if (url.pathname === "/api/swap/build") return buildSellToSol(url, env);

  // /api/coin/{coingecko id}/categories: is a listed coin a memecoin? ("Dump memecoins", src/memes.ts)
  const coin = url.pathname.match(/^\/api\/coin\/([^/]+)\/categories$/);
  if (coin) {
    const id = decodeURIComponent(coin[1]);
    if (!isCoinId(id)) return badRequest("Not a CoinGecko coin id");
    return cached(request, ctx, TTL.coinCategories, () => coinCategories(env, id));
  }

  // /api/{wallet|token|pool}/{address}/{resource}
  const match = url.pathname.match(/^\/api\/(wallet|token|pool)\/([^/]+)\/([a-z-]+)$/);
  if (!match) return json({ error: "Unknown endpoint" }, 404);
  const [, kind, address, resource] = match;
  if (!isPubkey(address)) return badRequest("Not a valid Solana address");
  const q = url.searchParams;
  const cache = (ttl: number, produce: () => Promise<Response>) => cached(request, ctx, ttl, produce);

  switch (`${kind}/${resource}`) {
    case "wallet/scan":
      return scanApi(url.origin, address, env, request.headers.get("CF-Connecting-IP") ?? "local");
    case "wallet/balances": {
      const page = intInRange(q.get("page") ?? "1", 1, 50);
      if (page === null) return badRequest("page must be 1-50");
      return cache(TTL.balances, () =>
        coingecko(env, `/onchain/wallets/${address}/balances`, {
          networks: "solana",
          per_page: "100",
          page: String(page),
        }),
      );
    }
    case "wallet/pnl": {
      const page = intInRange(q.get("page") ?? "1", 1, 50);
      if (page === null) return badRequest("page must be 1-50");
      return cache(TTL.pnl, () =>
        coingecko(env, `/onchain/wallets/${address}/pnl`, {
          networks: "solana",
          per_page: "300",
          page: String(page),
        }),
      );
    }
    case "token/info":
      return cache(TTL.tokenInfo, () => coingecko(env, `${SOLANA}/tokens/${address}/info`));
    case "token/pools":
      return cache(TTL.pools, () =>
        coingecko(env, `${SOLANA}/tokens/${address}/pools`, {
          include: "dex",
          include_inactive_source: "true",
        }),
      );
    case "token/ohlcv": {
      const timeframe = q.get("timeframe") ?? "day";
      if (timeframe !== "day" && timeframe !== "hour") return badRequest("timeframe must be day or hour");
      const before = q.get("before");
      if (before !== null && intInRange(before, 1, 4_102_444_800) === null) {
        return badRequest("before must be a unix timestamp in seconds");
      }
      return cache(TTL.ohlcv, () =>
        coingecko(env, `${SOLANA}/tokens/${address}/ohlcv/${timeframe}`, {
          aggregate: "1",
          limit: "1000",
          include_inactive_source: "true",
          before_timestamp: before ?? undefined,
        }),
      );
    }
    case "token/holders-chart": {
      const days = q.get("days") ?? "max";
      if (!["7", "30", "max"].includes(days)) return badRequest("days must be 7, 30 or max");
      return cache(TTL.holders, () =>
        coingecko(env, `${SOLANA}/tokens/${address}/holders_chart`, { days }),
      );
    }
    case "token/top-holders":
      return cache(TTL.holders, () =>
        coingecko(env, `${SOLANA}/tokens/${address}/top_holders`, { holders: "20" }),
      );
    case "token/trades": {
      const now = Math.floor(Date.now() / 1000);
      const from = intInRange(q.get("from"), 1, now);
      const to = intInRange(q.get("to"), 1, now);
      if (from === null || to === null || to < from || to - from > MAX_TRADE_WINDOW_SECONDS) {
        return badRequest("from/to must be unix seconds, in order, at most 30 days apart, not in the future");
      }
      return cache(TTL.trades, () =>
        coingecko(env, `${SOLANA}/tokens/${address}/trades/range`, {
          from: String(from),
          to: String(to),
          per_page: "300",
        }),
      );
    }
    case "pool/liquidity-events": {
      const cursor = q.get("cursor");
      if (cursor !== null && !/^[A-Za-z0-9_\-=+/.]{1,512}$/.test(cursor)) return badRequest("Bad cursor");
      // Solana only, PumpSwap and Meteora DAMM v2 pools, data from May 2026 onward.
      return cache(TTL.liquidityEvents, () =>
        coingecko(env, `${SOLANA}/pools/${address}/liquidity_events`, {
          per_page: "50",
          cursor: cursor ?? undefined,
        }),
      );
    }
    default:
      return json({ error: "Unknown endpoint" }, 404);
  }
}
