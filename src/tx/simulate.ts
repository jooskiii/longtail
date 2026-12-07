// Ask the chain what a transaction would do, without signing or sending it.
import { VersionedTransaction, type MessageV0 } from "@solana/web3.js";
import { Buffer } from "buffer";

export interface SimulationResult {
  ok: boolean;
  err: unknown;
  unitsConsumed: number | null;
  logsTail: string[];
}

export async function simulate(message: MessageV0): Promise<SimulationResult> {
  const tx = new VersionedTransaction(message); // unsigned: sigVerify is off below
  const res = await fetch("/api/rpc", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "simulateTransaction",
      params: [
        Buffer.from(tx.serialize()).toString("base64"),
        { encoding: "base64", sigVerify: false, replaceRecentBlockhash: true, commitment: "confirmed" },
      ],
    }),
  });
  const body = (await res.json()) as {
    result?: { value: { err: unknown; unitsConsumed?: number; logs?: string[] | null } };
    error?: { message: string };
  };
  if (!body.result) return { ok: false, err: body.error?.message ?? `HTTP ${res.status}`, unitsConsumed: null, logsTail: [] };
  const v = body.result.value;
  return { ok: v.err === null, err: v.err, unitsConsumed: v.unitsConsumed ?? null, logsTail: (v.logs ?? []).slice(-6) };
}

export async function latestBlockhash(): Promise<string> {
  const res = await fetch("/api/rpc", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getLatestBlockhash", params: [{ commitment: "confirmed" }] }),
  });
  const body = (await res.json()) as { result: { value: { blockhash: string } } };
  return body.result.value.blockhash;
}
