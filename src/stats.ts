// The public counter, from the browser's side: read the totals, and report a
// finished cleanup's signatures. The Worker checks each one on-chain before it
// counts (worker/stats.ts), so this file only ever sends signatures.
import { sleep } from "./util";

export interface StatsSummary {
  /** Distinct wallets with at least one counted cleanup. */
  wallets: number;
  transactions: number;
  /** SOL back across all of them, after network fees, in lamports. */
  lamports: number;
}

/** The Worker takes this many signatures per report. */
const PER_REPORT = 10;

export async function fetchStats(): Promise<StatsSummary | null> {
  try {
    const res = await fetch("/api/stats");
    return res.ok ? ((await res.json()) as StatsSummary) : null;
  } catch {
    return null;
  }
}

interface RecordAnswer {
  summary: StatsSummary;
  rejected: Array<{ signature: string; why: string }>;
}

async function report(signatures: string[]): Promise<RecordAnswer | null> {
  try {
    const res = await fetch("/api/stats/record", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ signatures }),
    });
    return res.ok ? ((await res.json()) as RecordAnswer) : null;
  } catch {
    return null;
  }
}

/**
 * Report confirmed cleanup transactions; returns the new totals. A transaction the
 * RPC can't find yet (it has only just confirmed) is tried once more a few seconds later.
 */
export async function recordCleanup(signatures: string[]): Promise<StatsSummary | null> {
  let summary: StatsSummary | null = null;
  const retry: string[] = [];
  for (let i = 0; i < signatures.length; i += PER_REPORT) {
    const answer = await report(signatures.slice(i, i + PER_REPORT));
    if (!answer) continue;
    summary = answer.summary;
    retry.push(...answer.rejected.filter((r) => r.why === "not found").map((r) => r.signature));
  }
  if (retry.length) {
    await sleep(5_000);
    for (let i = 0; i < retry.length; i += PER_REPORT) {
      const answer = await report(retry.slice(i, i + PER_REPORT));
      if (answer) summary = answer.summary;
    }
  }
  return summary;
}
