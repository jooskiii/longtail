// Ask the chain what a transaction would do, without signing or sending it.
import { VersionedTransaction, type MessageV0 } from "@solana/web3.js";
import { Buffer } from "buffer";

export interface SimulationResult {
  ok: boolean;
  err: unknown;
  unitsConsumed: number | null;
  /** Bytes of account data the transaction loaded (programs included). */
  loadedBytes: number | null;
  logsTail: string[];
  /** Token balance (base units) of each watched account after the transaction; null if closed or unknown. */
  after: Record<string, string | null>;
}

/** Simulate; optionally report the post-transaction token balance of `watch` accounts. */
export async function simulate(message: MessageV0, watch: string[] = []): Promise<SimulationResult> {
  const tx = new VersionedTransaction(message); // unsigned: sigVerify is off below
  const res = await postWithRetry({
    jsonrpc: "2.0",
    id: 1,
    method: "simulateTransaction",
    params: [
      Buffer.from(tx.serialize()).toString("base64"),
      {
        encoding: "base64",
        sigVerify: false,
        replaceRecentBlockhash: true,
        commitment: "confirmed",
        ...(watch.length ? { accounts: { addresses: watch, encoding: "jsonParsed" } } : {}),
      },
    ],
  });
  const body = (await res.json().catch(() => ({}))) as {
    result?: {
      value: {
        err: unknown;
        unitsConsumed?: number;
        loadedAccountsDataSize?: number;
        logs?: string[] | null;
        accounts?: Array<{ data?: { parsed?: { info?: { tokenAmount?: { amount: string } } } } } | null> | null;
      };
    };
    error?: { message: string };
  };
  if (!body.result) {
    return { ok: false, err: body.error?.message ?? `HTTP ${res.status}`, unitsConsumed: null, loadedBytes: null, logsTail: [], after: {} };
  }
  const v = body.result.value;
  const after: Record<string, string | null> = {};
  watch.forEach((addr, i) => {
    after[addr] = v.accounts?.[i]?.data?.parsed?.info?.tokenAmount?.amount ?? null;
  });
  return {
    ok: v.err === null,
    err: v.err,
    unitsConsumed: v.unitsConsumed ?? null,
    loadedBytes: v.loadedAccountsDataSize ?? null,
    logsTail: (v.logs ?? []).slice(-6),
    after,
  };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** POST to our RPC proxy, waiting and retrying while it answers 429 (rate limited). */
async function postWithRetry(payload: unknown, attempts = 6): Promise<Response> {
  for (let i = 0; ; i++) {
    const res = await fetch("/api/rpc", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (res.status !== 429 || i >= attempts - 1) return res;
    await sleep(5_000 * (i + 1));
  }
}

export interface BlockhashInfo {
  blockhash: string;
  /** Past this block height the network rejects transactions using the blockhash (about a minute). */
  lastValidBlockHeight: number;
  fetchedAt: string;
}

export async function latestBlockhashInfo(): Promise<BlockhashInfo> {
  const res = await fetch("/api/rpc", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getLatestBlockhash", params: [{ commitment: "confirmed" }] }),
  });
  const body = (await res.json()) as { result: { value: { blockhash: string; lastValidBlockHeight: number } } };
  return { ...body.result.value, fetchedAt: new Date().toISOString() };
}

export async function latestBlockhash(): Promise<string> {
  return (await latestBlockhashInfo()).blockhash;
}
