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
  const setup = ((body.setupInstructions as JsonInstruction[] | undefined) ?? []).map(toInstruction);
  const cleanupRaw = body.cleanupInstruction as JsonInstruction | null | undefined;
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
      swap: toInstruction(body.swapInstruction as JsonInstruction),
      cleanup: cleanupRaw ? [toInstruction(cleanupRaw)] : [],
      lookupTables: Object.entries(tables).map(([k, v]) => toLookupTable(k, v)),
    },
  };
}
