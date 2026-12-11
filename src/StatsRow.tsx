// Three headline numbers for pristine so far: wallets cleaned, SOL taken back, and
// the average per wallet. Every cleanup behind them was checked on-chain.
import { solText } from "./scanText";
import type { StatsSummary } from "./stats";

const LAMPORTS_PER_SOL = 1_000_000_000;

export function StatsRow({ stats }: { stats: StatsSummary | null }) {
  if (!stats) return null;
  const total = stats.lamports / LAMPORTS_PER_SOL;
  const average = stats.wallets ? total / stats.wallets : 0;
  return (
    <section className="stats" aria-label="pristine so far">
      <dl>
        <div>
          <dt>Wallets cleaned</dt>
          <dd>{stats.wallets.toLocaleString("en-GB")}</dd>
        </div>
        <div>
          <dt>SOL taken back</dt>
          <dd>{solText(total)}</dd>
        </div>
        <div>
          <dt>Average per wallet</dt>
          <dd>{solText(average)} SOL</dd>
        </div>
      </dl>
      <p className="small">
        Counted on-chain: each cleanup is checked on Solana before it counts. Deposits back plus sales, after network
        fees.
      </p>
    </section>
  );
}
