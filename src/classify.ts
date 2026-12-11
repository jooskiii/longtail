// Dead-token classifier (rule 5 in CLAUDE.md). Pure: no network, so it can be
// tested directly. Signals are fetched in src/signals.ts.
//
// Three tiers, picked with the user's dial; each position includes the ones
// above it. Every verdict needs CoinGecko evidence (pools and volume); chain
// data can only veto. Thresholds were set against one hand-labelled wallet and
// published definitions of dead coins (docs/classifier.md); the two looser
// tiers are provisional.

export type Verdict = "dead" | "probably-dead" | "unlikely-to-recover" | "not-classified";
export type Dial = "definitely" | "probably" | "maybe";

export interface Signals {
  /** Pools CoinGecko knows for the token (null: CoinGecko unreachable or no data). */
  pools: number | null;
  /** USD volume in the last 24 hours, summed across pools. */
  vol24: number | null;
  /** USD volume over the last 30 days, from daily candles. */
  vol30: number | null;
  /**
   * Last 30 days' average daily volume as a share of the token's busiest week
   * (7-day average) in the last year (src/volume.ts). After Gandal et al.
   * (2021), who call a coin abandoned at 1% of its peak.
   */
  peakRatio: number | null;
  /** GeckoTerminal score's transaction component; only fetched when it can decide "Dead". */
  gtTransaction: number | null;
  /** Chain data: true if the mint can still mint, false if not, null if unknown. */
  mintAuthority: boolean | null;
}

export interface Classification {
  verdict: Verdict;
  /** Plain-language evidence, shown in the autopsy. */
  reasons: string[];
}

export const VERDICT_LABEL: Record<Verdict, string> = {
  dead: "Dead",
  "probably-dead": "Probably dead",
  "unlikely-to-recover": "Unlikely to recover",
  "not-classified": "Not classified",
};

export const DIAL_LABEL: Record<Dial, string> = {
  definitely: "Definitely dead",
  probably: "Probably dead",
  maybe: "Maybe dead",
};

/** Verdicts each dial position selects. */
export const DIAL_INCLUDES: Record<Dial, readonly Verdict[]> = {
  definitely: ["dead"],
  probably: ["dead", "probably-dead"],
  maybe: ["dead", "probably-dead", "unlikely-to-recover"],
};

export const THRESHOLDS = {
  dead: { vol30: 5, vol24: 1 },
  probablyDead: { vol30: 1_000, vol24: 50 },
  /** Under `vol30` outright, or under `fadedVol30` once volume is down to `peakShare` of its busiest week. */
  unlikely: { vol30: 5_000, fadedVol30: 20_000, peakShare: 0.1 },
} as const;

const dollars = (n: number) => `$${n.toLocaleString("en-GB")}`;

/** What each dial position takes, in words, built from THRESHOLDS so the two can't drift apart. */
export const TIER_RULES: Record<Dial, string> = {
  definitely: `Tokens with under ${dollars(THRESHOLDS.dead.vol30)} traded in the last 30 days and under ${dollars(THRESHOLDS.dead.vol24)} in the last 24 hours, across every pool CoinGecko knows, and a GeckoTerminal transaction score of 0. Tested with no false positives on our labelled wallet.`,
  probably: `Everything in Definitely dead, plus tokens with under ${dollars(THRESHOLDS.probablyDead.vol30)} traded in 30 days and under ${dollars(THRESHOLDS.probablyDead.vol24)} in the last 24 hours. Provisional: more likely to catch a token you'd keep.`,
  maybe: `Everything in Probably dead, plus tokens with under ${dollars(THRESHOLDS.unlikely.vol30)} traded in 30 days, or under ${dollars(THRESHOLDS.unlikely.fadedVol30)} when their daily trading is down to ${Math.round(THRESHOLDS.unlikely.peakShare * 100)}% or less of their busiest week in the last year. Their verdict reads Unlikely to recover. Provisional: the most likely to catch a token you'd keep.`,
};

/** True at every position. */
export const TIER_ALWAYS =
  "At every position, a token needs CoinGecko pool and volume data to be selected, and none is selected while its issuer can still mint new tokens.";

/** True when the signals could still produce a Dead verdict, so the GT score is worth fetching. */
export function needsGtScore(s: Pick<Signals, "pools" | "vol24" | "vol30">): boolean {
  return (s.pools ?? 0) > 0 && s.vol30 !== null && s.vol24 !== null && s.vol30 < THRESHOLDS.dead.vol30 && s.vol24 < THRESHOLDS.dead.vol24;
}

const usd = (n: number) => (n < 1 ? `$${n.toFixed(2)}` : `$${Math.round(n).toLocaleString("en-GB")}`);
const pct = (r: number) => (r < 0.01 ? "under 1%" : `${Math.round(r * 100)}%`);

export function classify(s: Signals): Classification {
  if (s.pools === null || s.pools === 0) {
    return { verdict: "not-classified", reasons: ["CoinGecko has no pool data for this token"] };
  }
  if (s.vol30 === null || s.vol24 === null) {
    return { verdict: "not-classified", reasons: ["CoinGecko has no trading history for this token"] };
  }
  if (s.mintAuthority !== false) {
    return {
      verdict: "not-classified",
      reasons: [
        s.mintAuthority === null
          ? "Couldn't check whether the issuer can still mint"
          : "Its issuer can still mint new tokens (stablecoins, staking and vault tokens look like this)",
      ],
    };
  }

  const evidence = [`${usd(s.vol30)} traded in the last 30 days`, `${usd(s.vol24)} in the last 24 hours`];
  const pools = `${s.pools} pool${s.pools === 1 ? "" : "s"} on CoinGecko`;

  if (s.vol30 < THRESHOLDS.dead.vol30 && s.vol24 < THRESHOLDS.dead.vol24 && s.gtTransaction === 0) {
    return { verdict: "dead", reasons: [...evidence, "GeckoTerminal transaction score 0", pools] };
  }
  if (s.vol30 < THRESHOLDS.probablyDead.vol30 && s.vol24 < THRESHOLDS.probablyDead.vol24) {
    return { verdict: "probably-dead", reasons: [...evidence, pools] };
  }
  const faded = s.peakRatio !== null && s.peakRatio <= THRESHOLDS.unlikely.peakShare;
  if (s.vol30 < THRESHOLDS.unlikely.vol30 || (s.vol30 < THRESHOLDS.unlikely.fadedVol30 && faded)) {
    const trend =
      s.peakRatio !== null && s.peakRatio < 0.5
        ? [`trading at ${pct(s.peakRatio)} of its busiest week in the last year`]
        : [];
    return { verdict: "unlikely-to-recover", reasons: [...evidence, ...trend, pools] };
  }
  return { verdict: "not-classified", reasons: [`Still trading: ${usd(s.vol30)} in the last 30 days`] };
}

export function selectedByDial(verdict: Verdict, dial: Dial): boolean {
  return DIAL_INCLUDES[dial].includes(verdict);
}
