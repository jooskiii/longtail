// Words and numbers for a wallet scan, shared by the scan page and the link
// preview the Worker writes into /scan/<wallet>. Pure, so both sides agree.
import type { ScanResult } from "./scanTypes";

const LAMPORTS_PER_SOL = 1_000_000_000;

export const shortWallet = (w: string) => `${w.slice(0, 4)}…${w.slice(-4)}`;

export function solText(sol: number): string {
  if (sol === 0) return "0";
  if (sol < 0.0001) return "<0.0001";
  return sol < 1 ? sol.toFixed(4) : sol.toFixed(sol < 100 ? 2 : 0);
}

export function usdText(usd: number): string {
  if (usd === 0) return "$0";
  if (usd < 0.01) return "<$0.01";
  return `$${usd.toLocaleString("en-US", { maximumFractionDigits: usd < 100 ? 2 : 0, minimumFractionDigits: usd < 100 ? 2 : 0 })}`;
}

/** Value after selling `value` into one constant-product pool holding `reserve` in total (half on each side). */
export function saleEstimate(value: number, reserve: number): number {
  if (value <= 0 || reserve <= 0) return 0;
  const side = reserve / 2;
  return (value * side) / (side + value);
}

export const depositsSol = (lamports: number) => lamports / LAMPORTS_PER_SOL;

/** One line for link previews. */
export function scanSummary(s: ScanResult): string {
  return [
    `Memecoins: ${s.memes.count}, worth ≈ ${usdText(s.memes.saleUsd)}.`,
    `No real market: ${s.noMarket.count} of ${s.tokens} tokens, ${solText(depositsSol(s.noMarket.depositsLamports))} SOL locked in their accounts.`,
  ].join(" ");
}
