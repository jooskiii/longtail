// Fetch a sell-to-SOL route from our own proxy (/api/swap/build) and turn
// Jupiter's JSON instructions into web3.js objects.
import { AddressLookupTableAccount, PublicKey, TransactionInstruction } from "@solana/web3.js";
import { Buffer } from "buffer";

interface JsonInstruction {
  programId: string;
  accounts: Array<{ pubkey: string; isSigner: boolean; isWritable: boolean }>;
  data: string; // base64
}

export interface SellBuild {
  mint: string;
  inAmount: string;
  outLamports: bigint;
  minOutLamports: bigint;
  priceImpactPct: number | null;
  route: string;
  setup: TransactionInstruction[];
  swap: TransactionInstruction;
  cleanup: TransactionInstruction[];
  lookupTables: AddressLookupTableAccount[];
}

function toInstruction(ix: JsonInstruction): TransactionInstruction {
  return new TransactionInstruction({
    programId: new PublicKey(ix.programId),
    keys: ix.accounts.map((a) => ({ pubkey: new PublicKey(a.pubkey), isSigner: a.isSigner, isWritable: a.isWritable })),
    data: Buffer.from(ix.data, "base64"),
  });
}

function toLookupTable(key: string, addresses: string[]): AddressLookupTableAccount {
  return new AddressLookupTableAccount({
    key: new PublicKey(key),
    state: {
      deactivationSlot: BigInt("18446744073709551615"),
      lastExtendedSlot: 0,
      lastExtendedSlotStartIndex: 0,
      authority: undefined,
      addresses: addresses.map((a) => new PublicKey(a)),
    },
  });
}

export type BuildResult = { ok: true; build: SellBuild } | { ok: false; status: number; error: string };

/**
 * Top-level programs a sale may call (rule 4). Jupiter's setup also uses the
 * Associated Token Account program to create the temporary wrapped-SOL account.
 * DEX programs are only ever reached through Jupiter's own instruction.
 */
const ALLOWED_PROGRAMS = new Set([
  "ComputeBudget111111111111111111111111111111",
  "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
  "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
  "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL",
  "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4",
]);
const SOL_MINT = "So11111111111111111111111111111111111111112";

export async function fetchSellBuild(
  mint: string,
  owner: string,
  amountRaw: string,
  maxAccounts: number,
  slippageBps = 300,
): Promise<BuildResult> {
  const params = new URLSearchParams({
    inputMint: mint,
    taker: owner,
    amount: amountRaw,
    slippageBps: String(slippageBps),
    maxAccounts: String(maxAccounts),
  });
  const res = await fetch(`/api/swap/build?${params}`);
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok || !body) {
    return { ok: false, status: res.status, error: String((body as { error?: string } | null)?.error ?? res.status) };
  }
  const rawSetup = (body.setupInstructions as JsonInstruction[] | undefined) ?? [];
  const cleanupRaw = body.cleanupInstruction as JsonInstruction | null | undefined;
  const rawSwap = body.swapInstruction as JsonInstruction | undefined;
  const used = [...rawSetup, ...(rawSwap ? [rawSwap] : []), ...(cleanupRaw ? [cleanupRaw] : [])];
  const unexpected = used.map((ix) => ix.programId).filter((p) => !ALLOWED_PROGRAMS.has(p));
  if (!rawSwap || rawSwap.programId !== "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4") {
    return { ok: false, status: 0, error: "route has no Jupiter swap instruction" };
  }
  if (unexpected.length) return { ok: false, status: 0, error: `route calls an unexpected program (${unexpected[0]})` };
  if (body.outputMint !== SOL_MINT) return { ok: false, status: 0, error: "route does not sell for SOL" };
  // The user must be the only signer anywhere in the route.
  if (used.some((ix) => ix.accounts.some((a) => a.isSigner && a.pubkey !== owner))) {
    return { ok: false, status: 0, error: "route needs a signer other than the wallet" };
  }
  const setup = rawSetup.map(toInstruction);
  const routePlan = (body.routePlan as Array<{ swapInfo?: { label?: string } }> | undefined) ?? [];
  const tables = (body.addressesByLookupTableAddress as Record<string, string[]> | undefined) ?? {};
  return {
    ok: true,
    build: {
      mint,
      inAmount: String(body.inAmount),
      outLamports: BigInt(String(body.outAmount)),
      minOutLamports: BigInt(String(body.otherAmountThreshold)),
      priceImpactPct: body.priceImpactPct == null ? null : Number(body.priceImpactPct),
      route: routePlan.map((p) => p.swapInfo?.label ?? "?").join(" > "),
      setup,
      swap: toInstruction(rawSwap),
      cleanup: cleanupRaw ? [toInstruction(cleanupRaw)] : [],
      lookupTables: Object.entries(tables).map(([k, v]) => toLookupTable(k, v)),
    },
  };
}
