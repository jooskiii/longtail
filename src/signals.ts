// Fetch the CoinGecko signals the classifier needs, through our own allowlisted
// routes (/api/token/{mint}/pools, /ohlcv, /info). The GeckoTerminal score is
// only fetched when it could decide a Dead verdict.
import { needsGtScore, type Signals } from "./classify";
import { fromCoinCategories, fromTokenInfo, type MemeEvidence } from "./memes";
import { mapLimit, sleep } from "./util";
import { needsOlderPage, volumeStats } from "./volume";


/** GET JSON from our proxy, waiting and retrying on 429. 404 means CoinGecko has no data. */
async function get(path: string): Promise<{ status: number; body: unknown }> {
  for (let attempt = 0; attempt < 5; attempt++) {
    let res: Response;
    try {
      res = await fetch(path);
    } catch {
      return { status: 0, body: null };
    }
    if (res.status === 429) {
      await sleep(2_000 * (attempt + 1));
      continue;
    }
    return { status: res.status, body: res.ok ? await res.json().catch(() => null) : null };
  }
  return { status: 429, body: null };
}

const num = (v: unknown) => {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};

async function poolSignals(mint: string): Promise<Pick<Signals, "pools" | "vol24">> {
  const { status, body } = await get(`/api/token/${mint}/pools`);
  if (status === 404) return { pools: 0, vol24: 0 };
  const data = (body as { data?: Array<{ attributes?: { volume_usd?: { h24?: unknown } } }> } | null)?.data;
  if (!Array.isArray(data)) return { pools: null, vol24: null };
  return { pools: data.length, vol24: data.reduce((sum, p) => sum + (num(p.attributes?.volume_usd?.h24) ?? 0), 0) };
}

/** 30-day volume, and how it compares with the busiest week in the last year (two pages of candles at most). */
async function volumeSignals(mint: string, now: number): Promise<Pick<Signals, "vol30" | "peakRatio">> {
  const first = await candles(`/api/token/${mint}/ohlcv?timeframe=day`);
  if (first === "none") return { vol30: 0, peakRatio: null }; // no candles at all: nothing has traded
  if (first === null) return { vol30: null, peakRatio: null };
  const before = needsOlderPage(first, now);
  const older = before === null ? null : await candles(`/api/token/${mint}/ohlcv?timeframe=day&before=${before}`);
  // Without the older page the peak is taken over six months, which only makes the ratio less likely to pass.
  return volumeStats(Array.isArray(older) ? [...first, ...older] : first, now);
}

async function candles(path: string): Promise<unknown[][] | "none" | null> {
  const { status, body } = await get(path);
  if (status === 404) return "none";
  const list = (body as { data?: { attributes?: { ohlcv_list?: unknown[][] } } } | null)?.data?.attributes?.ohlcv_list;
  return Array.isArray(list) ? list : null;
}

async function gtTransaction(mint: string): Promise<number | null> {
  const { body } = await get(`/api/token/${mint}/info`);
  const t = (body as { data?: { attributes?: { gt_score_details?: { transaction?: unknown } } } } | null)?.data?.attributes
    ?.gt_score_details?.transaction;
  return num(t);
}

/**
 * Signals for each mint, a few tokens at a time. `mintAuthority` comes from
 * chain (fetchMintInfo); a mint missing from it counts as unknown, which vetoes.
 */
export async function fetchSignals(
  mints: string[],
  mintAuthority: Map<string, boolean>,
  onProgress: (done: number, total: number) => void = () => {},
  concurrency = 4,
): Promise<Map<string, Signals>> {
  const now = Math.floor(Date.now() / 1000);
  const out = new Map<string, Signals>();
  let done = 0;
  await mapLimit(mints, concurrency, async (mint) => {
    const [pools, volume] = await Promise.all([poolSignals(mint), volumeSignals(mint, now)]);
    const partial = { ...pools, ...volume };
    const gt = needsGtScore(partial) ? await gtTransaction(mint) : null;
    out.set(mint, { ...partial, gtTransaction: gt, mintAuthority: mintAuthority.has(mint) ? mintAuthority.get(mint)! : null });
    onProgress(++done, mints.length);
  });
  return out;
}

/**
 * Memecoin evidence for each token (src/memes.ts), a few at a time. `coinIds` maps a mint
 * to its CoinGecko coin id where CoinGecko lists it; both lookups are cached a day or more.
 */
export async function fetchMemes(
  mints: string[],
  coinIds: Map<string, string | null>,
  concurrency = 4,
): Promise<Map<string, MemeEvidence | null>> {
  const byCoin = new Map<string, Promise<MemeEvidence | null>>();
  const coin = (id: string) => {
    if (!byCoin.has(id)) {
      byCoin.set(
        id,
        get(`/api/coin/${encodeURIComponent(id)}/categories`).then(({ body }) => {
          const cats = (body as { categories?: unknown } | null)?.categories;
          return Array.isArray(cats) ? fromCoinCategories(cats) : null;
        }),
      );
    }
    return byCoin.get(id)!;
  };
  const tokenInfo = async (mint: string) => {
    const { body } = await get(`/api/token/${mint}/info`);
    return fromTokenInfo((body as { data?: { attributes?: Record<string, unknown> } } | null)?.data?.attributes);
  };
  const out = new Map<string, MemeEvidence | null>();
  await mapLimit(mints, concurrency, async (mint) => {
    // A listed coin's CoinGecko categories first; if they don't say meme, GeckoTerminal's view of the token.
    const id = coinIds.get(mint);
    const listed = id ? await coin(id) : null;
    if (listed?.meme) return void out.set(mint, listed);
    const token = await tokenInfo(mint);
    out.set(mint, token?.meme ? token : (listed ?? token));
  });
  return out;
}
