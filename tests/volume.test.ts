import { needsOlderPage, volumeStats } from "../src/volume.ts";

const DAY = 86_400;
const now = 1_000 * DAY + 3_600; // an hour into day 1000
// Daily candles, newest first: [ts, o, h, l, c, volume].
const candles = (from: number, to: number, vol: (day: number) => number) => {
  const out: unknown[][] = [];
  for (let d = to; d >= from; d--) out.push([d * DAY, 0, 0, 0, 0, vol(d)]);
  return out;
};

let fail = 0;
const check = (name: string, ok: boolean, got: unknown) => {
  if (!ok) {
    fail++;
    console.error(`FAIL ${name}: got ${JSON.stringify(got)}`);
  }
};

// Steady $100 a day: 30 days is $3,000 and the ratio is 1.
const steady = volumeStats(candles(500, 1000, () => 100), now);
check("steady volume", steady.vol30 === 3_000 && Math.abs((steady.peakRatio ?? 0) - 1) < 1e-9, steady);

// A busy week ten months ago, then $10 a day: counted, because it's inside the year.
const faded = volumeStats(candles(500, 1000, (d) => (d >= 700 && d < 707 ? 1_000 : 10)), now);
check("peak ten months ago", Math.abs((faded.peakRatio ?? 0) - 0.01) < 1e-9, faded);

// The same busy week fourteen months ago is outside the window and ignored.
const old = volumeStats(candles(500, 1000, (d) => (d >= 580 && d < 587 ? 1_000 : 10)), now);
check("peak fourteen months ago", Math.abs((old.peakRatio ?? 0) - 1) < 1e-9, old);

// Two pages overlapping at the edge: the shared day is counted once.
const merged = volumeStats([...candles(900, 1000, () => 1), ...candles(800, 900, () => 1)], now);
check("overlapping pages", merged.vol30 === 30 && merged.peakRatio === 1, merged);

// Missing days count as zero; no candles at all is zero volume and no ratio.
const sparse = volumeStats([[1000 * DAY, 0, 0, 0, 0, "60"]], now);
check("one candle", sparse.vol30 === 60 && sparse.peakRatio === null, sparse);
check("no candles", volumeStats([], now).peakRatio === null, volumeStats([], now));

// Older page: only when the first page is at least ~six months old but under a year.
check("young token", needsOlderPage(candles(900, 1000, () => 1), now) === null, "fetched");
check("six-month page", needsOlderPage(candles(817, 1000, () => 1), now) === 817 * DAY, "not fetched");
check("already a year", needsOlderPage(candles(600, 1000, () => 1), now) === null, "fetched");

if (fail) {
  console.error(`volume: ${fail} failed`);
  process.exit(1);
}
console.log("volume: all passed");
