// Fetch the CoinGecko signals the classifier needs, through our own allowlisted
// routes (/api/token/{mint}/pools, /ohlcv, /info). The GeckoTerminal score is
// only fetched when it could decide a Dead verdict.
import { needsGtScore, type Signals } from "./classify";
import { mapLimit, sleep } from "./util";

const DAY = 86_400;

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

/** 30-day volume, and how it compares with the busiest week in the candles returned (about six months). */
async function volumeSignals(mint: string, now: number): Promise<Pick<Signals, "vol30" | "peakRatio">> {
  const { status, body } = await get(`/api/token/${mint}/ohlcv?timeframe=day`);
  if (status === 404) return { vol30: 0, peakRatio: null }; // no candles at all: nothing has traded
  const list = (body as { data?: { attributes?: { ohlcv_list?: unknown[][] } } } | null)?.data?.attributes?.ohlcv_list;
  if (!Array.isArray(list)) return { vol30: null, peakRatio: null };
  // Daily volumes, oldest first, with days without a candle counted as zero.
  const days = new Map<number, number>();
  for (const c of list) {
    const ts = num(c[0]);
    if (ts === null) continue;
    const d = Math.floor(ts / DAY);
    days.set(d, (days.get(d) ?? 0) + (num(c[5]) ?? 0));
  }
  if (!days.size) return { vol30: 0, peakRatio: null };
  const today = Math.floor(now / DAY);
  const first = Math.min(...days.keys());
  const series: number[] = [];
  for (let d = first; d <= today; d++) series.push(days.get(d) ?? 0);
  const vol30 = series.slice(-30).reduce((a, b) => a + b, 0);
  let peak7 = 0;
  for (let i = 6; i < series.length; i++) {
    let sum = 0;
    for (let j = i - 6; j <= i; j++) sum += series[j];
    peak7 = Math.max(peak7, sum / 7);
  }
  const avg30 = vol30 / Math.min(30, series.length);
  return { vol30, peakRatio: peak7 > 0 ? avg30 / peak7 : null };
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
