// Volume signals from CoinGecko's daily candles. Pure, so it can be tested.
// Candles are [timestamp, open, high, low, close, volume], newest first, and
// may come from more than one page (one page covers about six months).

const DAY = 86_400;

/** How far back the busiest week is looked for. */
export const PEAK_WINDOW_DAYS = 365;

/**
 * True if `page` may not reach back far enough for the peak window: it is old
 * enough to have been cut off at a page's six-month limit, but younger than the
 * window. Fetch the page before its oldest candle.
 */
export function needsOlderPage(page: unknown[][], now: number): number | null {
  const oldest = page.length ? num(page[page.length - 1][0]) : null;
  if (oldest === null) return null;
  const age = now - oldest;
  return age >= 170 * DAY && age < PEAK_WINDOW_DAYS * DAY ? oldest : null;
}

/**
 * 30-day volume, and the last 30 days' average daily volume as a share of the
 * busiest 7-day average in the last year (null when the token never traded or
 * has under a week of history).
 */
export function volumeStats(candles: unknown[][], now: number): { vol30: number; peakRatio: number | null } {
  // One volume per day; pages can overlap at the edge, so the first candle for a day wins.
  const days = new Map<number, number>();
  for (const c of candles) {
    const ts = num(c[0]);
    if (ts === null) continue;
    const d = Math.floor(ts / DAY);
    if (!days.has(d)) days.set(d, num(c[5]) ?? 0);
  }
  if (!days.size) return { vol30: 0, peakRatio: null };
  const today = Math.floor(now / DAY);
  const first = Math.max(Math.min(...days.keys()), today - PEAK_WINDOW_DAYS + 1);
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

function num(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
}
