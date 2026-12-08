// Submitting signed transactions through our RPC proxy and confirming them.
import type { VersionedTransaction } from "@solana/web3.js";
import { Buffer } from "buffer";
import { sleep } from "../util";

/**
 * Submit one signed transaction through our RPC proxy with preflight on.
 * The upstream provider limits how fast transactions can be submitted and
 * answers 429 in plain text: wait and retry. Never throws, so one failure
 * can't stop the transactions after it.
 */
export async function sendSigned(tx: VersionedTransaction): Promise<{ signature?: string; error?: string }> {
  const body = JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    method: "sendTransaction",
    // Preflight on: the node simulates once more and refuses anything that would fail.
    params: [Buffer.from(tx.serialize()).toString("base64"), { encoding: "base64", skipPreflight: false, preflightCommitment: "confirmed", maxRetries: 5 }],
  });
  for (let attempt = 0; attempt < 6; attempt++) {
    let res: Response;
    try {
      res = await fetch("/api/rpc", { method: "POST", headers: { "content-type": "application/json" }, body });
    } catch (e) {
      return { error: `network: ${String(e).slice(0, 120)}` };
    }
    if (res.status === 429) {
      await sleep(1_000 * (attempt + 1));
      continue;
    }
    const text = await res.text();
    try {
      const parsed = JSON.parse(text) as { result?: string; error?: { message?: string } };
      return parsed.result ? { signature: parsed.result } : { error: String(parsed.error?.message ?? `HTTP ${res.status}`).slice(0, 300) };
    } catch {
      return { error: `HTTP ${res.status}: ${text.slice(0, 120)}` };
    }
  }
  return { error: "still rate limited after 6 tries" };
}


/** "pending" after the last round means the network never saw it (it expires with its blockhash). */
export async function confirmAll(signatures: string[]) {
  const status: Array<{ status: string; err: unknown }> = signatures.map(() => ({ status: "pending", err: null }));
  for (let round = 0; round < 30 && status.some((s) => s.status === "pending"); round++) {
    await new Promise((r) => setTimeout(r, 2000));
    for (let i = 0; i < signatures.length; i += 100) {
      const res = await fetch("/api/rpc", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "getSignatureStatuses",
          params: [signatures.slice(i, i + 100), { searchTransactionHistory: true }],
        }),
      });
      if (!res.ok) continue; // rate limited or upstream hiccup: try again next round
      const body = (await res.json().catch(() => ({}))) as { result?: { value: Array<{ err: unknown; confirmationStatus?: string } | null> } };
      body.result?.value.forEach((v, j) => {
        if (!v) return;
        status[i + j] = { status: v.err ? "failed" : (v.confirmationStatus ?? "processed"), err: v.err };
      });
    }
  }
  return status.map((s) => (s.status === "pending" ? { status: "not found after 60s", err: null } : s));
}
