// Pack many sell-and-close / burn-and-close actions into as few v0 transactions
// as fit within Solana's limits, so one wallet approval can cover a whole wallet.
import {
  AddressLookupTableAccount,
  MessageV0,
  PublicKey,
  TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
} from "@solana/web3.js";
import { Buffer } from "buffer";
import {
  burnIx,
  closeAccountIx,
  computeUnitLimitIx,
  harvestWithheldToMintIx,
  computeUnitPriceIx,
  loadedAccountsDataSizeLimitIx,
  MAX_LOADED_ACCOUNTS_DATA_BYTES,
} from "./instructions";
import type { SellBuild } from "./jupiter";

export const MAX_TX_BYTES = 1232;
/**
 * Phantom appends Lighthouse assertion instructions to protect the user and
 * shows "This dApp could be malicious" when a transaction leaves no room for
 * them. Measured 7 Dec 2026: clean up to 983 bytes (incl. a 3-pool sale with
 * 42 accounts), flagged from 1,002 bytes (plain burns). See docs/batching.md.
 */
export const WALLET_SAFE_TX_BYTES = 950;
export const MAX_TX_ACCOUNTS = 64;
export const MAX_COMPUTE_UNITS = 1_400_000;

export interface SellItem {
  kind: "sell";
  label: string;
  mint: PublicKey;
  account: PublicKey; // the user's token account being emptied and closed
  program: PublicKey;
  build: SellBuild;
  /** Tokens a pool left behind after the sale, found by simulation; burned before the close. */
  remainder?: bigint;
  /** Token-2022 account holding withheld transfer fees: harvest them to the mint before closing. */
  harvest?: boolean;
}

export interface BurnItem {
  kind: "burn";
  label: string;
  mint: PublicKey;
  account: PublicKey;
  program: PublicKey;
  amount: bigint;
  harvest?: boolean;
}

/** An empty token account: nothing to sell or burn, just close it and take back the deposit. */
export interface CloseItem {
  kind: "close";
  label: string;
  mint: PublicKey;
  account: PublicKey;
  program: PublicKey;
  harvest?: boolean;
}

export type Item = SellItem | BurnItem | CloseItem;

export interface Packed {
  items: Item[];
  message: MessageV0;
  bytes: number;
  accounts: number;
}

const ixKey = (ix: TransactionInstruction) =>
  `${ix.programId.toBase58()}|${ix.keys.map((k) => k.pubkey.toBase58()).join(",")}|${Buffer.from(ix.data).toString("base64")}`;

/**
 * Order inside one transaction:
 *   compute budget (units, price, loaded-data limit) → every sale's setup (deduplicated, e.g. one wrapped-SOL account)
 *   → swaps → burns (incl. any sale leftovers) → harvest withheld Token-2022 fees
 *   → close each emptied token account (sold, burned, or already empty)
 *   → sale cleanup (unwrap SOL once).
 */
export interface CompileOptions {
  computeUnits?: number;
  microLamports?: bigint;
  /** Loaded-account-data limit; always present so packed sizes match the final transaction. null = leave it out (probe only). */
  loadedBytes?: number | null;
  /** false = leave sold accounts open (used to probe what a sale leaves behind). */
  closeSold?: boolean;
}

export function instructionsFor(items: Item[], owner: PublicKey, opts: CompileOptions = {}) {
  const {
    computeUnits = MAX_COMPUTE_UNITS,
    microLamports = 1_000n,
    loadedBytes = MAX_LOADED_ACCOUNTS_DATA_BYTES,
    closeSold = true,
  } = opts;
  const seen = new Set<string>();
  const dedupe = (list: TransactionInstruction[]) =>
    list.filter((ix) => {
      const key = ixKey(ix);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  const sells = items.filter((i): i is SellItem => i.kind === "sell");
  const burns = items.filter((i): i is BurnItem => i.kind === "burn");
  return [
    computeUnitLimitIx(computeUnits),
    computeUnitPriceIx(microLamports),
    ...(loadedBytes === null ? [] : [loadedAccountsDataSizeLimitIx(loadedBytes)]),
    ...dedupe(sells.flatMap((s) => s.build.setup)),
    ...sells.map((s) => s.build.swap),
    ...burns.map((b) => burnIx(b.account, b.mint, owner, b.amount, b.program)),
    ...sells
      .filter((s) => closeSold && (s.remainder ?? 0n) > 0n)
      .map((s) => burnIx(s.account, s.mint, owner, s.remainder!, s.program)),
    ...items
      .filter((i) => i.harvest && (closeSold || i.kind !== "sell"))
      .map((i) => harvestWithheldToMintIx(i.mint, i.account)),
    ...items.filter((i) => closeSold || i.kind !== "sell").map((i) => closeAccountIx(i.account, owner, i.program)),
    ...dedupe(sells.flatMap((s) => s.build.cleanup)),
  ];
}

function tablesFor(items: Item[]): AddressLookupTableAccount[] {
  const byKey = new Map<string, AddressLookupTableAccount>();
  for (const i of items) if (i.kind === "sell") for (const t of i.build.lookupTables) byKey.set(t.key.toBase58(), t);
  return [...byKey.values()];
}

export function compile(items: Item[], owner: PublicKey, blockhash: string, opts: CompileOptions = {}): Packed | null {
  try {
    const message = new TransactionMessage({
      payerKey: owner,
      recentBlockhash: blockhash,
      instructions: instructionsFor(items, owner, opts),
    }).compileToV0Message(tablesFor(items));
    const bytes = new VersionedTransaction(message).serialize().length;
    const accounts =
      message.staticAccountKeys.length +
      message.addressTableLookups.reduce((n, l) => n + l.writableIndexes.length + l.readonlyIndexes.length, 0);
    return { items, message, bytes, accounts };
  } catch {
    return null; // e.g. serialization overflow
  }
}

const fits = (p: Packed | null, maxBytes: number): p is Packed => !!p && p.bytes <= maxBytes && p.accounts <= MAX_TX_ACCOUNTS;

/**
 * First-fit packing under `maxBytes`: each item goes into the first transaction it fits in,
 * otherwise starts a new one. Items that don't fit even alone are returned
 * separately (they'd need a smaller route).
 */
export function pack(
  items: Item[],
  owner: PublicKey,
  blockhash: string,
  maxBytes = MAX_TX_BYTES,
): { packed: Packed[]; tooBig: Item[] } {
  const bins: Item[][] = [];
  const tooBig: Item[] = [];
  for (const item of items) {
    let placed = false;
    for (const bin of bins) {
      if (fits(compile([...bin, item], owner, blockhash), maxBytes)) {
        bin.push(item);
        placed = true;
        break;
      }
    }
    if (placed) continue;
    if (fits(compile([item], owner, blockhash), maxBytes)) bins.push([item]);
    else tooBig.push(item);
  }
  return { packed: bins.map((b) => compile(b, owner, blockhash)!), tooBig };
}
