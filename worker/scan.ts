// A quick, read-only scan of one wallet for the shareable scan link (/scan/<wallet>).
// It has to fit in one Worker invocation on the free plan (50 upstream calls,
// little CPU), so it uses one RPC batch, CoinGecko's wallet balances and a few
// cached category lookups, and no per-token history. The full autopsy (dead
// verdicts from trading history, src/classify.ts) stays on the main page.
import type { AppEnv } from "./env";
import type { ScanResult } from "../src/scanTypes";

export type { ScanResult };

const CG = "https://pro-api.coingecko.com/api/v3";
const TOKEN_PROGRAMS = ["TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"];
const WRAPPED_SOL = "So11111111111111111111111111111111111111112";
/** Under this much pool liquidity a token has no real market (Solidus Labs' line for a failed launch). */
export const NO_MARKET_RESERVE_USD = 1_000;
const MAX_BALANCE_PAGES = 15;
const MAX_LISTED_LOOKUPS = 15;
const MAX_UNLISTED_LOOKUPS = 5;
/** GeckoTerminal categories that mark an unlisted token as a memecoin. */
const MEME_GT = new Set(["meme", "memes", "dog", "cat", "frog", "animal", "with-something", "pepe", "pump-fun"]);

interface Holding {
  mint: string;
  amountRaw: bigint;
  decimals: number;
  lamports: number;
}

interface Balance {
  valueUsd: number | null;
  reserveUsd: number | null;
  coinId: string | null;
}

const num = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};

/** Value after selling `value` into one constant-product pool holding `reserve` in total (half on each side). */
export function saleEstimate(value: number, reserve: number): number {
  if (value <= 0 || reserve <= 0) return 0;
  const side = reserve / 2;
  return (value * side) / (side + value);
}

async function tokenAccounts(env: AppEnv, owner: string): Promise<{ holdings: Holding[]; partial: boolean }> {
  const body = TOKEN_PROGRAMS.map((programId, id) => ({
    jsonrpc: "2.0",
    id,
    method: "getTokenAccountsByOwner",
    params: [owner, { programId }, { encoding: "jsonParsed", commitment: "confirmed" }],
  }));
  const res = await fetch(env.SOLANA_RPC_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`RPC ${res.status}`);
  const results = (await res.json()) as Array<{
    result?: { value: Array<{ account: { lamports: number; data: { parsed?: { info?: Record<string, unknown> } } } }> };
  }>;
  const holdings: Holding[] = [];
  let partial = false;
  for (const r of results) {
    if (!r.result) {
      partial = true;
      continue;
    }
    for (const { account } of r.result.value) {
      const info = account.data.parsed?.info as
        | { mint?: string; tokenAmount?: { amount?: string; decimals?: number } }
        | undefined;
      if (!info?.mint || !info.tokenAmount?.amount) continue;
      holdings.push({
        mint: info.mint,
        amountRaw: BigInt(info.tokenAmount.amount),
        decimals: info.tokenAmount.decimals ?? 0,
        lamports: account.lamports,
      });
    }
  }
  return { holdings, partial };
}

async function cg(env: AppEnv, path: string, params: Record<string, string>, cacheTtl: number): Promise<unknown> {
  const url = new URL(CG + path);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const res = await fetch(url, {
    headers: { accept: "application/json", "x-cg-pro-api-key": env.COINGECKO_API_KEY },
    cf: { cacheTtl, cacheEverything: true },
  });
  if (!res.ok) throw new Error(`CoinGecko ${res.status}`);
  return res.json();
}

async function balances(env: AppEnv, owner: string): Promise<{ byMint: Map<string, Balance>; solUsd: number | null; partial: boolean }> {
  type Page = {
    data?: {
      attributes?: {
        total_holdings?: number;
        balances?: Array<{
          address: string;
          token_type?: string;
          coingecko_coin_id?: string | null;
          price_usd?: string | null;
          value_usd?: string | null;
          total_reserve_in_usd?: string | null;
        }>;
      };
    };
  };
  const page = (n: number) => cg(env, `/onchain/wallets/${owner}/balances`, { networks: "solana", per_page: "100", page: String(n) }, 60) as Promise<Page>;
  const first = await page(1);
  const total = first.data?.attributes?.total_holdings ?? 0;
  const pages = Math.ceil(total / 100);
  const more = await Promise.all(Array.from({ length: Math.max(0, Math.min(pages, MAX_BALANCE_PAGES) - 1) }, (_, i) => page(i + 2)));
  const byMint = new Map<string, Balance>();
  let solUsd: number | null = null;
  for (const p of [first, ...more]) {
    for (const b of p.data?.attributes?.balances ?? []) {
      if (b.token_type === "native") {
        solUsd = num(b.price_usd);
        continue;
      }
      byMint.set(b.address, {
        valueUsd: num(b.value_usd),
        reserveUsd: num(b.total_reserve_in_usd),
        coinId: b.coingecko_coin_id ?? null,
      });
    }
  }
  return { byMint, solUsd, partial: pages > MAX_BALANCE_PAGES };
}

/** CoinGecko's own categories for a listed coin (cached a day at the edge). */
async function coinIsMeme(env: AppEnv, id: string): Promise<boolean> {
  const coin = (await cg(
    env,
    `/coins/${encodeURIComponent(id)}`,
    { localization: "false", tickers: "false", market_data: "false", community_data: "false", developer_data: "false", sparkline: "false" },
    86_400,
  )) as { categories?: unknown[] };
  return (coin.categories ?? []).some((c) => typeof c === "string" && /meme/i.test(c));
}

/** GeckoTerminal's categories for an unlisted token. */
async function tokenIsMeme(env: AppEnv, mint: string): Promise<boolean> {
  const info = (await cg(env, `/onchain/networks/solana/tokens/${mint}/info`, {}, 86_400)) as {
    data?: { attributes?: { gt_category_ids?: unknown[] } };
  };
  return (info.data?.attributes?.gt_category_ids ?? []).some((c) => typeof c === "string" && MEME_GT.has(c));
}

export async function scanWallet(env: AppEnv, owner: string): Promise<ScanResult> {
  const [accounts, bal] = await Promise.all([tokenAccounts(env, owner), balances(env, owner)]);

  // One entry per mint; a wallet can hold several accounts of the same token.
  const byMint = new Map<string, { amountRaw: bigint; decimals: number; lamports: number }>();
  let emptyAccounts = 0;
  let emptyLamports = 0;
  for (const h of accounts.holdings) {
    if (h.amountRaw === 0n) {
      emptyAccounts++;
      emptyLamports += h.lamports;
      continue;
    }
    const m = byMint.get(h.mint) ?? { amountRaw: 0n, decimals: h.decimals, lamports: 0 };
    m.amountRaw += h.amountRaw;
    m.lamports += h.lamports;
    byMint.set(h.mint, m);
  }

  type Token = { mint: string; lamports: number; listed: number; sale: number; market: boolean; coinId: string | null };
  const tokens: Token[] = [];
  let nonFungible = 0;
  for (const [mint, m] of byMint) {
    if (mint === WRAPPED_SOL) continue;
    const b = bal.byMint.get(mint);
    // 0-decimal mints are NFTs or collectibles unless CoinGecko prices them (src/scope.ts, simplified).
    if (m.decimals === 0 && !(b && (b.valueUsd ?? 0) > 0)) {
      nonFungible++;
      continue;
    }
    const listed = b?.valueUsd ?? 0;
    const reserve = b?.reserveUsd ?? 0;
    tokens.push({
      mint,
      lamports: m.lamports,
      listed,
      sale: saleEstimate(listed, reserve),
      market: Boolean(b) && reserve >= NO_MARKET_RESERVE_USD && listed > 0,
      coinId: b?.coinId ?? null,
    });
  }
  tokens.sort((a, b) => b.listed - a.listed);

  // Memecoins by CoinGecko's categories: listed coins first, then the few unlisted ones worth a dollar.
  const listedIds = [...new Set(tokens.filter((t) => t.coinId).map((t) => t.coinId!))];
  const unlisted = tokens.filter((t) => !t.coinId && t.listed >= 1);
  const memeIds = new Set<string>();
  const memeMints = new Set<string>();
  await Promise.all([
    ...listedIds.slice(0, MAX_LISTED_LOOKUPS).map(async (id) => {
      if (await coinIsMeme(env, id).catch(() => false)) memeIds.add(id);
    }),
    ...unlisted.slice(0, MAX_UNLISTED_LOOKUPS).map(async (t) => {
      if (await tokenIsMeme(env, t.mint).catch(() => false)) memeMints.add(t.mint);
    }),
  ]);
  const unchecked =
    Math.max(0, listedIds.length - MAX_LISTED_LOOKUPS) + Math.max(0, unlisted.length - MAX_UNLISTED_LOOKUPS);

  const sum = (ts: Token[], f: (t: Token) => number) => ts.reduce((s, t) => s + f(t), 0);
  const memes = tokens.filter((t) => (t.coinId && memeIds.has(t.coinId)) || memeMints.has(t.mint));
  const dead = tokens.filter((t) => !t.market);

  return {
    wallet: owner,
    scannedAt: new Date().toISOString(),
    solUsd: bal.solUsd,
    tokens: tokens.length,
    nonFungible,
    emptyAccounts,
    depositsLamports: sum(tokens, (t) => t.lamports) + emptyLamports,
    listedUsd: sum(tokens, (t) => t.listed),
    saleUsd: sum(tokens, (t) => t.sale),
    memes: { count: memes.length, listedUsd: sum(memes, (t) => t.listed), saleUsd: sum(memes, (t) => t.sale), unchecked },
    noMarket: {
      count: dead.length,
      listedUsd: sum(dead, (t) => t.listed),
      saleUsd: sum(dead, (t) => t.sale),
      depositsLamports: sum(dead, (t) => t.lamports),
    },
    rays: tokens.slice(0, 160).map((t) => (t.market ? 1 : 0)),
    partial: accounts.partial || bal.partial || unchecked > 0,
  };
}
