// Dead-token classifier (rule 5 in CLAUDE.md). Pure: no network, so it can be
// tested directly. Signals are fetched in src/signals.ts.
//
// Three tiers, picked with the user's dial; each position includes the ones
// above it. Every verdict needs CoinGecko evidence (pools and volume); chain
// data can only veto. Thresholds were set against one hand-labelled wallet
// (docs/classifier.md) and are provisional for the two looser tiers.

export type Verdict = "dead" | "probably-dead" | "unlikely-to-recover" | "not-classified";
export type Dial = "definitely" | "probably" | "maybe";

export interface Signals {
  /** Pools CoinGecko knows for the token (null: CoinGecko unreachable or no data). */
  pools: number | null;
  /** USD volume in the last 24 hours, summed across pools. */
  vol24: number | null;
  /** USD volume over the last 30 and 90 days, from daily candles. */
  vol30: number | null;
  vol90: number | null;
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
  probablyDead: { vol30: 100, vol24: 5 },
  unlikely: { vol30: 500, fallingVol30: 2_000, fallingShare: 0.5 },
} as const;

/** True when the signals could still produce a Dead verdict, so the GT score is worth fetching. */
export function needsGtScore(s: Pick<Signals, "pools" | "vol24" | "vol30">): boolean {
  return (s.pools ?? 0) > 0 && s.vol30 !== null && s.vol24 !== null && s.vol30 < THRESHOLDS.dead.vol30 && s.vol24 < THRESHOLDS.dead.vol24;
}

const usd = (n: number) => (n < 1 ? `$${n.toFixed(2)}` : `$${Math.round(n).toLocaleString("en-GB")}`);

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
  const monthlyAvg90 = s.vol90 !== null && s.vol90 > 0 ? s.vol90 / 3 : null;
  const falling = monthlyAvg90 !== null && s.vol30 < THRESHOLDS.unlikely.fallingShare * monthlyAvg90;
  if (s.vol30 < THRESHOLDS.unlikely.vol30 || (s.vol30 < THRESHOLDS.unlikely.fallingVol30 && falling)) {
    const trend = falling && monthlyAvg90 !== null ? [`down from about ${usd(monthlyAvg90)} a month over the last 90 days`] : [];
    return { verdict: "unlikely-to-recover", reasons: [...evidence, ...trend, pools] };
  }
  return { verdict: "not-classified", reasons: [`Still trading: ${usd(s.vol30)} in the last 30 days`] };
}

export function selectedByDial(verdict: Verdict, dial: Dial): boolean {
  return DIAL_INCLUDES[dial].includes(verdict);
}
