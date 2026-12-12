// Does an on-chain transaction look like a pristine cleanup? Pure, so it can be
// tested directly; worker/stats.ts fetches the transaction and stores what passes.
//
// A cleanup is a successful transaction signed by one wallet, which also pays its
// fee, that uses only the programs pristine builds with (rule 4: SPL Token,
// Token-2022, Compute Budget and Jupiter, plus the Associated Token Account
// program Jupiter uses for its temporary wrapped-SOL account, and Lighthouse,
// whose read-only assertions Phantom appends to transactions it protects), closes at least one
// token account back into that wallet, and leaves the wallet with more SOL.

export const CLEANUP_PROGRAMS = new Set([
  "ComputeBudget111111111111111111111111111111",
  "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
  "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
  "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL",
  "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4",
  "L2TExMFKdjpN9kozasaurPtfewpTkXatwHn4bVR6",
]);
const TOKEN_PROGRAMS = new Set(["TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"]);

/** Cleanups are reported straight after they confirm; an hour leaves room for a slow network. */
export const FRESH_SECONDS = 60 * 60;
/**
 * Cleanups made before the counter existed, from the first deploy to the day it
 * went live, count as well. Nothing older, and nothing else stale, is accepted.
 */
export const BACKFILL = { from: Date.UTC(2026, 11, 1) / 1000, to: Date.UTC(2026, 11, 12) / 1000 };

/** The parts of a getTransaction (jsonParsed) answer that the check reads. */
export interface ParsedTx {
  blockTime?: number | null;
  meta?: { err: unknown; preBalances: number[]; postBalances: number[] } | null;
  transaction?: {
    signatures?: string[];
    message?: {
      accountKeys?: Array<{ pubkey: string; signer?: boolean }>;
      instructions?: Array<{ programId: string; parsed?: { type?: string; info?: Record<string, unknown> } }>;
    };
  };
}

export interface Cleanup {
  signature: string;
  wallet: string;
  /** The wallet's SOL balance change, after fees: deposits back plus any sales. */
  lamports: number;
  blockTime: number;
}

export function verifyCleanup(signature: string, tx: ParsedTx | null, nowSeconds: number): Cleanup | { why: string } {
  if (!tx?.meta || !tx.transaction?.message) return { why: "not found" };
  if (tx.meta.err !== null) return { why: "failed on-chain" };
  if (tx.transaction.signatures?.[0] !== signature) return { why: "signature mismatch" };

  const t = tx.blockTime;
  if (typeof t !== "number") return { why: "no block time" };
  const fresh = nowSeconds - t <= FRESH_SECONDS && t <= nowSeconds + 60;
  const backfill = t >= BACKFILL.from && t < BACKFILL.to;
  if (!fresh && !backfill) return { why: "too old" };

  const keys = tx.transaction.message.accountKeys ?? [];
  const signers = keys.filter((k) => k.signer);
  if (signers.length !== 1 || keys[0]?.pubkey !== signers[0].pubkey) return { why: "not signed by one wallet" };
  const wallet = keys[0].pubkey;

  const ixs = tx.transaction.message.instructions ?? [];
  if (!ixs.length || ixs.some((ix) => !CLEANUP_PROGRAMS.has(ix.programId))) return { why: "uses other programs" };
  const closes = ixs.some(
    (ix) =>
      TOKEN_PROGRAMS.has(ix.programId) &&
      ix.parsed?.type === "closeAccount" &&
      ix.parsed.info?.destination === wallet &&
      ix.parsed.info?.owner === wallet,
  );
  if (!closes) return { why: "closes no account into the wallet" };

  const lamports = (tx.meta.postBalances[0] ?? 0) - (tx.meta.preBalances[0] ?? 0);
  if (!(lamports > 0)) return { why: "no SOL came back" };
  return { signature, wallet, lamports, blockTime: t };
}
